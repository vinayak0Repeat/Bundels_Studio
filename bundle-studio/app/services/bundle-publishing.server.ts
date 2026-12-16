/**
 * Publishing helpers for bundle products (Phase 3).
 *
 * Verified on the platform (docs/IMPLEMENTATION_NOTES.md, Phase 3 P1-P2):
 * - A product is visible on a channel only when its status is ACTIVE AND it
 *   is published to that channel's publication. New bundles are created
 *   DRAFT and unpublished.
 * - `publishablePublish` on a DRAFT product returns success with NO
 *   userErrors but silently does not publish. Status must be set to ACTIVE
 *   BEFORE publishing.
 * - `publishableUnpublish` removes the publication but keeps the status;
 *   setting DRAFT afterwards hides the product everywhere.
 * - The Online Store publication is found by name via the `publications`
 *   query (the `name` field is deprecated but still returned).
 */
import { AdminGraphQLClientLike, BundleUserError } from "./bundle-domain.server";
import type { ShopifyUserError } from "./bundle-domain.server";

const PUBLICATIONS_QUERY = /* GraphQL */ `
  query Publications {
    publications(first: 20) {
      nodes {
        id
        name
      }
    }
  }
`;

const PUBLISHING_STATE_QUERY = /* GraphQL */ `
  query PublishingState($id: ID!, $publicationId: ID!) {
    product(id: $id) {
      id
      status
      publishedOnPublication(publicationId: $publicationId)
    }
  }
`;

const PRODUCT_STATUS_QUERY = /* GraphQL */ `
  query ProductStatus($id: ID!) {
    product(id: $id) {
      id
      status
    }
  }
`;

const SET_STATUS_MUTATION = /* GraphQL */ `
  mutation SetProductStatus($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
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

const PUBLISH_MUTATION = /* GraphQL */ `
  mutation PublishResource($id: ID!, $input: [PublicationInput!]!) {
    publishablePublish(id: $id, input: $input) {
      publishable {
        ... on Product {
          id
          status
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UNPUBLISH_MUTATION = /* GraphQL */ `
  mutation UnpublishResource($id: ID!, $input: [PublicationInput!]!) {
    publishableUnpublish(id: $id, input: $input) {
      publishable {
        ... on Product {
          id
          status
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

interface GraphQLBody {
  data?: Record<string, unknown> | null;
  errors?: unknown[];
}

async function gql<T>(
  admin: AdminGraphQLClientLike,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const body = (await response.json()) as GraphQLBody;
  if (body.errors?.length) {
    const message = body.errors
      .map((error) =>
        error && typeof error === "object" && "message" in error
          ? String((error as { message: unknown }).message)
          : String(error),
      )
      .join(" | ");
    throw new BundleUserError([{ field: null, message }]);
  }
  if (!body.data) {
    throw new BundleUserError([{ field: null, message: "The publishing request returned no data." }]);
  }
  return body.data as T;
}

function checkUserErrors(
  userErrors: { field: string[] | null; message: string }[],
): void {
  if (userErrors.length > 0) {
    throw new BundleUserError(
      userErrors.map((error) => ({
        field: error.field ?? null,
        message: error.message,
      })),
    );
  }
}

export interface PublishingState {
  /** Product status: DRAFT or ACTIVE. */
  status: string | null;
  /** Whether the product is published to the Online Store publication. */
  published: boolean | null;
}

/** Find the Online Store publication ID, or null when the store has none. */
export async function getOnlineStorePublicationId(
  admin: AdminGraphQLClientLike,
): Promise<string | null> {
  const data = await gql<{
    publications: { nodes: { id: string; name: string }[] };
  }>(admin, PUBLICATIONS_QUERY);
  return (
    data.publications.nodes.find((node) => node.name === "Online Store")?.id ??
    null
  );
}

async function fetchPublishingState(
  admin: AdminGraphQLClientLike,
  productId: string,
  publicationId: string,
): Promise<PublishingState> {
  const data = await gql<{
    product: { id: string; status: string; publishedOnPublication: boolean } | null;
  }>(admin, PUBLISHING_STATE_QUERY, { id: productId, publicationId });
  return {
    status: data.product?.status ?? null,
    published: data.product?.publishedOnPublication ?? null,
  };
}

async function setProductStatus(
  admin: AdminGraphQLClientLike,
  productId: string,
  status: "ACTIVE" | "DRAFT",
): Promise<string> {
  const data = await gql<{
    productUpdate: {
      product: { id: string; status: string } | null;
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, SET_STATUS_MUTATION, { product: { id: productId, status } });
  checkUserErrors(data.productUpdate.userErrors);
  if (!data.productUpdate.product) {
    throw new BundleUserError([
      { field: null, message: `The product could not be set to ${status}.` },
    ]);
  }
  return data.productUpdate.product.status;
}

/**
 * Set the bundle Active and publish it to the Online Store. Status first:
 * publishing a DRAFT product is a silent no-op on the platform.
 */
export async function publishBundle(
  admin: AdminGraphQLClientLike,
  { productId, publicationId }: { productId: string; publicationId: string },
): Promise<PublishingState> {
  await setProductStatus(admin, productId, "ACTIVE");
  const data = await gql<{
    publishablePublish: {
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, PUBLISH_MUTATION, {
    id: productId,
    input: [{ publicationId }],
  });
  checkUserErrors(data.publishablePublish.userErrors);
  return fetchPublishingState(admin, productId, publicationId);
}

/** Unpublish from the Online Store, then set the bundle back to Draft. */
export async function unpublishBundle(
  admin: AdminGraphQLClientLike,
  { productId, publicationId }: { productId: string; publicationId: string },
): Promise<PublishingState> {
  const data = await gql<{
    publishableUnpublish: {
      userErrors: { field: string[] | null; message: string }[];
    };
  }>(admin, UNPUBLISH_MUTATION, {
    id: productId,
    input: [{ publicationId }],
  });
  checkUserErrors(data.publishableUnpublish.userErrors);
  const status = await setProductStatus(admin, productId, "DRAFT");
  const state = await fetchPublishingState(admin, productId, publicationId);
  return { ...state, status: status ?? state.status };
}

/** Everything the edit page's Publishing card displays. */
export async function getPublishingOverview(
  admin: AdminGraphQLClientLike,
  productId: string,
): Promise<PublishingState & { onlineStorePublicationId: string | null }> {
  const publicationId = await getOnlineStorePublicationId(admin);
  if (!publicationId) {
    const data = await gql<{
      product: { id: string; status: string } | null;
    }>(admin, PRODUCT_STATUS_QUERY, { id: productId });
    return {
      status: data.product?.status ?? null,
      published: null,
      onlineStorePublicationId: null,
    };
  }
  const state = await fetchPublishingState(admin, productId, publicationId);
  return { ...state, onlineStorePublicationId: publicationId };
}

export type { ShopifyUserError };
