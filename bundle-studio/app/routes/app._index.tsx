import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigation } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteBundleRecord, listBundleRecordIds } from "../services/bundle-records.server";
import { listBundles } from "../services/bundles.server";
import type { BundleProductSummary } from "../services/bundles.server";
import { fetchBundleMetrics } from "../services/dashboard-metrics.server";
import type { DashboardMetricsResult } from "../services/dashboard-metrics.server";
import styles from "../components/bundle-list.module.css";
import { formatShopCurrency, formatShopPriceRange } from "../services/dashboard-format.shared";
import { buildBundleTotalSalesReportUrl } from "../utils/bundle-total-sales-report";
import { useState } from "react";

const bundleTotalSalesTooltipId = "bundle-total-sales-tooltip";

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

function productRouteId(productId: string) {
  return productId.split("/").at(-1) ?? productId;
}

function inventoryDisplay(bundle: BundleProductSummary) {
  const quantity = bundle.variantsCount === 1
    ? bundle.singleVariantInventory ?? bundle.totalInventory
    : null;
  const outOfStock = bundle.variantsCount === 1 ? quantity === 0 : bundle.totalInventory === 0;
  return {
    text: quantity === null ? `Bundle with ${bundle.variantsCount} variants` : `Bundle with ${quantity} in stock`,
    outOfStock,
  };
}

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const width = 88;
  const height = 20;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const spread = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / Math.max(values.length - 1, 1)) * width;
    const y = height - ((value - min) / spread) * (height - 2) - 1;
    return `${x},${y}`;
  }).join(" ");
  return (
    <svg className={styles.sparkline} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={points || `0,${height - 1} ${width},${height - 1}`} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function BundlesHome() {
  const data = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const [isBundleSalesTooltipVisible, setBundleSalesTooltipVisible] = useState(false);
  const isLoading = navigation.state === "loading";

  return (
    <s-page inlineSize="large">
      <s-box background="transparent" padding="base">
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

      {data.metricsError && <s-banner tone="critical" heading="Metrics could not be loaded">{data.metricsError}</s-banner>}
      {data.metrics?.notice && <s-banner tone="info">{data.metrics.notice}</s-banner>}
      {isLoading && !data.metrics && <s-spinner accessibilityLabel="Loading bundle metrics" />}
      {!data.metricsError && data.metrics && (
        <>
          <s-box background="base" borderWidth="base" borderColor="base" borderRadius="base" padding="none">
          <section className={styles.metricsCard} aria-label="Bundle metrics for the last 30 days">
            <div className={styles.periodCell}>
              <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><rect x="3" y="4" width="14" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5"/><path d="M6 2.8v3M14 2.8v3M3 8h14" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
              <span>30 days</span>
            </div>
            <div
              className={styles.metricLinkContainer}
              onMouseEnter={() => setBundleSalesTooltipVisible(true)}
              onMouseLeave={() => setBundleSalesTooltipVisible(false)}
              onFocusCapture={() => setBundleSalesTooltipVisible(true)}
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setBundleSalesTooltipVisible(false);
                }
              }}
              onKeyDownCapture={(event) => {
                if (event.key === "Escape") setBundleSalesTooltipVisible(false);
              }}
            >
              <s-clickable
                href={buildBundleTotalSalesReportUrl()}
                target="_top"
                accessibilityLabel="Bundle total sales, view report"
                background={isBundleSalesTooltipVisible ? "subdued" : "transparent"}
                border="none"
                borderRadius="base"
                padding="none"
                aria-describedby={bundleTotalSalesTooltipId}
              >
                <strong className={styles.metricLabel}>Bundle total sales</strong>
                <div className={styles.metricValueLine}>
                  <span className={styles.metricValue}>{formatShopCurrency(data.metrics.totalSales, data.metrics.currencyCode)}</span>
                  <Sparkline values={data.metrics.daily.map((day) => day.sales)} label="Daily bundle sales over the last 30 days" />
                </div>
              </s-clickable>
              <div
                id={bundleTotalSalesTooltipId}
                className={styles.metricTooltip}
                role="tooltip"
                hidden={!isBundleSalesTooltipVisible}
              >
                <strong className={styles.metricTooltipTitle}>Bundle total sales</strong>
                <span className={styles.metricTooltipDescription}>Total amount customers spent on bundles, factoring in all costs</span>
                <code className={styles.metricTooltipFormula}>Total sales = net sales + additional fees + duties + shipping charges + taxes</code>
              </div>
            </div>
            <div className={styles.metricTile}>
              <strong className={styles.metricLabel}>Bundle orders</strong>
              <div className={styles.metricValueLine}>
                <span className={styles.metricValue}>{data.metrics.orderCount}</span>
                <Sparkline values={data.metrics.daily.map((day) => day.orders)} label="Daily bundle orders over the last 30 days" />
              </div>
            </div>
            <div className={styles.metricTile}>
              <strong className={styles.metricLabel}>Top total sales</strong>
              {data.metrics.topSales ? (
                <Link className={styles.rankingValue} title={`${formatShopCurrency(data.metrics.topSales.sales, data.metrics.currencyCode)} ${data.metrics.topSales.title}`} to={`/app/bundles/${encodeURIComponent(productRouteId(data.metrics.topSales.productId))}`}>
                  {formatShopCurrency(data.metrics.topSales.sales, data.metrics.currencyCode)} <span>{data.metrics.topSales.title}</span>
                </Link>
              ) : <s-text color="subdued">No data</s-text>}
            </div>
            <div className={styles.metricTile}>
              <strong className={styles.metricLabel}>Most ordered</strong>
              {data.metrics.mostOrdered ? (
                <Link className={styles.rankingValue} title={`${data.metrics.mostOrdered.units} ${data.metrics.mostOrdered.title}`} to={`/app/bundles/${encodeURIComponent(productRouteId(data.metrics.mostOrdered.productId))}`}>
                  {data.metrics.mostOrdered.units} <span>{data.metrics.mostOrdered.title}</span>
                </Link>
              ) : <s-text color="subdued">No data</s-text>}
            </div>
          </section>
          </s-box>
          <p className={styles.metricsNote}><s-text color="subdued">Figures cover the last 30 days and are gross of refunds.</s-text></p>
        </>
      )}

      {!data.error && data.bundles.length === 0 && !isLoading && (
        <s-box background="base" borderWidth="base" borderColor="base" borderRadius="base" padding="none">
          <div className={styles.emptyState}>
            <svg className={styles.emptyIllustration} viewBox="0 0 144 112" aria-hidden="true" focusable="false">
              <ellipse cx="72" cy="100" rx="51" ry="7" fill="currentColor" opacity=".08" />
              <path d="M28 48 72 27l44 21v44L72 111 28 91V48Z" fill="currentColor" opacity=".08" />
              <path d="m36 53 36-17 36 17-36 18-36-18Z" fill="currentColor" opacity=".04" stroke="currentColor" strokeWidth="2" />
              <path d="M36 53v34l36 17V71L36 53Z" fill="currentColor" opacity=".1" stroke="currentColor" strokeWidth="2" />
              <path d="M72 71v33l36-17V53L72 71Z" fill="currentColor" opacity=".16" stroke="currentColor" strokeWidth="2" />
              <path d="M66 69h12v30l-6 3-6-3V69Z" fill="currentColor" opacity=".4" />
              <path d="m58 40 8-14c3-5 9-5 12 0l8 14M66 40c-9-1-13-6-10-10 4-4 10 1 16 10m6 0c9-1 13-6 10-10-4-4-10 1-16 10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h2>Create a bundle to get started</h2>
            <p><s-text color="subdued">Group products and sell them as a bundle to offer more value to customers.</s-text></p>
            <s-button href="/app/bundles/new" variant="primary" disabled={!data.eligible}>
              Create bundle
            </s-button>
          </div>
        </s-box>
      )}

      {!data.error && data.bundles.length > 0 && (
        <s-box background="base" borderWidth="base" borderColor="base" borderRadius="base" padding="none">
            <table className={styles.bundleTable}>
              <thead><tr><th scope="col" aria-label="Image"></th><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Inventory</th><th scope="col" className={styles.priceHeading}>Price</th></tr></thead>
              <tbody>
            {data.bundles.map((bundle) => (
              <tr className={styles.bundleRow} key={bundle.id}>
                <td className={styles.thumbCell}>
                  {bundle.imageUrl ? (
                    <img src={bundle.imageUrl} alt="" />
                  ) : (
                    <span className={styles.imagePlaceholder} aria-hidden="true">
                      <svg viewBox="0 0 20 20" focusable="false"><rect x="2.5" y="3.5" width="15" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3"/><circle cx="7" cy="8" r="1.5" fill="currentColor"/><path d="m4 15 4.2-4 2.6 2 2.2-2 3 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>
                    </span>
                  )}
                </td>
                <td className={styles.titleCell}><Link to={`/app/bundles/${encodeURIComponent(productRouteId(bundle.id))}`} title={bundle.title}>{bundle.title}</Link></td>
                <td>
                  <s-badge tone={bundle.status === "ACTIVE" ? "success" : "warning"}>
                    {bundle.status === "ACTIVE" ? "Active" : "Draft"}
                  </s-badge>
                </td>
                <td className={styles.inventoryCell}>
                  {(() => {
                    const inventory = inventoryDisplay(bundle);
                    return inventory.outOfStock
                      ? <s-text tone="critical">{inventory.text}</s-text>
                      : <span>{inventory.text}</span>;
                  })()}
                </td>
                <td className={styles.priceCell}>{formatShopPriceRange(bundle.priceRange, data.currencyCode)}</td>
              </tr>
            ))}
              </tbody>
            </table>
        </s-box>
      )}
        <footer className={styles.footer}><s-text color="subdued">Learn more about <s-link href="https://help.shopify.com/en/manual/products/bundles" target="_blank">creating bundles</s-link></s-text></footer>
      </main>
      </s-box>
    </s-page>
  );
}
