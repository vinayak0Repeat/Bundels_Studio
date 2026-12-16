# Phase 4: Bundled products card

## What shipped

- Added `bundle-studio-bundled-products`, a product configuration UI extension using Shopify API version `2026-10`.
- Registered both `admin.product-details.configuration.render` and `admin.product-variant-details.configuration.render` targets.
- Product details display each component's image, title, fixed quantity or quantity-option values, selected option mappings, and variant count.
- Variant details use Shopify's resolved `productVariantComponents` rows to show the exact component variants and quantities for the selected parent variant. Duplicate product rows remain separate.
- The extension edit URL opens `/app/bundles/products/{product_id}`. The authenticated route redirects Bundle Studio records to the existing numeric-ID editor and provides a return link for unmanaged products.
- Added pure-function tests for component summaries, quantity options, variant-specific resolution, and numeric/GID product ID normalization.

## Verification

- `npm run typecheck --workspace=extensions/bundle-studio-bundled-products`
- `npm test -- --run tests/phase4-bundle-summary.test.ts` (4 tests passed)
- `npm run typecheck`
- `shopify app build`

The Shopify build bundles the extension locally; no dev server was started and no app version was deployed. Product and variant card rendering still needs a manual check in the merchant's running dev session.

## Implementation notes

The extension queries Shopify directly with its authenticated Admin GraphQL context. Existing `read_products` scope is sufficient. The product page queries `bundleComponents`; the variant page queries `productVariantComponents`, which returns Shopify's resolved component rows for that exact parent variant and preserves repeated component products.

The edit URL's `{product_id}` value is normalized as either a numeric ID or a URL-encoded Product GID. Only locally recorded Bundle Studio products are sent to the editor. Other products return to their Shopify Admin product page.

Product configuration extension documentation requires both render targets and documents the edit URL template. Shopify documents bundle ownership at creation through `productCreate.claimOwnership.bundles`; the existing Phase 3 bundle creation flow uses `productBundleCreate`, which does not accept `claimOwnership`. Treat the exact ownership behavior for this flow as unresolved until the card is checked in the running dev app; the read-only Admin API query cannot report bundle ownership.

References:

- [Add merchant configuration UI](https://shopify.dev/docs/apps/build/product-merchandising/bundles/product-configuration-extension/add-merchant-config-ui)
- [Product details configuration API](https://shopify.dev/docs/api/admin-extensions/latest/target-apis/contextual-apis/product-details-configuration-api)
- [Product variant details configuration API](https://shopify.dev/docs/api/admin-extensions/latest/target-apis/contextual-apis/product-variant-details-configuration-api)
- [ProductBundleComponent](https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductBundleComponent)
- [ProductVariantComponent](https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductVariantComponent)
