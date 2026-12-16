import { describe, expect, it } from "vitest";
import {
  normalizeProductId,
  quantityOptionText,
  resolveVariantComponents,
  summarizeBundleComponents,
} from "../extensions/bundle-studio-bundled-products/src/bundle-summary";

describe("Phase 4 bundled product summaries", () => {
  it("shows a fixed quantity and the selected component option values", () => {
    const [component] = summarizeBundleComponents([{
      id: "row-1",
      quantity: 2,
      quantityOption: null,
      componentProduct: { id: "product-1", title: "Snowboard" },
      componentVariantsCount: { count: 4 },
      optionSelections: [{
        componentOption: { name: "Color" },
        parentOption: { name: "Board color" },
        values: [
          { value: "Blue", selectionStatus: "SELECTED" },
          { value: "Red", selectionStatus: "NOT_SELECTED" },
        ],
      }],
    }]);
    expect(component).toMatchObject({
      title: "Snowboard",
      quantityText: "Quantity: 2",
      variantText: "4 variants",
      optionTexts: ["Board color: Blue"],
    });
  });

  it("describes quantity options by their displayed values", () => {
    expect(quantityOptionText({
      name: "Size",
      values: [{ name: "One", quantity: 1 }, { name: "Two", quantity: 2 }],
    })).toBe("Quantity option: One, Two");
  });

  it("keeps duplicate product rows with variant specific quantities and values", () => {
    const rows = ["Ice", "Dawn"].map((color, index) => ({
      quantity: index + 1,
      productVariant: {
        id: "gid://shopify/ProductVariant/42",
        title: color,
        selectedOptions: [{ name: "Color", value: color }],
        product: { title: "Complete Snowboard" },
      },
    }));
    expect(resolveVariantComponents(rows)).toMatchObject([
      { title: "Complete Snowboard", variantTitle: "Ice", quantity: 1, optionText: "Color: Ice" },
      { title: "Complete Snowboard", variantTitle: "Dawn", quantity: 2, optionText: "Color: Dawn" },
    ]);
    expect(resolveVariantComponents(rows)[0].key).not.toBe(resolveVariantComponents(rows)[1].key);
  });

  it("normalizes numeric product IDs and Shopify product GIDs", () => {
    expect(normalizeProductId("15592098955492")).toEqual({
      numericId: "15592098955492",
      gid: "gid://shopify/Product/15592098955492",
    });
    expect(normalizeProductId("gid%3A%2F%2Fshopify%2FProduct%2F42")).toEqual({
      numericId: "42",
      gid: "gid://shopify/Product/42",
    });
    expect(normalizeProductId("not-a-product")).toBeNull();
  });
});
