export interface ComponentStockVariant {
  id: string;
  title: string;
  available: number | null;
  tracked: boolean;
  inventoryPolicy: string;
  selectedOptions?: { name: string; value: string }[];
}

export interface ComponentStockInput {
  id: string;
  title: string;
  quantity: number | null;
  quantityOptions: { name: string; values: { name: string; quantity: number }[] } | null;
  variants: ComponentStockVariant[];
  selectedValues?: { optionName: string; values: string[] }[];
}

export interface ComponentStockRow {
  componentId: string;
  componentTitle: string;
  variantId: string;
  variantTitle: string;
  quantityName: string | null;
  requiredQuantity: number;
  available: number | null;
  bundlesAllowed: number | null;
  unconstrained: boolean;
  tracked: boolean;
  unknown: boolean;
  limiting: boolean;
}

export function calculateComponentStock(components: ComponentStockInput[]): ComponentStockRow[] {
  const rows = components.flatMap((component) => {
    const selectedVariants = component.variants.filter((variant) =>
      (component.selectedValues ?? []).every((selection) =>
        selection.values.length === 0 || variant.selectedOptions?.some(
          (option) => option.name === selection.optionName && selection.values.includes(option.value),
        ),
      ),
    );
    const variants = selectedVariants.length > 0
      ? selectedVariants
      : [{ id: component.id, title: "Selected variants", available: null, tracked: true, inventoryPolicy: "DENY" }];
    const quantities = component.quantityOptions?.values.length
      ? component.quantityOptions.values
      : [{ name: null, quantity: component.quantity ?? 1 }];
    return variants.flatMap((variant) => quantities.map((quantity) => {
      const unconstrained = !variant.tracked || variant.inventoryPolicy === "CONTINUE";
      const unknown = !unconstrained && variant.available === null;
      return {
        componentId: component.id,
        componentTitle: component.title,
        variantId: variant.id,
        variantTitle: variant.title,
        quantityName: quantity.name,
        requiredQuantity: quantity.quantity,
        available: variant.available,
        bundlesAllowed: unconstrained || unknown
          ? null
          : Math.floor((variant.available ?? 0) / quantity.quantity),
        unconstrained,
        tracked: variant.tracked,
        unknown,
        limiting: false,
      };
    }));
  });

  const constrained = rows.filter((row) => row.bundlesAllowed !== null);
  if (constrained.length === 0) return rows;
  const limitingCount = Math.min(...constrained.map((row) => row.bundlesAllowed ?? Infinity));
  return rows.map((row) => ({
    ...row,
    limiting: row.bundlesAllowed === limitingCount,
  }));
}
