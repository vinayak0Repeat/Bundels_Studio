-- CreateTable
CREATE TABLE "BundleRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "BundleRecord_productId_key" ON "BundleRecord"("productId");

-- CreateIndex
CREATE INDEX "BundleRecord_shop_idx" ON "BundleRecord"("shop");
