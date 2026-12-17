import { describe, expect, it } from "vitest";
import { formatShopCurrency, formatShopPriceRange } from "../app/services/dashboard-format.shared";

describe("dashboard currency formatting", () => {
  it("uses the narrow currency symbol for shop money", () => {
    expect(formatShopCurrency(1774.95, "USD")).toBe("$1,774.95");
    expect(formatShopCurrency(0, "USD")).toBe("$0");
  });

  it("formats one price or a min to max range", () => {
    expect(formatShopPriceRange({ min: "1774.95", max: "1774.95" }, "USD")).toBe("$1,774.95");
    expect(formatShopPriceRange({ min: "1774.95", max: "3274.85" }, "USD")).toBe("$1,774.95 - $3,274.85");
  });
});
