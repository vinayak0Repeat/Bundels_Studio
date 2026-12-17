import { describe, expect, it } from "vitest";
import type { BundleDraftComponent } from "../app/services/bundle-form.shared";
import { buildBundleOptionsSummary } from "../app/utils/bundle-options-summary";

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

const HOODIE: BundleDraftComponent = {
  id: "gid://shopify/Product/hoodie",
  title: "Snowboard Hoodie",
  imageUrl: null,
  quantity: 1,
  options: [
    {
      id: "gid://shopify/ProductOption/hoodie-color",
      name: "Color",
      optionValues: [{ name: "Ice" }, { name: "Dawn" }],
    },
  ],
};

function withQuantityOption(
  component: BundleDraftComponent,
  values: { name: string; quantity: number }[],
  name = "Quantity",
): BundleDraftComponent {
  return { ...component, quantityOption: { name, values } };
}

describe("bundle options summary", () => {
  it("shows nothing without parent options", () => {
    expect(buildBundleOptionsSummary([LIQUID], false)).toEqual([]);
    expect(buildBundleOptionsSummary([], false)).toEqual([]);
  });

  it("lists a quantity option as one parent option with its value names", () => {
    const component = withQuantityOption(LIQUID, [
      { name: "1", quantity: 1 },
      { name: "2", quantity: 2 },
    ]);
    expect(buildBundleOptionsSummary([component], false)).toEqual([
      { name: "Quantity", values: ["1", "2"] },
    ]);
  });

  it("lists product options with two or more selected values", () => {
    expect(buildBundleOptionsSummary([COMPLETE], false)).toEqual([
      {
        name: "The Complete Snowboard (Color)",
        values: ["Ice", "Dawn", "Powder", "Electric", "Sunset"],
      },
    ]);
  });

  it("hides product options with a single selected value", () => {
    const singleValue: BundleDraftComponent = {
      ...COMPLETE,
      optionSelections: [
        {
          componentOptionId: COMPLETE.options[0]!.id,
          values: ["Ice"],
        },
      ],
    };
    expect(buildBundleOptionsSummary([singleValue], false)).toEqual([]);
  });

  it("keeps same-name options on separate products separate when combining is off", () => {
    const complete: BundleDraftComponent = {
      ...COMPLETE,
      optionSelections: [
        {
          componentOptionId: COMPLETE.options[0]!.id,
          values: ["Ice", "Dawn"],
        },
      ],
    };
    expect(buildBundleOptionsSummary([complete, HOODIE], false)).toEqual([
      { name: "The Complete Snowboard (Color)", values: ["Ice", "Dawn"] },
      { name: "Snowboard Hoodie (Color)", values: ["Ice", "Dawn"] },
    ]);
  });

  it("merges same-name options into one parent option when combining is on", () => {
    const complete: BundleDraftComponent = {
      ...COMPLETE,
      optionSelections: [
        {
          componentOptionId: COMPLETE.options[0]!.id,
          values: ["Ice", "Dawn"],
        },
      ],
    };
    expect(buildBundleOptionsSummary([complete, HOODIE], true)).toEqual([
      { name: "Color", values: ["Ice", "Dawn"] },
    ]);
  });

  it("disambiguates colliding quantity option names", () => {
    const first = withQuantityOption(LIQUID, [
      { name: "1", quantity: 1 },
      { name: "2", quantity: 2 },
    ]);
    const second = withQuantityOption(
      { ...LIQUID, id: "gid://shopify/Product/liquid-pro" },
      [
        { name: "Single", quantity: 1 },
        { name: "Pair", quantity: 2 },
      ],
    );
    expect(buildBundleOptionsSummary([first, second], false)).toEqual([
      { name: "Quantity", values: ["1", "2"] },
      { name: "Quantity 2", values: ["Single", "Pair"] },
    ]);
  });

  it("lists a quantity option and a product option together", () => {
    const component = withQuantityOption(COMPLETE, [
      { name: "1", quantity: 1 },
      { name: "2", quantity: 2 },
    ]);
    expect(buildBundleOptionsSummary([component, LIQUID], false)).toEqual([
      {
        name: "The Complete Snowboard (Color)",
        values: ["Ice", "Dawn", "Powder", "Electric", "Sunset"],
      },
      { name: "Quantity", values: ["1", "2"] },
    ]);
  });

  it("shows merged duplicate rows once", () => {
    expect(buildBundleOptionsSummary([COMPLETE, COMPLETE], false)).toEqual([
      {
        name: "The Complete Snowboard (Color)",
        values: ["Ice", "Dawn", "Powder", "Electric", "Sunset"],
      },
    ]);
  });
});
