import type { LoaderFunctionArgs } from "react-router";
import { redirect, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getBundleRecord } from "../services/bundle-records.server";

function numericProductId(value: string | undefined): string | null {
  if (!value) return null;
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  const gid = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(decoded);
  if (gid) return gid[1];
  return /^\d+$/.test(decoded) ? decoded : null;
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const id = numericProductId(params.product_id);
  if (!id) throw new Response("Product not found", { status: 404 });
  const productGid = `gid://shopify/Product/${id}`;
  const record = await getBundleRecord(session.shop, productGid);
  if (record) return redirect(`/app/bundles/${id}`);
  return { productAdminUrl: `https://admin.shopify.com/store/${encodeURIComponent(session.shop.replace(/\.myshopify\.com$/i, ""))}/products/${id}` };
}

export default function ProductConfigurationEditRoute() {
  const { productAdminUrl } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Bundle Studio">
      <s-section>
        <s-paragraph>This product is not a bundle managed by Bundle Studio.</s-paragraph>
        <s-link href={productAdminUrl} target="_top">Return to product</s-link>
      </s-section>
    </s-page>
  );
}
