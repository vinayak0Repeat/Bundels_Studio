import { describe, expect, it } from "vitest";
import {
  BUNDLE_REPORT_PATH,
  BUNDLE_REPORT_PERIOD_CLAUSE,
  BUNDLE_TOTAL_SALES_REPORT_PATH,
  BUNDLE_TOTAL_SALES_REPORT_QUERY,
  BUNDLE_TOTAL_SALES_BY_BUNDLE_REPORT_PATH,
  buildBundleReportQuery,
  buildBundleReportUrl,
  buildBundleTotalSalesByBundleReportQuery,
  buildBundleTotalSalesByBundleReportUrl,
  buildBundleTotalSalesReportUrl,
} from "../app/utils/bundle-total-sales-report";

describe("bundle total sales report link", () => {
  it("builds a same-admin Shopify Analytics URL with the documented query", () => {
    const url = buildBundleTotalSalesReportUrl();
    const parsed = new URL(url);

    expect(parsed.protocol).toBe("shopify:");
    expect(parsed.hostname).toBe("admin");
    expect(parsed.pathname).toBe(`/${BUNDLE_REPORT_PATH}`);
    expect(BUNDLE_TOTAL_SALES_REPORT_PATH).toBe(BUNDLE_REPORT_PATH);
    expect(parsed.searchParams.get("ql")).toBe(
      `FROM sales\n  SHOW total_sales\n  WHERE line_item_is_bundle = true\n  TIMESERIES day WITH TOTALS, PERCENT_CHANGE\n  ${BUNDLE_REPORT_PERIOD_CLAUSE}\n  ORDER BY day ASC\n  VISUALIZE total_sales TYPE line`,
    );
    expect(BUNDLE_TOTAL_SALES_REPORT_QUERY).toBe(parsed.searchParams.get("ql"));
    expect(parsed.search).toContain("%0A");
    expect(parsed.search).toContain("%3D+true");
  });

  it("builds the bundle orders report URL with the same path and period", () => {
    const url = buildBundleReportUrl("orders");
    const parsed = new URL(url);
    const decodedQuery = parsed.searchParams.get("ql");

    expect(parsed.protocol).toBe("shopify:");
    expect(parsed.hostname).toBe("admin");
    expect(parsed.pathname).toBe(`/${BUNDLE_REPORT_PATH}`);
    expect(decodedQuery).toBe(
      `FROM sales\n  SHOW orders\n  WHERE line_item_is_bundle = true\n  TIMESERIES day WITH TOTALS, PERCENT_CHANGE\n  ${BUNDLE_REPORT_PERIOD_CLAUSE}\n  ORDER BY day ASC\n  VISUALIZE orders TYPE line`,
    );
    expect(decodedQuery).toBe(buildBundleReportQuery("orders"));
    expect(parsed.search).toContain("SHOW+orders");
    expect(parsed.search).toContain("%3D+true");
    expect(parsed.search).toContain("SINCE+startOfDay%28-30d%29+UNTIL+today");
  });

  it("builds the total sales by bundle report with a validated ShopifyQL query", () => {
    const url = buildBundleTotalSalesByBundleReportUrl();
    const parsed = new URL(url);

    expect(parsed.protocol).toBe("shopify:");
    expect(parsed.hostname).toBe("admin");
    expect(parsed.pathname).toBe(`/${BUNDLE_TOTAL_SALES_BY_BUNDLE_REPORT_PATH}`);
    expect(parsed.searchParams.get("ql")).toBe(
      `FROM sales\n  SHOW total_sales\n  WHERE line_type = 'product'\n    AND line_item_is_bundle = true\n  GROUP BY bundle_title\n  ${BUNDLE_REPORT_PERIOD_CLAUSE}\n  ORDER BY total_sales DESC`,
    );
    expect(parsed.search).toContain("SHOW+total_sales");
    expect(parsed.search).toContain("line_type+%3D+%27product%27");
    expect(parsed.search).toContain("GROUP+BY+bundle_title");
    expect(parsed.search).toContain("ORDER+BY+total_sales+DESC");
    expect(buildBundleTotalSalesByBundleReportQuery()).toBe(parsed.searchParams.get("ql"));
  });
});
