import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigation } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteBundleRecord, listBundleRecordIds } from "../services/bundle-records.server";
import { listBundles } from "../services/bundles.server";
import type { BundleProductSummary } from "../services/bundles.server";
import { fetchBundleMetrics } from "../services/dashboard-metrics.server";
import type { DashboardMetricsResult } from "../services/dashboard-metrics.server";
import styles from "../components/bundle-list.module.css";

interface BundlesFeatureResponse {
  data?: {
    shop?: {
      currencyCode?: string;
      features?: {
        bundles?: { eligibleForBundles: boolean; ineligibilityReason: string | null };
      };
    };
  };
  errors?: { message: string }[];
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  try {
    const response = await admin.graphql(
      `#graphql
        query BundleStudioHome {
          shop {
            currencyCode
            features {
              bundles { eligibleForBundles ineligibilityReason }
            }
          }
        }`,
    );
    const body = (await response.json()) as BundlesFeatureResponse;
    if (body.errors?.length) {
      throw new Error(body.errors.map((error) => error.message).join(" | "));
    }
    const shop = body.data?.shop;
    if (!shop?.features?.bundles) throw new Error("Shopify did not return bundle eligibility.");

    const ids = await listBundleRecordIds(session.shop);
    const bundles = await listBundles(admin, ids);
    const liveIds = new Set(bundles.map((bundle) => bundle.id));
    const staleIds = ids.filter((id) => !liveIds.has(id));
    await Promise.all(staleIds.map((id) => deleteBundleRecord(session.shop, id)));

    let metrics: DashboardMetricsResult | null = null;
    let metricsError: string | null = null;
    try {
      metrics = await fetchBundleMetrics(
        admin,
        bundles.map(({ id, title }) => ({ id, title })),
        new Date(),
        shop.currencyCode ?? "USD",
      );
    } catch (error) {
      metricsError = error instanceof Error ? error.message : "Bundle metrics could not be loaded.";
    }

    return {
      bundles,
      metrics,
      metricsError,
      currencyCode: shop.currencyCode ?? "USD",
      eligible: shop.features.bundles.eligibleForBundles,
      ineligibilityReason: shop.features.bundles.ineligibilityReason,
      error: null,
      productsUrl: productsListUrl(session.shop),
    };
  } catch (error) {
    return {
      bundles: [] as BundleProductSummary[],
      metrics: null as DashboardMetricsResult | null,
      metricsError: error instanceof Error ? error.message : "Bundle metrics could not be loaded.",
      currencyCode: "USD",
      eligible: false,
      ineligibilityReason: null,
      error: error instanceof Error ? error.message : "Bundles could not be loaded.",
      productsUrl: productsListUrl(session.shop),
    };
  }
}

function productsListUrl(shop: string) {
  const storeSlug = shop.replace(/\.myshopify\.com$/i, "");
  return `https://admin.shopify.com/store/${encodeURIComponent(storeSlug)}/products?query=bundles%3Atrue`;
}

function formatPrice(price: string | null, currencyCode: string) {
  if (price === null) return "—";
  const amount = Number(price);
  if (!Number.isFinite(amount)) return price;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
    }).format(amount);
  } catch {
    return `${price} ${currencyCode}`;
  }
}

function productRouteId(productId: string) {
  return productId.split("/").at(-1) ?? productId;
}

function formatMetricMoney(amount: number, currencyCode: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currencyCode }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currencyCode}`;
  }
}

export default function BundlesHome() {
  const data = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";

  return (
    <s-page>
      <main className={styles.home}>
        <header className={styles.homeHeader}>
          <h1>Bundles</h1>
          <div className={styles.headerActions}>
            <s-button href={data.productsUrl} target="_top">View in product list</s-button>
            <s-button href="/app/bundles/new" variant="primary" disabled={!data.eligible}>
              Create bundle
            </s-button>
          </div>
        </header>

      {!data.eligible && (
        <s-banner tone="warning" heading="Bundles are unavailable for this store">
          {data.ineligibilityReason ?? "This store is not currently eligible to create bundles."}
        </s-banner>
      )}
      {data.error && (
        <s-banner tone="critical" heading="Bundles could not be loaded">
          {data.error}
        </s-banner>
      )}
      {isLoading && <s-spinner accessibilityLabel="Loading bundles" />}

      <s-section heading="Last 30 days">
        {data.metricsError ? (
          <s-banner tone="critical" heading="Metrics could not be loaded">
            {data.metricsError}
          </s-banner>
        ) : isLoading && !data.metrics ? (
          <s-spinner accessibilityLabel="Loading bundle metrics" />
        ) : data.metrics ? (
          <>
            {data.metrics.notice && <s-banner tone="info">{data.metrics.notice}</s-banner>}
            <div className={styles.metricsGrid}>
              <div className={styles.metricTile}>
                <span>Bundle total sales</span>
                <strong>{formatMetricMoney(data.metrics.totalSales, data.metrics.currencyCode)}</strong>
                <small>30 days · gross of refunds</small>
              </div>
              <div className={styles.metricTile}>
                <span>Bundle orders</span>
                <strong>{data.metrics.orderCount}</strong>
                <small>30 days</small>
              </div>
              <div className={styles.metricTile}>
                <span>Top total sales</span>
                {data.metrics.topSales ? (
                  <Link to={`/app/bundles/${encodeURIComponent(productRouteId(data.metrics.topSales.productId))}`}>
                    <strong>{data.metrics.topSales.title}</strong>
                    <small>{formatMetricMoney(data.metrics.topSales.sales, data.metrics.currencyCode)}</small>
                    <small>30 days</small>
                  </Link>
                ) : <><strong>No data</strong><small>30 days</small></>}
              </div>
              <div className={styles.metricTile}>
                <span>Most ordered</span>
                {data.metrics.mostOrdered ? (
                  <Link to={`/app/bundles/${encodeURIComponent(productRouteId(data.metrics.mostOrdered.productId))}`}>
                    <strong>{data.metrics.mostOrdered.title}</strong>
                    <small>{data.metrics.mostOrdered.units} bundles</small>
                    <small>30 days</small>
                  </Link>
                ) : <><strong>No data</strong><small>30 days</small></>}
              </div>
            </div>
          </>
        ) : null}
      </s-section>

      {!data.error && data.bundles.length === 0 && !isLoading && (
        <s-section>
          <div className={styles.emptyState}>
            <svg className={styles.emptyIllustration} viewBox="0 0 144 112" aria-hidden="true" focusable="false">
              <ellipse cx="72" cy="100" rx="51" ry="7" fill="currentColor" opacity=".08" />
              <path d="M28 48 72 27l44 21v44L72 111 28 91V48Z" fill="currentColor" opacity=".08" />
              <path d="m36 53 36-17 36 17-36 18-36-18Z" fill="var(--p-color-bg-surface, #fff)" stroke="var(--p-color-border, #8c9196)" strokeWidth="2" />
              <path d="M36 53v34l36 17V71L36 53Z" fill="var(--p-color-bg-surface-secondary, #f1f2f3)" stroke="var(--p-color-border, #8c9196)" strokeWidth="2" />
              <path d="M72 71v33l36-17V53L72 71Z" fill="var(--p-color-bg-surface-tertiary, #e4e5e7)" stroke="var(--p-color-border, #8c9196)" strokeWidth="2" />
              <path d="M66 69h12v30l-6 3-6-3V69Z" fill="var(--p-color-bg-fill-brand, #8a8a8a)" opacity=".8" />
              <path d="m58 40 8-14c3-5 9-5 12 0l8 14M66 40c-9-1-13-6-10-10 4-4 10 1 16 10m6 0c9-1 13-6 10-10-4-4-10 1-16 10" fill="none" stroke="var(--p-color-border, #8c9196)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h2>Create a bundle to get started</h2>
            <p>Group products and sell them as a bundle to offer more value to customers.</p>
            <s-button href="/app/bundles/new" variant="primary" disabled={!data.eligible}>
              Create bundle
            </s-button>
          </div>
        </s-section>
      )}

      {!data.error && data.bundles.length > 0 && (
        <s-section>
          <div className={styles.bundleList} aria-label="Your bundles">
            <div className={`${styles.bundleRow} ${styles.listHeader}`}>
              <span>Product</span>
              <span>Price</span>
              <span>Status</span>
              <span>Inventory</span>
            </div>
            {data.bundles.map((bundle) => (
              <Link
                className={styles.bundleRow}
                to={`/app/bundles/${encodeURIComponent(productRouteId(bundle.id))}`}
                key={bundle.id}
              >
                <span className={styles.productCell}>
                  {bundle.imageUrl ? (
                    <img src={bundle.imageUrl} alt="" />
                  ) : (
                    <span className={styles.imagePlaceholder} aria-hidden="true">▧</span>
                  )}
                  <strong>{bundle.title}</strong>
                </span>
                <span>{formatPrice(bundle.price, data.currencyCode)}</span>
                <span>
                  <s-badge tone={bundle.status === "ACTIVE" ? "success" : "warning"}>
                    {bundle.status === "ACTIVE" ? "Active" : "Draft"}
                  </s-badge>
                </span>
                <span>
                  {bundle.variantsCount === 1 ? (
                    <s-badge tone={(bundle.singleVariantInventory ?? bundle.totalInventory) === 0 ? "critical" : "info"}>
                      {(bundle.singleVariantInventory ?? bundle.totalInventory) === 0
                        ? "Out of stock"
                        : `Bundle with ${bundle.singleVariantInventory ?? bundle.totalInventory} in stock`}
                    </s-badge>
                  ) : `Bundle with ${bundle.variantsCount} variants`}
                </span>
              </Link>
            ))}
          </div>
        </s-section>
      )}
        <footer className={styles.footer}>Learn more about <a href="https://help.shopify.com/en/manual/products/bundles" target="_blank" rel="noreferrer">creating bundles</a></footer>
      </main>
    </s-page>
  );
}
