export const BUNDLE_REPORT_PATH =
  "analytics/reports/bundle_total_sales_over_time";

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

export const BUNDLE_TOTAL_SALES_REPORT_PATH = BUNDLE_REPORT_PATH;
export const BUNDLE_TOTAL_SALES_REPORT_QUERY = buildBundleReportQuery("total_sales");

export function buildBundleTotalSalesReportUrl() {
  return buildBundleReportUrl("total_sales");
}
