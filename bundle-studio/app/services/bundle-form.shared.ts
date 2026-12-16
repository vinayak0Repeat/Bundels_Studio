import type {
  BundleComponentInput,
  BundleOptionSelectionInput,
  BundleConsolidatedOptionInput,
  BundleCounts,
  ComponentProductData,
  BundleValidationIssue,
} from "./bundle-domain";
import { BundleValidationError } from "./bundle-domain";
import {
  analyzeConsolidation,
  BlockedConsolidationGroup,
  computeBundleCounts,
  ConsolidationGroup,
  isImplicitTitleOption,
  normalizeComponents,
  validateBundleInput,
} from "./bundle-validation";

export interface BundleDraftComponent extends ComponentProductData {
  imageUrl: string | null;
  quantity: number;
  /** Present when the buyer chooses this component's quantity from an option. */
  quantityOption?: {
    name: string;
    values: { name: string; quantity: number }[];
  };
  /** Omitted for newly picked products, which use all option values by default. */
  optionSelections?: BundleOptionSelectionInput[];
}

export function toBundleComponentInputs(
  components: BundleDraftComponent[],
): BundleComponentInput[] {
  return components.map(({ id, quantity, quantityOption, optionSelections }) => ({
    productId: id,
    // The platform rejects components that send both; a quantity-option row
    // submits only the option.
    ...(quantityOption
      ? { quantityOption }
      : { quantity }),
    ...(optionSelections ? { optionSelections } : {}),
  }));
}

/**
 * Parent option names for a duplicated row, mirroring the first-party
 * convention observed on "REF Duplicate": `<Product title> (2) (<Option>)`.
 * Returns the smallest unused copy number (>= 2) per real option.
 */
export function duplicateOptionSelections(
  source: BundleDraftComponent,
  existingRows: BundleDraftComponent[],
): BundleOptionSelectionInput[] {
  const nextCopyNumber = (optionName: string): number => {
    for (let copy = 2; ; copy++) {
      const alreadyUsed = existingRows.some((row) =>
        (row.optionSelections ?? []).some(
          (selection) =>
            selection.name === `${source.title} (${copy}) (${optionName})`,
        ),
      );
      if (!alreadyUsed) return copy;
    }
  };

  return source.options.map((option) => {
    const implicit = isImplicitTitleOption(source, option);
    const existing = source.optionSelections?.find(
      (selection) => selection.componentOptionId === option.id,
    );
    if (implicit) {
      return {
        componentOptionId: option.id,
        ...(existing?.name ? { name: existing.name } : {}),
        values: existing?.values ?? option.optionValues.map((value) => value.name),
      };
    }
    const copy = nextCopyNumber(option.name);
    return {
      componentOptionId: option.id,
      name: `${source.title} (${copy}) (${option.name})`,
      values: existing?.values ?? option.optionValues.map((value) => value.name),
    };
  });
}

export interface BundleDraftPreview {
  counts: BundleCounts;
  issues: BundleValidationIssue[];
  /** Option-name groups that "Combine options with matching names" would merge. */
  combinableGroups: ConsolidationGroup[];
  /** Same-name groups that cannot be combined, with reasons. */
  blockedGroups: BlockedConsolidationGroup[];
}

/** Uses the same normalization, validation, and counting logic as createBundle. */
export function previewBundleDraft(
  title: string,
  components: BundleDraftComponent[],
  combineOptions = false,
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
  const analysis = analyzeConsolidation(
    normalized.components,
    productsById,
    combineOptions,
  );
  const counts = computeBundleCounts(
    analysis.components,
    productsById,
    analysis.consolidatedOptions,
  );

  try {
    validateBundleInput({
      title,
      components: inputs,
      productsById,
      combineOptions,
    });
    return {
      counts,
      issues: [],
      combinableGroups: analysis.combinableGroups,
      blockedGroups: analysis.blockedGroups,
    };
  } catch (error) {
    if (error instanceof BundleValidationError) {
      return {
        counts,
        issues: error.issues,
        combinableGroups: analysis.combinableGroups,
        blockedGroups: analysis.blockedGroups,
      };
    }
    throw error;
  }
}

/** Payload sent to the create/edit actions (JSON-encoded in the form). */
export interface BundleFormPayload {
  title: string;
  components: BundleComponentInput[];
  combineOptions: boolean;
}

export function buildBundleFormPayload(
  title: string,
  components: BundleDraftComponent[],
  combineOptions: boolean,
): BundleFormPayload {
  return {
    title,
    components: toBundleComponentInputs(components),
    combineOptions,
  };
}

/** Signature used to detect real component changes on the edit page. */
export function bundleComponentsSignature(
  components: BundleDraftComponent[],
  combineOptions: boolean,
): string {
  return JSON.stringify({
    components: toBundleComponentInputs(components),
    combineOptions,
  });
}

export type { BundleConsolidatedOptionInput };
