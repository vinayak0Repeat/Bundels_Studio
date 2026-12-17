import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BundleEditor } from "../app/components/BundleEditor";

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => new Proxy({}, {
    get(_target, property) {
      throw new Error(`App Bridge property read during render: ${String(property)}`);
    },
  }),
}));

vi.mock("react-router", () => ({
  Link: "a",
  useBlocker: () => ({ state: "unblocked" }),
  useFetcher: () => ({ state: "idle", data: undefined, submit() {} }),
  useNavigate: () => () => {},
  useRevalidator: () => ({ revalidate() {} }),
}));

describe("BundleEditor server rendering", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["create", "edit"] as const)("does not read App Bridge properties in %s mode", (mode) => {
    const html = renderToString(createElement(BundleEditor, {
      mode,
      initialTitle: "",
      initialComponents: [],
      eligible: true,
      ineligibilityReason: null,
    }));

    expect(html).toContain("Components");
    if (mode === "create") expect(html).toContain("Select products");
  });
});
