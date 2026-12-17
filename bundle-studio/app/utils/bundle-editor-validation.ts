import type { BundleValidationIssue } from "../services/bundle-domain";

/**
 * Form-level validation timing for the bundle editor: nothing is shown
 * until the merchant has attempted to save at least once; from then on
 * the issues update live and disappear as the draft is fixed.
 *
 * `submitAttempts` counts presses of "Save and continue" (create page)
 * or "Save changes" (edit page); the first press makes validation
 * visible. The submit guard itself is unchanged — this only controls
 * when issues are rendered.
 */
export function visibleBundleValidationIssues(
  submitAttempts: number,
  issues: readonly BundleValidationIssue[],
): BundleValidationIssue[] {
  return submitAttempts > 0 ? [...issues] : [];
}

/**
 * Error for the title text field, gated like the issue list: hidden
 * before the first save attempt, then shown (and cleared) live.
 */
export function bundleTitleIssue(
  submitAttempts: number,
  title: string,
  issues: readonly BundleValidationIssue[],
): BundleValidationIssue | undefined {
  if (submitAttempts === 0) return undefined;
  return (
    issues.find((issue) => issue.field === "title")
    ?? (!title.trim()
      ? { field: "title", message: "Title is required." }
      : undefined)
  );
}
