import { describe, expect, it } from "vitest";
import {
  BUNDLE_TOTAL_SALES_REPORT_PATH,
  BUNDLE_TOTAL_SALES_REPORT_QUERY,
  buildBundleTotalSalesReportUrl,
} from "../app/utils/bundle-total-sales-report";

describe("bundle total sales report link", () => {
  it("builds a same-admin Shopify Analytics URL with the documented query", () => {
    const url = buildBundleTotalSalesReportUrl();
    const parsed = new URL(url);

    expect(parsed.protocol).toBe("shopify:");
    expect(parsed.hostname).toBe("admin");
    expect(parsed.pathname).toBe(`/${BUNDLE_TOTAL_SALES_REPORT_PATH}`);
    expect(parsed.searchParams.get("ql")).toBe(
      `FROM sales\n  SHOW total_sales\n  WHERE line_item_is_bundle = true\n  TIMESERIES day WITH TOTALS, PERCENT_CHANGE\n  SINCE startOfDay(-30d) UNTIL today\n  COMPARE TO previous_period\n  ORDER BY day ASC\n  VISUALIZE total_sales TYPE line`,
    );
    expect(BUNDLE_TOTAL_SALES_REPORT_QUERY).toBe(parsed.searchParams.get("ql"));
    expect(parsed.search).toContain("%0A");
    expect(parsed.search).toContain("%3D+true");
  });
});
