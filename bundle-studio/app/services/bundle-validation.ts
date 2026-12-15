/**
 * Bundle input validation and normalization.
 *
 * Pure functions: no Admin API, no database. The caller fetches live product
 * data (`ComponentProductData`) and passes it in, which keeps this module
 * unit-testable.
 *
 * Rules verified against the live platform on barcode-studio-dev (see
 * docs/IMPLEMENTATION_NOTES.md):
 *
 * - Every option of every component product must be mapped, including the
 *   implicit "Title: Default Title" option of single-variant products. An
 *   empty `optionSelections` array is rejected by the platform.
 * - A mapping with >= 2 selected values creates one option on the parent
 *   bundle product (a buyer-facing selector). Mappings with 1 selected value
 *   create no parent option (nothing to choose).
 * - Two components whose parent option names collide fail asynchronously with
 *   an opaque GENERIC_ERROR. Duplicate entries of the same product with the
 *   same selections are therefore merged into one component with summed
 *   quantity (this is how multipacks are modeled: 1 component, quantity > 1).
 * - Same-product entries with different selections are kept as separate
 *   components (a fixed combination), and their parent option names are
 *   auto-suffixed to avoid collisions.
 */
import {
  BundleComponentInput,
  BundleCounts,
  BundleValidationIssue,
  BundleValidationError,
  ComponentProductData,
  NormalizedComponent,
} from "./bundle-domain";

export const LIMITS = {
  /** Max component products per bundle. */
  maxComponents: 30,
  /** Max units per component. Enforced by the platform too. */
  maxQuantity: 2000,
  /** Max options on the parent bundle product. */
  maxOptions: 3,
  /** Max variants on the parent bundle product. */
  maxVariants: 2048,
  /** Minimum total units across components (a multipack of 1 x qty 2 counts). */
  minUnits: 2,
} as const;

/** True for the implicit "Title: Default Title" option of single-variant products. */
export function isImplicitTitleOption(
  product: ComponentProductData,
  option: { name: string; optionValues: { name: string }[] },
): boolean {
  return (
    product.options.length === 1 &&
    option.name === "Title" &&
    option.optionValues.length === 1 &&
    option.optionValues[0]!.name === "Default Title"
  );
}

/** Default name for a mapping, mirroring the first-party Bundles app. */
function defaultOptionName(
  product: ComponentProductData,
  option: { name: string; optionValues: { name: string }[] },
): string {
  // The implicit Title option keeps its own name (verified end-to-end in
  // Phase 0); real options are prefixed with the component product title,
  // e.g. "The Complete Snowboard (Color)" — as observed on bundles created
  // by the first-party app.
  return isImplicitTitleOption(product, option)
    ? option.name
    : `${product.title} (${option.name})`;
}

interface NormalizationResult {
  components: NormalizedComponent[];
  issues: BundleValidationIssue[];
}

/**
 * Normalize raw component inputs into Admin API shape:
 * fill defaults, check option coverage and values, merge duplicates,
 * and disambiguate colliding parent option names.
 *
 * Collects all issues instead of failing fast, so the UI can show them all.
 */
export function normalizeComponents(
  rawComponents: BundleComponentInput[],
  productsById: Map<string, ComponentProductData>,
): NormalizationResult {
  const issues: BundleValidationIssue[] = [];
  const resolved: NormalizedComponent[] = [];

  rawComponents.forEach((raw, index) => {
    const product = productsById.get(raw.productId);
    if (!product) {
      issues.push({
        field: `components[${index}].productId`,
        message: `Product not found: ${raw.productId}`,
      });
      return;
    }

    const quantity = raw.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1) {
      issues.push({
        field: `components[${index}].quantity`,
        message: `Quantity for "${product.title}" must be a whole number of at least 1.`,
      });
    }
    if (quantity > LIMITS.maxQuantity) {
      issues.push({
        field: `components[${index}].quantity`,
        message: `Quantity for "${product.title}" cannot be greater than ${LIMITS.maxQuantity}.`,
      });
    }

    // Caller's explicit selections, keyed by the component product's option.
    const explicitByOptionId = new Map(
      (raw.optionSelections ?? []).map((selection) => [
        selection.componentOptionId,
        selection,
      ]),
    );

    const optionSelections = product.options.map((option) => {
      const explicit = explicitByOptionId.get(option.id);
      const available = option.optionValues.map((value) => value.name);

      const values = explicit?.values ?? available;
      const uniqueValues = [...new Set(values)];
      if (uniqueValues.length !== values.length) {
        issues.push({
          field: `components[${index}].optionSelections`,
          message: `Duplicate values selected for option "${option.name}" of "${product.title}".`,
        });
      }
      const unknownValues = uniqueValues.filter(
        (value) => !available.includes(value),
      );
      if (unknownValues.length > 0) {
        issues.push({
          field: `components[${index}].optionSelections`,
          message: `Value(s) ${unknownValues
            .map((value) => `"${value}"`)
            .join(", ")} don't exist for option "${option.name}" of "${product.title}". Available: ${available.join(", ")}.`,
        });
      }
      const validValues = uniqueValues.filter((value) =>
        available.includes(value),
      );
      if (validValues.length === 0) {
        issues.push({
          field: `components[${index}].optionSelections`,
          message: `Select at least one value for option "${option.name}" of "${product.title}".`,
        });
      }

      return {
        componentOptionId: option.id,
        name: explicit?.name ?? defaultOptionName(product, option),
        values: validValues,
      };
    });

    const extraOptionIds = [...explicitByOptionId.keys()].filter(
      (optionId) => !product.options.some((option) => option.id === optionId),
    );
    if (extraOptionIds.length > 0) {
      issues.push({
        field: `components[${index}].optionSelections`,
        message: `Unknown option(s) for "${product.title}": ${extraOptionIds.join(", ")}.`,
      });
    }

    resolved.push({ productId: raw.productId, quantity, optionSelections });
  });

  // Merge duplicate entries: same product, same option names, same values.
  // This is how multipacks are modeled (1 component with summed quantity),
  // and it avoids the platform's async name-collision failure.
  const merged: NormalizedComponent[] = [];
  for (const component of resolved) {
    const equivalent = merged.find(
      (candidate) =>
        candidate.productId === component.productId &&
        candidate.optionSelections.length ===
          component.optionSelections.length &&
        candidate.optionSelections.every((selection, i) => {
          const other = component.optionSelections[i]!;
          return (
            selection.componentOptionId === other.componentOptionId &&
            selection.name === other.name &&
            selection.values.length === other.values.length &&
            [...selection.values].sort().join("\u0000") ===
              [...other.values].sort().join("\u0000")
          );
        }),
    );
    if (equivalent) {
      equivalent.quantity += component.quantity;
    } else {
      merged.push(component);
    }
  }

  // Parent options only exist for mappings with >= 2 selected values;
  // their names must be unique across the bundle. Disambiguate collisions.
  const seenNames = new Map<string, number>();
  for (const component of merged) {
    for (const selection of component.optionSelections) {
      if (selection.values.length < 2) continue;
      const count = seenNames.get(selection.name) ?? 0;
      if (count > 0) {
        selection.name = `${selection.name} ${count + 1}`;
      }
      seenNames.set(selection.name, count + 1);
    }
  }

  return { components: merged, issues };
}

/**
 * Compute the platform counters for a normalized bundle:
 * products (component entries), options (parent options created) and
 * variants (product of selected value counts).
 */
export function computeBundleCounts(
  components: NormalizedComponent[],
  productsById: Map<string, ComponentProductData>,
): BundleCounts {
  let options = 0;
  let variants = 1;
  for (const component of components) {
    const product = productsById.get(component.productId);
    if (!product) continue;
    for (const selection of component.optionSelections) {
      if (selection.values.length < 2) continue;
      options += 1;
      variants *= selection.values.length;
    }
  }
  return {
    products: components.length,
    options,
    variants: components.length === 0 ? 0 : variants,
  };
}

export interface ValidatedBundle {
  components: NormalizedComponent[];
  counts: BundleCounts;
}

/**
 * Validate a whole bundle input. Throws {@link BundleValidationError} with
 * every issue on failure; returns the normalized components and the platform
 * counters on success.
 */
export function validateBundleInput({
  title,
  components,
  productsById,
}: {
  title: string;
  components: BundleComponentInput[];
  productsById: Map<string, ComponentProductData>;
}): ValidatedBundle {
  const issues: BundleValidationIssue[] = [];

  if (!title || !title.trim()) {
    issues.push({ field: "title", message: "Title is required." });
  }

  if (!components || components.length === 0) {
    issues.push({
      field: "components",
      message: "Add at least one product to the bundle.",
    });
    throw new BundleValidationError(issues);
  }

  const { components: normalized, issues: normalizationIssues } =
    normalizeComponents(components, productsById);
  issues.push(...normalizationIssues);

  // Re-check quantities after merging: duplicate entries can sum past the
  // platform maximum even when each entry alone is within it. (Skip when the
  // raw entries already reported quantity problems.)
  if (!normalizationIssues.some((issue) => issue.field.endsWith(".quantity"))) {
    for (const component of normalized) {
      if (component.quantity > LIMITS.maxQuantity) {
        const product = productsById.get(component.productId);
        issues.push({
          field: "components",
          message: `Quantity for "${product?.title ?? component.productId}" cannot be greater than ${LIMITS.maxQuantity}.`,
        });
      }
    }
  }

  if (normalized.length > LIMITS.maxComponents) {
    issues.push({
      field: "components",
      message: `A bundle can contain at most ${LIMITS.maxComponents} bundled products.`,
    });
  }

  const totalUnits = normalized.reduce(
    (sum, component) => sum + component.quantity,
    0,
  );
  if (totalUnits < LIMITS.minUnits) {
    issues.push({
      field: "components",
      message: `A bundle needs at least ${LIMITS.minUnits} items in total. Increase a product's quantity to create a multipack.`,
    });
  }

  const counts = computeBundleCounts(normalized, productsById);
  if (counts.options > LIMITS.maxOptions) {
    issues.push({
      field: "components",
      message: `A bundle can have at most ${LIMITS.maxOptions} options (currently ${counts.options}).`,
    });
  }
  if (counts.variants > LIMITS.maxVariants) {
    issues.push({
      field: "components",
      message: `A bundle can have at most ${LIMITS.maxVariants} variants (currently ${counts.variants}).`,
    });
  }

  if (issues.length > 0) {
    throw new BundleValidationError(issues);
  }

  return { components: normalized, counts };
}
