export const BUNDLE_TOTAL_SALES_REPORT_PATH =
  "analytics/reports/bundle_total_sales_over_time";

export const BUNDLE_TOTAL_SALES_REPORT_QUERY = `FROM sales
  SHOW total_sales
  WHERE line_item_is_bundle = true
  TIMESERIES day WITH TOTALS, PERCENT_CHANGE
  SINCE startOfDay(-30d) UNTIL today
  COMPARE TO previous_period
  ORDER BY day ASC
  VISUALIZE total_sales TYPE line`;

export function buildBundleTotalSalesReportUrl() {
  const query = new URLSearchParams({ ql: BUNDLE_TOTAL_SALES_REPORT_QUERY });
  return `shopify://admin/${BUNDLE_TOTAL_SALES_REPORT_PATH}?${query.toString()}`;
}
