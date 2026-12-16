import {
  BundleGraphQLError,
  BundleOperationError,
  BundleUserError,
  BundleValidationError,
} from "./bundle-domain.server";
import type { BundleComponentInput, ShopifyUserError } from "./bundle-domain.server";

export function parseBundleComponents(value: FormDataEntryValue | null): BundleComponentInput[] {
  if (typeof value !== "string") {
    throw new BundleValidationError([
      { field: "components", message: "Add at least one product to the bundle." },
    ]);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new BundleValidationError([
      { field: "components", message: "The selected products could not be read." },
    ]);
  }
  if (!Array.isArray(parsed)) {
    throw new BundleValidationError([
      { field: "components", message: "The selected products could not be read." },
    ]);
  }

  return parsed.map((component, index) => {
    if (!component || typeof component !== "object") {
      throw new BundleValidationError([
        { field: `components[${index}]`, message: "A selected product is invalid." },
      ]);
    }
    const item = component as Record<string, unknown>;
    if (typeof item.productId !== "string") {
      throw new BundleValidationError([
        { field: `components[${index}].productId`, message: "Select a valid product." },
      ]);
    }
    const quantity = item.quantity === undefined || item.quantity === null
      ? undefined
      : Number(item.quantity);

    const quantityOption = parseQuantityOption(item.quantityOption, index);

    const optionSelections = Array.isArray(item.optionSelections)
      ? item.optionSelections.map((selection, selectionIndex) => {
          if (!selection || typeof selection !== "object") {
            throw new BundleValidationError([
              {
                field: `components[${index}].optionSelections[${selectionIndex}]`,
                message: "An option selection is invalid.",
              },
            ]);
          }
          const option = selection as Record<string, unknown>;
          if (
            typeof option.componentOptionId !== "string" ||
            (option.name !== undefined && typeof option.name !== "string") ||
            !Array.isArray(option.values) ||
            !option.values.every((value) => typeof value === "string")
          ) {
            throw new BundleValidationError([
              {
                field: `components[${index}].optionSelections[${selectionIndex}]`,
                message: "An option selection is invalid.",
              },
            ]);
          }
          return {
            componentOptionId: option.componentOptionId,
            ...(typeof option.name === "string" ? { name: option.name } : {}),
            values: option.values as string[],
          };
        })
      : undefined;

    return {
      productId: item.productId,
      ...(quantity !== undefined ? { quantity } : {}),
      ...(quantityOption ? { quantityOption } : {}),
      ...(optionSelections ? { optionSelections } : {}),
    };
  });
}

function parseQuantityOption(
  value: unknown,
  componentIndex: number,
): BundleComponentInput["quantityOption"] | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || !Array.isArray((value as Record<string, unknown>).values)) {
    throw new BundleValidationError([
      {
        field: `components[${componentIndex}].quantityOption`,
        message: "The quantity option is invalid.",
      },
    ]);
  }
  const option = value as Record<string, unknown> & {
    values: unknown[];
  };
  if (option.name !== undefined && typeof option.name !== "string") {
    throw new BundleValidationError([
      {
        field: `components[${componentIndex}].quantityOption`,
        message: "The quantity option is invalid.",
      },
    ]);
  }
  return {
    ...(typeof option.name === "string" ? { name: option.name } : {}),
    values: option.values.map((entry) => {
      if (!entry || typeof entry !== "object") {
        throw new BundleValidationError([
          {
            field: `components[${componentIndex}].quantityOption`,
            message: "The quantity option is invalid.",
          },
        ]);
      }
      const item = entry as Record<string, unknown>;
      if (typeof item.quantity !== "number") {
        throw new BundleValidationError([
          {
            field: `components[${componentIndex}].quantityOption`,
            message: "The quantity option is invalid.",
          },
        ]);
      }
      return {
        ...(typeof item.name === "string" ? { name: item.name } : {}),
        quantity: item.quantity,
      };
    }),
  };
}

/** Parse the "Combine options with matching names" toggle from form data. */
export function parseCombineOptions(value: FormDataEntryValue | null): boolean {
  return value === "true" || value === "on";
}

export function serializeBundleError(error: unknown): {
  ok: false;
  message?: string;
  issues?: { field: string; message: string }[];
  userErrors?: ShopifyUserError[];
} {
  if (error instanceof BundleValidationError) {
    return { ok: false, message: error.message, issues: error.issues };
  }
  if (error instanceof BundleUserError) {
    return { ok: false, userErrors: error.userErrors };
  }
  if (error instanceof BundleGraphQLError || error instanceof BundleOperationError) {
    return { ok: false, message: error.message };
  }
  return {
    ok: false,
    message: error instanceof Error ? error.message : "The bundle could not be saved.",
  };
}

export function productGidFromRouteParam(id: string | undefined): string {
  if (!id || !/^\d+$/.test(id)) {
    throw new Response("Bundle not found", { status: 404 });
  }
  return `gid://shopify/Product/${id}`;
}

export function productAdminUrl(shop: string, productId: string): string {
  const storeSlug = shop.replace(/\.myshopify\.com$/i, "");
  const numericId = productId.split("/").at(-1);
  return `https://admin.shopify.com/store/${encodeURIComponent(storeSlug)}/products/${encodeURIComponent(numericId ?? "")}`;
}
