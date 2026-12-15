import { describe, expect, it } from "vitest";
import {
  previewBundleDraft,
  toBundleComponentInputs,
  type BundleDraftComponent,
} from "../app/services/bundle-form.shared";

const LIQUID: BundleDraftComponent = {
  id: "gid://shopify/Product/liquid",
  title: "The Collection Snowboard: Liquid",
  imageUrl: null,
  quantity: 2,
  options: [
    {
      id: "gid://shopify/ProductOption/liquid-title",
      name: "Title",
      optionValues: [{ name: "Default Title" }],
    },
  ],
};

const COMPLETE: BundleDraftComponent = {
  id: "gid://shopify/Product/complete",
  title: "The Complete Snowboard",
  imageUrl: "https://cdn.example/complete.png",
  quantity: 1,
  options: [
    {
      id: "gid://shopify/ProductOption/complete-color",
      name: "Color",
      optionValues: [
        { name: "Ice" },
        { name: "Dawn" },
        { name: "Powder" },
        { name: "Electric" },
        { name: "Sunset" },
      ],
    },
  ],
};

describe("bundle editor form mapping", () => {
  it("shows zero variants before any product is selected", () => {
    expect(previewBundleDraft("", []).counts).toEqual({
      products: 0,
      options: 0,
      variants: 0,
    });
  });

  it("maps selected products and quantities into service inputs", () => {
    expect(toBundleComponentInputs([LIQUID])).toEqual([
      { productId: LIQUID.id, quantity: 2 },
    ]);
  });

  it("uses full default option values for live counts", () => {
    const preview = previewBundleDraft("Snowboard set", [LIQUID, COMPLETE]);
    expect(preview.counts).toEqual({ products: 2, options: 1, variants: 5 });
    expect(preview.issues).toEqual([]);
  });

  it("preserves existing option selections on edit", () => {
    const edited = {
      ...COMPLETE,
      optionSelections: [
        {
          componentOptionId: COMPLETE.options[0]!.id,
          name: "The Complete Snowboard (Color)",
          values: ["Ice", "Dawn"],
        },
      ],
    };
    expect(toBundleComponentInputs([edited])[0]!.optionSelections).toEqual(
      edited.optionSelections,
    );
    expect(previewBundleDraft("Bundle", [{ ...edited, quantity: 1 }, LIQUID]).counts)
      .toEqual({ products: 2, options: 1, variants: 2 });
  });

  it("shows the service validation for a one-unit bundle", () => {
    const preview = previewBundleDraft("Bundle", [{ ...LIQUID, quantity: 1 }]);
    expect(preview.issues.some((issue) => /at least 2 items/.test(issue.message)))
      .toBe(true);
  });
});
