import { describe, expect, it } from "vitest";
import {
  computeBundleCounts,
  normalizeComponents,
  validateBundleInput,
  LIMITS,
} from "../app/services/bundle-validation.server";
import {
  BundleComponentInput,
  BundleValidationError,
  BundleValidationIssue,
  ComponentProductData,
} from "../app/services/bundle-domain.server";

/**
 * Fixture products mirroring barcode-studio-dev:
 * - LIQUID: single-variant product (implicit "Title: Default Title" option)
 * - COMPLETE: product with a "Color" option of 5 values
 * - HYDROGEN: single-variant product
 */
const LIQUID: ComponentProductData = {
  id: "gid://shopify/Product/liquid",
  title: "The Collection Snowboard: Liquid",
  options: [
    {
      id: "gid://shopify/ProductOption/liquid-title",
      name: "Title",
      optionValues: [{ name: "Default Title" }],
    },
  ],
};

const COMPLETE: ComponentProductData = {
  id: "gid://shopify/Product/complete",
  title: "The Complete Snowboard",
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

const HYDROGEN: ComponentProductData = {
  id: "gid://shopify/Product/hydrogen",
  title: "The Collection Snowboard: Hydrogen",
  options: [
    {
      id: "gid://shopify/ProductOption/hydrogen-title",
      name: "Title",
      optionValues: [{ name: "Default Title" }],
    },
  ],
};

const PRODUCTS = new Map<string, ComponentProductData>([
  [LIQUID.id, LIQUID],
  [COMPLETE.id, COMPLETE],
  [HYDROGEN.id, HYDROGEN],
]);

function validate(title: string, components: BundleComponentInput[]) {
  return validateBundleInput({ title, components, productsById: PRODUCTS });
}

function issuesOf(fn: () => unknown): BundleValidationIssue[] {
  try {
    fn();
    throw new Error("expected BundleValidationError");
  } catch (error) {
    if (!(error instanceof BundleValidationError)) throw error;
    return error.issues;
  }
}

describe("validateBundleInput: minimum bundle size", () => {
  it("requires at least two quantity-option values and never accepts a fixed quantity alongside them", () => {
    const tooShort = issuesOf(() => validate("B", [
      { productId: LIQUID.id, quantityOption: { values: [{ quantity: 2 }] } },
    ]));
    expect(tooShort.some((issue) => /at least 2 quantities/.test(issue.message))).toBe(true);

    const conflicting = issuesOf(() => validate("B", [
      { productId: LIQUID.id, quantity: 2, quantityOption: { values: [{ quantity: 1 }, { quantity: 2 }] } },
    ]));
    expect(conflicting.some((issue) => /both a fixed quantity/.test(issue.message))).toBe(true);
  });

  it("counts quantity options as one option and multiplies their values", () => {
    const { counts } = validate("B", [
      { productId: LIQUID.id, quantityOption: { values: [{ quantity: 1 }, { quantity: 2 }] } },
      { productId: HYDROGEN.id },
    ]);
    expect(counts).toEqual({ products: 2, options: 1, variants: 2 });
  });

  it("rejects a single component with quantity 1", () => {
    const issues = issuesOf(() =>
      validate("B", [{ productId: LIQUID.id, quantity: 1 }]),
    );
    expect(issues.some((issue) => /at least 2 items/.test(issue.message))).toBe(
      true,
    );
  });

  it("accepts a multipack: single component with quantity 2", () => {
    const { counts } = validate("B", [{ productId: LIQUID.id, quantity: 2 }]);
    expect(counts).toEqual({ products: 1, options: 0, variants: 1 });
  });

  it("accepts two components of quantity 1 each", () => {
    const { counts } = validate("B", [
      { productId: LIQUID.id },
      { productId: HYDROGEN.id },
    ]);
    expect(counts.products).toBe(2);
  });

  it("accepts the same product twice with quantity 1 each (duplicates merge into a multipack)", () => {
    const { components, counts } = validate("B", [
      { productId: LIQUID.id },
      { productId: LIQUID.id },
    ]);
    // Merged into a single component of quantity 2 (Twin Pack structure).
    expect(components).toHaveLength(1);
    expect(components[0]!.quantity).toBe(2);
    expect(counts.products).toBe(1);
  });
});

describe("validateBundleInput: title and quantity", () => {
  it("rejects an empty title", () => {
    const issues = issuesOf(() =>
      validate("  ", [{ productId: LIQUID.id, quantity: 2 }]),
    );
    expect(issues.some((issue) => issue.field === "title")).toBe(true);
  });

  it("rejects a missing product", () => {
    const issues = issuesOf(() =>
      validate("B", [
        { productId: LIQUID.id, quantity: 2 },
        { productId: "gid://shopify/Product/nope" },
      ]),
    );
    expect(
      issues.some((issue) => /Product not found/.test(issue.message)),
    ).toBe(true);
  });

  it("rejects quantity 0, negative, fractional and above 2000", () => {
    for (const quantity of [0, -1, 1.5, LIMITS.maxQuantity + 1]) {
      const issues = issuesOf(() =>
        validate("B", [
          { productId: LIQUID.id, quantity: 2 },
          { productId: HYDROGEN.id, quantity },
        ]),
      );
      expect(
        issues.some((issue) => issue.field.endsWith(".quantity")),
      ).toBe(true);
    }
  });

  it("accepts quantity 2000 (the documented platform maximum)", () => {
    expect(() =>
      validate("B", [{ productId: LIQUID.id, quantity: LIMITS.maxQuantity }]),
    ).not.toThrow();
  });

  it("rejects merged duplicate quantities exceeding 2000", () => {
    const issues = issuesOf(() =>
      validate("B", [
        { productId: LIQUID.id, quantity: 1500 },
        { productId: LIQUID.id, quantity: 1500 },
      ]),
    );
    expect(
      issues.some((issue) => /greater than 2000/.test(issue.message)),
    ).toBe(true);
  });
});

describe("validateBundleInput: option mapping", () => {
  it("fills optionSelections for every option of every component", () => {
    const { components } = validate("B", [
      { productId: LIQUID.id },
      { productId: COMPLETE.id },
    ]);
    const liquid = components.find((c) => c.productId === LIQUID.id)!;
    const complete = components.find((c) => c.productId === COMPLETE.id)!;
    expect(liquid.optionSelections).toEqual([
      {
        componentOptionId: "gid://shopify/ProductOption/liquid-title",
        name: "Title", // implicit Title keeps its own name
        values: ["Default Title"],
      },
    ]);
    expect(complete.optionSelections).toEqual([
      {
        componentOptionId: "gid://shopify/ProductOption/complete-color",
        name: "The Complete Snowboard (Color)", // first-party naming convention
        values: ["Ice", "Dawn", "Powder", "Electric", "Sunset"],
      },
    ]);
  });

  it("accepts a subset of values for a real option", () => {
    const { components, counts } = validate("B", [
      { productId: LIQUID.id },
      {
        productId: COMPLETE.id,
        optionSelections: [
          {
            componentOptionId: "gid://shopify/ProductOption/complete-color",
            values: ["Ice", "Dawn"],
          },
        ],
      },
    ]);
    expect(components[1]!.optionSelections[0]!.values).toEqual(["Ice", "Dawn"]);
    expect(counts).toEqual({ products: 2, options: 1, variants: 2 });
  });

  it("rejects values that don't exist on the option", () => {
    const issues = issuesOf(() =>
      validate("B", [
        { productId: LIQUID.id },
        {
          productId: COMPLETE.id,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: ["Ice", "NotAColor"],
            },
          ],
        },
      ]),
    );
    expect(
      issues.some((issue) => /NotAColor/.test(issue.message)),
    ).toBe(true);
  });

  it("rejects an empty explicit value list for an option", () => {
    const issues = issuesOf(() =>
      validate("B", [
        { productId: LIQUID.id },
        {
          productId: COMPLETE.id,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: [],
            },
          ],
        },
      ]),
    );
    expect(
      issues.some((issue) => /at least one value/.test(issue.message)),
    ).toBe(true);
  });

  it("rejects an explicit selection for an option the product doesn't have", () => {
    const issues = issuesOf(() =>
      validate("B", [
        { productId: LIQUID.id, quantity: 2 },
        {
          productId: HYDROGEN.id,
          optionSelections: [
            { componentOptionId: "gid://shopify/ProductOption/does-not-exist" },
          ],
        },
      ]),
    );
    expect(
      issues.some((issue) => /Unknown option/.test(issue.message)),
    ).toBe(true);
  });
});

describe("validateBundleInput: platform counters", () => {
  it("combines matching component option names once when enabled", () => {
    const second: ComponentProductData = {
      ...COMPLETE,
      id: "gid://shopify/Product/complete-2",
      title: "Another Snowboard",
      options: [{
        ...COMPLETE.options[0]!,
        id: "gid://shopify/ProductOption/complete-color-2",
      }],
    };
    const products = new Map(PRODUCTS).set(second.id, second);
    const { components, consolidatedOptions, counts } = validateBundleInput({
      title: "Combined",
      productsById: products,
      combineOptions: true,
      components: [
        { productId: COMPLETE.id, optionSelections: [{ componentOptionId: COMPLETE.options[0]!.id, values: ["Ice", "Dawn"] }] },
        { productId: second.id, optionSelections: [{ componentOptionId: second.options[0]!.id, values: ["Ice", "Dawn"] }] },
      ],
    });
    expect(consolidatedOptions).toHaveLength(1);
    expect(components[0]!.optionSelections[0]!.name).toBe("Color");
    expect(counts).toEqual({ products: 2, options: 1, variants: 2 });
  });

  it("counts no parent options for all-implicit-title components", () => {
    const { counts } = validate("B", [
      { productId: LIQUID.id },
      { productId: HYDROGEN.id },
      { productId: COMPLETE.id, optionSelections: [
        {
          componentOptionId: "gid://shopify/ProductOption/complete-color",
          values: ["Ice"],
        },
      ] },
    ]);
    // A mapping with a single selected value creates no parent option.
    expect(counts).toEqual({ products: 3, options: 0, variants: 1 });
  });

  it("counts options and variants for multi-value mappings", () => {
    const { counts } = validate("B", [
      { productId: LIQUID.id },
      { productId: COMPLETE.id },
    ]);
    expect(counts).toEqual({ products: 2, options: 1, variants: 5 });
  });

  it("rejects more than 3 options", () => {
    const product = (id: string, optionName: string, values: string[]) =>
      ({
        id,
        title: `Product ${id}`,
        options: [
          {
            id: `${id}-opt`,
            name: optionName,
            optionValues: values.map((name) => ({ name })),
          },
        ],
      }) as ComponentProductData;
    const local = new Map<string, ComponentProductData>();
    const components: BundleComponentInput[] = [];
    for (const [i, name] of ["A", "B", "C", "D"].entries()) {
      const p = product(`gid://shopify/Product/p${i}`, name, ["x", "y"]);
      local.set(p.id, p);
      components.push({ productId: p.id });
    }
    const issues = issuesOf(() =>
      validateBundleInput({
        title: "B",
        components,
        productsById: local,
      }),
    );
    expect(
      issues.some((issue) => /at most 3 options/.test(issue.message)),
    ).toBe(true);
  });

  it("rejects more than 2048 variants", () => {
    const local = new Map<string, ComponentProductData>();
    const components: BundleComponentInput[] = [];
    // 3 options of 16 x 16 x 9 = 2304 variants.
    for (const [i, count] of [16, 16, 9].entries()) {
      const id = `gid://shopify/Product/p${i}`;
      const values = Array.from(
        { length: count },
        (_, v) => `v${v}`,
      );
      local.set(id, {
        id,
        title: `Product ${i}`,
        options: [
          {
            id: `${id}-opt`,
            name: `Option${i}`,
            optionValues: values.map((name) => ({ name })),
          },
        ],
      });
      components.push({ productId: id });
    }
    const issues = issuesOf(() =>
      validateBundleInput({ title: "B", components, productsById: local }),
    );
    expect(
      issues.some((issue) => /at most 2048 variants/.test(issue.message)),
    ).toBe(true);
  });

  it("accepts exactly 2048 variants", () => {
    const local = new Map<string, ComponentProductData>();
    const components: BundleComponentInput[] = [];
    for (const [i, count] of [16, 16, 8].entries()) {
      const id = `gid://shopify/Product/p${i}`;
      const values = Array.from({ length: count }, (_, v) => `v${v}`);
      local.set(id, {
        id,
        title: `Product ${i}`,
        options: [
          {
            id: `${id}-opt`,
            name: `Option${i}`,
            optionValues: values.map((name) => ({ name })),
          },
        ],
      });
      components.push({ productId: id });
    }
    const { counts } = validateBundleInput({
      title: "B",
      components,
      productsById: local,
    });
    expect(counts.variants).toBe(2048);
  });

  it("rejects more than 30 components", () => {
    const local = new Map<string, ComponentProductData>(PRODUCTS);
    const components: BundleComponentInput[] = [];
    for (let i = 0; i < 31; i++) {
      const id = `gid://shopify/Product/x${i}`;
      local.set(id, { ...LIQUID, id });
      components.push({ productId: id });
    }
    const issues = issuesOf(() =>
      validateBundleInput({ title: "B", components, productsById: local }),
    );
    expect(
      issues.some((issue) => /at most 30 bundled products/.test(issue.message)),
    ).toBe(true);
  });
});

describe("normalizeComponents: duplicate handling", () => {
  it("merges same-product entries with identical selections and sums quantity", () => {
    const { components } = normalizeComponents(
      [
        {
          productId: COMPLETE.id,
          quantity: 2,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: ["Ice", "Dawn"],
            },
          ],
        },
        {
          productId: COMPLETE.id,
          quantity: 3,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: ["Ice", "Dawn"],
            },
          ],
        },
      ],
      PRODUCTS,
    );
    expect(components).toHaveLength(1);
    expect(components[0]!.quantity).toBe(5);
    expect(components[0]!.optionSelections[0]!.values).toEqual(["Ice", "Dawn"]);
  });

  it("keeps same-product entries with different selections as separate components", () => {
    const { components } = normalizeComponents(
      [
        {
          productId: COMPLETE.id,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: ["Ice"],
            },
          ],
        },
        {
          productId: COMPLETE.id,
          optionSelections: [
            {
              componentOptionId: "gid://shopify/ProductOption/complete-color",
              values: ["Dawn"],
            },
          ],
        },
      ],
      PRODUCTS,
    );
    expect(components).toHaveLength(2);
  });

  it("auto-suffixes colliding parent option names across components", () => {
    const product: ComponentProductData = {
      id: "gid://shopify/Product/same-title",
      title: "Same Title",
      options: [
        {
          id: "gid://shopify/ProductOption/same-color",
          name: "Color",
          optionValues: [{ name: "Red" }, { name: "Blue" }],
        },
      ],
    };
    const other: ComponentProductData = {
      ...product,
      id: "gid://shopify/Product/other-product",
      options: [
        {
          id: "gid://shopify/ProductOption/other-color",
          name: "Color",
          optionValues: [{ name: "Red" }, { name: "Blue" }],
        },
      ],
    };
    const local = new Map([[product.id, product], [other.id, other]]);
    const { components } = normalizeComponents(
      [
        {
          productId: product.id,
          optionSelections: [
            { componentOptionId: product.options[0]!.id, values: ["Red", "Blue"] },
          ],
        },
        {
          productId: other.id,
          optionSelections: [
            { componentOptionId: other.options[0]!.id, values: ["Red", "Blue"] },
          ],
        },
      ],
      local,
    );
    expect(components[0]!.optionSelections[0]!.name).toBe("Same Title (Color)");
    expect(components[1]!.optionSelections[0]!.name).toBe(
      "Same Title (2) (Color)",
    );
  });
});

describe("computeBundleCounts", () => {
  it("computes variants as the product of selected value counts", () => {
    const { components } = normalizeComponents(
      [{ productId: COMPLETE.id }],
      PRODUCTS,
    );
    expect(computeBundleCounts(components, PRODUCTS)).toEqual({
      products: 1,
      options: 1,
      variants: 5,
    });
  });
});
