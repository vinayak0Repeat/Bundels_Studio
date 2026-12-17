export function formatShopCurrency(amount: number | string, currencyCode: string): string {
  const value = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(value)) return `${amount} ${currencyCode}`;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
      currencyDisplay: "narrowSymbol",
      ...(value === 0 ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currencyCode}`;
  }
}

export function formatShopPriceRange(
  range: { min: string; max: string },
  currencyCode: string,
): string {
  const min = Number(range.min);
  const max = Number(range.max);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return `${range.min} ${currencyCode}`;
  if (min === max) return formatShopCurrency(min, currencyCode);
  return `${formatShopCurrency(min, currencyCode)} - ${formatShopCurrency(max, currencyCode)}`;
}
