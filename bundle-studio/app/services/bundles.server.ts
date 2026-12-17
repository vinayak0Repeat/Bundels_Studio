/**
 * Bundle Studio's Admin GraphQL service for product bundles.
 *
 * All bundle data (parent product, components, options) lives in Shopify;
 * this module talks to the Admin GraphQL API only. Callers are responsible
 * for bookkeeping (see bundle-records.server.ts).
 *
 * Verified API facts used here (docs/IMPLEMENTATION_NOTES.md):
 * - productBundleCreate / productBundleUpdate are asynchronous: they return a
 *   ProductBundleOperation to poll via the productOperation query.
 * - userErrors appear in two places: on the mutation response (synchronous
 *   input errors, operation is null) and on the completed operation
 *   (background failures, product is null). Both are surfaced verbatim.
 * - productDelete is synchronous by default.
 */
import {
  AdminGraphQLClientLike,
  BundleComponentInput,
  BundleGraphQLError,
  BundleOperationError,
  BundleOperationTimeoutError,
  BundleUserError,
  ComponentProductData,
  ShopifyUserError,
} from "./bundle-domain.server";
import {
  validateBundleInput,
  ValidatedBundle,
} from "./bundle-validation.server";

const FETCH_PRODUCTS_QUERY = /* GraphQL */ `
  query FetchProducts($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        options {
          id
          name
          optionValues {
            name
          }
        }
      }
    }
  }
`;

const CREATE_BUNDLE_MUTATION = /* GraphQL */ `
  mutation CreateBundle($input: ProductBundleCreateInput!) {
    productBundleCreate(input: $input) {
      productBundleOperation {
        id
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UPDATE_BUNDLE_MUTATION = /* GraphQL */ `
  mutation UpdateBundle($input: ProductBundleUpdateInput!) {
    productBundleUpdate(input: $input) {
      productBundleOperation {
        id
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const DELETE_BUNDLE_MUTATION = /* GraphQL */ `
  mutation DeleteBundle($input: ProductDeleteInput!) {
    productDelete(input: $input) {
      deletedProductId
      userErrors {
        field
        message
      }
    }
  }
`;

const POLL_OPERATION_QUERY = /* GraphQL */ `
  query PollBundleOperation($id: ID!) {
    productOperation(id: $id) {
      ... on ProductBundleOperation {
        id
        status
        product {
          id
          title
          status
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  }
`;

const GET_BUNDLE_QUERY = /* GraphQL */ `
  query GetBundle($id: ID!) {
    product(id: $id) {
      id
      title
      handle
      status
      variantsCount {
        count
      }
      variants(first: 1) {
        edges {
          node {
            id
            price
            inventoryQuantity
          }
        }
      }
      totalInventory
      featuredMedia {
        preview {
          image {
            url
          }
        }
      }
      bundleComponents(first: 30) {
        edges {
          node {
            quantity
            componentVariants(first: 250) {
              nodes {
                id
                title
                selectedOptions { name value }
                inventoryQuantity
                inventoryPolicy
                inventoryItem { tracked }
              }
              pageInfo { hasNextPage }
            }
            componentProduct {
              id
              title
              featuredMedia {
                preview {
                  image {
                    url
                  }
                }
              }
            }
            componentVariantsCount {
              count
            }
            optionSelections {
              componentOption {
                id
                name
              }
              parentOption {
                id
                name
              }
              values {
                value
                selectionStatus
              }
            }
            quantityOption {
              name
              values {
                name
                quantity
              }
            }
          }
        }
      }
    }
  }
`;

const LIST_BUNDLES_QUERY = /* GraphQL */ `
  query ListBundles($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        handle
        status
        variantsCount {
          count
        }
        priceRangeV2 {
          minVariantPrice { amount }
          maxVariantPrice { amount }
        }
        bundleComponents(first: 1) {
          edges {
            node {
              componentProduct {
                featuredMedia { preview { image { url } } }
              }
            }
          }
        }
        variants(first: 1) {
          edges {
            node {
              price
              inventoryQuantity
            }
          }
        }
        totalInventory
        featuredMedia {
          preview {
            image {
              url
            }
          }
        }
      }
    }
  }
`;

/** Read model for a bundle as shown in lists (image, title, price). */
export interface BundleProductSummary {
  id: string;
  title: string;
  handle: string;
  status: string;
  variantsCount: number;
  totalInventory: number;
  singleVariantInventory: number | null;
  price: string | null;
  priceRange: { min: string; max: string };
  imageUrl: string | null;
}

/** Read model for one component of a bundle. */
export interface BundleComponentRead {
  quantity: number | null;
  quantityOption: { name: string; values: { name: string; quantity: number }[] } | null;
  componentProduct: { id: string; title: string; imageUrl: string | null };
  componentVariantsCount: number | null;
  inventoryVariants: {
    id: string;
    title: string;
    available: number | null;
    tracked: boolean;
    inventoryPolicy: string;
    selectedOptions: { name: string; value: string }[];
  }[];
  inventoryVariantsTruncated: boolean;
  optionSelections: {
    componentOptionId: string;
    componentOptionName: string;
    parentOptionId: string | null;
    parentOptionName: string | null;
    selectedValues: string[];
    allValues: { value: string; selectionStatus: string }[];
  }[];
}

/** Read model for a bundle with its components. */
export interface BundleDetail extends BundleProductSummary {
  components: BundleComponentRead[];
}

/** Result of a create or update: the parent product after the operation. */
export interface BundleOperationResult {
  product: { id: string; title: string; status: string };
  /** Platform counters (create and full-component updates only). */
  counts?: ValidatedBundle["counts"];
}

interface GraphQLBody {
  data?: Record<string, unknown> | null;
  errors?: unknown[];
}

/** Run one Admin GraphQL operation and unwrap the response. */
async function gql<T>(
  admin: AdminGraphQLClientLike,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const body = (await response.json()) as GraphQLBody;
  if (body.errors?.length) {
    throw new BundleGraphQLError(
      `Admin GraphQL request failed: ${JSON.stringify(body.errors)}`,
      body.errors,
    );
  }
  if (!body.data) {
    throw new BundleGraphQLError("Admin GraphQL request returned no data.");
  }
  return body.data as T;
}

function toUserErrors(
  raw: { field: string[] | null; message: string; code?: string | null }[] | undefined,
): ShopifyUserError[] {
  return (raw ?? []).map((error) => ({
    field: error.field ?? null,
    message: error.message,
    ...(error.code ? { code: error.code } : {}),
  }));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PollOptions {
  /** Total time to wait for the operation to complete. Default 60 s. */
  timeoutMs?: number;
  /** Delay between polls. Default 1 s. */
  intervalMs?: number;
}

/**
 * Poll a ProductBundleOperation until it completes.
 *
 * Throws {@link BundleUserError} if the operation completed with errors
 * (background failures surface here, not on the mutation), and
 * {@link BundleOperationTimeoutError} if it never completed in time.
 */
export async function pollBundleOperation(
  admin: AdminGraphQLClientLike,
  operationId: string,
  { timeoutMs = 60_000, intervalMs = 1_000 }: PollOptions = {},
): Promise<BundleOperationResult> {
  const deadline = Date.now() + timeoutMs;
  let firstAttempt = true;
  while (firstAttempt || Date.now() < deadline) {
    firstAttempt = false;
    const data = await gql<{
      productOperation: {
        id: string;
        status: string;
        product: { id: string; title: string; status: string } | null;
        userErrors: { field: string[] | null; message: string; code?: string }[];
      } | null;
    }>(admin, POLL_OPERATION_QUERY, { id: operationId });

    const operation = data.productOperation;
    if (!operation) {
      throw new BundleOperationError(`Operation ${operationId} not found.`);
    }
    if (operation.status === "COMPLETE") {
      const userErrors = toUserErrors(operation.userErrors);
      if (userErrors.length > 0) {
        throw new BundleUserError(userErrors);
      }
      if (!operation.product) {
        throw new BundleOperationError(
          `Operation ${operationId} completed but returned no product.`,
        );
      }
      return { product: operation.product };
    }
    if (Date.now() >= deadline) {
      throw new BundleOperationTimeoutError(operationId, timeoutMs);
    }
    await sleep(intervalMs);
  }
  throw new BundleOperationTimeoutError(operationId, timeoutMs);
}

/** Fetch live product data (id, title, options and values) for the given IDs. */
export async function fetchProductsByIds(
  admin: AdminGraphQLClientLike,
  productIds: string[],
): Promise<Map<string, ComponentProductData>> {
  const uniqueIds = [...new Set(productIds)];
  const products = new Map<string, ComponentProductData>();

  // The nodes query accepts a bounded list; query in chunks.
  const CHUNK_SIZE = 50;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const data = await gql<{
      nodes: ({
        id: string;
        title: string;
        options: { id: string; name: string; optionValues: { name: string }[] }[];
      } | null)[];
    }>(admin, FETCH_PRODUCTS_QUERY, { ids: chunk });

    data.nodes.forEach((node) => {
      if (node) products.set(node.id, node);
    });
  }
  return products;
}

export interface CreateBundleInput {
  title: string;
  components: BundleComponentInput[];
  /** "Combine options with matching names" toggle state. */
  combineOptions?: boolean;
  poll?: PollOptions;
}

/**
 * Build the Admin API component payload: a component sends either its fixed
 * `quantity` or its `quantityOption`, never both (the platform rejects the
 * whole mutation otherwise — see docs/IMPLEMENTATION_NOTES.md, Phase 3 Q4).
 */
function toMutationComponents(
  components: ValidatedBundle["components"],
): Record<string, unknown>[] {
  return components.map((component) => ({
    productId: component.productId,
    ...(component.quantity !== null ? { quantity: component.quantity } : {}),
    ...(component.quantityOption
      ? { quantityOption: component.quantityOption }
      : {}),
    optionSelections: component.optionSelections,
  }));
}

/**
 * Create a bundle. Validates locally first (see bundle-validation.server.ts),
 * then runs productBundleCreate and polls the returned operation to
 * completion. New bundles are always created with status DRAFT.
 */
export async function createBundle(
  admin: AdminGraphQLClientLike,
  { title, components, combineOptions, poll }: CreateBundleInput,
): Promise<BundleOperationResult> {
  const productsById = await fetchProductsByIds(
    admin,
    components.map((component) => component.productId),
  );
  const validated = validateBundleInput({
    title,
    components,
    productsById,
    combineOptions,
  });

  const data = await gql<{
    productBundleCreate: {
      productBundleOperation: { id: string; status: string } | null;
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, CREATE_BUNDLE_MUTATION, {
    input: {
      title,
      components: toMutationComponents(validated.components),
      ...(validated.consolidatedOptions.length > 0
        ? { consolidatedOptions: validated.consolidatedOptions }
        : {}),
    },
  });

  const userErrors = toUserErrors(data.productBundleCreate.userErrors);
  if (userErrors.length > 0) {
    throw new BundleUserError(userErrors);
  }
  const operation = data.productBundleCreate.productBundleOperation;
  if (!operation) {
    throw new BundleOperationError(
      "productBundleCreate returned no operation to poll.",
    );
  }

  const result = await pollBundleOperation(admin, operation.id, poll);
  return { product: result.product, counts: validated.counts };
}

export interface UpdateBundleInput {
  productId: string;
  /** New title. Omit to keep the current one. */
  title?: string;
  /**
   * Full replacement component list. Omit to keep the current components
   * (title-only update). Must be sent whenever the combine toggle changes,
   * because consolidated options ride along with the components.
   */
  components?: BundleComponentInput[];
  /** "Combine options with matching names" toggle state. */
  combineOptions?: boolean;
  poll?: PollOptions;
}

/**
 * Update a bundle. When components are provided they fully replace the
 * current set (platform semantics). Returns the updated product.
 */
export async function updateBundle(
  admin: AdminGraphQLClientLike,
  { productId, title, components, combineOptions, poll }: UpdateBundleInput,
): Promise<BundleOperationResult> {
  if (!title && !components) {
    throw new BundleOperationError(
      "Provide a new title, a new component list, or both.",
    );
  }

  let normalizedComponents: ValidatedBundle["components"] | undefined;
  let consolidatedOptions: ValidatedBundle["consolidatedOptions"] | undefined;
  let counts: ValidatedBundle["counts"] | undefined;
  if (components) {
    const productsById = await fetchProductsByIds(
      admin,
      components.map((component) => component.productId),
    );
    const validated = validateBundleInput({
      title: title ?? "Untitled",
      components,
      productsById,
      combineOptions,
    });
    normalizedComponents = validated.components;
    consolidatedOptions = validated.consolidatedOptions;
    counts = validated.counts;
  }

  const data = await gql<{
    productBundleUpdate: {
      productBundleOperation: { id: string; status: string } | null;
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, UPDATE_BUNDLE_MUTATION, {
    input: {
      productId,
      ...(title ? { title } : {}),
      ...(normalizedComponents
        ? { components: toMutationComponents(normalizedComponents) }
        : {}),
      ...(normalizedComponents && consolidatedOptions?.length
        ? { consolidatedOptions }
        : {}),
    },
  });

  const userErrors = toUserErrors(data.productBundleUpdate.userErrors);
  if (userErrors.length > 0) {
    throw new BundleUserError(userErrors);
  }
  const operation = data.productBundleUpdate.productBundleOperation;
  if (!operation) {
    throw new BundleOperationError(
      "productBundleUpdate returned no operation to poll. Does the bundle product still exist?",
    );
  }

  const result = await pollBundleOperation(admin, operation.id, poll);
  return { product: result.product, counts };
}

/** Delete a bundle (its parent product) from the store. */
export async function deleteBundle(
  admin: AdminGraphQLClientLike,
  productId: string,
): Promise<{ deletedProductId: string }> {
  const data = await gql<{
    productDelete: {
      deletedProductId: string | null;
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, DELETE_BUNDLE_MUTATION, { input: { id: productId } });

  const userErrors = toUserErrors(data.productDelete.userErrors);
  if (userErrors.length > 0) {
    throw new BundleUserError(userErrors);
  }
  if (!data.productDelete.deletedProductId) {
    throw new BundleOperationError(
      `productDelete returned no ID for ${productId}.`,
    );
  }
  return { deletedProductId: data.productDelete.deletedProductId };
}

/** Shared product shape used for bundle summaries (getBundle + listBundles). */
interface SummaryProduct {
  id: string;
  title: string;
  handle: string;
  status: string;
  variantsCount: { count: number } | null;
  totalInventory: number;
  variants: { edges: { node: { id?: string; price: string; inventoryQuantity?: number | null } }[] };
  priceRangeV2?: { minVariantPrice: { amount: string }; maxVariantPrice: { amount: string } } | null;
  bundleComponents?: {
    edges: {
      node: {
        componentProduct: {
          featuredMedia: {
            preview: { image: { url: string } | null } | null;
          } | null;
        };
      };
    }[];
  } | null;
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
}

function toSummary(product: SummaryProduct): BundleProductSummary {
  const bundleImageUrl = product.featuredMedia?.preview?.image?.url ?? null;
  const firstComponentImageUrl = product.bundleComponents?.edges[0]?.node.componentProduct.featuredMedia?.preview?.image?.url ?? null;
  return {
    id: product.id,
    title: product.title,
    handle: product.handle,
    status: product.status,
    variantsCount: product.variantsCount?.count ?? 0,
    totalInventory: product.totalInventory ?? 0,
    singleVariantInventory:
      (product.variantsCount?.count ?? 0) === 1
        ? product.variants.edges[0]?.node.inventoryQuantity ?? null
        : null,
    price: product.variants.edges[0]?.node.price ?? null,
    priceRange: product.priceRangeV2
      ? { min: product.priceRangeV2.minVariantPrice.amount, max: product.priceRangeV2.maxVariantPrice.amount }
      : { min: product.variants.edges[0]?.node.price ?? "0", max: product.variants.edges[0]?.node.price ?? "0" },
    imageUrl: chooseBundleImageUrl(bundleImageUrl, firstComponentImageUrl),
  };
}

export function chooseBundleImageUrl(bundleImageUrl: string | null, firstComponentImageUrl: string | null): string | null {
  return bundleImageUrl ?? firstComponentImageUrl;
}

/** Read one bundle with its components. Returns null if the product is gone. */
export async function getBundle(
  admin: AdminGraphQLClientLike,
  productId: string,
): Promise<BundleDetail | null> {
  const data = await gql<{
    product: {
      id: string;
      title: string;
      handle: string;
      status: string;
      variantsCount: { count: number } | null;
      variants: { edges: { node: { id: string; price: string; inventoryQuantity: number | null } }[] };
      totalInventory: number;
      featuredMedia: { preview: { image: { url: string } | null } | null } | null;
      bundleComponents: {
        edges: {
          node: {
            quantity: number | null;
            componentVariants: {
              nodes: {
                id: string;
                title: string;
                inventoryQuantity: number | null;
                inventoryPolicy: string;
                inventoryItem: { tracked: boolean };
                selectedOptions: { name: string; value: string }[];
              }[];
              pageInfo: { hasNextPage: boolean };
            };
            componentProduct: {
              id: string;
              title: string;
              featuredMedia: {
                preview: { image: { url: string } | null } | null;
              } | null;
            };
            componentVariantsCount: { count: number } | null;
            optionSelections: {
              componentOption: { id: string; name: string };
              parentOption: { id: string; name: string } | null;
              values: { value: string; selectionStatus: string }[];
            }[];
            quantityOption: {
              name: string;
              values: { name: string; quantity: number }[];
            } | null;
          };
        }[];
      };
    } | null;
  }>(admin, GET_BUNDLE_QUERY, { id: productId });

  if (!data.product) return null;

  const components: BundleComponentRead[] =
    data.product.bundleComponents.edges.map((edge) => ({
      quantity: edge.node.quantity,
      quantityOption: edge.node.quantityOption
        ? {
            name: edge.node.quantityOption.name,
            values: edge.node.quantityOption.values,
          }
        : null,
      componentProduct: {
        id: edge.node.componentProduct.id,
        title: edge.node.componentProduct.title,
        imageUrl:
          edge.node.componentProduct.featuredMedia?.preview?.image?.url ?? null,
      },
      componentVariantsCount: edge.node.componentVariantsCount?.count ?? null,
      inventoryVariants: edge.node.componentVariants.nodes.map((variant) => ({
        id: variant.id,
        title: variant.title,
        available: variant.inventoryQuantity,
        tracked: variant.inventoryItem.tracked,
        inventoryPolicy: variant.inventoryPolicy,
        selectedOptions: variant.selectedOptions,
      })),
      inventoryVariantsTruncated: edge.node.componentVariants.pageInfo.hasNextPage,
      optionSelections: edge.node.optionSelections.map((selection) => ({
        componentOptionId: selection.componentOption.id,
        componentOptionName: selection.componentOption.name,
        parentOptionId: selection.parentOption?.id ?? null,
        parentOptionName: selection.parentOption?.name ?? null,
        selectedValues: selection.values
          .filter((value) => value.selectionStatus === "SELECTED")
          .map((value) => value.value),
        allValues: selection.values,
      })),
    }));

  return { ...toSummary(data.product), components };
}

/** Hydrate the given bundle product IDs with live data (skips missing ones). */
export async function listBundles(
  admin: AdminGraphQLClientLike,
  productIds: string[],
): Promise<BundleProductSummary[]> {
  if (productIds.length === 0) return [];

  const summaries: BundleProductSummary[] = [];
  const CHUNK_SIZE = 50;
  const uniqueIds = [...new Set(productIds)];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const data = await gql<{ nodes: (SummaryProduct | null)[] }>(
      admin,
      LIST_BUNDLES_QUERY,
      { ids: chunk },
    );
    for (const node of data.nodes) {
      if (node) summaries.push(toSummary(node));
    }
  }
  return summaries;
}
