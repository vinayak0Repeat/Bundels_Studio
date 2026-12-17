import {
  analyzeConsolidation,
  normalizeComponents,
} from "../services/bundle-validation";
import { toBundleComponentInputs } from "../services/bundle-form.shared";
import type { BundleDraftComponent } from "../services/bundle-form.shared";

export interface BundleOptionSummary {
  name: string;
  values: string[];
}

/** Build the parent product options using the same normalization as submission. */
export function buildBundleOptionsSummary(
  components: BundleDraftComponent[],
  combineOptions: boolean,
): BundleOptionSummary[] {
  const productsById = new Map(components.map((component) => [component.id, {
    id: component.id,
    title: component.title,
    options: component.options,
  }]));
  const normalized = normalizeComponents(toBundleComponentInputs(components), productsById);
  const analysis = analyzeConsolidation(normalized.components, productsById, combineOptions);
  const options = new Map<string, string[]>();

  for (const component of analysis.components) {
    for (const selection of component.optionSelections) {
      if (selection.values.length >= 2 && !options.has(selection.name)) {
        options.set(selection.name, selection.values);
      }
    }
    if (component.quantityOption && !options.has(component.quantityOption.name)) {
      options.set(
        component.quantityOption.name,
        component.quantityOption.values.map((value) => value.name),
      );
    }
  }

  return [...options].map(([name, values]) => ({ name, values }));
}
