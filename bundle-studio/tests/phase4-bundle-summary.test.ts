import { describe, expect, it } from "vitest";
import { Kind, parse } from "graphql";
import {
  bundleProductConfigurationQuery,
  isImplicitDefaultTitleOption,
  normalizeProductId,
  quantityOptionText,
  resolveVariantComponents,
  summarizeBundleComponents,
} from "../extensions/bundle-studio-bundled-products/src/bundle-summary";

describe("Phase 4 bundled product summaries", () => {
  it("hides the implicit Title: Default Title option", () => {
    expect(isImplicitDefaultTitleOption("Title", ["Default Title"])).toBe(true);
  });

  it("keeps real options", () => {
    expect(isImplicitDefaultTitleOption("Color", ["Ice"])).toBe(false);
  });

  it("keeps real options alongside the implicit Title option", () => {
    const [component] = summarizeBundleComponents([{
      quantity: 1,
      quantityOption: null,
      componentProduct: { id: "product-2", title: "Snowboard" },
      componentVariantsCount: { count: 1 },
      optionSelections: [
        {
          componentOption: { name: "Title" },
          parentOption: null,
          values: [{ value: "Default Title", selectionStatus: "SELECTED" }],
        },
        {
          componentOption: { name: "Color" },
          parentOption: null,
          values: [{ value: "Ice", selectionStatus: "SELECTED" }],
        },
      ],
    }]);
    expect(component.optionTexts).toEqual(["Color: Ice"]);
  });

  it("keeps a real option named Title when its value is not Default Title", () => {
    const [component] = summarizeBundleComponents([{
      quantity: 1,
      quantityOption: null,
      componentProduct: { id: "product-3", title: "Snowboard" },
      componentVariantsCount: { count: 2 },
      optionSelections: [{
        componentOption: { name: "Title" },
        parentOption: null,
        values: [{ value: "Limited Edition", selectionStatus: "SELECTED" }],
      }],
    }]);
    expect(component.optionTexts).toEqual(["Title: Limited Edition"]);
  });

  it("hides the implicit Title option in resolved variant summaries", () => {
    const [component] = resolveVariantComponents([{
      quantity: 1,
      productVariant: {
        id: "gid://shopify/ProductVariant/43",
        title: "Default Title",
        selectedOptions: [{ name: "Title", value: "Default Title" }],
        product: { title: "Snowboard" },
      },
    }]);
    expect(component.optionText).toBeNull();
  });

  it("shows a fixed quantity and the selected component option values", () => {
    const [component] = summarizeBundleComponents([{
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
    expect(component.key).toBe("product-1:0");
  });

  it("does not request an id field from ProductBundleComponent", () => {
    const document = parse(bundleProductConfigurationQuery);
    const operation = document.definitions.find((definition) => definition.kind === Kind.OPERATION_DEFINITION);
    if (!operation || operation.kind !== Kind.OPERATION_DEFINITION) throw new Error("Product query is missing");
    const field = (selectionSet: typeof operation.selectionSet, name: string) => selectionSet.selections
      .find((selection) => selection.kind === Kind.FIELD && selection.name.value === name);
    const product = field(operation.selectionSet, "product");
    if (!product || product.kind !== Kind.FIELD) throw new Error("Product selection is missing");
    const components = field(product.selectionSet!, "bundleComponents");
    if (!components || components.kind !== Kind.FIELD) throw new Error("Bundle component selection is missing");
    const nodes = field(components.selectionSet!, "nodes");
    if (!nodes || nodes.kind !== Kind.FIELD) throw new Error("Bundle component nodes selection is missing");
    const componentFields = nodes.selectionSet!.selections
      .filter((selection) => selection.kind === Kind.FIELD)
      .map((selection) => selection.name.value);
    expect(componentFields).not.toContain("id");
    expect(componentFields).toContain("componentProduct");
    expect(componentFields).toContain("quantity");
    expect(componentFields).toContain("optionSelections");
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
