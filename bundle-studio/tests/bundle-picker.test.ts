import { describe, expect, it } from "vitest";
import {
  BUNDLE_PRODUCT_FILTER_QUERY,
  isBundlePickerProduct,
} from "../app/components/bundle-picker.shared";

describe("bundle picker filtering", () => {
  it("uses Shopify search syntax to exclude product bundles", () => {
    expect(BUNDLE_PRODUCT_FILTER_QUERY).toBe("-bundles:true");
  });

  it("recognizes bundle flags in picker results and preselected products", () => {
    expect(isBundlePickerProduct({ hasVariantsThatRequiresComponents: true })).toBe(true);
    expect(isBundlePickerProduct({ variants: [{ requiresComponents: true }] })).toBe(true);
    expect(isBundlePickerProduct({ variants: [{ requiresComponents: false }] })).toBe(false);
    expect(isBundlePickerProduct({})).toBe(false);
  });
});
