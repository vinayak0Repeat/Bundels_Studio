/**
 * Bundle bookkeeping records.
 *
 * The DB stores only what the app needs to list its own bundles:
 * (shop, bundle product GID, title, status). Everything else — components,
 * options, variants, prices — is read live from Shopify.
 */
import prisma from "../db.server";

export interface BundleRecordData {
  productId: string;
  title: string;
  status: string;
}

/** Insert or refresh the record for a bundle the app just created or updated. */
export async function upsertBundleRecord(
  shop: string,
  { productId, title, status }: BundleRecordData,
) {
  return prisma.bundleRecord.upsert({
    where: { productId },
    create: { shop, productId, title, status },
    update: { shop, title, status },
  });
}

export async function getBundleRecord(shop: string, productId: string) {
  return prisma.bundleRecord.findFirst({ where: { shop, productId } });
}

/** All bundle product IDs known to the app for a shop (for live hydration). */
export async function listBundleRecordIds(shop: string): Promise<string[]> {
  const records = await prisma.bundleRecord.findMany({
    where: { shop },
    select: { productId: true },
    orderBy: { createdAt: "desc" },
  });
  return records.map((record) => record.productId);
}

export async function deleteBundleRecord(shop: string, productId: string) {
  return prisma.bundleRecord.deleteMany({ where: { shop, productId } });
}
