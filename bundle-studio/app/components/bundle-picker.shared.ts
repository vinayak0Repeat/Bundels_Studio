/** Server-side Shopify product search that omits bundle parent products. */
export const BUNDLE_PRODUCT_FILTER_QUERY = "-bundles:true";

interface BundleProductCandidate {
  hasVariantsThatRequiresComponents?: boolean;
  variants?: { requiresComponents?: boolean }[];
}

/** Recognizes bundle flags if they are present on a picker result or selection. */
export function isBundlePickerProduct(product: unknown): boolean {
  if (!product || typeof product !== "object") return false;
  const candidate = product as BundleProductCandidate;
  return candidate.hasVariantsThatRequiresComponents === true ||
    candidate.variants?.some((variant) => variant.requiresComponents === true) === true;
}
