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
  deleteBundleRecord,
  getBundleRecord,
  listBundleRecordIds,
  upsertBundleRecord,
} from "../services/bundle-records.server";
import type { AdminGraphQLClientLike } from "../services/bundle-domain.server";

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
            variants(first: 1) { edges { node { price } } }
          }
        }
      }`,
    { variables: { query: `title:"${title.replaceAll('"', '\\"')}"` } },
  );
  const body = (await response.json()) as {
    data?: { products?: { nodes?: ProductLookup[] } };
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

function priceInCents(price: string): number {
  const [whole = "0", fraction = ""] = price.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
}

function formatCents(cents: number): string {
  return `${(cents / 100).toFixed(2)}`;
}

type Scenario = "fixed" | "multipack";

async function runScenario(
  admin: AdminGraphQLClientLike,
  shop: string,
  scenario: Scenario,
) {
  const steps: { step: string; status: "PASS" | "FAIL"; detail: unknown }[] = [];
  let productId: string | null = null;
  let bundleDeleted = false;
  const recordTitle =
    scenario === "fixed"
      ? "BS Phase1 Test (auto-delete)"
      : "BS Phase1 Multipack Test (auto-delete)";
  const record = (step: string, detail: unknown) =>
    steps.push({ step, status: "PASS", detail });

  try {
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
        title: recordTitle,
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

    if (!productId) throw new Error("No bundle product ID was returned.");
    const deleted = await deleteBundle(admin, productId);
    bundleDeleted = true;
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
  } catch (error) {
    steps.push({
      step: "Scenario error",
      status: "FAIL",
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (productId) {
      try {
        if (!bundleDeleted) await deleteBundle(admin, productId);
        await deleteBundleRecord(shop, productId);
        record("Finally cleanup", { productId, deleted: true });
      } catch (cleanupError) {
        steps.push({
          step: "Finally cleanup",
          status: "FAIL",
          detail:
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError),
        });
      }
    }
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
  if (scenario !== "fixed" && scenario !== "multipack") {
    return {
      success: false,
      steps: [
        { step: "Request", status: "FAIL", detail: "Unknown scenario." },
      ],
    };
  }
  const admin: AdminGraphQLClientLike = {
    graphql: (query, options) =>
      shopifyAdmin.graphql(query, options as never),
  };
  return runScenario(admin, session.shop, scenario);
}

export default function DevBundleTest() {
  const result = useActionData<typeof action>();
  return (
    <s-page heading="Bundle Studio Phase 1 live test">
      <s-section heading="Development only">
        <s-paragraph>
          These buttons create and immediately delete temporary bundle products
          using existing component products. Do not use this route in production.
        </s-paragraph>
        <form method="post">
          <button type="submit" name="scenario" value="fixed">
            Run fixed bundle round trip
          </button>{" "}
          <button type="submit" name="scenario" value="multipack">
            Run multipack price check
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
