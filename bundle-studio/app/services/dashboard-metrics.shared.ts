export interface MetricMoney {
  amount: string;
  currencyCode?: string;
}

export interface MetricLineItem {
  lineItemGroup: {
    id: string;
    title: string;
    quantity: number;
    productId: string | null;
  } | null;
  originalTotalSet: { shopMoney: MetricMoney };
  discountAllocations: { allocatedAmountSet: { shopMoney: MetricMoney } }[];
}

export interface MetricOrder {
  id: string;
  createdAt?: string;
  lineItems: MetricLineItem[];
}

export interface DailyBundleMetric {
  date: string;
  sales: number;
  orders: number;
}

export interface BundleMetricEntry {
  productId: string;
  title: string;
  sales: number;
  units: number;
  orders: number;
}

export interface BundleMetrics {
  totalSales: number;
  orderCount: number;
  topSales: BundleMetricEntry | null;
  mostOrdered: BundleMetricEntry | null;
  bundles: BundleMetricEntry[];
  currencyCode: string;
}

/** Bucket managed bundle sales and distinct orders into the last 30 UTC days. */
export function buildDailyBundleMetrics(
  orders: MetricOrder[],
  managedBundles: { id: string; title: string }[],
  now = new Date(),
): DailyBundleMetric[] {
  const managed = new Set(managedBundles.map(({ id }) => id));
  const firstDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 29 * 86_400_000;
  const buckets = Array.from({ length: 30 }, (_, index) => ({
    date: new Date(firstDay + index * 86_400_000).toISOString().slice(0, 10),
    sales: 0n,
    orders: new Set<string>(),
  }));
  const bucketByDate = new Map(buckets.map((bucket, index) => [bucket.date, index]));

  for (const order of orders) {
    if (!order.createdAt) continue;
    const index = bucketByDate.get(order.createdAt.slice(0, 10));
    if (index === undefined) continue;
    const bucket = buckets[index]!;
    let hasManagedGroup = false;
    for (const line of order.lineItems) {
      const group = line.lineItemGroup;
      if (!group?.productId || !managed.has(group.productId)) continue;
      hasManagedGroup = true;
      const original = moneyToMicros(line.originalTotalSet.shopMoney.amount);
      const discounts = line.discountAllocations.reduce(
        (sum, allocation) => sum + moneyToMicros(allocation.allocatedAmountSet.shopMoney.amount),
        0n,
      );
      bucket.sales += original - discounts;
    }
    if (hasManagedGroup) bucket.orders.add(order.id);
  }

  return buckets.map(({ date, sales, orders: dailyOrders }) => ({
    date,
    sales: microsToMoney(sales),
    orders: dailyOrders.size,
  }));
}

function moneyToMicros(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new Error(`Invalid Shopify money amount: ${value}`);
  const [, sign, whole, fraction = ""] = match;
  const sixDigits = fraction.padEnd(6, "0").slice(0, 6);
  let micros = BigInt(whole!) * 1_000_000n + BigInt(sixDigits || "0");
  if (fraction.length > 6 && fraction[6]! >= "5") micros += 1n;
  return sign === "-" ? -micros : micros;
}

function microsToMoney(value: bigint): number {
  return Number(value) / 1_000_000;
}

/** Aggregate only groups whose product GID belongs to this shop's BundleRecords. */
export function aggregateBundleMetrics(
  orders: MetricOrder[],
  managedBundles: { id: string; title: string }[],
  currencyCode: string,
): BundleMetrics {
  const managed = new Map(managedBundles.map((bundle) => [bundle.id, bundle.title]));
  const byBundle = new Map<string, BundleMetricEntry>();
  const ordersWithManagedBundle = new Set<string>();
  const orderSets = new Map<string, Set<string>>();
  const seenGroups = new Set<string>();
  const salesByBundle = new Map<string, bigint>();

  for (const order of orders) {
    for (const line of order.lineItems) {
      const group = line.lineItemGroup;
      if (!group?.productId || !managed.has(group.productId)) continue;

      let entry = byBundle.get(group.productId);
      if (!entry) {
        entry = {
          productId: group.productId,
          title: managed.get(group.productId) ?? group.title,
          sales: 0,
          units: 0,
          orders: 0,
        };
        byBundle.set(group.productId, entry);
      }
      const original = moneyToMicros(line.originalTotalSet.shopMoney.amount);
      const discounts = line.discountAllocations.reduce(
        (sum, allocation) => sum + moneyToMicros(allocation.allocatedAmountSet.shopMoney.amount),
        0n,
      );
      salesByBundle.set(group.productId, (salesByBundle.get(group.productId) ?? 0n) + original - discounts);
      const bundleOrders = orderSets.get(group.productId) ?? new Set<string>();
      bundleOrders.add(order.id);
      orderSets.set(group.productId, bundleOrders);
      const groupKey = `${order.id}:${group.id}`;
      if (!seenGroups.has(groupKey)) {
        entry.units += group.quantity;
        seenGroups.add(groupKey);
      }
      ordersWithManagedBundle.add(order.id);
    }
  }

  const bundles = [...byBundle.values()].map((entry) => ({
    ...entry,
    sales: microsToMoney(salesByBundle.get(entry.productId) ?? 0n),
    orders: orderSets.get(entry.productId)?.size ?? 0,
  }));
  const salesSorted = [...bundles].sort(
    (a, b) => b.sales - a.sales || a.title.localeCompare(b.title),
  );
  const unitsSorted = [...bundles].sort(
    (a, b) => b.units - a.units || a.title.localeCompare(b.title),
  );
  return {
    totalSales: microsToMoney([...salesByBundle.values()].reduce((sum, sales) => sum + sales, 0n)),
    orderCount: ordersWithManagedBundle.size,
    topSales: salesSorted[0] ?? null,
    mostOrdered: unitsSorted[0] ?? null,
    bundles,
    currencyCode,
  };
}
