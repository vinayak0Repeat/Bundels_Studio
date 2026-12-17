export interface QuantityOptionData {
  name: string;
  values: { name: string; quantity: number }[];
}

export interface BundleComponentData {
  quantity: number | null;
  quantityOption: QuantityOptionData | null;
  componentProduct: {
    id: string;
    title: string;
    featuredMedia?: { preview?: { image?: { url?: string | null } | null } | null } | null;
  };
  componentVariantsCount: { count: number } | null;
  optionSelections: {
    componentOption: { name: string };
    parentOption: { name: string } | null;
    values: { value: string; selectionStatus: string }[];
  }[];
}

export interface ComponentSummary {
  key: string;
  title: string;
  imageUrl: string | null;
  quantityText: string;
  variantText: string | null;
  optionTexts: string[];
}

export const bundleProductConfigurationQuery = `#graphql
  query BundleStudioProductConfiguration($id: ID!) {
    product(id: $id) {
      id
      title
      bundleComponents(first: 100) {
        nodes {
          quantity
          quantityOption { name values { name quantity } }
          componentProduct {
            id title
            featuredMedia { preview { image { url } } }
          }
          componentVariantsCount { count }
          optionSelections {
            componentOption { name }
            parentOption { name }
            values { value selectionStatus }
          }
        }
      }
    }
  }`;

export function quantityOptionText(option: QuantityOptionData): string {
  return `Quantity option: ${option.values.map(({ name }) => name).join(", ")}`;
}

export function isImplicitDefaultTitleOption(
  optionName: string,
  selectedValues: string[],
): boolean {
  return optionName === "Title" && selectedValues.length === 1 && selectedValues[0] === "Default Title";
}

export function summarizeBundleComponents(
  components: BundleComponentData[],
): ComponentSummary[] {
  return components.map((component, index) => {
    const selectedByParentOption = new Map<string, string[]>();
    for (const selection of component.optionSelections) {
      const selectedValues = selection.values
        .filter(({ selectionStatus }) => selectionStatus === "SELECTED")
        .map(({ value }) => value);
      if (selectedValues.length === 0) continue;
      const optionName = selection.parentOption?.name ?? selection.componentOption.name;
      if (isImplicitDefaultTitleOption(optionName, selectedValues)) continue;
      const existing = selectedByParentOption.get(optionName) ?? [];
      selectedByParentOption.set(optionName, [...existing, ...selectedValues]);
    }

    const count = component.componentVariantsCount?.count;
    return {
      key: `${component.componentProduct.id}:${index}`,
      title: component.componentProduct.title,
      imageUrl:
        component.componentProduct.featuredMedia?.preview?.image?.url ?? null,
      quantityText: component.quantityOption
        ? quantityOptionText(component.quantityOption)
        : `Quantity: ${component.quantity ?? 1}`,
      variantText:
        count === undefined || count === null
          ? null
          : `${count} ${count === 1 ? "variant" : "variants"}`,
      optionTexts: [...selectedByParentOption].map(
        ([name, values]) => `${name}: ${[...new Set(values)].join(", ")}`,
      ),
    };
  });
}

export interface VariantComponentData {
  quantity: number;
  productVariant: {
    id: string;
    title: string;
    selectedOptions: { name: string; value: string }[];
    product: {
      title: string;
      featuredMedia?: { preview?: { image?: { url?: string | null } | null } | null } | null;
    };
  };
}

export interface VariantComponentSummary {
  key: string;
  title: string;
  variantTitle: string;
  imageUrl: string | null;
  quantity: number;
  optionText: string | null;
}

/**
 * Shopify resolves product-level bundle options and quantity options into
 * productVariantComponents for the exact parent variant. Preserve each row:
 * duplicate products can correctly appear multiple times with distinct values.
 */
export function resolveVariantComponents(
  components: VariantComponentData[],
): VariantComponentSummary[] {
  return components.map((component, index) => {
    const selectedOptions = component.productVariant.selectedOptions.filter(
      ({ name, value }) => !isImplicitDefaultTitleOption(name, [value]),
    );
    return {
      key: `${component.productVariant.id}:${index}`,
      title: component.productVariant.product.title,
      variantTitle: component.productVariant.title,
      imageUrl:
        component.productVariant.product.featuredMedia?.preview?.image?.url ?? null,
      quantity: component.quantity,
      optionText:
        selectedOptions.length > 0
          ? selectedOptions.map(({ name, value }) => `${name}: ${value}`).join(", ")
          : null,
    };
  });
}

export interface NormalizedProductId {
  numericId: string;
  gid: string;
}

/** Accept the numeric ID used in admin paths and the GID used by extension APIs. */
export function normalizeProductId(value: string): NormalizedProductId | null {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  const gidMatch = /^gid:\/\/shopify\/Product\/(\d+)$/.exec(decoded);
  const numericId = gidMatch?.[1] ?? (/^\d+$/.test(decoded) ? decoded : null);
  return numericId ? { numericId, gid: `gid://shopify/Product/${numericId}` } : null;
}
