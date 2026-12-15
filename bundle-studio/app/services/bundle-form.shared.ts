import type {
  BundleComponentInput,
  BundleOptionSelectionInput,
  BundleCounts,
  ComponentProductData,
  BundleValidationIssue,
} from "./bundle-domain";
import { BundleValidationError } from "./bundle-domain";
import {
  computeBundleCounts,
  normalizeComponents,
  validateBundleInput,
} from "./bundle-validation";

export interface BundleDraftComponent extends ComponentProductData {
  imageUrl: string | null;
  quantity: number;
  /** Omitted for newly picked products, which use all option values by default. */
  optionSelections?: BundleOptionSelectionInput[];
}

export function toBundleComponentInputs(
  components: BundleDraftComponent[],
): BundleComponentInput[] {
  return components.map(({ id, quantity, optionSelections }) => ({
    productId: id,
    quantity,
    ...(optionSelections ? { optionSelections } : {}),
  }));
}

export interface BundleDraftPreview {
  counts: BundleCounts;
  issues: BundleValidationIssue[];
}

/** Uses the same normalization, validation, and variant-count logic as createBundle. */
export function previewBundleDraft(
  title: string,
  components: BundleDraftComponent[],
): BundleDraftPreview {
  const productsById = new Map(
    components.map((component) => [
      component.id,
      {
        id: component.id,
        title: component.title,
        options: component.options,
      },
    ]),
  );
  const inputs = toBundleComponentInputs(components);
  const normalized = normalizeComponents(inputs, productsById);
  const counts = computeBundleCounts(normalized.components, productsById);

  try {
    validateBundleInput({ title, components: inputs, productsById });
    return { counts, issues: [] };
  } catch (error) {
    if (error instanceof BundleValidationError) {
      return { counts, issues: error.issues };
    }
    throw error;
  }
}
