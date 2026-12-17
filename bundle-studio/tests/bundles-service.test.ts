import { describe, expect, it } from "vitest";
import {
  createBundle,
  chooseBundleImageUrl,
  deleteBundle,
  getBundle,
  listBundles,
  pollBundleOperation,
  updateBundle,
} from "../app/services/bundles.server";
import {
  AdminGraphQLClientLike,
  BundleOperationError,
  BundleOperationTimeoutError,
  BundleUserError,
  BundleValidationError,
  BundleGraphQLError,
} from "../app/services/bundle-domain.server";

/** Fixture products mirroring barcode-studio-dev. */
const LIQUID = {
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

const COMPLETE = {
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

interface RecordedCall {
  query: string;
  variables?: Record<string, unknown>;
}

/**
 * Mock admin client: pops pre-scripted response bodies in order (or computes
 * them from the query), and records every call for assertions.
 */
function mockAdmin(
  bodies:
    | Record<string, unknown>[]
    | ((call: RecordedCall) => Record<string, unknown>),
) {
  const calls: RecordedCall[] = [];
  const queue = Array.isArray(bodies) ? [...bodies] : null;
  const compute = Array.isArray(bodies) ? null : bodies;

  const admin: AdminGraphQLClientLike = {
    graphql: async (query, options) => {
      calls.push({ query, variables: options?.variables });
      const body = compute
        ? compute({ query, variables: options?.variables })
        : queue!.shift();
      if (body === undefined) {
        throw new Error(`unexpected extra GraphQL call #${calls.length}`);
      }
      // Real Admin API responses are `{ data: ... }` (or `{ errors: ... }`);
      // test bodies are written as the data payload.
      const responseBody =
        "data" in body || "errors" in body
          ? body
          : { data: body };
      return { json: async () => responseBody };
    },
  };
  return { admin, calls };
}

const POLL_COMPLETE_BODY = {
  productOperation: {
    id: "gid://shopify/ProductBundleOperation/op1",
    status: "COMPLETE",
    product: {
      id: "gid://shopify/Product/bundle1",
      title: "Test Bundle",
      status: "DRAFT",
    },
    userErrors: [],
  },
};

describe("pollBundleOperation", () => {
  it("returns the product once the operation completes", async () => {
    const { admin, calls } = mockAdmin([
      {
        productOperation: {
          id: "op",
          status: "CREATED",
          product: null,
          userErrors: [],
        },
      },
      POLL_COMPLETE_BODY,
    ]);
    const result = await pollBundleOperation(
      admin,
      "gid://shopify/ProductBundleOperation/op1",
      { intervalMs: 1, timeoutMs: 1000 },
    );
    expect(result.product).toEqual({
      id: "gid://shopify/Product/bundle1",
      title: "Test Bundle",
      status: "DRAFT",
    });
    expect(calls).toHaveLength(2);
  });

  it("surfaces background userErrors from the completed operation verbatim", async () => {
    const { admin } = mockAdmin([
      {
        productOperation: {
          id: "op",
          status: "COMPLETE",
          product: null,
          userErrors: [{ field: null, message: "#<ActiveModel::Errors>", code: "GENERIC_ERROR" }],
        },
      },
    ]);
    await expect(
      pollBundleOperation(admin, "gid://shopify/ProductBundleOperation/op1", {
        intervalMs: 1,
      }),
    ).rejects.toMatchObject({
      name: "BundleUserError",
      userErrors: [
        {
          field: null,
          message: "#<ActiveModel::Errors>",
          code: "GENERIC_ERROR",
        },
      ],
    });
  });

  it("throws when the operation does not exist", async () => {
    const { admin } = mockAdmin([{ productOperation: null }]);
    await expect(
      pollBundleOperation(admin, "gid://shopify/ProductBundleOperation/op1"),
    ).rejects.toBeInstanceOf(BundleOperationError);
  });

  it("throws when the operation completes without a product", async () => {
    const { admin } = mockAdmin([
      {
        productOperation: {
          id: "op",
          status: "COMPLETE",
          product: null,
          userErrors: [],
        },
      },
    ]);
    await expect(
      pollBundleOperation(admin, "gid://shopify/ProductBundleOperation/op1"),
    ).rejects.toBeInstanceOf(BundleOperationError);
  });

  it("times out when the operation never completes", async () => {
    const { admin } = mockAdmin(() => ({
      productOperation: {
        id: "op",
        status: "CREATED",
        product: null,
        userErrors: [],
      },
    }));
    await expect(
      pollBundleOperation(admin, "gid://shopify/ProductBundleOperation/op1", {
        intervalMs: 1,
        timeoutMs: 10,
      }),
    ).rejects.toBeInstanceOf(BundleOperationTimeoutError);
  });
});

describe("createBundle", () => {
  const fetchBody = { nodes: [LIQUID, COMPLETE] };

  it("normalizes components, creates, polls, and returns the product with counts", async () => {
    const { admin, calls } = mockAdmin([
      fetchBody,
      {
        productBundleCreate: {
          productBundleOperation: {
            id: "gid://shopify/ProductBundleOperation/op1",
            status: "CREATED",
          },
          userErrors: [],
        },
      },
      POLL_COMPLETE_BODY,
    ]);

    const result = await createBundle(admin, {
      title: "Test Bundle",
      components: [
        { productId: LIQUID.id, quantity: 2 },
        { productId: COMPLETE.id },
      ],
      poll: { intervalMs: 1 },
    });

    expect(result.product.id).toBe("gid://shopify/Product/bundle1");
    // 2x Liquid is a multipack; Complete Snowboard contributes 5 variants.
    expect(result.counts).toEqual({ products: 2, options: 1, variants: 5 });

    // The mutation input maps EVERY option of every component (Phase 0
    // discovery) with the first-party naming convention.
    const createCall = calls[1]!;
    expect(createCall.variables).toEqual({
      input: {
        title: "Test Bundle",
        components: [
          {
            productId: LIQUID.id,
            quantity: 2,
            optionSelections: [
              {
                componentOptionId: LIQUID.options[0]!.id,
                name: "Title",
                values: ["Default Title"],
              },
            ],
          },
          {
            productId: COMPLETE.id,
            quantity: 1,
            optionSelections: [
              {
                componentOptionId: COMPLETE.options[0]!.id,
                name: "The Complete Snowboard (Color)",
                values: ["Ice", "Dawn", "Powder", "Electric", "Sunset"],
              },
            ],
          },
        ],
      },
    });
  });

  it("rejects invalid input after fetching products, before any mutation", async () => {
    const { admin, calls } = mockAdmin([fetchBody]);
    await expect(
      createBundle(admin, {
        title: "Test Bundle",
        components: [{ productId: LIQUID.id, quantity: 1 }], // 1 unit only
      }),
    ).rejects.toBeInstanceOf(BundleValidationError);
    expect(calls).toHaveLength(1); // the product fetch, no mutation
  });

  it("surfaces synchronous userErrors verbatim and does not poll", async () => {
    const { admin, calls } = mockAdmin([
      fetchBody,
      {
        productBundleCreate: {
          productBundleOperation: null,
          userErrors: [
            {
              field: ["input", "components"],
              message:
                "Quantity cannot be greater than 2000. The following products have a quantity that exceeds the maximum: [123].",
            },
          ],
        },
      },
    ]);
    await expect(
      createBundle(admin, {
        title: "Test Bundle",
        components: [
          { productId: LIQUID.id, quantity: 2 },
          { productId: COMPLETE.id },
        ],
      }),
    ).rejects.toMatchObject({
      name: "BundleUserError",
      userErrors: [
        {
          field: ["input", "components"],
          message:
            "Quantity cannot be greater than 2000. The following products have a quantity that exceeds the maximum: [123].",
        },
      ],
    });
    expect(calls).toHaveLength(2); // fetch + mutation, no poll
  });

  it("surfaces background operation failures verbatim", async () => {
    const { admin } = mockAdmin([
      fetchBody,
      {
        productBundleCreate: {
          productBundleOperation: { id: "op", status: "CREATED" },
          userErrors: [],
        },
      },
      {
        productOperation: {
          id: "op",
          status: "COMPLETE",
          product: null,
          userErrors: [
            { field: null, message: "#<ActiveModel::Errors>", code: "GENERIC_ERROR" },
          ],
        },
      },
    ]);
    await expect(
      createBundle(admin, {
        title: "Test Bundle",
        components: [
          { productId: LIQUID.id, quantity: 2 },
          { productId: COMPLETE.id },
        ],
        poll: { intervalMs: 1 },
      }),
    ).rejects.toBeInstanceOf(BundleUserError);
  });

  it("throws on GraphQL transport errors", async () => {
    const { admin } = mockAdmin([
      { errors: [{ message: "Field 'x' doesn't exist" }] },
    ]);
    await expect(
      createBundle(admin, {
        title: "Test Bundle",
        components: [{ productId: LIQUID.id, quantity: 2 }],
      }),
    ).rejects.toBeInstanceOf(BundleGraphQLError);
  });
});

describe("updateBundle", () => {
  const fetchBody = { nodes: [LIQUID, COMPLETE] };

  it("sends the full replacement component list", async () => {
    const { admin, calls } = mockAdmin([
      fetchBody,
      {
        productBundleUpdate: {
          productBundleOperation: { id: "op", status: "CREATED" },
          userErrors: [],
        },
      },
      POLL_COMPLETE_BODY,
    ]);

    const result = await updateBundle(admin, {
      productId: "gid://shopify/Product/bundle1",
      title: "Renamed Bundle",
      components: [{ productId: LIQUID.id, quantity: 2 }],
      poll: { intervalMs: 1 },
    });

    expect(result.product.id).toBe("gid://shopify/Product/bundle1");
    const updateCall = calls[1]!;
    expect(updateCall.variables).toEqual({
      input: {
        productId: "gid://shopify/Product/bundle1",
        title: "Renamed Bundle",
        components: [
          {
            productId: LIQUID.id,
            quantity: 2,
            optionSelections: [
              {
                componentOptionId: LIQUID.options[0]!.id,
                name: "Title",
                values: ["Default Title"],
              },
            ],
          },
        ],
      },
    });
  });

  it("supports title-only updates without touching components", async () => {
    const { admin, calls } = mockAdmin([
      {
        productBundleUpdate: {
          productBundleOperation: { id: "op", status: "CREATED" },
          userErrors: [],
        },
      },
      POLL_COMPLETE_BODY,
    ]);

    await updateBundle(admin, {
      productId: "gid://shopify/Product/bundle1",
      title: "Renamed Bundle",
      poll: { intervalMs: 1 },
    });

    expect(calls).toHaveLength(2); // no product fetch needed
    expect(calls[0]!.variables).toEqual({
      input: {
        productId: "gid://shopify/Product/bundle1",
        title: "Renamed Bundle",
      },
    });
  });

  it("rejects updates with neither a title nor components", async () => {
    const { admin, calls } = mockAdmin([]);
    await expect(
      updateBundle(admin, { productId: "gid://shopify/Product/bundle1" }),
    ).rejects.toBeInstanceOf(BundleOperationError);
    expect(calls).toHaveLength(0);
  });

  it("surfaces 'Product does not exist' for deleted bundles", async () => {
    const { admin } = mockAdmin([
      {
        productBundleUpdate: {
          productBundleOperation: null,
          userErrors: [{ field: null, message: "Product does not exist" }],
        },
      },
    ]);
    await expect(
      updateBundle(admin, {
        productId: "gid://shopify/Product/gone",
        title: "Renamed",
      }),
    ).rejects.toMatchObject({
      name: "BundleUserError",
      userErrors: [{ field: null, message: "Product does not exist" }],
    });
  });
});

describe("deleteBundle", () => {
  it("returns the deleted product ID", async () => {
    const { admin } = mockAdmin([
      {
        productDelete: {
          deletedProductId: "gid://shopify/Product/bundle1",
          userErrors: [],
        },
      },
    ]);
    const result = await deleteBundle(admin, "gid://shopify/Product/bundle1");
    expect(result).toEqual({ deletedProductId: "gid://shopify/Product/bundle1" });
  });

  it("surfaces delete userErrors verbatim", async () => {
    const { admin } = mockAdmin([
      {
        productDelete: {
          deletedProductId: null,
          userErrors: [{ field: ["input", "id"], message: "Product does not exist" }],
        },
      },
    ]);
    await expect(
      deleteBundle(admin, "gid://shopify/Product/gone"),
    ).rejects.toBeInstanceOf(BundleUserError);
  });
});

describe("getBundle", () => {
  const bundleBody = {
    product: {
      id: "gid://shopify/Product/bundle1",
      title: "Test Bundle",
      handle: "test-bundle",
      status: "DRAFT",
      variantsCount: { count: 2 },
      variants: { edges: [{ node: { id: "gid://shopify/ProductVariant/v1", price: "1399.90", inventoryQuantity: 9 } }] },
      totalInventory: 9,
      featuredMedia: { preview: { image: { url: "https://cdn.example/img.png" } } },
      bundleComponents: {
        edges: [
          {
            node: {
              quantity: 2,
              componentVariants: { nodes: [], pageInfo: { hasNextPage: false } },
              componentProduct: {
                id: COMPLETE.id,
                title: COMPLETE.title,
                featuredMedia: null,
              },
              componentVariantsCount: { count: 5 },
              optionSelections: [
                {
                  componentOption: {
                    id: COMPLETE.options[0]!.id,
                    name: "Color",
                  },
                  parentOption: {
                    id: "gid://shopify/ProductOption/parent-color",
                    name: "The Complete Snowboard (Color)",
                  },
                  values: [
                    { value: "Ice", selectionStatus: "SELECTED" },
                    { value: "Dawn", selectionStatus: "SELECTED" },
                    { value: "Powder", selectionStatus: "DESELECTED" },
                    { value: "Electric", selectionStatus: "DESELECTED" },
                    { value: "Sunset", selectionStatus: "DESELECTED" },
                  ],
                },
              ],
              quantityOption: null,
            },
          },
        ],
      },
    },
  };

  it("returns the bundle with only the selected values highlighted", async () => {
    const { admin } = mockAdmin([bundleBody]);
    const bundle = await getBundle(admin, "gid://shopify/Product/bundle1");
    expect(bundle).toMatchObject({
      id: "gid://shopify/Product/bundle1",
      title: "Test Bundle",
      status: "DRAFT",
      variantsCount: 2,
      price: "1399.90",
      imageUrl: "https://cdn.example/img.png",
    });
    expect(bundle!.components[0]!.quantity).toBe(2);
    expect(bundle!.components[0]!.optionSelections[0]).toMatchObject({
      componentOptionName: "Color",
      parentOptionName: "The Complete Snowboard (Color)",
      selectedValues: ["Ice", "Dawn"],
    });
  });

  it("returns null for a missing product", async () => {
    const { admin } = mockAdmin([{ product: null }]);
    expect(
      await getBundle(admin, "gid://shopify/Product/gone"),
    ).toBeNull();
  });
});

describe("listBundles", () => {
  it("hydrates records and skips missing products", async () => {
    const { admin } = mockAdmin([
      {
        nodes: [
          {
            id: "gid://shopify/Product/bundle1",
            title: "Test Bundle",
            handle: "test-bundle",
            status: "ACTIVE",
            variantsCount: { count: 3 },
            priceRangeV2: { minVariantPrice: { amount: "1499.90" }, maxVariantPrice: { amount: "2499.90" } },
            variants: { edges: [{ node: { price: "1499.90" } }] },
            totalInventory: 12,
            featuredMedia: null,
            bundleComponents: {
              edges: [{ node: { componentProduct: { featuredMedia: { preview: { image: { url: "https://cdn.example/component.png" } } } } } }],
            },
          },
          null,
        ],
      },
    ]);
    const bundles = await listBundles(admin, [
      "gid://shopify/Product/bundle1",
      "gid://shopify/Product/gone",
    ]);
    expect(bundles).toHaveLength(1);
    expect(bundles[0]).toMatchObject({
      id: "gid://shopify/Product/bundle1",
      price: "1499.90",
      priceRange: { min: "1499.90", max: "2499.90" },
      imageUrl: "https://cdn.example/component.png",
    });
  });

  it("returns an empty list for no records", async () => {
    const { admin, calls } = mockAdmin([]);
    expect(await listBundles(admin, [])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("queries in chunks of at most 50 IDs", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `gid://shopify/Product/p${i}`);
    const { admin, calls } = mockAdmin([
      { nodes: [] },
      { nodes: [] },
      { nodes: [] },
    ]);
    await listBundles(admin, ids);
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect((call.variables!.ids as string[]).length).toBeLessThanOrEqual(50);
    }
  });
});

describe("chooseBundleImageUrl", () => {
  it("prefers the bundle image, then the first component image, then no image", () => {
    expect(chooseBundleImageUrl("bundle.png", "component.png")).toBe("bundle.png");
    expect(chooseBundleImageUrl(null, "component.png")).toBe("component.png");
    expect(chooseBundleImageUrl(null, null)).toBeNull();
  });
});
