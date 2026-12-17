export const BUNDLE_REPORT_PATH =
  "analytics/reports/bundle_total_sales_over_time";
export const BUNDLE_TOTAL_SALES_BY_BUNDLE_REPORT_PATH =
  "analytics/reports/total_sales_by_bundle";

export const BUNDLE_REPORT_PERIOD_CLAUSE = `SINCE startOfDay(-30d) UNTIL today
  COMPARE TO previous_period`;

export type BundleReportMetric = "total_sales" | "orders";

export function buildBundleReportQuery(metric: BundleReportMetric) {
  return `FROM sales
  SHOW ${metric}
  WHERE line_item_is_bundle = true
  TIMESERIES day WITH TOTALS, PERCENT_CHANGE
  ${BUNDLE_REPORT_PERIOD_CLAUSE}
  ORDER BY day ASC
  VISUALIZE ${metric} TYPE line`;
}

export function buildBundleReportUrl(metric: BundleReportMetric) {
  const query = new URLSearchParams({ ql: buildBundleReportQuery(metric) });
  return `shopify://admin/${BUNDLE_REPORT_PATH}?${query.toString()}`;
}

export function buildBundleTotalSalesByBundleReportQuery() {
  return `FROM sales
  SHOW total_sales
  WHERE line_type = 'product'
    AND line_item_is_bundle = true
  GROUP BY bundle_title
  ${BUNDLE_REPORT_PERIOD_CLAUSE}
  ORDER BY total_sales DESC`;
}

export function buildBundleTotalSalesByBundleReportUrl(
  reportPath = BUNDLE_TOTAL_SALES_BY_BUNDLE_REPORT_PATH,
) {
  const query = new URLSearchParams({ ql: buildBundleTotalSalesByBundleReportQuery() });
  return `shopify://admin/${reportPath}?${query.toString()}`;
}

export const BUNDLE_TOTAL_SALES_REPORT_PATH = BUNDLE_REPORT_PATH;
export const BUNDLE_TOTAL_SALES_REPORT_QUERY = buildBundleReportQuery("total_sales");

export function buildBundleTotalSalesReportUrl() {
  return buildBundleReportUrl("total_sales");
}
