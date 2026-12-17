import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { BundleEditor } from "../components/BundleEditor";
import type { PublishingCardData } from "../components/BundleEditor";
import { authenticate } from "../shopify.server";
import {
  deleteBundle,
  getBundle,
  updateBundle,
  fetchProductsByIds,
} from "../services/bundles.server";
import {
  getOnlineStorePublicationId,
  getPublishingOverview,
  publishBundle,
  unpublishBundle,
} from "../services/bundle-publishing.server";
import {
  deleteBundleRecord,
  getBundleRecord,
  upsertBundleRecord,
} from "../services/bundle-records.server";
import type { BundleDraftComponent } from "../services/bundle-form.shared";
import type { BundleOptionSelectionInput } from "../services/bundle-domain";
import type { AdminGraphQLClientLike } from "../services/bundle-domain.server";
import { calculateComponentStock } from "../services/bundle-stock.shared";
import {
  parseBundleComponents,
  parseCombineOptions,
  productAdminUrl,
  productGidFromRouteParam,
  serializeBundleError,
} from "../services/bundle-route-utils.server";

interface ShopFeaturesResponse {
  data?: {
    shop?: {
      features?: {
        bundles?: { eligibleForBundles: boolean; ineligibilityReason: string | null };
      };
    };
  };
  errors?: { message: string }[];
}

async function fetchEligibility(admin: AdminGraphQLClientLike): Promise<{
  eligible: boolean;
  ineligibilityReason: string | null;
}> {
  try {
    const response = await admin.graphql(
      `#graphql
        query BundleEditSettings {
          shop {
            features { bundles { eligibleForBundles ineligibilityReason } }
          }
        }`,
    );
    const body = (await response.json()) as ShopFeaturesResponse;
    if (body.errors?.length) {
      throw new Error(body.errors.map((error) => error.message).join(" | "));
    }
    const bundles = body.data?.shop?.features?.bundles;
    return {
      eligible: bundles?.eligibleForBundles ?? false,
      ineligibilityReason: bundles?.ineligibilityReason ?? null,
    };
  } catch {
    // The edit page keeps working without the eligibility banner when the
    // features query fails; saving still validates server-side.
    return { eligible: true, ineligibilityReason: null };
  }
}

/**
 * Rebuild the editor draft from a live bundle. Mappings that share a parent
 * option name across components are combined bundles ("Color" on 2 rows): the
 * shared name is dropped so the combine toggle re-derives it, and ungrouping
 * falls back to the per-product default names.
 */
function toDraftComponents(
  bundle: Awaited<ReturnType<typeof getBundle>>,
  productsById: Map<string, { id: string; title: string; options: { id: string; name: string; optionValues: { name: string }[] }[] }>,
): { components: BundleDraftComponent[]; combineOptions: boolean } {
  const parentNameCounts = new Map<string, number>();
  for (const component of bundle?.components ?? []) {
    for (const selection of component.optionSelections) {
      if (!selection.parentOptionName) continue;
      parentNameCounts.set(
        selection.parentOptionName,
        (parentNameCounts.get(selection.parentOptionName) ?? 0) + 1,
      );
    }
  }
  const isCombined = [...parentNameCounts.values()].some((count) => count >= 2);

  const components: BundleDraftComponent[] = (bundle?.components ?? []).flatMap(
    (component) => {
      const product = productsById.get(component.componentProduct.id);
      if (!product) return [];
      const optionSelections: BundleOptionSelectionInput[] =
        component.optionSelections.map((selection) => {
          const shared =
            isCombined &&
            selection.parentOptionName !== null &&
            (parentNameCounts.get(selection.parentOptionName) ?? 0) >= 2;
          return {
            componentOptionId: selection.componentOptionId,
            ...(selection.parentOptionName && !shared
              ? { name: selection.parentOptionName }
              : {}),
            values: selection.selectedValues,
          };
        });
      return [{
        ...product,
        imageUrl: component.componentProduct.imageUrl,
        quantity: component.quantity ?? 1,
        ...(component.quantityOption
          ? {
              quantityOption: {
                name: component.quantityOption.name,
                values: component.quantityOption.values.map((value) => ({
                  ...value,
                })),
              },
            }
          : {}),
        optionSelections,
      }];
    },
  );
  return { components, combineOptions: isCombined };
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { admin: shopifyAdmin, session } = await authenticate.admin(request);
  const productId = productGidFromRouteParam(params.id);
  const record = await getBundleRecord(session.shop, productId);
  if (!record) throw new Response("Bundle not found", { status: 404 });

  const admin: AdminGraphQLClientLike = {
    graphql: (query, options) => shopifyAdmin.graphql(query, options as never),
  };
  const bundle = await getBundle(admin, productId);
  if (!bundle) {
    return {
      stale: true as const,
      productId,
      adminUrl: productAdminUrl(session.shop, productId),
      title: record.title,
    };
  }

  const productsById = await fetchProductsByIds(
    admin,
    bundle.components.map((component) => component.componentProduct.id),
  );
  const { components, combineOptions } = toDraftComponents(bundle, productsById);
  const stock = {
    shopifyTotal: bundle.singleVariantInventory ?? bundle.totalInventory,
    isSingleVariant: bundle.variantsCount === 1,
    rows: calculateComponentStock(bundle.components.map((component, index) => ({
      id: `${component.componentProduct.id}:${index}`,
      title: component.componentProduct.title,
      quantity: component.quantity,
      quantityOptions: component.quantityOption,
      variants: component.inventoryVariants,
      selectedValues: component.optionSelections.map((selection) => ({
        optionName: selection.componentOptionName,
        values: selection.selectedValues,
      })),
    }))),
    truncated: bundle.components.some((component) => component.inventoryVariantsTruncated),
  };
  const constrainedStockRows = stock.rows.filter((row) => row.bundlesAllowed !== null);
  const computedStock = constrainedStockRows.length > 0
    ? Math.min(...constrainedStockRows.map((row) => row.bundlesAllowed ?? Infinity))
    : null;
  const stockMismatch =
    stock.isSingleVariant &&
    computedStock !== null &&
    !stock.truncated &&
    !stock.rows.some((row) => row.unknown) &&
    computedStock !== stock.shopifyTotal;

  const [eligibility, publishingOverview] = await Promise.all([
    fetchEligibility(admin),
    getPublishingOverview(admin, productId),
  ]);

  const publishing: PublishingCardData = {
    status: publishingOverview.status,
    published: publishingOverview.published,
    onlineStoreAvailable: publishingOverview.onlineStorePublicationId !== null,
  };

  return {
    stale: false as const,
    productId,
    adminUrl: productAdminUrl(session.shop, productId),
    title: bundle.title,
    components,
    stock,
    stockMismatch,
    combineOptions,
    eligibility,
    publishing,
  };
}

export async function action({ request, params }: ActionFunctionArgs) {
  const { admin: shopifyAdmin, session } = await authenticate.admin(request);
  const productId = productGidFromRouteParam(params.id);
  const record = await getBundleRecord(session.shop, productId);
  if (!record) throw new Response("Bundle not found", { status: 404 });

  const admin: AdminGraphQLClientLike = {
    graphql: (query, options) => shopifyAdmin.graphql(query, options as never),
  };
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "remove-stale") {
    try {
      await deleteBundleRecord(session.shop, productId);
      return redirect("/app");
    } catch (error) {
      return serializeBundleError(error);
    }
  }

  if (intent === "delete") {
    try {
      await deleteBundle(admin, productId);
      await deleteBundleRecord(session.shop, productId);
      return redirect("/app");
    } catch (error) {
      return serializeBundleError(error);
    }
  }

  if (intent === "publish" || intent === "unpublish") {
    try {
      const publicationId = await getOnlineStorePublicationId(admin);
      if (!publicationId) {
        return {
          ok: false,
          message: "This store has no Online Store channel to publish to.",
        };
      }
      const state =
        intent === "publish"
          ? await publishBundle(admin, { productId, publicationId })
          : await unpublishBundle(admin, { productId, publicationId });
      await upsertBundleRecord(session.shop, {
        productId,
        title: record.title,
        status: state.status ?? record.status,
      });
      return { ok: true };
    } catch (error) {
      return serializeBundleError(error);
    }
  }

  try {
    const title = formData.get("title");
    if (typeof title !== "string") return { ok: false, message: "Enter a title for the bundle." };
    const components = formData.has("components")
      ? parseBundleComponents(formData.get("components"))
      : undefined;
    const combineOptions = formData.has("combineOptions")
      ? parseCombineOptions(formData.get("combineOptions"))
      : undefined;
    const result = await updateBundle(admin, {
      productId,
      title,
      components,
      combineOptions,
    });
    await upsertBundleRecord(session.shop, {
      productId,
      title: result.product.title,
      status: result.product.status,
    });
    return { ok: true, productId };
  } catch (error) {
    return serializeBundleError(error);
  }
}

export default function EditBundleRoute() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok: boolean; message?: string }>();

  if (data.stale) {
    return (
      <s-page heading="Bundle no longer exists">
        <a href="/app" slot="breadcrumb-actions">Bundles</a>
        <s-section heading={data.title}>
          <s-banner tone="warning">
            This Shopify product was deleted. Remove its stale Bundle Studio record to clear it from your list.
          </s-banner>
          {fetcher.data && !fetcher.data.ok && (
            <s-banner tone="critical">{fetcher.data.message ?? "The stale record could not be removed."}</s-banner>
          )}
          <s-button href="/app">Back to bundles</s-button>{" "}
          <s-button
            variant="primary"
            loading={fetcher.state !== "idle"}
            onClick={() => fetcher.submit({ intent: "remove-stale" }, { method: "post" })}
          >
            Remove stale record
          </s-button>
        </s-section>
      </s-page>
    );
  }

  return (
    <BundleEditor
      mode="edit"
      initialTitle={data.title}
      initialComponents={data.components}
      stock={data.stock}
      stockMismatch={data.stockMismatch}
      initialCombineOptions={data.combineOptions}
      productAdminUrl={data.adminUrl}
      productId={data.productId}
      eligible={data.eligibility.eligible}
      ineligibilityReason={data.eligibility.ineligibilityReason}
      publishing={data.publishing}
    />
  );
}
