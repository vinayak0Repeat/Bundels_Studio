# Bundle Studio — Implementation Notes

> Verified facts from the Phase 0 setup and eligibility spike, run on 2026-12-15.
> Every API fact below was verified either against live docs at shopify.dev or by
> executing the call against `barcode-studio-dev.myshopify.com`.

## Environment / toolchain

| Item | Value |
| --- | --- |
| Shopify CLI | 5.2.4 (global npm install) |
| Node / npm | 24.13.0 / 11.6.2 (Windows 10, Git Bash) |
| Template | `shopify app init` → **React Router** template, TypeScript flavor, npm |
| App name / directory | "Bundle Studio" → `bundle-studio/` subdir of this repo |
| Org / store | 0Repeat (ID 225908285) / `barcode-studio-dev.myshopify.com` (dev store, plan "Basic App Development" — **not Plus**) |
| Admin GraphQL API version | **2026-10** (current latest stable; set via `ApiVersion.October26` in `app/shopify.server.ts`) |
| Webhook API version (toml) | 2027-01 (template default, kept) |
| Access scopes | `read_products,write_products,write_publications` — **auto-granted** by the dev store during `shopify app dev` |
| Template tweaks | Removed demo metafields/metaobjects/events subscription and demo pages; app home shows `shop.features.bundles` |

## THE critical result: Plus is NOT required

- `shop.features.bundles { eligibleForBundles, ineligibilityReason, sellsBundles }` returned
  `eligibleForBundles: true`, `ineligibilityReason: null`, `sellsBundles: true` on the
  **non-Plus** "Basic App Development" dev store.
- `productBundleCreate` succeeded end-to-end on that store (create → poll → read back → delete).
- The research doc's unresolved risk ("does the bundles product API need Shopify Plus?") is
  settled: **no**. The only requirement is "the shop must have access to bundles feature"
  (the eligibility flag), which this dev store has.

## Spike procedure and results (run via `shopify store execute`)

1. **Eligibility query** — `shop { features { bundles { eligibleForBundles ineligibilityReason sellsBundles } } }` → eligible, no reason. (`sellsBundles: true` because the store already had 3 bundles created earlier via the first-party Bundles app: "Alpine Trio Collection Set.", "Complete Rider Starter Pack", "Liquid Snowboard Twin Pack".)
2. **productBundleCreate** with 2 single-variant components:
   - "The Collection Snowboard: Liquid" (`gid://shopify/Product/15454930829540`, variant price 749.95)
   - "The Collection Snowboard: Oxygen" (`gid://shopify/Product/15454930632932`, variant price 1025.00)
3. **Poll `productOperation(id:)`** with `... on ProductBundleOperation { id status product { id title } userErrors { field message code } }` → `CREATED` on mutation return, `COMPLETE` on first poll (~3 s later). Created product `gid://shopify/Product/15588354261220`.
4. **Read back `Product.bundleComponents`** → status **DRAFT**, one variant "Default Title" priced **1774.95 = 749.95 + 1025.00**, both components present with quantity 1.
5. **Cleanup** — `productDelete` (synchronous by default) → `deletedProductId` returned; product gone. ✔

## Verified API facts (Admin GraphQL 2026-10)

### productBundleCreate

```graphql
mutation ProductBundleCreate($input: ProductBundleCreateInput!) {
  productBundleCreate(input: $input) {
    productBundleOperation { id status }
    userErrors { field message }
  }
}
```

- `ProductBundleCreateInput`: `title: String!`, `components: [[ProductBundleComponentInput!]!]!`,
  `consolidatedOptions: [[ProductBundleConsolidatedOptionInput!]]` (optional — this is the
  "Combine options with matching names" feature; needed in Phase 3).
- `ProductBundleComponentInput`: `productId: ID!`, `quantity: Int` (optional, **cannot exceed 2000**),
  `optionSelections: [...]!` — **required, non-null list**, and `quantityOption` (optional; mutually exclusive with `quantity`).
- `ProductBundleComponentOptionSelectionInput`: all three fields required —
  `componentOptionId: ID!` (option on the component product), `name: String!` (name to give the option on the parent), `values: [String!]!`.
- **GOTCHA — every component must map ALL of its product's options, including the implicit `Title`
  option that single-variant products have.** An empty `optionSelections: []` array is **rejected**
  (even for products whose only option is the implicit "Title: Default Title"):
  > `Mapping of components targeting products need to map all of the options of the product. Missing or invalid options found for components targeting product_ids [...].`
  The app's backend must therefore always fetch each component product's `options { id name optionValues { name } }`
  and build one `optionSelections` entry per option, with all (or the chosen) values.
- Correct input for a single-variant ("Title: Default Title") component:
  `optionSelections: [{ componentOptionId: <Title option GID>, name: "Title", values: ["Default Title"] }]`
  → read back as `componentOption: Title`, `parentOption: null` (no buyer-facing selector), `selectionStatus: SELECTED`.
- Quantity > 2000 is rejected before background work: `productBundleOperation: null` + userError
  "Quantity cannot be greater than 2000…" (per docs; not re-tested).
- Requires `write_products` + eligible shop.

### Async operation polling

- Mutation returns `ProductBundleOperation` with `status: CREATED`.
- Poll: `query($id: ID!) { productOperation(id: $id) { ... on ProductBundleOperation { id status product { id title } userErrors { field message code } } } }`
- Status observed: `CREATED` → `COMPLETE` (~seconds). Read the created/updated product from `product`; check `userErrors` on the operation for background failures.

### productBundleUpdate (verified from docs, exercised in Phase 1)

- `ProductBundleUpdateInput`: `productId: ID!`, `title`, `components` — **full replacement semantics**.
- Same async payload (`productBundleOperation` + `userErrors`). Deleted parent → `productBundleOperation: null` + "Product does not exist" userError.

### Reading bundles

`Product.bundleComponents(first:)` → `ProductBundleComponent` (requires `read_products`):

| Field | Type | Notes |
| --- | --- | --- |
| `quantity` | `Int` (nullable) | **null iff `quantityOption` is present** |
| `componentProduct` | `Product!` | |
| `componentVariants(first:)` | `ProductVariantConnection!` | |
| `componentVariantsCount` | `Count` | |
| `optionSelections` | `[ProductBundleComponentOptionSelection!]!` | `componentOption {id name}` (on the component), `parentOption {id name}` (on the parent, **null when the mapped option is the implicit Title option**), `values { value selectionStatus }` (`selectionStatus` e.g. `SELECTED`) |
| `quantityOption` | nullable | `name`, `parentOption`, `values { name quantity }` |

### productDelete

- `productDelete(input: ProductDeleteInput!)` — `synchronous: Boolean` defaults **true**; sync mode returns `deletedProductId` directly. Used for spike cleanup; worked.

### Store eligibility object

- `shop.features.bundles { eligibleForBundles: Boolean!, ineligibilityReason: String, sellsBundles: Boolean! }` — no scope beyond standard admin access; the app home page queries it live.

## Observed default behaviors (matching the research doc's corrections)

1. New bundle product status = **DRAFT** (must be set Active and published separately).
2. Default bundle price = **sum of component prices at creation time** (749.95 + 1025.00 → 1774.95). Later component price changes do not propagate (per docs; consistent with the first-party app).
3. Read-back shape of an app-created bundle is identical to a first-party-app-created bundle (compared against the pre-existing "Alpine Trio Collection Set.").

## Limits (consolidated; corrections from the task brief confirmed against first-party UI wording)

| Limit | Value | Enforcement |
| --- | --- | --- |
| Components per bundle | 30 products | app-side validation (Phase 1) |
| Options per bundle | 3 | app-side + platform |
| Variants per bundle | **2048** (not 100) | app-side + platform |
| Quantity per component | ≤ 2000 | **enforced server-side** (userError) + app-side |
| Minimum bundle size | 2 total units | app-side (one component at quantity 2 is a valid multipack) |

## CLI notes (Windows)

- `shopify store execute -s <store> --query-file <file> --variable-file <file> --allow-mutations --output-file <file>` is the reliable non-interactive way to run Admin GraphQL (mutations require `--allow-mutations`).
- CLI sessions live in `%APPDATA%\shopify-cli-kit-nodejs\...`; `shopify auth login --alias <email>` reuses/refreshes an existing session without a browser round-trip.
- The app template rejects curl requests to `/auth` and `/app` with **410 Gone** (bot detection via `isbot`); use a browser User-Agent when probing, or test only status codes.
- `shopify app dev` probe may print "App hasn't started in time, giving up" on slow first compile (Prisma migrate + Vite optimize); the dev server continues running behind it — verify with `curl` instead.

## App-side verification (from the app's own credentials) — DONE

- The app was installed via the dev preview URL (browser OAuth completed by the merchant).
  The app home page loaded embedded in the admin and showed `eligibleForBundles: true`,
  `sellsBundles: true` (queried live through the app's own Admin API client).
- The app's OAuth offline session (`offline_barcode-studio-dev.myshopify.com`) is stored in the
  app's Prisma DB. Shopify normalized the granted scopes to **`write_products,write_publications`**
  (`read_products` is implied by `write_products`).
- Full round trip **with the app's own access token** (script reads the token from the session DB
  at runtime; never hardcoded): `productBundleCreate` (2 components) → `productOperation` poll →
  `COMPLETE` on first poll → read back (`status: DRAFT`, price **1774.95** = sum of components,
  both components with `optionSelections` `Title/Default Title`, `parentOption: null`,
  `selectionStatus: SELECTED`, `quantityOption: null`) → `productDelete` → product gone.
  **Result: ROUND TRIP PASS.** The app's scopes suffice; no extra scope needed for bundles.

## Open items / decisions for later phases

- `consolidatedOptions` input (combine options with matching names) — needed for Phase 3; not yet exercised.
- `ProductBundleComponentQuantityOptionInput` (add quantity as an option) — Phase 3; input shape to be verified then.
- `publishablePublish` for Online Store publishing — Phase 3.
- `read_orders` scope + `LineItemGroup` metrics — Phase 5.
- Pre-existing store state to preserve: 3 bundles + "The Complete Snowboard" (5-variant product used by "Complete Rider Starter Pack"); "Pro Videographer Combo" from the Phase 6 test list does not exist yet.

## Phase 1 — Backend bundle service

Phase 1 implements the Admin API bundle service, local input validation, app bookkeeping records, and a development-only live test route. The live route is `/app/dev/bundle-test` and is available only when `NODE_ENV !== "production"`; it still requires `authenticate.admin(request)`.

### Verified API behavior

The following details were checked against the live Shopify Admin GraphQL API documentation on shopify.dev for API version 2026-10 and the dev-store probes recorded above:

- [`productBundleCreate`](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/productBundleCreate) creates bundles asynchronously. Poll the returned operation with [`productOperation`](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/productOperation).
- [`ProductBundleOperation`](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ProductBundleOperation) exposes `status`, `product`, and `userErrors`. Background `userErrors` must be checked after polling, including when status is `COMPLETE` and `product` is null.
- [`ProductBundleUpdateInput`](https://shopify.dev/docs/api/admin-graphql/2026-10/input-objects/ProductBundleUpdateInput) requires `productId`; `title` and `components` are optional. A title-only update is valid. Supplying `components` replaces the complete component list.
- [`Product.variantsCount`](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Product) is a `Count`; read `.count`. Product images use `featuredMedia` (the old `featuredImage` field is deprecated).
- Every component input requires `optionSelections` and must map every product option, including the implicit `Title: Default Title` option on single-variant products. An empty list is rejected.
- The minimum-size rule is **at least 2 total units**, not at least 2 component entries. One product at quantity 2 is a valid multipack; one product at quantity 1 is invalid.
- Repeated entries for the same product with the same mapped option names and values must be merged and their quantities summed before submission. Otherwise Shopify can fail asynchronously with an opaque `GENERIC_ERROR` (`#<ActiveModel::Errors:...>`). Repeated product entries with distinct option names/selections are supported.
- A parent selector is produced only for a mapping with at least two selected values. A one-value mapping creates no selector. Value subsets are supported and read back with `selectionStatus` values of `SELECTED` or `DESELECTED`. Variant count is the product of the selected value counts.
- A verified probe using one component at quantity 2 and selected values `[Ice, Dawn]` created one parent option with those two values, `variantsCount: 2`, price `1399.90`, and `DRAFT` status. New bundles are `DRAFT`; the default price is the sum of component prices when created.

### Service API

All functions below are in `bundle-studio/app/services/bundles.server.ts` and receive the Admin GraphQL client from `authenticate.admin(request)`.

| Function | Input | Result |
| --- | --- | --- |
| `fetchProductsByIds(admin, productIds)` | Product GIDs | `Map<string, ComponentProductData>` with product title and all option IDs/names/values; missing products are omitted for validation to report. |
| `createBundle(admin, { title, components, poll? })` | Title, component product GIDs, quantities, optional option selections, optional poll timing | `{ product, counts }` after local validation, create mutation, and async polling. New product is `DRAFT`. |
| `updateBundle(admin, { productId, title?, components?, poll? })` | Bundle product GID and title and/or full replacement component list | `{ product, counts? }` after async polling. Title-only updates omit `components` and do not fetch product options. |
| `pollBundleOperation(admin, operationId, poll?)` | Operation GID and optional timeout/interval | `{ product }` after status `COMPLETE`. |
| `getBundle(admin, productId)` | Product GID | Live bundle detail (price, status, variant count, components, selected and all option values), or `null` if gone. |
| `listBundles(admin, productIds)` | Product GIDs, typically from `BundleRecord` | Live summaries; queries chunks of at most 50 and skips deleted products. |
| `deleteBundle(admin, productId)` | Bundle product GID | `{ deletedProductId }` after synchronous `productDelete`. |

Validation helpers in `bundle-validation.server.ts` are pure functions: `normalizeComponents` fills missing option mappings, validates selections, merges identical duplicate entries, and disambiguates colliding parent option names; `computeBundleCounts` returns component/option/variant counts; `validateBundleInput` applies all rules and returns normalized components and counts. The current limits are 30 components, 3 parent options, 2048 variants, 2000 units per component, and 2 total units minimum.

Expected error classes in `bundle-domain.server.ts` are `BundleValidationError` (local issues, before mutation), `BundleUserError` (Shopify mutation or background user errors), `BundleOperationTimeoutError` (poll timeout), `BundleOperationError` (missing operation/product or invalid operation request), and `BundleGraphQLError` (transport or top-level GraphQL errors).

### BundleRecord bookkeeping

`prisma/schema.prisma` defines `BundleRecord` with `shop`, unique `productId`, `title`, `status`, and timestamps. The bundle's components, options, prices, and variants remain in Shopify and are read live. `bundle-records.server.ts` provides `upsertBundleRecord`, `getBundleRecord`, `listBundleRecordIds`, and `deleteBundleRecord`. The `add_bundle_record` migration adds the table and indexes; product IDs are globally unique in this model.

### Verification and live harness

Run unit tests and typecheck from `bundle-studio/`:

```powershell
npx vitest run
npm run typecheck
npm run lint
```

Lint can be omitted only if the app package has no `lint` script (the current package does define one).

For a live test, start `npm run dev`, open the embedded Bundle Studio app in the Shopify admin, and navigate to `/app/dev/bundle-test`. Both actions require the active authenticated admin session and use live app Admin API credentials. “Run fixed bundle round trip” looks up Liquid and Oxygen by title, creates and polls a two-product bundle, reads it, changes the title only, replaces components with Liquid x2, reads and lists it, then deletes it and confirms both the Shopify product and `BundleRecord` are gone. “Run multipack price check” creates Liquid x2 and checks the parent price equals twice Liquid's current variant price. Both scenarios delete the temporary product in a `finally` cleanup path. They do not edit existing products or the three pre-existing first-party bundles.

## Phase 2 — Embedded Admin UI

Phase 2 adds the merchant-facing create, list, edit, and delete flow inside the embedded app. All loaders and actions call `authenticate.admin(request)`; Admin API clients and access tokens stay on the server. No runtime or UI dependencies were added.

### Routes and data flow

| Route | Behavior |
| --- | --- |
| `/app` (`app/routes/app._index.tsx`) | Loads the current shop's `BundleRecord` IDs, hydrates them with `listBundles`, removes stale records whose Shopify product is gone, and renders the bundle list or empty state. It reads `shop.features.bundles` and the shop currency. |
| `/app/bundles/new` (`app/routes/app.bundles.new.tsx`) | Opens the App Bridge product picker, previews validation/counts, then calls `createBundle` and `upsertBundleRecord`. On success, App Bridge opens the new product in Shopify admin so the merchant can set its price, status, and media. |
| `/app/bundles/:id` (`app/routes/app.bundles.$id.tsx`) | Verifies the product ID belongs to the current shop's `BundleRecord`, loads it with `getBundle`, and fetches current component options. Save calls `updateBundle`; if components are unchanged, the form omits them so the service performs a title-only update. Changed components are submitted as a full replacement. Delete calls `deleteBundle`, removes the record, and returns to `/app`. A missing Shopify product is shown as a stale record that can be removed. |

The home page's “View in product list” link uses Shopify's `bundles:true` product search filter from the [Admin API products query](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/products). The list displays a thumbnail, live title/price/status, and `Bundle with N variants`. First-party bundles that do not have Bundle Studio records are not imported into this app-owned list.

### Form behavior and decisions

- The existing Polaris web components are used for headings, sections, fields, badges, buttons, banners, and the delete confirmation modal. The App Bridge [resource picker](https://shopify.dev/docs/api/app-bridge-library/apis/resource-picker) selects up to 30 products and returns product IDs, titles, images, and options. The picker is preselected during edits; duplicate component entries already present in a bundle are retained when the picker selection is unchanged.
- New products default to quantity 1 and all values of every option selected. The shared `previewBundleDraft` calls the existing `normalizeComponents`, `computeBundleCounts`, and `validateBundleInput` logic so client previews use the same limits and selection math as the service. Server actions still fetch authoritative product option data and revalidate before mutating Shopify.
- Option names use `<Product title> (<Option name>)` for real product options. A read-only query of the existing “Complete Rider Starter Pack” confirmed the parent option `The Complete Snowboard (Color)` and all five values selected. Single-variant products keep their implicit `Title` mapping without a buyer-facing selector.
- The form shows live counters for 30 products, 3 parent options, and 2048 variants. Validation issues appear beside the form summary; a one-product, quantity-1 bundle is rejected before a create request. Quantity fields accept integers from 1 through 2000.
- Creation waits for the existing async service operation to complete, writes a `BundleRecord`, then invokes the App Bridge [edit intent](https://shopify.dev/docs/api/app-bridge-library/apis/intents) for the Shopify product. Price/status/media editing stays on Shopify's product page.
- Edit preserves existing selected option values. The Phase 2 form does not edit selected option values, combine options, create quantity options, or duplicate a product; those remain Phase 3 work. If a bundle already uses Shopify's `quantityOption`, the UI allows title-only saves and disables component replacement to avoid flattening that composition into a fixed quantity.
- Unsaved changes are handled by React Router's navigation blocker plus the browser's reload/leave warning. Delete requires an explicit Polaris modal confirmation. Shopify `userErrors` are returned from actions and displayed with their original message.
- Empty bundles show the requested start state. Eligibility is kept out of the normal page chrome and appears as a warning banner only when the shop cannot create bundles. Loading, resource-picker, save, stale-record, and server-error states have explicit UI.

The pure browser-safe modules `bundle-domain.ts` and `bundle-validation.ts` hold the shared types and validation implementation; the pre-existing `.server.ts` import paths remain as re-exports for backend callers. `bundle-form.shared.ts` maps editor state to service inputs and calculates the live preview. Unit tests cover this mapping, preserved option selections, one-unit validation, and the empty-form counter value.

### Phase 2 verification

Run from `bundle-studio/`:

```powershell
npm run typecheck
npx vitest run
npm run lint
```

The app-owned list only includes products created/registered by Bundle Studio. Merchants must visit each created Shopify product page to set a selling price, activate the product, and manage its media. The product list link is filtered with Shopify's documented `bundles:true` query syntax.
