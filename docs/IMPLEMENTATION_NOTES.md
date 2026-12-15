# Bundle Studio — Implementation Notes (Phase 0)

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
| Components minimum | 2 | app-side (a bundle needs ≥2 components; multipack = 1 product, qty > 1) |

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
