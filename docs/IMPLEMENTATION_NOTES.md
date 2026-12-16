# Bundle Studio â€” Implementation Notes

> Verified facts from the Phase 0 setup and eligibility spike, run on 2026-12-15.
> Every API fact below was verified either against live docs at shopify.dev or by
> executing the call against `barcode-studio-dev.myshopify.com`.

## Environment / toolchain

| Item | Value |
| --- | --- |
| Shopify CLI | 5.2.4 (global npm install) |
| Node / npm | 24.13.0 / 11.6.2 (Windows 10, Git Bash) |
| Template | `shopify app init` â†’ **React Router** template, TypeScript flavor, npm |
| App name / directory | "Bundle Studio" â†’ `bundle-studio/` subdir of this repo |
| Org / store | 0Repeat (ID 225908285) / `barcode-studio-dev.myshopify.com` (dev store, plan "Basic App Development" â€” **not Plus**) |
| Admin GraphQL API version | **2026-10** (current latest stable; set via `ApiVersion.October26` in `app/shopify.server.ts`) |
| Webhook API version (toml) | 2027-01 (template default, kept) |
| Access scopes | `read_products,write_products,write_publications` â€” **auto-granted** by the dev store during `shopify app dev` |
| Template tweaks | Removed demo metafields/metaobjects/events subscription and demo pages; app home shows `shop.features.bundles` |

## THE critical result: Plus is NOT required

- `shop.features.bundles { eligibleForBundles, ineligibilityReason, sellsBundles }` returned
  `eligibleForBundles: true`, `ineligibilityReason: null`, `sellsBundles: true` on the
  **non-Plus** "Basic App Development" dev store.
- `productBundleCreate` succeeded end-to-end on that store (create â†’ poll â†’ read back â†’ delete).
- The research doc's unresolved risk ("does the bundles product API need Shopify Plus?") is
  settled: **no**. The only requirement is "the shop must have access to bundles feature"
  (the eligibility flag), which this dev store has.

## Spike procedure and results (run via `shopify store execute`)

1. **Eligibility query** â€” `shop { features { bundles { eligibleForBundles ineligibilityReason sellsBundles } } }` â†’ eligible, no reason. (`sellsBundles: true` because the store already had 3 bundles created earlier via the first-party Bundles app: "Alpine Trio Collection Set.", "Complete Rider Starter Pack", "Liquid Snowboard Twin Pack".)
2. **productBundleCreate** with 2 single-variant components:
   - "The Collection Snowboard: Liquid" (`gid://shopify/Product/15454930829540`, variant price 749.95)
   - "The Collection Snowboard: Oxygen" (`gid://shopify/Product/15454930632932`, variant price 1025.00)
3. **Poll `productOperation(id:)`** with `... on ProductBundleOperation { id status product { id title } userErrors { field message code } }` â†’ `CREATED` on mutation return, `COMPLETE` on first poll (~3 s later). Created product `gid://shopify/Product/15588354261220`.
4. **Read back `Product.bundleComponents`** â†’ status **DRAFT**, one variant "Default Title" priced **1774.95 = 749.95 + 1025.00**, both components present with quantity 1.
5. **Cleanup** â€” `productDelete` (synchronous by default) â†’ `deletedProductId` returned; product gone. âœ”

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
  `consolidatedOptions: [[ProductBundleConsolidatedOptionInput!]]` (optional â€” this is the
  "Combine options with matching names" feature; needed in Phase 3).
- `ProductBundleComponentInput`: `productId: ID!`, `quantity: Int` (optional, **cannot exceed 2000**),
  `optionSelections: [...]!` â€” **required, non-null list**, and `quantityOption` (optional; mutually exclusive with `quantity`).
- `ProductBundleComponentOptionSelectionInput`: all three fields required â€”
  `componentOptionId: ID!` (option on the component product), `name: String!` (name to give the option on the parent), `values: [String!]!`.
- **GOTCHA â€” every component must map ALL of its product's options, including the implicit `Title`
  option that single-variant products have.** An empty `optionSelections: []` array is **rejected**
  (even for products whose only option is the implicit "Title: Default Title"):
  > `Mapping of components targeting products need to map all of the options of the product. Missing or invalid options found for components targeting product_ids [...].`
  The app's backend must therefore always fetch each component product's `options { id name optionValues { name } }`
  and build one `optionSelections` entry per option, with all (or the chosen) values.
- Correct input for a single-variant ("Title: Default Title") component:
  `optionSelections: [{ componentOptionId: <Title option GID>, name: "Title", values: ["Default Title"] }]`
  â†’ read back as `componentOption: Title`, `parentOption: null` (no buyer-facing selector), `selectionStatus: SELECTED`.
- Quantity > 2000 is rejected before background work: `productBundleOperation: null` + userError
  "Quantity cannot be greater than 2000â€¦" (per docs; not re-tested).
- Requires `write_products` + eligible shop.

### Async operation polling

- Mutation returns `ProductBundleOperation` with `status: CREATED`.
- Poll: `query($id: ID!) { productOperation(id: $id) { ... on ProductBundleOperation { id status product { id title } userErrors { field message code } } } }`
- Status observed: `CREATED` â†’ `COMPLETE` (~seconds). Read the created/updated product from `product`; check `userErrors` on the operation for background failures.

### productBundleUpdate (verified from docs, exercised in Phase 1)

- `ProductBundleUpdateInput`: `productId: ID!`, `title`, `components` â€” **full replacement semantics**.
- Same async payload (`productBundleOperation` + `userErrors`). Deleted parent â†’ `productBundleOperation: null` + "Product does not exist" userError.

### Reading bundles

`Product.bundleComponents(first:)` â†’ `ProductBundleComponent` (requires `read_products`):

| Field | Type | Notes |
| --- | --- | --- |
| `quantity` | `Int` (nullable) | **null iff `quantityOption` is present** |
| `componentProduct` | `Product!` | |
| `componentVariants(first:)` | `ProductVariantConnection!` | |
| `componentVariantsCount` | `Count` | |
| `optionSelections` | `[ProductBundleComponentOptionSelection!]!` | `componentOption {id name}` (on the component), `parentOption {id name}` (on the parent, **null when the mapped option is the implicit Title option**), `values { value selectionStatus }` (`selectionStatus` e.g. `SELECTED`) |
| `quantityOption` | nullable | `name`, `parentOption`, `values { name quantity }` |

### productDelete

- `productDelete(input: ProductDeleteInput!)` â€” `synchronous: Boolean` defaults **true**; sync mode returns `deletedProductId` directly. Used for spike cleanup; worked.

### Store eligibility object

- `shop.features.bundles { eligibleForBundles: Boolean!, ineligibilityReason: String, sellsBundles: Boolean! }` â€” no scope beyond standard admin access; the app home page queries it live.

## Observed default behaviors (matching the research doc's corrections)

1. New bundle product status = **DRAFT** (must be set Active and published separately).
2. Default bundle price = **sum of component prices at creation time** (749.95 + 1025.00 â†’ 1774.95). Later component price changes do not propagate (per docs; consistent with the first-party app).
3. Read-back shape of an app-created bundle is identical to a first-party-app-created bundle (compared against the pre-existing "Alpine Trio Collection Set.").

## Limits (consolidated; corrections from the task brief confirmed against first-party UI wording)

| Limit | Value | Enforcement |
| --- | --- | --- |
| Components per bundle | 30 products | app-side validation (Phase 1) |
| Options per bundle | 3 | app-side + platform |
| Variants per bundle | **2048** (not 100) | app-side + platform |
| Quantity per component | â‰¤ 2000 | **enforced server-side** (userError) + app-side |
| Minimum bundle size | 2 total units | app-side (one component at quantity 2 is a valid multipack) |

## CLI notes (Windows)

- `shopify store execute -s <store> --query-file <file> --variable-file <file> --allow-mutations --output-file <file>` is the reliable non-interactive way to run Admin GraphQL (mutations require `--allow-mutations`).
- CLI sessions live in `%APPDATA%\shopify-cli-kit-nodejs\...`; `shopify auth login --alias <email>` reuses/refreshes an existing session without a browser round-trip.
- The app template rejects curl requests to `/auth` and `/app` with **410 Gone** (bot detection via `isbot`); use a browser User-Agent when probing, or test only status codes.
- `shopify app dev` probe may print "App hasn't started in time, giving up" on slow first compile (Prisma migrate + Vite optimize); the dev server continues running behind it â€” verify with `curl` instead.

## App-side verification (from the app's own credentials) â€” DONE

- The app was installed via the dev preview URL (browser OAuth completed by the merchant).
  The app home page loaded embedded in the admin and showed `eligibleForBundles: true`,
  `sellsBundles: true` (queried live through the app's own Admin API client).
- The app's OAuth offline session (`offline_barcode-studio-dev.myshopify.com`) is stored in the
  app's Prisma DB. Shopify normalized the granted scopes to **`write_products,write_publications`**
  (`read_products` is implied by `write_products`).
- Full round trip **with the app's own access token** (script reads the token from the session DB
  at runtime; never hardcoded): `productBundleCreate` (2 components) â†’ `productOperation` poll â†’
  `COMPLETE` on first poll â†’ read back (`status: DRAFT`, price **1774.95** = sum of components,
  both components with `optionSelections` `Title/Default Title`, `parentOption: null`,
  `selectionStatus: SELECTED`, `quantityOption: null`) â†’ `productDelete` â†’ product gone.
  **Result: ROUND TRIP PASS.** The app's scopes suffice; no extra scope needed for bundles.

## Open items / decisions for later phases

- `consolidatedOptions` input (combine options with matching names) â€” needed for Phase 3; not yet exercised.
- `ProductBundleComponentQuantityOptionInput` (add quantity as an option) â€” Phase 3; input shape to be verified then.
- `publishablePublish` for Online Store publishing â€” Phase 3.
- `read_orders` scope + `LineItemGroup` metrics â€” Phase 5.
- Pre-existing store state to preserve: 3 bundles + "The Complete Snowboard" (5-variant product used by "Complete Rider Starter Pack"); "Pro Videographer Combo" from the Phase 6 test list does not exist yet.

## Phase 1 â€” Backend bundle service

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

For a live test, start `npm run dev`, open the embedded Bundle Studio app in the Shopify admin, and navigate to `/app/dev/bundle-test`. Both actions require the active authenticated admin session and use live app Admin API credentials. â€œRun fixed bundle round tripâ€ looks up Liquid and Oxygen by title, creates and polls a two-product bundle, reads it, changes the title only, replaces components with Liquid x2, reads and lists it, then deletes it and confirms both the Shopify product and `BundleRecord` are gone. â€œRun multipack price checkâ€ creates Liquid x2 and checks the parent price equals twice Liquid's current variant price. Both scenarios delete the temporary product in a `finally` cleanup path. They do not edit existing products or the three pre-existing first-party bundles.

## Phase 2 â€” Embedded Admin UI

Phase 2 adds the merchant-facing create, list, edit, and delete flow inside the embedded app. All loaders and actions call `authenticate.admin(request)`; Admin API clients and access tokens stay on the server. No runtime or UI dependencies were added.

### Routes and data flow

| Route | Behavior |
| --- | --- |
| `/app` (`app/routes/app._index.tsx`) | Loads the current shop's `BundleRecord` IDs, hydrates them with `listBundles`, removes stale records whose Shopify product is gone, and renders the bundle list or empty state. It reads `shop.features.bundles` and the shop currency. |
| `/app/bundles/new` (`app/routes/app.bundles.new.tsx`) | Opens the App Bridge product picker, previews validation/counts, then calls `createBundle` and `upsertBundleRecord`. On success, App Bridge opens the new product in Shopify admin so the merchant can set its price, status, and media. |
| `/app/bundles/:id` (`app/routes/app.bundles.$id.tsx`) | Verifies the product ID belongs to the current shop's `BundleRecord`, loads it with `getBundle`, and fetches current component options. Save calls `updateBundle`; if components are unchanged, the form omits them so the service performs a title-only update. Changed components are submitted as a full replacement. Delete calls `deleteBundle`, removes the record, and returns to `/app`. A missing Shopify product is shown as a stale record that can be removed. |

The home page's â€œView in product listâ€ link uses Shopify's `bundles:true` product search filter from the [Admin API products query](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/products). The list displays a thumbnail, live title/price/status, and `Bundle with N variants`. First-party bundles that do not have Bundle Studio records are not imported into this app-owned list.

### Form behavior and decisions

- The existing Polaris web components are used for headings, sections, fields, badges, buttons, banners, and the delete confirmation modal. The App Bridge [resource picker](https://shopify.dev/docs/api/app-bridge-library/apis/resource-picker) selects up to 30 products and returns product IDs, titles, images, and options. The picker is preselected during edits; duplicate component entries already present in a bundle are retained when the picker selection is unchanged.
- New products default to quantity 1 and all values of every option selected. The shared `previewBundleDraft` calls the existing `normalizeComponents`, `computeBundleCounts`, and `validateBundleInput` logic so client previews use the same limits and selection math as the service. Server actions still fetch authoritative product option data and revalidate before mutating Shopify.
- Option names use `<Product title> (<Option name>)` for real product options. A read-only query of the existing â€œComplete Rider Starter Packâ€ confirmed the parent option `The Complete Snowboard (Color)` and all five values selected. Single-variant products keep their implicit `Title` mapping without a buyer-facing selector.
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

## Phase 3 â€” Quantity options, duplicate products, combined options, publishing

### Research method

All facts below were verified on 2026-12-16 against the live 2026-10 Admin GraphQL docs
on shopify.dev and by empirical probes on `barcode-studio-dev`. Every probe created only
products/bundles titled with the `BS Probe ` prefix and deleted them afterwards
(deterministic sweep: zero `BS Probe*` products remain). The first-party bundles and all
other existing products were never modified. One pre-existing leftover from earlier
sessions, "BS Fixed Test" (`gid://shopify/Product/15589234835684`), was observed but left
untouched.

### Reference bundles (first-party app, read-only inspection)

| Bundle | Status | Modeling |
| --- | --- | --- |
| "REF Quantity Option" | ACTIVE, 3 variants | Component "The Collection Snowboard: Liquid" has `quantity: null` + `quantityOption { name: "Quantity", parentOption: "Quantity", values: [{name:"1",quantity:1},{name:"2",quantity:2},{name:"3",quantity:3}] }`; component "Oxygen" has fixed `quantity: 1`. Parent option "Quantity" (values 1/2/3). Variant prices scale with the chosen quantity (1774.95 / 2524.90 / 3274.85 = NÃ—749.95 + 1025.00). |
| "REF Duplicate" | ACTIVE, 25 variants | The SAME product ("The Complete Snowboard") appears as TWO components. Their Color mappings point at the same component option but two distinct parent options: **"The Complete Snowboard (Color)"** and **"The Complete Snowboard (2) (Color)"**. So the first-party duplicate naming inserts `(n)` after the product title: `${title} (${n}) (${optionName})`, first copy unsuffixed. 25 variants = 5Ã—5 (independent color choice per copy). |
| "REF Combined" | **does not exist** on the store | Requested by the brief; missing. Combining behavior was settled by probes instead (below). |

### Verified input shapes (2026-10)

- `ProductBundleComponentInput`: `productId: ID!`, `quantity: Int` (â‰¤ 2000), `quantityOption: ProductBundleComponentQuantityOptionInput`, `optionSelections: [...]!`.
- `ProductBundleComponentQuantityOptionInput`: `name: String!` ("The option name to create on the parent product"), `values: [ProductBundleComponentQuantityOptionValueInput!]!`; each value = `{ name: String! (e.g. "one-pack"), quantity: Int! }`.
- `ProductBundleConsolidatedOptionInput`: `optionName: String!`, `optionSelections: [{ optionValue: String!, components: [{ componentOptionId: ID (nullable), componentOptionValue: String! }] }]`. A null `componentOptionId` would target a component's quantity option (extension, not used in Phase 3).
- `ProductBundleCreateInput` / `ProductBundleUpdateInput`: `title`, `components` (full replacement), `consolidatedOptions`, plus `productId` on update.
- Read-back: `ProductBundleComponent.quantity` is **null iff quantityOption is present**; `quantityOption { name parentOption values { name quantity } }`.
- Publishing: `productUpdate(product: ProductUpdateInput)` with `{ id, status }` (2026-10 uses the `product` argument; the old `input: ProductInput` is deprecated and REJECTED for status via `ProductUpdateInput` typing). `publishablePublish`/`publishableUnpublish` take `(id, input: [{ publicationId }])`. `publications(first:)` returns nodes with `id` and `name` (name deprecated but returned): on this store â€” "Online Store" (`gid://shopify/Publication/232588509412`), "Shop", "Point of Sale". `Product.publishedOnPublication(publicationId:)` works with `read_products`.

### Empirical probe results

**Quantity options (Q1â€“Q6)**

- Q1: `quantityOption { name: "Quantity", values: [1,2,3] }` on a single-variant component (+ a fixed-quantity component) creates ONE parent option "Quantity" with values "1","2","3", three variants titled "1","2","3"; price per variant = N Ã— component price + other components. Read-back `quantity: null`.
- Q2 (reverse): updating with plain `quantity: 2` and no quantityOption REMOVES the parent "Quantity" option â†’ back to one variant. Round trip works in both directions.
- Q3: quantity option value names are arbitrary ("Solo", "Duo"); variant titles use the value names.
- Q4: sending BOTH `quantity` and `quantityOption` on one component is rejected at **GraphQL request level** (not userErrors): `Exactly one input is required. Either quantity or quantity_option.` (`INVALID_FIELD_ARGUMENTS`) â€” the whole mutation dies. The app must never send both.
- Q5: a quantity option with a single value is rejected on the mutation return with userError: **"Quantity options must have at least two values. Invalid quantity options found for components targeting product_ids [...]."**
- Q6: a component can have a real option (Color Red/Blue) AND a quantityOption (1/2) simultaneously â†’ parent options = Color + Quantity (2 total), variants = 2Ã—2 = **4**. **The quantity option counts as one of the 3 parent options and multiplies the variant count like any other option.** Variant titles concatenate ("Red / 1").

**Combining options (C1â€“C6)**

- C1: two components whose mappings use the same parent name ("Color") + `consolidatedOptions` mapping each shared value â†’ ONE parent option "Color", 2 variants (not 4); both components' mappings read back with the SAME parent option; each variant's price = sum of the same-value component variants (Red = 20+30).
- C2: same parent option name for two components WITHOUT `consolidatedOptions` â†’ asynchronous `GENERIC_ERROR` (`#<ActiveModel::Errors:...>`, product null). **`consolidatedOptions` is the input field that makes the platform combine options.**
- C3: components sharing an option NAME but with DIFFERING value sets, consolidated only on the shared value â†’ the platform silently accepts but creates NO parent option at all: unconsolidated values become `DESELECTED`, one variant remains, and the default price became the sum of ALL component variant prices (quirk). **Combining must therefore only be offered when the value sets are identical.**
- C4 (dangerous): updating an already-combined bundle while keeping the same mapping names but OMITTING `consolidatedOptions` â†’ asynchronous failure: `The variant 'Red' already exists...` (GENERIC_ERROR). **Re-saving a combined bundle must re-send `consolidatedOptions`.**
- C5 (ungroup): updating with distinct mapping names and no `consolidatedOptions` â†’ SUCCESS, back to two separate parent options and 2Ã—2 variants.
- C6 (re-group): updating with shared names + `consolidatedOptions` again â†’ SUCCESS, back to one combined option. Combine/uncombine round trips cleanly.

**Duplicate products (D1â€“D3)**

- D1: two entries of the same product with an IDENTICAL mapping name and values â†’ asynchronous `GENERIC_ERROR` (product null). Identical entries must be merged app-side (existing behavior).
- D2: the same product twice with names "BS Probe Color A (Color)" and "BS Probe Color A (2) (Color)" â†’ SUCCESS: two components, two parent options, 2Ã—2 variants â€” matches "REF Duplicate" exactly. **Distinct entries need distinct parent option names; the first-party `(n)` convention works.**
- D3 (surprise): the same SINGLE-VARIANT product twice with identical implicit-Title mappings (no real options) is ACCEPTED by the platform as two separate component rows (1 variant, price = both units). No parent options exist, so no name collision occurs. The app still merges such identical rows into one component with summed quantity (functionally equivalent bundle), which keeps the multipack and duplicate flows consistent.

**Publishing (P1â€“P2)**

- A new bundle is created `DRAFT` and NOT published to any channel.
- `productUpdate(product: {id, status: ACTIVE})` â†’ ACTIVE (still unpublished). Then `publishablePublish(id, [{publicationId: OnlineStore}])` â†’ `publishedOnPublication: true` + the product appears in `resourcePublications`.
- `publishableUnpublish` â†’ published false, status stays ACTIVE. `productUpdate` back to DRAFT works.
- **`publishablePublish` on a DRAFT product is a SILENT NO-OP**: it returns success with NO userErrors but the product is NOT published. Status must be set to ACTIVE BEFORE publishing â€” the "Set to Active and publish" action must do both, in that order.

### Design decisions for Phase 3 (from the findings)

- Per-component "..." menu with exactly three actions: "Add quantity as an option" / "Remove quantity option", "Duplicate product", "Remove product".
- Quantity option defaults: name "Quantity", values 1, 2, 3 (matching REF Quantity Option), value names default to the string of the quantity; merchant can edit quantities and remove/add values (â‰¥ 2 required â€” Q5).
- Duplicate product: adds another row of the same product; every REAL-option mapping of the new row gets the first-party name `${product title} (${n}) (${option name})` with the smallest unused `n â‰¥ 2`; implicit Title mappings keep their name (no parent option â‡’ no collision). Identical rows still merge app-side (multipack semantics, per D1/D3).
- The automatic collision suffix in `normalizeComponents` now uses the same first-party `(n)` convention instead of `"name 2"`.
- Combine options: ONE bundle-level toggle "Combine options with matching names". Combinable group = â‰¥ 2 components sharing a component option NAME with IDENTICAL selected value sets (â‰¥ 2 values). When on: grouped mappings' parent names are all set to the shared option name and `consolidatedOptions` is derived and sent (C1/C6). When off: distinct default names, no `consolidatedOptions` (C5). Same-name groups with differing values are never combined (C3) and the UI explains why.
- Deviation (conservative, unverified against first-party): groups containing the same product more than once (duplicated rows) are not combined, because sending the same `componentOptionId` twice in one consolidated value mapping is untested platform behavior. Duplicated rows keep their `(n)` names.
- Counters: a combined group counts as ONE option and multiplies the variant count ONCE (by the shared value count); a quantity option counts as ONE option and multiplies by its value count (Q6). Everything else unchanged.
- Editing: the edit page rebuilds quantity options and detects an existing combination by finding â‰¥ 2 mappings that share a `parentOption` name; saving always re-derives `consolidatedOptions` for combined bundles (C4). Title-only updates keep omitting components (and thus cannot damage combinations).
- Publishing card on the edit page: shows status (DRAFT/ACTIVE) + Online Store publication state; "Set to Active and publish to Online Store" = productUpdate(ACTIVE) â†’ publishablePublish (order matters, per P2); "Unpublish / set to Draft" = publishableUnpublish â†’ productUpdate(DRAFT). New bundles stay DRAFT and unpublished (no auto-publish).

### Phase 3 implementation and verification

- `app/components/BundleEditor.tsx` and `bundle-editor.module.css` provide the component action menu, quantity-option editor, duplicate/remove actions, value subsets, combine toggle, live counters, validation feedback, and publish card.
- `app/services/bundle-validation.ts` is the shared normalization/validation/counting layer. `bundle-form.shared.ts` maps draft rows to inputs while omitting fixed `quantity` whenever a `quantityOption` is present. `bundles.server.ts` sends the derived `consolidatedOptions` on create and component replacement, and checks mutation and polled operation `userErrors`.
- `app/routes/app.bundles.$id.tsx` reloads the component options and selection statuses, including quantity options and combined mappings. When editing a combined bundle, it reconstructs the shared grouping so a save re-sends the required `consolidatedOptions`. `bundle-publishing.server.ts` performs the verified status/publication sequence. Shopify error messages are shown without rewriting their text.
- Conservative deviation: identical duplicate component rows are normalized into a single row with summed fixed quantity, including implicit-Title products. Repeated rows with distinct option names remain separate. Duplicate products are not eligible for option combining because the same component option ID would occur more than once in the consolidation map; this platform case was not verified.
- The editor caps quantity-option values at 10 as a UI limit. Shopify's verified requirement is at least two; the platform maximum for this list was not established. Deleting a component can make a draft invalid, which is surfaced by the preview before save.

### Phase 3 live harness

Open the authenticated development app at `/app/dev/bundle-test`. Each button runs its named scenario and performs cleanup from `finally`; temporary bundle/product titles use the `BS ` prefix. The harness never edits the protected first-party bundles or `BS Fixed Test`.

| Button | Assertions |
| --- | --- |
| Run fixed bundle round trip | Create/read, title-only update, replace components, list, delete, and verify product plus BundleRecord are gone. |
| Run multipack price check | Create Liquid x2 and verify the bundle price is twice the current component price. |
| Run quantity option round trip | Create Quantity 1/2/3, verify three variants and null fixed quantity, replace it with fixed quantity 2, then verify the selector is gone. |
| Run duplicate product round trip | Create two Complete Snowboard rows with first-party `(2)` naming and 25 variants; separately verify identical rows merge into one x2 component. |
| Run combined options round trip | Create two temporary products with matching Color values; verify combined 2 variants, ungrouped 4, then regrouped 2. |
| Run publish / unpublish | Verify new DRAFT state, set ACTIVE and publish to Online Store, then unpublish and return to DRAFT. |

Run `npm run typecheck`, `npm run lint`, and `npx vitest run` from `bundle-studio/` before using the live route. Do not run the live route from an automated test runner; it requires the merchant's authenticated app session.

## Phase 4 — Product configuration extension: Bundled products card

### Research findings (before implementation)

Verified against Shopify's live 2026-10 documentation on 2026-12-16 and read-only queries against `barcode-studio-dev.myshopify.com`. No store data was modified.

- Shopify's current product configuration UI extension is `product_configuration`; the legacy product-configuration-link extension is deprecated and cannot be newly created. The official guide requires both `admin.product-details.configuration.render` and `admin.product-variant-details.configuration.render`, and its default card is the admin's **Bundled products** card. The Shopify CLI 5.2.4 `shopify app generate extension --help` accepts `--template`, `--name`, and `--flavor`; the documented template command is `shopify app generate extension --template product_configuration --name ...`.
- Product configuration targets render for products/variants Shopify recognizes as bundles. Shopify's `ProductClaimOwnershipInput.bundles` documentation says claiming ownership allows the app to render custom UI in this card. `productCreate` has a `claimOwnership` argument, but `ProductBundleCreateInput` does not. Shopify also documents that once an app assigns bundle components, only that app can manage those components. **Inference:** `productBundleCreate` should associate its generated parent and component configuration with the calling app; the API does not expose a separate `claimOwnership` argument for this mutation. The GraphQL schema has no readable ownership field. In the read-only store probe, `bundles:true` returned both first-party products and app-created `BS P3 ...` bundles with populated `bundleComponents`, and variant queries returned their component mappings; this confirms the data shape, but cannot directly prove whether Shopify renders this app's custom card. Confirm rendering after restarting the dev server.
- The product target receives `shopify.data.product` and the variant target receives `shopify.data.variant`; their `id` fields are GraphQL GIDs. `ProductVariant.productVariantComponents` is a useful resolved representation for a specific parent variant: every row has the chosen component variant and exact quantity. Read-only probes of `BS P3 Duplicate` showed the two duplicate Color selections resolving independently for different parent variants; `BS P3 Qty Option` showed quantity-option labels resolving to actual quantities 1, 2, or 3 in each parent variant's component rows. This avoids rebuilding variant resolution from parent option strings in the extension.
- The extension can call `shopify.query` (or the documented authenticated Admin GraphQL fetch) directly. Direct queries are authenticated in Shopify's online user context; Shopify requires the relevant scopes in `shopify.app.toml`. Existing app scopes already include `read_products` (and `write_products`), so no scope change or backend endpoint/session-token exchange is needed. Direct Admin GraphQL is the simplest path for reading `Product.bundleComponents` (quantity, quantity option and selected option values) and `ProductVariant.productVariantComponents` (resolved per-variant components). A server route remains appropriate only for validating the Bundle Studio record before an edit redirect.
- The edit URL template in `shopify.extension.toml` is RFC 6570 and the only documented variable is `{product_id}`. Shopify's example is `/bundles/products/{product_id}`. The docs do not say whether this template variable is a GID or numeric legacy ID; Shopify's admin product URL uses the numeric ID, while the target API's product `id` is a GID. Implementation will accept either form on the app redirect route and extract the numeric suffix safely. The app-relative edit path will be `/app/bundles/products/{product_id}` and redirect to the existing `/app/bundles/:id` editor route.
- Product configuration extensions use the target's allowed Shopify admin web components; they are not normal Polaris React pages. The product and variant target docs require the `admin-block` component and list supported target-specific components. The extension will use the supported `s-admin-block`, `s-section`, `s-stack`, `s-text`, `s-image`, `s-link`, and `s-spinner` primitives rather than import Polaris React.
- The new extension will query the current product's `bundleComponents` for the product card, showing component image/title, fixed quantity or quantity-option values, and selected variant values/count. On variant pages it will show `productVariantComponents` for that exact bundle variant, which Shopify already resolves including quantities. This is more reliable for duplicates, subsets, combined selectors and quantity options than recomputing a match in client code.

**Primary sources:** [product configuration extension guide](https://shopify.dev/docs/apps/build/product-merchandising/bundles/product-configuration-extension/add-merchant-config-ui), [Product Details Configuration API](https://shopify.dev/docs/api/admin-extensions/latest/target-apis/contextual-apis/product-details-configuration-api), [Product Variant Details Configuration API](https://shopify.dev/docs/api/admin-extensions/latest/target-apis/contextual-apis/product-variant-details-configuration-api), [ProductClaimOwnershipInput](https://shopify.dev/docs/api/admin-graphql/latest/input-objects/ProductClaimOwnershipInput), [ProductBundleCreate](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/productBundleCreate), [ProductBundleComponent](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ProductBundleComponent), [ProductVariantComponent](https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductVariantComponent), [Admin UI extension components and direct API access](https://shopify.dev/docs/api/admin-extensions/latest).

## Phase 5 — Dashboard metrics and sellable stock

### Research findings (before implementation)

Verified against live Shopify Admin GraphQL API 2026-10 documentation on 2026-12-16. No store query succeeded in this research pass: `shopify store execute` could not refresh its stored credential (HTTP 401). A retry would require the merchant to reauthenticate the Shopify CLI. No store data was changed. The user-provided store facts (order #1001 contains the first-party “Alpine Trio Collection Set.”, and “Liquid Snowboard Twin Pack” should have 25 available with Liquid at 50) remain unverified by a fresh query; the Phase 5 read-only harness will report live values after the app session is available.

#### Orders and bundle attribution

- `Order.lineItems` contains the component lines. Each component line has nullable `lineItemGroup`; Shopify describes that object as the parent bundle grouping. `LineItemGroup` fields in API 2026-10 include `id`, `title`, `quantity`, nullable `productId`, nullable `variantId`, nullable `variantSku`, and `customAttributes`. It has **no price or money field**.
- `orders(query: "bundles:true created_at:>=<UTC-ISO>", first: ..., after: ..., sortKey: CREATED_AT)` filters candidate orders and bounds them to the rolling 30-day window. It can still return first-party and other apps' bundles. Attribute a group only when `lineItemGroup.productId` exactly matches a product GID in `listBundleRecordIds(session.shop)`. The user identifies order #1001 as first-party and not to be counted; because its parent product GID is not a BundleRecord, this rule excludes it regardless of its title or value.
- Group gross bundle sales by summing the grouped component lines. For each line use `originalTotalSet.shopMoney.amount` minus the sum of `discountAllocations.allocatedAmountSet.shopMoney.amount`. Shopify documents that original total is before discounts, allocations include discounts applied to that line (including amounts allocated to refunded/removed quantities), and the shopMoney amount is in the store currency. This captures line and allocated order-level discounts without using the group title/price (which does not exist); it excludes taxes. It deliberately remains gross of refunds because Shopify's `priceAfterAllDiscountsBeforeTaxesSet` excludes refunded/removed quantities while the discount-allocation fields retain those allocations. Metrics therefore mean gross discounted merchandise sales before tax/refunds, not payout/net sales. One order counts once if it contains one or more attributed groups; “most ordered” sums `LineItemGroup.quantity` (bundle units), not component quantities.
- Orders by default are visible for the most recent 60 days with `read_orders`; `read_all_orders` is only needed to extend beyond that window and is intentionally not requested. Thus a 30-day window fits the granted history. Connections permit up to 250 nodes per page; pagination uses cursors. Shopify limits a single GraphQL Admin API query to 1,000 requested cost points. The implementation requests five orders/page, each with 30 line items before following nested line-item cursors, and stops at 500 orders (up to 100 order-page requests); it reports a partial-data notice if that cap is reached. It caps any one order at 1,000 line items. The conservative page sizes and nested cursor queries keep requested cost bounded; Shopify's GraphQL throttling uses calculated query cost and the fetcher throws when the API returns an error.

#### Sellable bundle stock

- Shopify's product docs expose `Product.totalInventory` (aggregate inventory quantity across its variants); `ProductVariant.inventoryQuantity` is documented as that variant's **total sellable quantity**. Bundle variants are computed against their components by Shopify. Prefer these Shopify-calculated fields for the list and per-bundle-variant headline. For a single-variant bundle display `Bundle with N in stock`; for multi-variant bundles follow the requested first-party list wording `Bundle with N variants` (where N is `variantsCount`). A zero single-variant value is out of stock.
- For the component explanation, read the selected component variant's `inventoryQuantity`, `inventoryPolicy`, and `inventoryItem.tracked` through Product/ProductVariant data; this uses existing product access and does not require `read_inventory`. Shopify documents `inventoryQuantity` as total sellable quantity and inventory levels as per-location records, so this is the aggregate across locations. The inventory-policy enum `CONTINUE` and `tracked: false` mark components that do not constrain bundle stock, consistent with Shopify's bundle eligibility/help documentation (§4.3). Use `floor(available / required quantity)` for each tracked, deny-when-out-of-stock component; quantity-option values each use their own required quantity. A selected component variant with zero stock constrains that bundle variant to zero.
- Parent variant components can select different component variants and quantity-option values. Therefore component limits must be presented for the corresponding bundle variant/selection, not by treating every alternative component variant as if the bundle needed all of them simultaneously. Compare the computed per-parent-variant minimum with Shopify's `ProductVariant.inventoryQuantity`; Shopify's number is the headline if an edge case differs, and the card must expose that discrepancy instead of silently substituting a locally derived stock number. The live store probe needed to confirm the expected Liquid 50 → bundle 25 example could not run due to expired CLI auth; do not claim empirical agreement until the dev harness reports it.

#### Discounts, counting, and boundaries

- No `LineItemGroup` price field exists. Discounts are allocated over component lines; reports should sum the group’s line revenue once each, never multiply by the group quantity again (component line totals already represent their ordered quantity). The underlying records still expose the group unit count through `LineItemGroup.quantity`.
- Metrics ignore refunds as a reporting adjustment, exclude tax/shipping, and use `shopMoney` for consistent store-currency totals. The scope is only Bundle Studio `BundleRecord`s for the current shop; deleted/stale/non-record products and other apps' bundle groups are excluded.
- API schema sources: [Order](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Order), [orders query and `bundles:true` filter](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/orders), [LineItem](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/LineItem), [LineItemGroup](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/LineItemGroup), [Product](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Product), [ProductVariant](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/ProductVariant), [InventoryItem](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/InventoryItem), [GraphQL pagination](https://shopify.dev/docs/api/usage/pagination-graphql), [access scopes and 60-day order window](https://shopify.dev/docs/api/usage/access-scopes#orders-permissions), [GraphQL limits](https://shopify.dev/docs/api/usage/limits).

### Phase 5 implementation and verification

- `dashboard-metrics.shared.ts` aggregates component-line shop money after discount allocations, deduplicates bundle units by group ID, counts an order once if it contains a managed group, and ranks per-record bundle sales/units. It ignores groups outside this shop's live BundleRecord IDs. `dashboard-metrics.server.ts` queries five candidate bundle orders with 30 line items per order page to keep nested GraphQL cost bounded, pages additional line items as needed (up to 1,000 per order), and stops at 500 orders (up to 100 order requests). It reports partial data if the order or per-order line cap is reached. Empty managed-bundle sets return zero metrics in the shop's currency without querying orders.
- `/app` displays the four requested 30-day metrics and retains the existing bundle list. Ranking tiles link to the corresponding Bundle Studio editor. If no managed bundle orders exist, the totals show zero and ranking tiles show “No data.” Metrics query failures and partial-result notices are displayed without hiding the bundle list.
- `Product.totalInventory` and (for single-variant bundles) `ProductVariant.inventoryQuantity` populate Shopify's headline stock. The product list shows the single variant's sellable quantity, including an out-of-stock state at zero; multi-variant bundles keep the first-party “Bundle with N variants” text. The edit page reads up to 250 selected variants from each `ProductBundleComponent.componentVariants`, filters them by the bundle's selected component option values, and includes tracked state, inventory policy, and sellable quantity. Quantity-option values calculate `floor(available / quantity)` independently. Untracked and `CONTINUE` variants are labeled as non-constraining. If a tracked quantity is null, the UI labels it unknown rather than guessing. When selected component variants exceed 250, the card shows a partial-details notice. For a single-variant bundle, if the component minimum differs from Shopify's value, the page warns and keeps Shopify's value as the headline. Shopify's own value remains authoritative.
- Important multi-variant limitation: Shopify's native bundle stock is the source of truth. Component rows show each selected component variant's stock and its own capacity; the single “limiting component” marker is the lowest capacity among the displayed rows. With alternative component variants/options, that marker is an explanatory per-row comparison, not a substitute for Shopify's resolved bundle availability. Compare the headline against Shopify after option/quantity changes; the current expired CLI credential prevented the required live comparison on this store.
- `/app/dev/bundle-test` has a separate read-only “metrics and stock check” scenario. It calls the same metrics fetcher and stock calculation and prints live records/numbers; it creates, updates, or deletes no Shopify resource or database record.
- Added unit fixtures for empty metrics, discount allocations, multiple managed bundles/orders, first-party group exclusion, group quantity de-duplication, component stock division, zero stock, untracked/continue-selling behavior, unknown inventory, and quantity-option values.
- Verify from `bundle-studio/`: `npm run typecheck`, `npm run lint`, and `npm test`. Manual live verification is pending the app being restarted and the new order permission being approved; no dev server or deploy command was run here.

#### Manual Phase 5 example

Use one new product-level bundle titled `BS P5 Liquid Oxygen Hydrogen`: add Liquid twice then set its fixed quantity to 2, add Oxygen at quantity 1, and Hydrogen at quantity 1. With the researched prices, Shopify's default bundle price is `2 × 749.95 + 1025.00 + 600.00 = 3124.90`. Place one draft order for 2 units, apply no discounts, then mark it paid. With no other bundle orders in the window, the expected dashboard delta is: Bundle total sales `6249.80` in shop currency, Bundle orders `1`, Top total sales `BS P5 Liquid Oxygen Hydrogen` at `6249.80`, Most ordered that bundle at `2`. This assumes Shopify records the draft order as one bundle group and no discounts are applied; taxes are excluded from this metric.

If Liquid has 50 sellable units, its component ceiling for this quantity-2 bundle is `floor(50 / 2) = 25`; Oxygen and Hydrogen must each permit at least 25 bundles for the headline to be 25. After the paid order reserves four Liquid units, the Liquid-only ceiling is 23 if inventory is otherwise unchanged. Setting Liquid's sellable stock to 10 gives a Liquid-only ceiling of 5. The native Shopify headline can be lower if Oxygen or Hydrogen is the tighter limit. The actual starting Oxygen/Hydrogen quantities and the requested Liquid Twin Pack probe are still unverified until the read-only harness can run with valid store auth.

To check bypass rules, create a `BS P5 ...` bundle with an additional component; set that component to “Continue selling when out of stock,” reload the editor, and verify it is labeled non-constraining. Then turn inventory tracking off for a component variant and verify the same. Do not change protected first-party bundle products.

For cleanup, delete the `BS P5` bundle products through Bundle Studio's editor. Delete any unpaid draft orders from **Orders → Drafts**. For the paid test order, archive it from **Orders** after testing. Shopify allows deletion only for certain order types (including test orders and orders marked paid from a draft), and only after the order is archived or canceled; check the current [Shopify order deletion steps](https://help.shopify.com/en/manual/fulfillment/managing-orders/canceling-orders#delete-an-order) before removing it. Shopify order numbers are not reused after deletion/archive.
