import { describe, expect, it } from "vitest";
import { calculateComponentStock } from "../app/services/bundle-stock.shared";

describe("calculateComponentStock", () => {
  it("calculates available bundles by component and marks the zero-stock limit", () => {
    const rows = calculateComponentStock([
      {
        id: "liquid",
        title: "Liquid",
        quantity: 2,
        quantityOptions: null,
        variants: [{ id: "liquid-v", title: "Default Title", available: 11, tracked: true, inventoryPolicy: "DENY" }],
      },
      {
        id: "oxygen",
        title: "Oxygen",
        quantity: 1,
        quantityOptions: null,
        variants: [{ id: "oxygen-v", title: "Default Title", available: 0, tracked: true, inventoryPolicy: "DENY" }],
      },
    ]);
    expect(rows.map((row) => row.bundlesAllowed)).toEqual([5, 0]);
    expect(rows.map((row) => row.limiting)).toEqual([false, true]);
  });

  it("does not constrain bundles for untracked or continue-selling components", () => {
    const rows = calculateComponentStock([
      {
        id: "untracked",
        title: "Untracked",
        quantity: 1,
        quantityOptions: null,
        variants: [{ id: "untracked-v", title: "Default Title", available: null, tracked: false, inventoryPolicy: "DENY" }],
      },
      {
        id: "continue",
        title: "Continue",
        quantity: 2,
        quantityOptions: null,
        variants: [{ id: "continue-v", title: "Default Title", available: 0, tracked: true, inventoryPolicy: "CONTINUE" }],
      },
    ]);
    expect(rows.every((row) => row.unconstrained && row.bundlesAllowed === null && !row.limiting)).toBe(true);
  });

  it("computes each quantity option value independently", () => {
    const rows = calculateComponentStock([{
      id: "liquid",
      title: "Liquid",
      quantity: null,
      quantityOptions: {
        name: "Pack size",
        values: [{ name: "Single", quantity: 1 }, { name: "Triple", quantity: 3 }],
      },
      variants: [{ id: "liquid-v", title: "Default Title", available: 10, tracked: true, inventoryPolicy: "DENY" }],
    }]);
    expect(rows.map((row) => [row.quantityName, row.requiredQuantity, row.bundlesAllowed])).toEqual([
      ["Single", 1, 10],
      ["Triple", 3, 3],
    ]);
  });

  it("uses only component variants selected into the bundle", () => {
    const rows = calculateComponentStock([{
      id: "snowboard",
      title: "Snowboard",
      quantity: 1,
      quantityOptions: null,
      selectedValues: [{ optionName: "Color", values: ["Ice"] }],
      variants: [
        { id: "ice", title: "Ice", available: 4, tracked: true, inventoryPolicy: "DENY", selectedOptions: [{ name: "Color", value: "Ice" }] },
        { id: "dawn", title: "Dawn", available: 100, tracked: true, inventoryPolicy: "DENY", selectedOptions: [{ name: "Color", value: "Dawn" }] },
      ],
    }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ variantTitle: "Ice", available: 4, bundlesAllowed: 4, limiting: true });
  });

  it("does not infer a stock number when Shopify returns null for tracked inventory", () => {
    const [row] = calculateComponentStock([{
      id: "unknown",
      title: "Unknown",
      quantity: 1,
      quantityOptions: null,
      variants: [{ id: "unknown-v", title: "Default Title", available: null, tracked: true, inventoryPolicy: "DENY" }],
    }]);
    expect(row).toMatchObject({ unknown: true, available: null, bundlesAllowed: null, limiting: false });
  });
});
