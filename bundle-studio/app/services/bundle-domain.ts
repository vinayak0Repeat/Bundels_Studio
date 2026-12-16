/**
 * Domain types and errors for the Bundle Studio bundle service.
 *
 * This module has no dependencies so the validation layer and the GraphQL
 * service layer can both import from it without cycles.
 */

/** Minimal shape of the Admin API client returned by `authenticate.admin()`. */
export interface AdminGraphQLClientLike {
  graphql(
    query: string,
    options?: { variables?: Record<string, unknown> },
  ): Promise<{ json(): Promise<unknown> }>;
}

/** An option mapping requested by the caller for one component product. */
export interface BundleOptionSelectionInput {
  /** Option on the component product (e.g. `gid://shopify/ProductOption/123`). */
  componentOptionId: string;
  /**
   * Name to give the option on the parent bundle product.
   * Defaults to `${component product title} (${option name})` for real
   * options, or the option's own name for the implicit "Title" option of
   * single-variant products.
   */
  name?: string;
  /**
   * Selected option values. Defaults to all of the option's values.
   * Subsets are allowed; the platform stores unselected values with
   * `selectionStatus: DESELECTED`.
   */
  values?: string[];
}

/**
 * "Add quantity as an option": the buyer picks this component's quantity from
 * a parent option (e.g. "Quantity": 1 / 2 / 3) instead of a fixed quantity.
 * Verified on the platform (see docs/IMPLEMENTATION_NOTES.md, Phase 3):
 * mutually exclusive with `quantity` and needs at least two values.
 */
export interface BundleQuantityOptionInput {
  /** Option name on the parent bundle product. Defaults to "Quantity". */
  name?: string;
  /** Quantity values the buyer can choose from. Name defaults to String(quantity). */
  values: { name?: string; quantity: number }[];
}

/** Fully resolved quantity option, ready for the Admin API input. */
export interface NormalizedQuantityOption {
  name: string;
  values: { name: string; quantity: number }[];
}

/**
 * One "combine options with matching names" group: several components whose
 * component options share a name and identical selected values, exposed to
 * the buyer as ONE parent option. Sent via `consolidatedOptions`.
 */
export interface BundleConsolidatedOptionInput {
  /** Name of the single parent option created for the group (e.g. "Color"). */
  optionName: string;
  /**
   * One entry per shared value: every component option in the group is mapped
   * to that value.
   */
  optionSelections: {
    optionValue: string;
    components: { componentOptionId: string; componentOptionValue: string }[];
  }[];
}

/** A component product as provided by the caller (UI or API). */
export interface BundleComponentInput {
  productId: string;
  /** Units of this component per bundle. Default 1; 1..2000. */
  quantity?: number;
  /** Buyer-selectable quantity. Mutually exclusive with `quantity`. */
  quantityOption?: BundleQuantityOptionInput;
  optionSelections?: BundleOptionSelectionInput[];
}

/** A component product fully resolved for the Admin API. */
export interface NormalizedOptionSelection {
  componentOptionId: string;
  name: string;
  values: string[];
}

/** A component after normalization (all options mapped, defaults applied). */
export interface NormalizedComponent {
  productId: string;
  /** Fixed units per bundle; null when `quantityOption` is present. */
  quantity: number | null;
  quantityOption?: NormalizedQuantityOption;
  optionSelections: NormalizedOptionSelection[];
}

/** Live Admin API data for a component product, needed to build bundle inputs. */
export interface ComponentProductData {
  id: string;
  title: string;
  options: {
    id: string;
    name: string;
    optionValues: { name: string }[];
  }[];
}

/** Platform counters for a bundle, matching how the first-party app counts. */
export interface BundleCounts {
  /** Component entries (after merging duplicates). Max 30. */
  products: number;
  /**
   * Parent options that will be created: one per multi-value mapping, one per
   * combined (consolidated) group, and one per quantity option. Max 3.
   */
  options: number;
  /** Variants that will result (product of selected value counts and quantity option value counts). Max 2048. */
  variants: number;
}

/** A Shopify `UserError` payload, surfaced verbatim. */
export interface ShopifyUserError {
  field: string[] | null;
  message: string;
  code?: string | null;
}

/** A local validation failure, with the offending input field. */
export interface BundleValidationIssue {
  field: string;
  message: string;
}

/** Input rejected locally before any Admin API call. */
export class BundleValidationError extends Error {
  readonly issues: BundleValidationIssue[];

  constructor(issues: BundleValidationIssue[]) {
    super(
      issues.length === 1
        ? issues[0]!.message
        : issues.map((issue) => issue.message).join(" "),
    );
    this.name = "BundleValidationError";
    this.issues = issues;
  }
}

/** Admin API `userErrors`, verbatim (from the mutation or the async operation). */
export class BundleUserError extends Error {
  readonly userErrors: ShopifyUserError[];

  constructor(userErrors: ShopifyUserError[]) {
    super(userErrors.map((error) => error.message).join(" | "));
    this.name = "BundleUserError";
    this.userErrors = userErrors;
  }
}

/** The async ProductBundleOperation did not finish within the timeout. */
export class BundleOperationTimeoutError extends Error {
  constructor(
    readonly operationId: string,
    readonly timeoutMs: number,
  ) {
    super(
      `The bundle operation ${operationId} did not complete within ${timeoutMs} ms.`,
    );
    this.name = "BundleOperationTimeoutError";
  }
}

/** The async operation completed but did not return a usable product. */
export class BundleOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BundleOperationError";
  }
}

/** Transport-level or GraphQL `errors` (not `userErrors`). */
export class BundleGraphQLError extends Error {
  constructor(
    message: string,
    readonly errors: unknown[] = [],
  ) {
    super(message);
    this.name = "BundleGraphQLError";
  }
}
