import { describe, expect, it } from "vitest";
import type { BundleValidationIssue } from "../app/services/bundle-domain";
import {
  bundleTitleIssue,
  visibleBundleValidationIssues,
} from "../app/utils/bundle-editor-validation";

const MIN_UNITS: BundleValidationIssue = {
  field: "components",
  message:
    "A bundle needs at least 2 items in total. Increase a product's quantity to create a multipack.",
};

const TITLE: BundleValidationIssue = {
  field: "title",
  message: "Title is required.",
};

describe("bundle editor validation visibility", () => {
  it("shows nothing while the merchant is still building (before any attempt)", () => {
    expect(visibleBundleValidationIssues(0, [MIN_UNITS, TITLE])).toEqual([]);
  });

  it("shows every form-level issue after the first save attempt", () => {
    const issues = [MIN_UNITS, TITLE];
    expect(visibleBundleValidationIssues(1, issues)).toEqual(issues);
  });

  it("keeps validation visible after later attempts", () => {
    const issues = [MIN_UNITS];
    expect(visibleBundleValidationIssues(3, issues)).toEqual(issues);
  });

  it("updates live once visible: issues disappear as the draft is fixed", () => {
    expect(visibleBundleValidationIssues(1, [])).toEqual([]);
    const remaining = [TITLE];
    expect(visibleBundleValidationIssues(1, remaining)).toEqual(remaining);
  });

  it("returns a copy so the caller's issue list cannot be mutated", () => {
    const issues = [MIN_UNITS];
    expect(visibleBundleValidationIssues(1, issues)).not.toBe(issues);
  });

  it("hides the title field error before the first attempt", () => {
    expect(bundleTitleIssue(0, "", [TITLE])).toBeUndefined();
  });

  it("shows the title field error after an attempt with an empty title", () => {
    expect(bundleTitleIssue(1, "", [])).toEqual(TITLE);
    expect(bundleTitleIssue(2, "   ", [])).toEqual(TITLE);
  });

  it("prefers the reported title issue when one is present", () => {
    expect(bundleTitleIssue(1, "", [MIN_UNITS, TITLE])).toEqual(TITLE);
  });

  it("clears the title field error once a title is entered", () => {
    expect(bundleTitleIssue(1, "Snowboard set", [MIN_UNITS])).toBeUndefined();
  });
});
