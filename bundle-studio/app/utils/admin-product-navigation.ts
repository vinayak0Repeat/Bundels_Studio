/** Build an embedded-app link that opens the product in the Shopify admin. */
export function shopifyAdminProductLink(productId: string | undefined): string | null {
  if (!productId) return null;

  let decoded = productId;
  try {
    decoded = decodeURIComponent(productId);
  } catch {
    return null;
  }

  const gidMatch = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(decoded);
  const numericId = gidMatch?.[1] ?? (/^\d+$/.test(decoded) ? decoded : null);
  return numericId ? `shopify://admin/products/${numericId}` : null;
}
