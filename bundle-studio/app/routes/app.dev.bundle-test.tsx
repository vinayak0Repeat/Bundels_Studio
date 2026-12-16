import { useActionData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  createBundle,
  deleteBundle,
  getBundle,
  listBundles,
  updateBundle,
} from "../services/bundles.server";
import {
  getOnlineStorePublicationId,
  publishBundle,
  unpublishBundle,
} from "../services/bundle-publishing.server";
import {
  deleteBundleRecord,
  getBundleRecord,
  listBundleRecordIds,
  upsertBundleRecord,
} from "../services/bundle-records.server";
import type { AdminGraphQLClientLike } from "../services/bundle-domain.server";
import { fetchBundleMetrics } from "../services/dashboard-metrics.server";
import { calculateComponentStock } from "../services/bundle-stock.shared";

// DEV ONLY: live Shopify bundle mutations against products on the dev store.
// Production requests are rejected by both loader and action.
function requireDevelopmentMode() {
  if (process.env.NODE_ENV === "production") {
    throw new Response("Not Found", { status: 404 });
  }
}

interface ProductLookup {
  id: string;
  title: string;
  options: { id: string; name: string; optionValues: { name: string }[] }[];
  variants: { edges: { node: { price: string } }[] };
}

async function findProductByTitle(
  admin: AdminGraphQLClientLike,
  title: string,
): Promise<ProductLookup> {
  const response = await admin.graphql(
    `#graphql
      query FindBundleTestProduct($query: String!) {
        products(first: 50, query: $query) {
          nodes {
            id
            title
            options { id name optionValues { name } }
            variants(first: 1) { edges { node { price } } }
          }
        }
      }`,
    { variables: { query: `title:"${title.replaceAll('"', '\\"')}"` } },
  );
  const body = (await response.json()) as {
    data?: {
      products?: {
        nodes?: (ProductLookup & { variants: { edges: { node: { price: string } }[] } })[];
      };
    };
    errors?: { message: string }[];
  };
  if (body.errors?.length) {
    throw new Error(body.errors.map((error) => error.message).join(" | "));
  }
  const product = body.data?.products?.nodes?.find((node) => node.title === title);
  if (!product) throw new Error(`Store product not found by title: ${title}`);
  if (!product.variants.edges[0]) {
    throw new Error(`Product has no variant price: ${title}`);
  }
  return product;
}

/** Create a temporary "BS Phase3 ..." product with an optional option (e.g. Color). */
async function createProbeProduct(
  admin: AdminGraphQLClientLike,
  title: string,
  optionName?: string,
  optionValues?: string[],
): Promise<ProductLookup> {
  const response = await admin.graphql(
    `#graphql
      mutation CreateProbeProduct($product: ProductCreateInput!) {
        productCreate(product: $product) {
          product {
            id
            title
            options { id name optionValues { name } }
            variants(first: 10) { edges { node { id price } } }
          }
          userErrors { field message }
        }
      }`,
    {
      variables: {
        product: {
          title,
          ...(optionName && optionValues
            ? {
                productOptions: [
                  { name: optionName, values: optionValues.map((name) => ({ name })) },
                ],
              }
            : {}),
        },
      },
    },
  );
  const body = (await response.json()) as {
    data?: {
      productCreate?: {
        product?: ProductLookup & { variants: { edges: { node: { id: string; price: string } }[] } };
        userErrors?: { field: string[] | null; message: string }[];
      };
    };
    errors?: { message: string }[];
  };
  if (body.errors?.length) {
    throw new Error(body.errors.map((error) => error.message).join(" | "));
  }
  const created = body.data?.productCreate;
  if (!created?.product || created.userErrors?.length) {
    throw new Error(
      `Probe product could not be created: ${JSON.stringify(created?.userErrors ?? [])}`,
    );
  }

  // Add the variants for the remaining option values (productCreate only
  // creates the initial variant for the first value combination).
  if (optionName && optionValues && optionValues.length > 1) {
    const bulkResponse = await admin.graphql(
      `#graphql
        mutation CreateProbeVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkCreate(productId: $productId, variants: $variants) {
            productVariants { id }
            userErrors { field message }
          }
        }`,
      {
        variables: {
          productId: created.product.id,
          variants: optionValues.slice(1).map((name) => ({
            optionValues: [{ optionName, name }],
            price: "10.00",
          })),
        },
      },
    );
    const bulkBody = (await bulkResponse.json()) as {
      data?: { productVariantsBulkCreate?: { userErrors?: { message: string }[] } };
      errors?: { message: string }[];
    };
    if (bulkBody.errors?.length || bulkBody.data?.productVariantsBulkCreate?.userErrors?.length) {
      throw new Error(
        `Probe product variants could not be created: ${JSON.stringify(
          bulkBody.data?.productVariantsBulkCreate?.userErrors ?? bulkBody.errors,
        )}`,
      );
    }
  }
  return created.product;
}

function priceInCents(price: string): number {
  const [whole = "0", fraction = ""] = price.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
}

function formatCents(cents: number): string {
  return `${(cents / 100).toFixed(2)}`;
}

type Scenario =
  | "fixed"
  | "multipack"
  | "quantity-option"
  | "duplicate"
  | "combined"
  | "publish"
  | "metrics-stock";

const SCENARIOS: Scenario[] = [
  "fixed",
  "multipack",
  "quantity-option",
  "duplicate",
  "combined",
  "publish",
  "metrics-stock",
];

interface Step {
  step: string;
  status: "PASS" | "FAIL";
  detail: unknown;
}

async function runScenario(
  admin: AdminGraphQLClientLike,
  shop: string,
  scenario: Scenario,
) {
  const steps: Step[] = [];
  const createdProducts: string[] = [];
  let productId: string | null = null;
  const record = (step: string, detail: unknown) =>
    steps.push({ step, status: "PASS", detail });
  const fail = (step: string, detail: unknown) =>
    steps.push({ step, status: "FAIL", detail });
  const recordTitle = "BS Phase1 Test (auto-delete)";

  async function cleanup() {
    if (productId) {
      try {
        await deleteBundle(admin, productId);
        await deleteBundleRecord(shop, productId);
      } catch (error) {
        fail("Finally cleanup bundle", error instanceof Error ? error.message : String(error));
      }
    }
    for (const created of createdProducts.reverse()) {
      try {
        await deleteBundle(admin, created);
      } catch (error) {
        fail("Finally cleanup product", error instanceof Error ? error.message : String(error));
      }
    }
  }

  try {
    if (scenario === "metrics-stock") {
      const ids = await listBundleRecordIds(shop);
      const bundles = await listBundles(admin, ids);
      const metrics = await fetchBundleMetrics(admin, bundles.map(({ id, title }) => ({ id, title })));
      record("Read-only 30-day metrics", metrics);
      const stocks = [];
      for (const bundle of bundles) {
        const detail = await getBundle(admin, bundle.id);
        if (!detail) continue;
        const componentStockInputs = detail.components.map((component, index) => ({
          id: `${component.componentProduct.id}:${index}`,
          title: component.componentProduct.title,
          quantity: component.quantity,
          quantityOptions: component.quantityOption,
          variants: component.inventoryVariants,
          selectedValues: component.optionSelections.map((selection) => ({
            optionName: selection.componentOptionName,
            values: selection.selectedValues,
          })),
        }));
        const stockRows = calculateComponentStock(componentStockInputs);
        stocks.push({
          id: bundle.id,
          title: bundle.title,
          variantsCount: bundle.variantsCount,
          shopifyTotalInventory: bundle.totalInventory,
          components: detail.components.map((component, index) => {
            const componentId = `${component.componentProduct.id}:${index}`;
            return {
              id: componentId,
              title: component.componentProduct.title,
              quantity: component.quantity,
              quantityOption: component.quantityOption,
              selectedVariants: component.inventoryVariants,
              stockRows: stockRows.filter((row) => row.componentId === componentId),
              variantsTruncated: component.inventoryVariantsTruncated,
            };
          }),
        });
      }
      record("Read-only Shopify bundle stock", stocks);
    }

    if (scenario === "fixed" || scenario === "multipack") {
      const liquid = await findProductByTitle(
        admin,
        "The Collection Snowboard: Liquid",
      );

      if (scenario === "fixed") {
        const oxygen = await findProductByTitle(
          admin,
          "The Collection Snowboard: Oxygen",
        );
        const created = await createBundle(admin, {
          title: recordTitle,
          components: [
            { productId: liquid.id, quantity: 1 },
            { productId: oxygen.id, quantity: 1 },
          ],
        });
        productId = created.product.id;
        await upsertBundleRecord(shop, {
          productId,
          title: created.product.title,
          status: created.product.status,
        });
        record("Create and poll to COMPLETE", {
          id: productId,
          title: created.product.title,
          status: created.product.status,
        });

        const initial = await getBundle(admin, productId);
        if (!initial) throw new Error("Created bundle could not be read back.");
        record("Read created bundle", initial);

        const renamed = await updateBundle(admin, {
          productId,
          title: "BS Phase1 Test Renamed (auto-delete)",
        });
        await upsertBundleRecord(shop, {
          productId,
          title: renamed.product.title,
          status: renamed.product.status,
        });
        record("Title-only update and poll to COMPLETE", renamed.product);

        const replaced = await updateBundle(admin, {
          productId,
          components: [{ productId: liquid.id, quantity: 2 }],
        });
        await upsertBundleRecord(shop, {
          productId,
          title: replaced.product.title,
          status: replaced.product.status,
        });
        record("Replace components with Liquid quantity 2", replaced.product);

        const updated = await getBundle(admin, productId);
        if (!updated) throw new Error("Updated bundle could not be read back.");
        record("Read updated bundle", updated);

        const ids = await listBundleRecordIds(shop);
        const listed = await listBundles(admin, ids);
        const testBundlePresent = listed.some((bundle) => bundle.id === productId);
        if (!testBundlePresent) {
          throw new Error("New bundle was missing from the app's bundle list.");
        }
        record("List bundles", {
          count: listed.length,
          testBundlePresent,
        });
      } else {
        const created = await createBundle(admin, {
          title: "BS Phase1 Multipack Test (auto-delete)",
          components: [{ productId: liquid.id, quantity: 2 }],
        });
        productId = created.product.id;
        await upsertBundleRecord(shop, {
          productId,
          title: created.product.title,
          status: created.product.status,
        });
        record("Create and poll to COMPLETE", {
          id: productId,
          title: created.product.title,
          status: created.product.status,
        });
        const multipack = await getBundle(admin, productId);
        if (!multipack) throw new Error("Multipack could not be read back.");
        const expectedPrice = formatCents(
          2 * priceInCents(liquid.variants.edges[0]!.node.price),
        );
        if (multipack.price !== expectedPrice) {
          throw new Error(
            `Expected multipack price ${expectedPrice}, received ${multipack.price}.`,
          );
        }
        record("Read multipack and verify 2x component price", {
          expectedPrice,
          bundle: multipack,
        });
      }
    }

    if (scenario === "quantity-option") {
      // Mirrors the first-party "REF Quantity Option" reference bundle.
      const liquid = await findProductByTitle(admin, "The Collection Snowboard: Liquid");
      const oxygen = await findProductByTitle(admin, "The Collection Snowboard: Oxygen");
      const created = await createBundle(admin, {
        title: "BS Phase3 Quantity Test (auto-delete)",
        components: [
          {
            productId: liquid.id,
            quantityOption: {
              name: "Quantity",
              values: [
                { name: "1", quantity: 1 },
                { name: "2", quantity: 2 },
                { name: "3", quantity: 3 },
              ],
            },
          },
          { productId: oxygen.id, quantity: 1 },
        ],
      });
      productId = created.product.id;
      record("Create bundle with quantity option", created.product);

      const bundle = await getBundle(admin, productId);
      if (!bundle) throw new Error("Bundle could not be read back.");
      const liquidComponent = bundle.components.find(
        (component) => component.componentProduct.id === liquid.id,
      );
      if (!liquidComponent?.quantityOption) {
        throw new Error("Expected the Liquid component to carry a quantity option.");
      }
      if (liquidComponent.quantity !== null) {
        throw new Error("Expected quantity null on the quantity-option component.");
      }
      const parentOptionNames = liquidComponent.optionSelections
        .map((selection) => selection.parentOptionName)
        .filter((name): name is string => name !== null);
      if (
        bundle.variantsCount !== 3 ||
        liquidComponent.quantityOption.values.length !== 3 ||
        !parentOptionNames.includes("Quantity")
      ) {
        throw new Error(
          `Unexpected quantity-option read-back: ${JSON.stringify(bundle)}`,
        );
      }
      record("Quantity option read-back", {
        status: bundle.status,
        variantsCount: bundle.variantsCount,
        quantityOption: liquidComponent.quantityOption,
        prices: bundle.components.map((component) => component.componentProduct.title),
      });

      // Reverse: replace with a fixed quantity; the Quantity option must go.
      const updated = await updateBundle(admin, {
        productId,
        components: [
          { productId: liquid.id, quantity: 2 },
          { productId: oxygen.id, quantity: 1 },
        ],
      });
      record("Replace with fixed quantity 2", updated.product);

      const after = await getBundle(admin, productId);
      if (!after) throw new Error("Updated bundle could not be read back.");
      const stillHasQuantityOption = after.components.some(
        (component) => component.quantityOption !== null,
      );
      const mergedQuantity = after.components.find(
        (component) => component.componentProduct.id === liquid.id,
      )?.quantity;
      if (stillHasQuantityOption || after.variantsCount !== 1 || mergedQuantity !== 2) {
        throw new Error(
          `Expected the quantity option removed (fixed qty 2, 1 variant): ${JSON.stringify(after)}`,
        );
      }
      record("Quantity option removed on update", {
        variantsCount: after.variantsCount,
        liquidQuantity: mergedQuantity,
      });
    }

    if (scenario === "duplicate") {
      // Mirrors the first-party "REF Duplicate" reference bundle.
      const complete = await findProductByTitle(admin, "The Complete Snowboard");
      const colorOption = complete.options.find((option) => option.name === "Color");
      if (!colorOption) throw new Error("The Complete Snowboard has no Color option.");

      // The UI's "Duplicate product" action: same product twice, distinct
      // parent option names with the first-party (n) convention.
      const created = await createBundle(admin, {
        title: "BS Phase3 Duplicate Test (auto-delete)",
        components: [
          {
            productId: complete.id,
            quantity: 1,
            optionSelections: [
              {
                componentOptionId: colorOption.id,
                name: "The Complete Snowboard (Color)",
                values: colorOption.optionValues.map((value) => value.name),
              },
            ],
          },
          {
            productId: complete.id,
            quantity: 1,
            optionSelections: [
              {
                componentOptionId: colorOption.id,
                name: "The Complete Snowboard (2) (Color)",
                values: colorOption.optionValues.map((value) => value.name),
              },
            ],
          },
        ],
      });
      productId = created.product.id;
      record("Create bundle with duplicated product rows", created.product);

      const bundle = await getBundle(admin, productId);
      if (!bundle) throw new Error("Bundle could not be read back.");
      const sameProductComponents = bundle.components.filter(
        (component) => component.componentProduct.id === complete.id,
      );
      const parentNames = new Set(
        sameProductComponents.flatMap((component) =>
          component.optionSelections
            .map((selection) => selection.parentOptionName)
            .filter((name): name is string => name !== null),
        ),
      );
      if (
        sameProductComponents.length !== 2 ||
        !parentNames.has("The Complete Snowboard (Color)") ||
        !parentNames.has("The Complete Snowboard (2) (Color)") ||
        bundle.variantsCount !== 25
      ) {
        throw new Error(
          `Unexpected duplicate read-back: ${JSON.stringify(bundle)}`,
        );
      }
      record("Duplicate rows read-back", {
        components: sameProductComponents.length,
        parentOptionNames: [...parentNames],
        variantsCount: bundle.variantsCount,
      });

      // Identical entries must merge before reaching the platform: two rows
      // of the same product with identical selections become one x quantity 2.
      const merged = await createBundle(admin, {
        title: "BS Phase3 Duplicate Merge Test (auto-delete)",
        components: [
          { productId: complete.id, quantity: 1 },
          { productId: complete.id, quantity: 1 },
        ],
      });
      const mergedProductId = merged.product.id;
      record("Create bundle with identical duplicate rows", merged.product);
      try {
        const mergedBundle = await getBundle(admin, mergedProductId);
        const components = mergedBundle?.components ?? [];
        if (components.length !== 1 || components[0]?.quantity !== 2) {
          throw new Error(
            `Expected identical rows merged into one x2: ${JSON.stringify(mergedBundle)}`,
          );
        }
        record("Identical rows merged into multipack", {
          components: components.length,
          quantity: components[0]?.quantity,
        });
      } finally {
        await deleteBundle(admin, mergedProductId);
      }
    }

    if (scenario === "combined") {
      // Two temporary products sharing a Color option with identical values.
      const productA = await createProbeProduct(
        admin,
        "BS Phase3 Combine A",
        "Color",
        ["Red", "Blue"],
      );
      const productB = await createProbeProduct(
        admin,
        "BS Phase3 Combine B",
        "Color",
        ["Red", "Blue"],
      );
      createdProducts.push(productA.id, productB.id);
      const colorA = productA.options.find((option) => option.name === "Color");
      const colorB = productB.options.find((option) => option.name === "Color");
      if (!colorA || !colorB) throw new Error("Probe products lack the Color option.");

      const created = await createBundle(admin, {
        title: "BS Phase3 Combined Test (auto-delete)",
        combineOptions: true,
        components: [
          { productId: productA.id, quantity: 1 },
          { productId: productB.id, quantity: 1 },
        ],
      });
      productId = created.product.id;
      record("Create bundle with combineOptions", created.counts);

      const combined = await getBundle(admin, productId);
      if (!combined) throw new Error("Bundle could not be read back.");
      const combinedNames = [
        ...new Set(
          combined.components.flatMap((component) =>
            component.optionSelections
              .map((selection) => selection.parentOptionName)
              .filter((name): name is string => name !== null),
          ),
        ),
      ];
      if (combined.variantsCount !== 2 || combinedNames.length !== 1 || combinedNames[0] !== "Color") {
        throw new Error(
          `Expected one combined "Color" option with 2 variants: ${JSON.stringify(combined)}`,
        );
      }
      record("Combined read-back", {
        parentOptionNames: combinedNames,
        variantsCount: combined.variantsCount,
      });

      // Ungroup: same components, combineOptions off.
      const ungrouped = await updateBundle(admin, {
        productId,
        combineOptions: false,
        components: [
          { productId: productA.id, quantity: 1 },
          { productId: productB.id, quantity: 1 },
        ],
      });
      record("Ungroup via update", ungrouped.product);

      const split = await getBundle(admin, productId);
      if (!split) throw new Error("Ungrouped bundle could not be read back.");
      const splitNames = [
        ...new Set(
          split.components.flatMap((component) =>
            component.optionSelections
              .map((selection) => selection.parentOptionName)
              .filter((name): name is string => name !== null),
          ),
        ),
      ];
      if (split.variantsCount !== 4 || splitNames.length !== 2) {
        throw new Error(
          `Expected two separate options and 4 variants: ${JSON.stringify(split)}`,
        );
      }
      record("Ungrouped read-back", {
        parentOptionNames: splitNames,
        variantsCount: split.variantsCount,
      });

      // Re-group.
      const regrouped = await updateBundle(admin, {
        productId,
        combineOptions: true,
        components: [
          { productId: productA.id, quantity: 1 },
          { productId: productB.id, quantity: 1 },
        ],
      });
      record("Re-group via update", regrouped.product);
      const recombin = await getBundle(admin, productId);
      if (!recombin || recombin.variantsCount !== 2) {
        throw new Error(
          `Expected the re-grouped bundle to have 2 variants: ${JSON.stringify(recombin)}`,
        );
      }
      record("Re-grouped read-back", { variantsCount: recombin.variantsCount });
    }

    if (scenario === "publish") {
      const liquid = await findProductByTitle(admin, "The Collection Snowboard: Liquid");
      const oxygen = await findProductByTitle(admin, "The Collection Snowboard: Oxygen");
      const created = await createBundle(admin, {
        title: "BS Phase3 Publish Test (auto-delete)",
        components: [
          { productId: liquid.id, quantity: 1 },
          { productId: oxygen.id, quantity: 1 },
        ],
      });
      productId = created.product.id;
      record("Create bundle", created.product);

      const publicationId = await getOnlineStorePublicationId(admin);
      if (!publicationId) throw new Error("No Online Store publication found on this store.");

      const before = await getBundle(admin, productId);
      if (!before) throw new Error("Bundle could not be read back.");
      if (before.status !== "DRAFT") {
        throw new Error(`Expected a DRAFT bundle, received ${before.status}.`);
      }
      record("Bundle starts as DRAFT", { status: before.status });

      const published = await publishBundle(admin, { productId, publicationId });
      if (published.status !== "ACTIVE" || published.published !== true) {
        throw new Error(`Publishing did not take effect: ${JSON.stringify(published)}`);
      }
      record("Set to Active and published to Online Store", published);

      const unpublished = await unpublishBundle(admin, { productId, publicationId });
      if (unpublished.status !== "DRAFT" || unpublished.published !== false) {
        throw new Error(`Unpublishing did not take effect: ${JSON.stringify(unpublished)}`);
      }
      record("Unpublished and set back to Draft", unpublished);

      await upsertBundleRecord(shop, {
        productId,
        title: "BS Phase3 Publish Test (auto-delete)",
        status: unpublished.status ?? "DRAFT",
      });
    }

    if (productId) {
      const deleted = await deleteBundle(admin, productId);
      await deleteBundleRecord(shop, productId);
      record("Delete bundle and bookkeeping record", deleted);

      const gone = await getBundle(admin, productId);
      const remainingRecord = await getBundleRecord(shop, productId);
      if (gone || remainingRecord) {
        throw new Error("Delete confirmation failed: product or BundleRecord remains.");
      }
      record("Confirm product and BundleRecord are gone", {
        productGone: gone === null,
        bundleRecordGone: remainingRecord === null,
      });
    }
  } catch (error) {
    fail("Scenario error", error instanceof Error ? error.message : String(error));
  } finally {
    await cleanup();
  }
  return { scenario, steps, success: steps.every((step) => step.status === "PASS") };
}

export async function loader({ request }: LoaderFunctionArgs) {
  requireDevelopmentMode();
  await authenticate.admin(request);
  return null;
}

export async function action({ request }: ActionFunctionArgs) {
  requireDevelopmentMode();
  const { admin: shopifyAdmin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const scenario = formData.get("scenario");
  if (typeof scenario !== "string" || !SCENARIOS.includes(scenario as Scenario)) {
    return {
      success: false,
      steps: [
        { step: "Request", status: "FAIL" as const, detail: "Unknown scenario." },
      ],
    };
  }
  const admin: AdminGraphQLClientLike = {
    graphql: (query, options) =>
      shopifyAdmin.graphql(query, options as never),
  };
  return runScenario(admin, session.shop, scenario as Scenario);
}

export default function DevBundleTest() {
  const result = useActionData<typeof action>();
  return (
    <s-page heading="Bundle Studio live test">
      <s-section heading="Development only">
        <s-paragraph>
          Bundle round-trip buttons create and delete temporary products. The
          metrics and stock check reads live data without creating or changing
          products, orders, or inventory. Do not use this route in production.
        </s-paragraph>
        <form method="post">
          <button type="submit" name="scenario" value="fixed">
            Run fixed bundle round trip
          </button>{" "}
          <button type="submit" name="scenario" value="multipack">
            Run multipack price check
          </button>{" "}
          <button type="submit" name="scenario" value="quantity-option">
            Run quantity option round trip
          </button>{" "}
          <button type="submit" name="scenario" value="duplicate">
            Run duplicate product round trip
          </button>{" "}
          <button type="submit" name="scenario" value="combined">
            Run combined options round trip
          </button>{" "}
          <button type="submit" name="scenario" value="publish">
            Run publish/unpublish round trip
          </button>
          <button type="submit" name="scenario" value="metrics-stock">
            Run metrics and stock check (read only)
          </button>
        </form>
      </s-section>
      {result && (
        <s-section heading={result.success ? "Result: PASS" : "Result: REVIEW"}>
          <pre>{JSON.stringify(result, null, 2)}</pre>
        </s-section>
      )}
    </s-page>
  );
}
