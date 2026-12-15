import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { BundleEditor } from "../components/BundleEditor";
import { authenticate } from "../shopify.server";
import {
  deleteBundle,
  getBundle,
  updateBundle,
  fetchProductsByIds,
} from "../services/bundles.server";
import {
  deleteBundleRecord,
  getBundleRecord,
  upsertBundleRecord,
} from "../services/bundle-records.server";
import type { BundleDraftComponent } from "../services/bundle-form.shared";
import type { BundleOptionSelectionInput } from "../services/bundle-domain";
import type { AdminGraphQLClientLike } from "../services/bundle-domain.server";
import {
  parseBundleComponents,
  productAdminUrl,
  productGidFromRouteParam,
  serializeBundleError,
} from "../services/bundle-route-utils.server";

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
      stale: true,
      productId,
      adminUrl: productAdminUrl(session.shop, productId),
      title: record.title,
      components: [] as BundleDraftComponent[],
      hasQuantityOptions: false,
    };
  }

  const productsById = await fetchProductsByIds(
    admin,
    bundle.components.map((component) => component.componentProduct.id),
  );

  const components: BundleDraftComponent[] = bundle.components.flatMap((component) => {
    const product = productsById.get(component.componentProduct.id);
    if (!product) return [];
    const optionSelections: BundleOptionSelectionInput[] = component.optionSelections.map(
      (selection) => ({
        componentOptionId: selection.componentOptionId,
        ...(selection.parentOptionName ? { name: selection.parentOptionName } : {}),
        values: selection.selectedValues,
      }),
    );
    return [{
      ...product,
      imageUrl: component.componentProduct.imageUrl,
      quantity: component.quantity ?? 1,
      optionSelections,
    }];
  });

  return {
    stale: false,
    productId,
    adminUrl: productAdminUrl(session.shop, productId),
    title: bundle.title,
    components,
    hasQuantityOptions: bundle.components.some((component) => component.quantityOption !== null),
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

  try {
    const title = formData.get("title");
    if (typeof title !== "string") return { ok: false, message: "Enter a title for the bundle." };
    if (formData.has("components")) {
      const current = await getBundle(admin, productId);
      if (current?.components.some((component) => component.quantityOption !== null)) {
        return {
          ok: false,
          message: "This bundle uses a quantity option. Save only the title to preserve its existing components.",
        };
      }
    }
    const components = formData.has("components")
      ? parseBundleComponents(formData.get("components"))
      : undefined;
    const result = await updateBundle(admin, { productId, title, components });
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
      productAdminUrl={data.adminUrl}
      componentEditingDisabled={data.hasQuantityOptions}
      eligible
      ineligibilityReason={null}
    />
  );
}
