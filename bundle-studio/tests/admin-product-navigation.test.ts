import { describe, expect, it } from "vitest";
import { shopifyAdminProductLink } from "../app/utils/admin-product-navigation";

describe("Shopify admin product navigation", () => {
  it("converts a Shopify product GID to a top-level admin link", () => {
    expect(shopifyAdminProductLink("gid://shopify/Product/1559792938500"))
      .toBe("shopify://admin/products/1559792938500");
  });

  it("accepts numeric product IDs and rejects malformed IDs", () => {
    expect(shopifyAdminProductLink("1559792938500")).toBe("shopify://admin/products/1559792938500");
    expect(shopifyAdminProductLink("gid://shopify/Variant/42")).toBeNull();
    expect(shopifyAdminProductLink(undefined)).toBeNull();
  });
});
