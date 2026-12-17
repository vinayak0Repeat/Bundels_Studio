import { describe, expect, it, vi } from "vitest";
import type { AdminGraphQLClientLike } from "../app/services/bundle-domain.server";
import { fetchBundleMetrics } from "../app/services/dashboard-metrics.server";

function line(amount: string) {
  return {
    lineItemGroup: {
      id: "group-1",
      title: "Bundle",
      quantity: 1,
      productId: "gid://shopify/Product/bundle-1",
    },
    originalTotalSet: { shopMoney: { amount, currencyCode: "USD" } },
    discountAllocations: [],
  };
}

function adminFor(respond: (query: string, variables: Record<string, unknown>) => unknown) {
  return {
    graphql: vi.fn(async (query: string, options?: { variables?: Record<string, unknown> }) => ({
      json: async () => respond(query, options?.variables ?? {}),
    })),
  } as unknown as AdminGraphQLClientLike & { graphql: ReturnType<typeof vi.fn> };
}

describe("fetchBundleMetrics", () => {
  it("follows nested line-item cursors and uses the 30-day bundles filter", async () => {
    const admin = adminFor((query) => query.includes("BundleStudioOrderLines")
      ? {
          data: {
            order: {
              lineItems: {
                edges: [{ cursor: "line-2", node: line("5.00") }],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        }
      : {
          data: {
            shop: { currencyCode: "USD" },
            orders: {
              edges: [{
                cursor: "order-1",
                node: {
                  id: "order-1",
                  createdAt: "2026-12-16T10:00:00.000Z",
                  lineItems: {
                    edges: [{ cursor: "line-1", node: line("10.00") }],
                    pageInfo: { hasNextPage: true },
                  },
                },
              }],
              pageInfo: { hasNextPage: false },
            },
          },
        });

    const result = await fetchBundleMetrics(
      admin,
      [{ id: "gid://shopify/Product/bundle-1", title: "Bundle" }],
      new Date("2026-12-16T12:00:00.000Z"),
    );
    expect(result.totalSales).toBe(15);
    expect(result.orderCount).toBe(1);
    expect(result.daily.at(-1)).toMatchObject({ date: "2026-12-16", sales: 15, orders: 1 });
    expect(result.partial).toBe(false);
    const firstCall = admin.graphql.mock.calls[0]!;
    expect(firstCall[1].variables.query).toContain("bundles:true");
    expect(firstCall[1].variables.query).toContain("2026-11-16T12:00:00.000Z");
  });

  it("reports partial results when the 500-order cap is reached", async () => {
    let pageNumber = 0;
    const admin = adminFor(() => {
      pageNumber += 1;
      return {
        data: {
          shop: { currencyCode: "USD" },
          orders: {
            edges: Array.from({ length: 5 }, (_, index) => ({
              cursor: `cursor-${pageNumber}-${index}`,
              node: {
                id: `order-${pageNumber}-${index}`,
                lineItems: { edges: [], pageInfo: { hasNextPage: false } },
              },
            })),
            pageInfo: { hasNextPage: true },
          },
        },
      };
    });
    const result = await fetchBundleMetrics(admin, [
      { id: "gid://shopify/Product/bundle-1", title: "Bundle" },
    ]);
    expect(result.fetchedOrders).toBe(500);
    expect(result.partial).toBe(true);
    expect(result.notice).toContain("more than 500 bundle orders");
    expect(admin.graphql).toHaveBeenCalledTimes(100);
  });
});
