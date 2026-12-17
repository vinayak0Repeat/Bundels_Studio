import type { AdminGraphQLClientLike } from "./bundle-domain.server";
import {
  aggregateBundleMetrics,
  buildDailyBundleMetrics,
  type BundleMetrics,
  type MetricLineItem,
  type MetricOrder,
} from "./dashboard-metrics.shared";

// Five orders × thirty line items keeps the estimated nested connection cost bounded.
export const METRICS_PAGE_SIZE = 5;
export const METRICS_ORDER_CAP = 500;
export const METRICS_LINE_ITEMS_PAGE_SIZE = 30;
export const METRICS_LINE_ITEMS_PER_ORDER_CAP = 1_000;

const ORDERS_QUERY = `#graphql
  query BundleStudioMetrics($first: Int!, $after: String, $query: String!, $lineItemsFirst: Int!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      edges {
        cursor
        node {
          id
          createdAt
          lineItems(first: $lineItemsFirst) {
            edges {
              cursor
              node {
                lineItemGroup { id title quantity productId }
                originalTotalSet { shopMoney { amount currencyCode } }
                discountAllocations { allocatedAmountSet { shopMoney { amount currencyCode } } }
              }
            }
            pageInfo { hasNextPage }
          }
        }
      }
      pageInfo { hasNextPage }
    }
    shop { currencyCode }
  }
`;

const ORDER_LINE_ITEMS_QUERY = `#graphql
  query BundleStudioOrderLines($id: ID!, $first: Int!, $after: String) {
    order(id: $id) {
      lineItems(first: $first, after: $after) {
        edges {
          cursor
          node {
            lineItemGroup { id title quantity productId }
            originalTotalSet { shopMoney { amount currencyCode } }
            discountAllocations { allocatedAmountSet { shopMoney { amount currencyCode } } }
          }
        }
        pageInfo { hasNextPage }
      }
    }
  }
`;

export interface DashboardMetricsResult extends BundleMetrics {
  daily: ReturnType<typeof buildDailyBundleMetrics>;
  fetchedOrders: number;
  partial: boolean;
  notice: string | null;
}

interface OrdersPage {
  orders: {
    edges: {
      cursor: string;
      node: {
        id: string;
        createdAt: string;
        lineItems: {
          edges: { cursor: string; node: MetricLineItem }[];
          pageInfo: { hasNextPage: boolean };
        };
      };
    }[];
    pageInfo: { hasNextPage: boolean };
  };
  shop: { currencyCode: string };
}

export async function fetchBundleMetrics(
  admin: AdminGraphQLClientLike,
  managedBundles: { id: string; title: string }[],
  now = new Date(),
  fallbackCurrencyCode = "USD",
): Promise<DashboardMetricsResult> {
  if (managedBundles.length === 0) {
    const empty = aggregateBundleMetrics([], [], fallbackCurrencyCode);
    return { ...empty, daily: buildDailyBundleMetrics([], [], now), fetchedOrders: 0, partial: false, notice: null };
  }

  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const search = `bundles:true created_at:>='${since}'`;
  const orders: MetricOrder[] = [];
  let cursor: string | null = null;
  let hasNextPage = true;
  let currencyCode = "USD";
  let lineItemsTruncated = false;

  while (hasNextPage && orders.length < METRICS_ORDER_CAP) {
    const response = await admin.graphql(ORDERS_QUERY, {
      variables: {
        first: Math.min(METRICS_PAGE_SIZE, METRICS_ORDER_CAP - orders.length),
        after: cursor,
        query: search,
        lineItemsFirst: METRICS_LINE_ITEMS_PAGE_SIZE,
      },
    });
    const body = await response.json() as {
      data?: OrdersPage;
      errors?: { message: string }[];
    };
    if (body.errors?.length) {
      throw new Error(body.errors.map((error) => error.message).join(" | "));
    }
    if (!body.data) throw new Error("Shopify returned no order data.");
    currencyCode = body.data.shop.currencyCode;
    for (const edge of body.data.orders.edges) {
      const lineItems = edge.node.lineItems.edges.map((line) => line.node);
      let lineCursor = edge.node.lineItems.edges.at(-1)?.cursor ?? null;
      let moreLines = edge.node.lineItems.pageInfo.hasNextPage;
      while (moreLines && lineItems.length < METRICS_LINE_ITEMS_PER_ORDER_CAP) {
        const lineResponse = await admin.graphql(ORDER_LINE_ITEMS_QUERY, {
          variables: {
            id: edge.node.id,
            first: Math.min(METRICS_LINE_ITEMS_PAGE_SIZE, METRICS_LINE_ITEMS_PER_ORDER_CAP - lineItems.length),
            after: lineCursor,
          },
        });
        const lineBody = await lineResponse.json() as {
          data?: {
            order: {
              lineItems: {
                edges: { cursor: string; node: MetricLineItem }[];
                pageInfo: { hasNextPage: boolean };
              };
            } | null;
          };
          errors?: { message: string }[];
        };
        if (lineBody.errors?.length) {
          throw new Error(lineBody.errors.map((error) => error.message).join(" | "));
        }
        const linePage = lineBody.data?.order?.lineItems;
        if (!linePage) throw new Error(`Shopify returned no line items for order ${edge.node.id}.`);
        lineItems.push(...linePage.edges.map((line) => line.node));
        lineCursor = linePage.edges.at(-1)?.cursor ?? null;
        moreLines = linePage.pageInfo.hasNextPage;
        if (linePage.edges.length === 0) break;
      }
      lineItemsTruncated ||= moreLines;
      orders.push({ id: edge.node.id, createdAt: edge.node.createdAt, lineItems });
      cursor = edge.cursor;
    }
    hasNextPage = body.data.orders.pageInfo.hasNextPage;
    if (body.data.orders.edges.length === 0) break;
  }

  const partial = hasNextPage || lineItemsTruncated;
  const notice = hasNextPage
    ? `Showing partial metrics: Shopify returned more than ${METRICS_ORDER_CAP} bundle orders in the last 30 days.`
    : lineItemsTruncated
      ? `Showing partial metrics: at least one order contains more than ${METRICS_LINE_ITEMS_PER_ORDER_CAP} line items.`
      : null;
  return {
    ...aggregateBundleMetrics(orders, managedBundles, currencyCode),
    daily: buildDailyBundleMetrics(orders, managedBundles, now),
    fetchedOrders: orders.length,
    partial,
    notice,
  };
}
