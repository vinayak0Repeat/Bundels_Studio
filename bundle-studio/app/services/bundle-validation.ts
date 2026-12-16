/**
 * Bundle input validation and normalization.
 *
 * Pure functions: no Admin API, no database. The caller fetches live product
 * data (`ComponentProductData`) and passes it in, which keeps this module
 * unit-testable.
 *
 * Rules verified against the live platform on barcode-studio-dev (see
 * docs/IMPLEMENTATION_NOTES.md, Phase 3):
 *
 * - Every option of every component product must be mapped, including the
 *   implicit "Title: Default Title" option of single-variant products. An
 *   empty `optionSelections` array is rejected by the platform.
 * - A mapping with >= 2 selected values creates one option on the parent
 *   bundle product (a buyer-facing selector). Mappings with 1 selected value
 *   create no parent option (nothing to choose).
 * - `quantity` and `quantityOption` on the same component are rejected by the
 *   platform at GraphQL request level ("Exactly one input is required.
 *   Either quantity or quantity_option."), so they must never both be sent.
 * - A quantity option needs at least two values ("Quantity options must have
 *   at least two values."). A quantity option counts as ONE parent option and
 *   multiplies the variant count by its value count.
 * - Two components whose parent option names collide fail asynchronously with
 *   an opaque GENERIC_ERROR. Duplicate entries of the same product with the
 *   same selections are therefore merged into one component with summed
 *   quantity (this is how multipacks are modeled: 1 component, quantity > 1).
 * - Same-product entries with different selections are kept as separate
 *   components (a fixed combination), and their parent option names use the
 *   first-party duplicate convention: `<Product title> (2) (<Option name>)`.
 * - Sharing one parent option name across components only works when
 *   `consolidatedOptions` is sent ("Combine options with matching names");
 *   without it the platform fails asynchronously. A combined group counts as
 *   ONE option and multiplies the variant count once (by the shared value
 *   count). Groups whose value sets differ are never combined.
 */
import {
  BundleComponentInput,
  BundleConsolidatedOptionInput,
  BundleCounts,
  BundleValidationIssue,
  BundleValidationError,
  ComponentProductData,
  NormalizedComponent,
  NormalizedOptionSelection,
  NormalizedQuantityOption,
} from "./bundle-domain";

export const LIMITS = {
  /** Max component products per bundle. */
  maxComponents: 30,
  /** Max units per component (fixed quantity or one quantity option value). */
  maxQuantity: 2000,
  /** Max options on the parent bundle product. */
  maxOptions: 3,
  /** Max variants on the parent bundle product. */
  maxVariants: 2048,
  /** Minimum total units across components (a multipack of 1 x qty 2 counts). */
  minUnits: 2,
} as const;

/** Default parent option name for quantity options (first-party convention). */
export const DEFAULT_QUANTITY_OPTION_NAME = "Quantity";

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

/**
 * Parent option name for the n-th copy of a product, mirroring the
 * first-party "Duplicate product" convention observed on "REF Duplicate":
 * first copy unsuffixed, later copies "The Complete Snowboard (2) (Color)".
 */
export function duplicateOptionName(
  product: ComponentProductData,
  option: { name: string; optionValues: { name: string }[] },
  copy: number,
): string {
  return isImplicitTitleOption(product, option)
    ? option.name
    : `${product.title} (${copy}) (${option.name})`;
}

/** Normalize one raw quantity option; collects issues instead of failing fast. */
function normalizeQuantityOption(
  rawQuantityOption: NonNullable<BundleComponentInput["quantityOption"]>,
  product: ComponentProductData,
  field: string,
  issues: BundleValidationIssue[],
): NormalizedQuantityOption | null {
  const values: NormalizedQuantityOption["values"] = [];
  for (const [index, value] of rawQuantityOption.values.entries()) {
    const quantity = value.quantity;
    if (!Number.isInteger(quantity) || quantity < 1) {
      issues.push({
        field: `${field}.quantityOption.values[${index}].quantity`,
        message: `Quantities for the quantity option of "${product.title}" must be whole numbers of at least 1.`,
      });
    }
    if (quantity > LIMITS.maxQuantity) {
      issues.push({
        field: `${field}.quantityOption.values[${index}].quantity`,
        message: `Quantities for the quantity option of "${product.title}" cannot be greater than ${LIMITS.maxQuantity}.`,
      });
    }
    values.push({
      name: value.name ?? String(quantity),
      quantity,
    });
  }
  if (rawQuantityOption.values.length < 2) {
    issues.push({
      field: `${field}.quantityOption`,
      message: `The quantity option for "${product.title}" needs at least 2 quantities to choose from (the platform rejects fewer).`,
    });
  }
  const names = values.map((value) => value.name);
  if (new Set(names).size !== names.length) {
    issues.push({
      field: `${field}.quantityOption`,
      message: `The quantity option for "${product.title}" has duplicate values.`,
    });
  }
  if (values.length === 0) return null;
  return {
    name: rawQuantityOption.name?.trim() || DEFAULT_QUANTITY_OPTION_NAME,
    values,
  };
}

interface NormalizationResult {
  components: NormalizedComponent[];
  issues: BundleValidationIssue[];
}

/**
 * Normalize raw component inputs into Admin API shape:
 * fill defaults, check option coverage and values, validate quantity
 * options, merge duplicates, and disambiguate colliding parent option names.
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

    // Fixed quantity and a quantity option are mutually exclusive on the
    // platform (the whole mutation is rejected otherwise), so never send both.
    let quantityOption: NormalizedQuantityOption | undefined;
    if (raw.quantityOption) {
      const normalizedQuantityOption = normalizeQuantityOption(
        raw.quantityOption,
        product,
        `components[${index}]`,
        issues,
      );
      if (normalizedQuantityOption) quantityOption = normalizedQuantityOption;
      if (raw.quantity !== undefined && raw.quantity !== null) {
        issues.push({
          field: `components[${index}].quantity`,
          message: `"${product.title}" cannot have both a fixed quantity and a quantity as an option. Choose one.`,
        });
      }
    }

    const quantity = raw.quantityOption
      ? null
      : (raw.quantity ?? 1);
    if (quantity !== null) {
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

    resolved.push({
      productId: raw.productId,
      quantity,
      ...(quantityOption ? { quantityOption } : {}),
      optionSelections,
    });
  });

  // Merge duplicate entries: same product, same option names, same values
  // and the same quantity option. This is how multipacks are modeled
  // (1 component with summed quantity), and it avoids the platform's async
  // name-collision failure. Identical quantity-option entries collapse into
  // one (their selected quantity shape is identical).
  const merged: NormalizedComponent[] = [];
  for (const component of resolved) {
    const equivalent = merged.find(
      (candidate) =>
        candidate.productId === component.productId &&
        quantityOptionsEqual(candidate.quantityOption, component.quantityOption) &&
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
      // Two fixed-quantity rows sum into a multipack; quantity-option rows
      // keep their (identical) option and stay quantity-less.
      if (equivalent.quantity !== null && component.quantity !== null) {
        equivalent.quantity += component.quantity;
      }
    } else {
      merged.push(component);
    }
  }

  // Parent options only exist for mappings with >= 2 selected values, and for
  // quantity options; their names must be unique across the bundle (all of
  // them become options on the same parent product). Disambiguate collisions
  // with the first-party duplicate convention ("<Title> (2) (<Option>)"),
  // falling back to a numeric suffix for custom names.
  const seenNames = new Set<string>();
  const uniqueName = (name: string, rename: (copy: number) => string): string => {
    if (!seenNames.has(name)) {
      seenNames.add(name);
      return name;
    }
    let copy = 2;
    let candidate = rename(copy);
    while (seenNames.has(candidate)) {
      copy += 1;
      candidate = rename(copy);
    }
    seenNames.add(candidate);
    return candidate;
  };
  for (const component of merged) {
    const product = productsById.get(component.productId);
    for (const selection of component.optionSelections) {
      if (selection.values.length < 2) continue;
      const option = product?.options.find(
        (candidate) => candidate.id === selection.componentOptionId,
      );
      selection.name = uniqueName(selection.name, (copy) =>
        option && product && selection.name === defaultOptionName(product, option)
          ? duplicateOptionName(product, option, copy)
          : `${selection.name} ${copy}`,
      );
    }
    if (component.quantityOption) {
      const originalName = component.quantityOption.name;
      component.quantityOption.name = uniqueName(
        originalName,
        (copy) => `${originalName} ${copy}`,
      );
    }
  }

  return { components: merged, issues };
}

function quantityOptionsEqual(
  a: NormalizedQuantityOption | undefined,
  b: NormalizedQuantityOption | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.name === b.name &&
    a.values.length === b.values.length &&
    a.values.every(
      (value, index) =>
        b.values[index]!.name === value.name &&
        b.values[index]!.quantity === value.quantity,
    )
  );
}

/** A group of component-option mappings that share a name and identical values. */
export interface ConsolidationGroup {
  /** The shared component option name, used as the parent option name. */
  optionName: string;
  /** The identical selected values shared by every mapping in the group. */
  values: string[];
  /** The component options (one per component) in the group. */
  componentOptionIds: string[];
  /** Titles of the distinct component products, for UI messages. */
  productTitles: string[];
}

/** A same-name group that cannot be combined, with the reason (for UI messages). */
export interface BlockedConsolidationGroup {
  optionName: string;
  productTitles: string[];
  reason: string;
}

export interface ConsolidationAnalysis {
  /** Derived Admin API consolidatedOptions (empty when nothing is combinable). */
  consolidatedOptions: BundleConsolidatedOptionInput[];
  /** Groups that would be combined. */
  combinableGroups: ConsolidationGroup[];
  /** Same-name groups that cannot be combined and why. */
  blockedGroups: BlockedConsolidationGroup[];
  /**
   * The components with parent option names rewritten for the combination
   * (grouped mappings all use the shared option name). Same objects as the
   * input when combining is off.
   */
  components: NormalizedComponent[];
}

/**
 * Analyze "Combine options with matching names" for a normalized component
 * list (see docs/IMPLEMENTATION_NOTES.md, Phase 3 probes C1-C6):
 *
 * - A group is combinable when >= 2 components map a REAL product option with
 *   the same option name to identical selected values (>= 2 values), and no
 *   product appears twice (a duplicated row would send the same
 *   componentOptionId twice inside one consolidated value, which is
 *   untested platform behavior).
 * - When `combineOptions` is true, combinable groups' mapping names are all
 *   set to the shared option name and the consolidatedOptions input is
 *   derived; sending shared names WITHOUT this input fails asynchronously.
 * - Same-name groups with differing values are never combined: the platform
 *   silently drops the unconsolidated values instead.
 */
export function analyzeConsolidation(
  components: NormalizedComponent[],
  productsById: Map<string, ComponentProductData>,
  combineOptions: boolean,
): ConsolidationAnalysis {
  // bucket real-option multi-value mappings by component option name
  const byOptionName = new Map<
    string,
    {
      productId: string;
      productTitle: string;
      componentOptionId: string;
      /** Values in the component's natural order (kept for the parent option). */
      values: string[];
      /** Sorted signature used to compare value sets. */
      valuesSignature: string;
      selection: NormalizedOptionSelection;
    }[]
  >();
  for (const component of components) {
    const product = productsById.get(component.productId);
    if (!product) continue;
    for (const selection of component.optionSelections) {
      if (selection.values.length < 2) continue;
      const option = product.options.find(
        (candidate) => candidate.id === selection.componentOptionId,
      );
      if (!option || isImplicitTitleOption(product, option)) continue;
      const bucket = byOptionName.get(option.name) ?? [];
      bucket.push({
        productId: component.productId,
        productTitle: product.title,
        componentOptionId: selection.componentOptionId,
        values: selection.values,
        valuesSignature: [...selection.values].sort().join("\u0000"),
        selection,
      });
      byOptionName.set(option.name, bucket);
    }
  }

  const combinableGroups: ConsolidationGroup[] = [];
  const blockedGroups: BlockedConsolidationGroup[] = [];
  for (const [optionName, mappings] of byOptionName) {
    if (mappings.length < 2) continue;
    // Subgroup the same-name mappings by identical selected values; each
    // such subgroup combines on its own, so a differing product in the
    // middle doesn't block the rest.
    const subgroups = new Map<string, typeof mappings>();
    for (const mapping of mappings) {
      const bucket = subgroups.get(mapping.valuesSignature) ?? [];
      bucket.push(mapping);
      subgroups.set(mapping.valuesSignature, bucket);
    }
    for (const subgroup of subgroups.values()) {
      const distinctProducts = new Set(subgroup.map((m) => m.productId));
      const titles = [...new Set(subgroup.map((m) => m.productTitle))];
      if (subgroup.length < 2) {
        blockedGroups.push({
          optionName,
          productTitles: titles,
          reason:
            "the selected values differ across these products, and the platform drops values that don't match",
        });
        continue;
      }
      if (distinctProducts.size < subgroup.length) {
        blockedGroups.push({
          optionName,
          productTitles: titles,
          reason:
            "this product appears more than once in the bundle; duplicated rows keep their own options",
        });
        continue;
      }
      combinableGroups.push({
        optionName,
        values: subgroup[0]!.values,
        componentOptionIds: subgroup.map((m) => m.componentOptionId),
        productTitles: titles,
      });
    }
  }

  const consolidatedOptions: BundleConsolidatedOptionInput[] = [];
  if (combineOptions && combinableGroups.length > 0) {
    for (const group of combinableGroups) {
      // rewrite mapping names so every grouped mapping targets the shared name
      for (const component of components) {
        for (const selection of component.optionSelections) {
          if (group.componentOptionIds.includes(selection.componentOptionId)) {
            selection.name = group.optionName;
          }
        }
      }
      consolidatedOptions.push({
        optionName: group.optionName,
        optionSelections: group.values.map((value) => ({
          optionValue: value,
          components: group.componentOptionIds.map((componentOptionId) => ({
            componentOptionId,
            componentOptionValue: value,
          })),
        })),
      });
    }
  }

  return {
    consolidatedOptions,
    combinableGroups,
    blockedGroups: dedupeBlockedGroups(blockedGroups),
    components,
  };
}

function dedupeBlockedGroups(
  groups: BlockedConsolidationGroup[],
): BlockedConsolidationGroup[] {
  const byKey = new Map<string, BlockedConsolidationGroup>();
  for (const group of groups) {
    const key = `${group.optionName}\u0000${group.reason}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.productTitles = [
        ...new Set([...existing.productTitles, ...group.productTitles]),
      ];
    } else {
      byKey.set(key, { ...group, productTitles: [...group.productTitles] });
    }
  }
  return [...byKey.values()];
}

/**
 * Compute the platform counters for a normalized bundle:
 * products (component entries), options (parent options created) and
 * variants (product of selected value counts).
 *
 * - A multi-value mapping that is not part of a combined group creates one
 *   option and multiplies the variants by its selected value count.
 * - A combined (consolidated) group counts as ONE option and multiplies the
 *   variants ONCE, by its shared value count.
 * - A quantity option counts as ONE option and multiplies the variants by
 *   its value count (verified: Color x {1,2} -> 2 options, 4 variants).
 */
export function computeBundleCounts(
  components: NormalizedComponent[],
  productsById: Map<string, ComponentProductData>,
  consolidatedOptions: BundleConsolidatedOptionInput[] = [],
): BundleCounts {
  const consolidatedOptionIds = new Set(
    consolidatedOptions.flatMap((option) =>
      option.optionSelections.flatMap((selection) =>
        selection.components.map((component) => component.componentOptionId),
      ),
    ),
  );
  let options = 0;
  let variants = 1;
  for (const component of components) {
    for (const selection of component.optionSelections) {
      if (selection.values.length < 2) continue;
      if (consolidatedOptionIds.has(selection.componentOptionId)) continue;
      options += 1;
      variants *= selection.values.length;
    }
    if (component.quantityOption) {
      options += 1;
      variants *= component.quantityOption.values.length;
    }
  }
  for (const group of consolidatedOptions) {
    options += 1;
    variants *= group.optionSelections.length;
  }
  return {
    products: components.length,
    options,
    variants: components.length === 0 ? 0 : variants,
  };
}

/** Minimum total units a buyer can receive (fixed quantities + smallest quantity option values). */
function minimumTotalUnits(components: NormalizedComponent[]): number {
  let total = 0;
  for (const component of components) {
    if (component.quantity !== null) {
      total += component.quantity;
    } else if (component.quantityOption) {
      total += Math.min(
        ...component.quantityOption.values.map((value) => value.quantity),
      );
    }
  }
  return total;
}

export interface ValidatedBundle {
  components: NormalizedComponent[];
  /** Derived "combine options" groups to send with the mutation. */
  consolidatedOptions: BundleConsolidatedOptionInput[];
  counts: BundleCounts;
}

/**
 * Validate a whole bundle input. Throws {@link BundleValidationError} with
 * every issue on failure; returns the normalized components, the derived
 * consolidated options and the platform counters on success.
 */
export function validateBundleInput({
  title,
  components,
  productsById,
  combineOptions = false,
}: {
  title: string;
  components: BundleComponentInput[];
  productsById: Map<string, ComponentProductData>;
  /** "Combine options with matching names" toggle state. */
  combineOptions?: boolean;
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
      if (component.quantity !== null && component.quantity > LIMITS.maxQuantity) {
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

  const totalUnits = minimumTotalUnits(normalized);
  if (totalUnits < LIMITS.minUnits) {
    issues.push({
      field: "components",
      message: `A bundle needs at least ${LIMITS.minUnits} items in total. Increase a product's quantity to create a multipack.`,
    });
  }

  const analysis = analyzeConsolidation(normalized, productsById, combineOptions);
  const counts = computeBundleCounts(
    analysis.components,
    productsById,
    analysis.consolidatedOptions,
  );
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

  return {
    components: analysis.components,
    consolidatedOptions: analysis.consolidatedOptions,
    counts,
  };
}
