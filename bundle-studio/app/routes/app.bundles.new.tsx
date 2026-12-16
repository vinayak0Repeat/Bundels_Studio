import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { BundleEditor } from "../components/BundleEditor";
import { authenticate } from "../shopify.server";
import { deleteBundle, createBundle } from "../services/bundles.server";
import { deleteBundleRecord, upsertBundleRecord } from "../services/bundle-records.server";
import {
  parseBundleComponents,
  parseCombineOptions,
  productAdminUrl,
  serializeBundleError,
} from "../services/bundle-route-utils.server";
import type { AdminGraphQLClientLike } from "../services/bundle-domain.server";

interface ShopSettingsResponse {
  data?: {
    shop?: {
      features?: {
        bundles?: { eligibleForBundles: boolean; ineligibilityReason: string | null };
      };
    };
  };
  errors?: { message: string }[];
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin } = await authenticate.admin(request);
  try {
    const response = await admin.graphql(
      `#graphql
        query BundleCreateSettings {
          shop {
            features { bundles { eligibleForBundles ineligibilityReason } }
          }
        }`,
    );
    const body = (await response.json()) as ShopSettingsResponse;
    if (body.errors?.length) throw new Error(body.errors.map((error) => error.message).join(" | "));
    const settings = body.data?.shop;
    return {
      eligible: settings?.features?.bundles?.eligibleForBundles ?? false,
      ineligibilityReason: settings?.features?.bundles?.ineligibilityReason ?? null,
      settingsError: settings ? null : "Shopify store settings could not be loaded.",
    };
  } catch (error) {
    return {
      eligible: false,
      ineligibilityReason: null,
      settingsError: error instanceof Error ? error.message : "Store settings could not be loaded.",
    };
  }
}

export async function action({ request }: ActionFunctionArgs) {
  const { admin: shopifyAdmin, session } = await authenticate.admin(request);
  const admin: AdminGraphQLClientLike = {
    graphql: (query, options) => shopifyAdmin.graphql(query, options as never),
  };
  const formData = await request.formData();
  let productId: string | null = null;

  try {
    const title = formData.get("title");
    if (typeof title !== "string") {
      return { ok: false, message: "Enter a title for the bundle." };
    }
    const components = parseBundleComponents(formData.get("components"));
    const combineOptions = parseCombineOptions(formData.get("combineOptions"));
    const result = await createBundle(admin, { title, components, combineOptions });
    productId = result.product.id;
    await upsertBundleRecord(session.shop, {
      productId,
      title: result.product.title,
      status: result.product.status,
    });
    return {
      ok: true,
      productId,
      redirectUrl: productAdminUrl(session.shop, productId),
    };
  } catch (error) {
    let message: string | undefined;
    if (productId) {
      try {
        await deleteBundle(admin, productId);
        await deleteBundleRecord(session.shop, productId);
      } catch (cleanupError) {
        const createError = error instanceof Error ? error.message : String(error);
        const cleanupMessage = cleanupError instanceof Error
          ? cleanupError.message
          : String(cleanupError);
        message = `Bundle creation failed: ${createError}. Automatic cleanup also failed: ${cleanupMessage}`;
      }
    }
    return { ...serializeBundleError(error), ...(message ? { message } : {}) };
  }
}

export default function NewBundleRoute() {
  const data = useLoaderData<typeof loader>();
  return (
    <>
      {data.settingsError && (
        <s-banner tone="warning" heading="Store settings could not be loaded">
          {data.settingsError}
        </s-banner>
      )}
      <BundleEditor
        mode="create"
        initialTitle=""
        initialComponents={[]}
        eligible={data.eligible}
        ineligibilityReason={data.ineligibilityReason}
      />
    </>
  );
}
