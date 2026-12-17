import { describe, expect, it } from "vitest";
import { aggregateBundleMetrics, buildDailyBundleMetrics, type MetricLineItem } from "../app/services/dashboard-metrics.shared";

const managed = [
  { id: "gid://shopify/Product/bundle-a", title: "Liquid Pack" },
  { id: "gid://shopify/Product/bundle-b", title: "Oxygen Pack" },
];

function line(
  productId: string,
  groupId: string,
  groupTitle: string,
  groupQuantity: number,
  original: string,
  discounts: string[] = [],
): MetricLineItem {
  return {
    lineItemGroup: { id: groupId, title: groupTitle, quantity: groupQuantity, productId },
    originalTotalSet: { shopMoney: { amount: original, currencyCode: "USD" } },
    discountAllocations: discounts.map((amount) => ({
      allocatedAmountSet: { shopMoney: { amount, currencyCode: "USD" } },
    })),
  };
}

describe("aggregateBundleMetrics", () => {
  it("returns zero totals and no-data rankings for empty input", () => {
    expect(aggregateBundleMetrics([], managed, "USD")).toMatchObject({
      totalSales: 0,
      orderCount: 0,
      topSales: null,
      mostOrdered: null,
      bundles: [],
    });
  });

  it("sums discounted component lines, counts bundle units once per group, and ranks bundles", () => {
    const result = aggregateBundleMetrics([
      {
        id: "order-1",
        lineItems: [
          line(managed[0]!.id, "group-a1", "renamed in Shopify", 2, "100.00", ["5.00"]),
          line(managed[0]!.id, "group-a1", "renamed in Shopify", 2, "50.00", ["2.50", "2.50"]),
          line(managed[1]!.id, "group-b1", "Oxygen Pack", 1, "80.00"),
        ],
      },
      {
        id: "order-2",
        lineItems: [
          line(managed[1]!.id, "group-b2", "Oxygen Pack", 3, "300.00", ["30.00"]),
        ],
      },
    ], managed, "USD");

    expect(result.totalSales).toBe(490);
    expect(result.orderCount).toBe(2);
    expect(result.topSales).toMatchObject({ productId: managed[1]!.id, sales: 350, units: 4 });
    expect(result.mostOrdered).toMatchObject({ productId: managed[1]!.id, units: 4 });
    expect(result.bundles.find((bundle) => bundle.productId === managed[0]!.id)).toMatchObject({
      sales: 140,
      units: 2,
      orders: 1,
    });
  });

  it("ignores first-party groups and uses BundleRecord titles", () => {
    const result = aggregateBundleMetrics([{
      id: "order-1",
      lineItems: [
        line("gid://shopify/Product/first-party", "first-group", "Alpine Trio Collection Set.", 1, "999.00"),
        line(managed[0]!.id, "group-a", "old product title", 1, "10.00"),
      ],
    }], managed, "USD");
    expect(result.totalSales).toBe(10);
    expect(result.bundles).toHaveLength(1);
    expect(result.bundles[0]!.title).toBe("Liquid Pack");
  });

  it("preserves sub-cent precision from shop-money values", () => {
    const result = aggregateBundleMetrics([{
      id: "order-precision",
      lineItems: [line(managed[0]!.id, "group-precision", "Liquid Pack", 1, "1.234", ["0.001"])],
    }], managed, "KWD");
    expect(result.totalSales).toBe(1.233);
    expect(result.currencyCode).toBe("KWD");
  });
});

describe("buildDailyBundleMetrics", () => {
  it("returns 30 daily buckets and counts each managed order once per day", () => {
    const result = buildDailyBundleMetrics([
      {
        id: "order-today",
        createdAt: "2026-12-16T10:00:00.000Z",
        lineItems: [
          line(managed[0]!.id, "group-a", "Liquid Pack", 1, "10.00", ["1.00"]),
          line(managed[0]!.id, "group-a", "Liquid Pack", 1, "4.00"),
          line("gid://shopify/Product/first-party", "first-party-group", "Shopify bundle", 1, "99.00"),
        ],
      },
    ], managed, new Date("2026-12-16T16:00:00.000Z"));

    expect(result).toHaveLength(30);
    expect(result[0]!.date).toBe("2026-11-17");
    expect(result.at(-1)).toEqual({ date: "2026-12-16", sales: 13, orders: 1 });
    expect(result.slice(0, -1).every((day) => day.sales === 0 && day.orders === 0)).toBe(true);
  });
});
