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

/** A component product as provided by the caller (UI or API). */
export interface BundleComponentInput {
  productId: string;
  /** Units of this component per bundle. Default 1; 1..2000. */
  quantity?: number;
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
  quantity: number;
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
  /** Parent options that will be created (mappings with >= 2 selected values). Max 3. */
  options: number;
  /** Variants that will result (product of selected value counts). Max 2048. */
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
