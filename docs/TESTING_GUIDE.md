# Bundle Studio — Manual Testing Guide

Complete, stepwise manual test guide for everything the Bundle Studio app can
do today (Phases 0–5), written to be run against the dev store
`barcode-studio-dev.myshopify.com`.

- **Tester:** Vinayak
- **App:** Bundle Studio (React Router Shopify app, Admin GraphQL API 2026-10)
- **Sources of truth for every expected value:** the app code
  (`bundle-studio/app/…`, `bundle-studio/extensions/bundle-studio-bundled-products/`)
  and `docs/IMPLEMENTATION_NOTES.md`. The older `docs/shopify-bundles-research.md`
  is background only and contains known errors (the variant limit is **2048**, not
  100; **Shopify Plus is NOT required** on this dev store).
- Anything the live store must confirm is marked `<<VERIFY: …>>` with
  instructions for where to read it in the Admin. There are no other
  placeholders.

## Contents

- [0. Overview](#0-overview)
- [1. Prerequisites and environment](#1-prerequisites-and-environment)
- [2. Test data](#2-test-data)
- [3. Feature tests](#3-feature-tests)
  - [A. Home screen](#a-home-screen)
  - [B. Create a fixed bundle](#b-create-a-fixed-bundle)
  - [C. Variant selection and option mapping](#c-variant-selection-and-option-mapping)
  - [D. Multipack](#d-multipack)
  - [E. Quantity as an option](#e-quantity-as-an-option)
  - [F. Duplicate product](#f-duplicate-product)
  - [G. Combine options with matching names](#g-combine-options-with-matching-names)
  - [H. Validation and error cases](#h-validation-and-error-cases)
  - [I. Edit a bundle](#i-edit-a-bundle)
  - [J. Delete a bundle](#j-delete-a-bundle)
  - [K. Publish / unpublish](#k-publish--unpublish)
  - [L. Bundled products card (admin UI extension)](#l-bundled-products-card-admin-ui-extension)
  - [M. Inventory and stock text](#m-inventory-and-stock-text)
  - [N. Orders and metrics](#n-orders-and-metrics)
  - [O. Storefront `/cart.js` check](#o-storefront-cartjs-check)
  - [P. Dev harness `/app/dev/bundle-test`](#p-dev-harness-appdevbundle-test)
  - [Q. Authentication and session](#q-authentication-and-session)
- [4. Edge cases and known limitations](#4-edge-cases-and-known-limitations)
- [5. Cleanup checklist](#5-cleanup-checklist)
- [6. Results summary table](#6-results-summary-table)
- [7. Appendix](#7-appendix)

---

## 0. Overview

Bundle Studio is an embedded Shopify admin app for **fixed product bundles**.
It creates a new (parent) product whose variants are combinations of existing
component products, using Shopify's native bundles API
(`productBundleCreate` / `productBundleUpdate`). Everything — the parent
product, its components, options, variants, prices and stock — lives in
Shopify; the app keeps only a small local `BundleRecord` (shop, product ID,
title, status) so it knows which bundles it manages.

### Features and the phase that added each

| Feature | Phase |
| --- | --- |
| Bundle service: create / update / delete / read via Admin GraphQL 2026-10, async operation polling, local validation, `BundleRecord` bookkeeping | 1 |
| Embedded admin UI: home list, create flow, edit flow, delete with confirmation, App Bridge product picker | 2 |
| Per-component "⋯" menu (quantity option, duplicate product, remove product), option value subsets, "Combine options with matching names", publish / unpublish card | 3 |
| "Bundled products" admin UI extension card on product and variant pages, with edit link into the Bundle Studio editor | 4 |
| Home dashboard metrics (30-day bundle sales/orders/top sales/most ordered), sellable stock headline + per-component stock card | 5 |
| UI redesign pass: home header/empty state/footer, create screen layout | (uncommitted working tree, current UI) |
| Dev-only live test harness `/app/dev/bundle-test` | 1–5 |

### How to use this guide

1. Run sections in order A → Q; later sections reuse bundles created earlier.
2. Each test has a stable ID (A1, B2, …). Record results in two places:
   - the **Expected result table** in each section (fill `Actual` and
     `Pass/Fail`), and
   - the one-line [Results summary table](#6-results-summary-table) at the end.
3. **What to screenshot** for evidence: every expected-result table row that
   involves visible UI (home list, counters, cards, banners, the Shopify
   product page, the storefront page, order pages), plus the raw JSON output
   of the dev harness and of `/cart.js`.
4. Bundle titles in quotes are exact — type them exactly (they become the
   product handle). All test data you create is prefixed `BS ` and is deleted
   in [Section 5](#5-cleanup-checklist).

---

## 1. Prerequisites and environment

### 1.1 Machine and toolchain (verified values from `docs/IMPLEMENTATION_NOTES.md`)

| Item | Value |
| --- | --- |
| OS | Windows 10, Git Bash shell |
| Node / npm | 24.13.0 / 11.6.2 |
| Shopify CLI | 5.2.4 |
| App directory | `bundle-studio/` inside this repo |
| Store | `barcode-studio-dev.myshopify.com` (dev store, plan "Basic App Development" — **not Plus**) |
| Admin GraphQL API version | 2026-10 (`ApiVersion.October26` in `app/shopify.server.ts`) |

### 1.2 Start the app

From `bundle-studio/`:

```powershell
npm install   # only the first time
npm run dev
```

- `npm run dev` runs `shopify app dev`. It creates a **Cloudflare quick
  tunnel**, and the tunnel URL **changes on every restart**.
- The CLI prints a **preview URL** (e.g. `https://…trycloudflare.com`).
  `automatically_update_urls_on_dev = true` in `shopify.app.toml`, so opening
  that URL installs/opens the app embedded in the Shopify admin.
- On slow first compile the CLI may print "App hasn't started in time, giving
  up" — the dev server usually keeps running behind it; wait and re-open the
  preview URL instead of trusting that message.

### 1.3 Open the app and the harness

1. Open the printed preview URL, or in the Shopify admin of
   `barcode-studio-dev` go to **Apps → Bundle Studio** (dev).
2. The app home is `/app`. The create page is `/app/bundles/new`, the editor
   is `/app/bundles/<numeric product id>`.
3. The dev harness is at **`/app/dev/bundle-test`** — while the app is open,
   append that path to the app URL in the same browser tab (it is only served
   when the server runs with `NODE_ENV !== "production"`).
4. Do not probe the app routes with `curl` — the template answers `/app` and
   `/auth` with **410 Gone** for non-browser user agents (bot detection).

### 1.4 Access scopes and protected customer data

`shopify.app.toml` requests
`read_products,write_products,write_publications,read_orders`
(`read_products` is also implied by `write_products`). The dev store
auto-grants these during `shopify app dev`.

**Protected customer data (Level 1)** — order metrics (Section N) need the
`read_orders` scope **plus** approval of protected customer data for the app,
because orders contain customer data:

1. Start `npm run dev` (the scope list changed in Phase 5, so the CLI/ Admin
   will ask for the new permission to be granted).
2. In the dev store admin open **Settings → Apps and sales channels →
   Bundle Studio** → open the app's details/advanced settings and find
   **Protected customer data access**. Approve **"Order" (customer order
   data)**, which is a **Level 1** protected data type.
   <<VERIFY: exact menu path and button labels in this admin — look for
   "Protected customer data access" on the app's page under Settings → Apps
   and sales channels; dev stores can approve this themselves without
   Shopify review.>>
3. Until this is approved, the home page shows the banner
   **"Metrics could not be loaded"** containing Shopify's raw error text
   (reported as an error saying the app is *not approved to access the Order
   object*).
   <<VERIFY: exact error wording — open the app home before approving and
   copy the banner text.>>

### 1.5 Known Windows Prisma file-lock note

The database is PostgreSQL (connection set via `DATABASE_URL`; the old local
`bundle-studio/prisma/dev.sqlite` file is no longer used). On Windows, the
running dev server **holds a lock on the generated Prisma query engine**
(`node_modules/.prisma/client/query_engine-windows.dll.node`), so
`prisma generate` — and with it `npm run setup` — fails with `EPERM` on the
engine rename while the server runs. **Stop the dev server (Ctrl+C in its
terminal) before running `prisma generate`/setup/migrations**, then start it
again — and make sure `DATABASE_URL` points at a reachable PostgreSQL database
first.

### 1.6 Store data you must never touch or delete

These pre-existing products are reference fixtures. **Do not edit or delete
them at any point in this test session:**

| Product | Why it is protected |
| --- | --- |
| "Alpine Trio Collection Set." | First-party bundle (Hydrogen + Liquid + Oxygen) |
| "Complete Rider Starter Pack" | First-party bundle (uses "The Complete Snowboard") |
| "Liquid Snowboard Twin Pack" | First-party bundle (Liquid × 2) |
| "REF Quantity Option" | First-party reference bundle for the quantity-option feature |
| "REF Duplicate" | First-party reference bundle for the duplicate-product feature |
| "BS Fixed Test" | Leftover bundle from an earlier test session — leave as-is |
| "The Collection Snowboard: Liquid" / "…Oxygen" / "…Hydrogen" | Component products used by the bundles above |
| "The Complete Snowboard" | 5-variant product used by two protected bundles |

**Test-data naming rule:** every product/bundle/order you create in this
session is titled/prefixed `BS ` and is deleted or archived in
[Section 5](#5-cleanup-checklist). Nothing you create may share an exact
title with a protected product above.

---

## 2. Test data

Existing store products used by these tests (facts from
`docs/IMPLEMENTATION_NOTES.md` and its recorded live probes):

| Product | Options / variants | Price | Notes |
| --- | --- | --- | --- |
| "The Collection Snowboard: Liquid" | Implicit "Title: Default Title", 1 variant | **$749.95** (verified live, Phase 0) | Single-variant product |
| "The Collection Snowboard: Oxygen" | Implicit "Title: Default Title", 1 variant | **$1,025.00** (verified live, Phase 0) | Single-variant product |
| "The Collection Snowboard: Hydrogen" | Implicit "Title: Default Title", 1 variant | **$600.00** <<VERIFY: open the product page and read the price; this figure comes from the Phase 5 plan in IMPLEMENTATION_NOTES and was never re-read live>> | Single-variant product |
| "The Complete Snowboard" | Option **"Color"** with values **Ice, Dawn, Powder, Electric, Sunset** (5 variants) | **$699.95 per variant** <<VERIFY: open the product page and read each variant's price; $699.95 is implied by two recorded probes (Phase 1 qty-2 probe priced $1,399.90; "REF Duplicate" variants "Ice / Ice" priced $1,399.90)>> | Used by protected bundles — never edit it |

Products/bundles you create during this session:

| Name | Created in | Kind |
| --- | --- | --- |
| "BS T1 Fixed" | Section B | Bundle (Liquid + Oxygen) |
| "BS T2 Multipack" | Section D | Bundle (Liquid × 2) |
| "BS T3 Qty Option" | Section E | Bundle (Liquid quantity option + Oxygen) |
| "BS T4 Duplicate" | Section F | Bundle ("The Complete Snowboard" twice) |
| "BS T5 Combine" | Section G | Bundle (BS Combine A + BS Combine B) |
| "BS Combine A", "BS Combine B" | Section G (created in Shopify admin first) | Plain products, option Color: Red, Blue |
| "BS T6 Subsets" | Section C | Bundle (Complete Snowboard subset + Liquid) |
| "BS P5 Liquid Oxygen Hydrogen" | Section N | Bundle for the metrics test |

Store facts used in expected results:

| Fact | Value | Source |
| --- | --- | --- |
| Store currency | Expected **USD** <<VERIFY: Settings → Store details → Store currency; every price in the app formats with it>> | Queried live by the app (`shop.currencyCode`) |
| Liquid sellable inventory | Reported ≈ **50** <<VERIFY: open "The Collection Snowboard: Liquid" in the Admin and read the sellable/available count on its variant>> | User-provided, never re-verified by a live query (Phase 5 note) |
| "Liquid Snowboard Twin Pack" stock | Reported ≈ **25** (= floor(Liquid ÷ 2)) <<VERIFY: open the bundle product page and read the sellable count>> | User-provided (Phase 5 note) |
| Order **#1001** | Reported to contain the first-party "Alpine Trio Collection Set." <<VERIFY: Admin → Orders → open #1001 and check its line items>> | User-provided (Phase 5 note); it must NOT be counted by Bundle Studio metrics (Section N4) |

---

## 3. Feature tests

### A. Home screen

**Goal:** verify the home page (`/app`) — header, metrics strip, empty state,
bundle table, links.

**Preconditions:** app running (`npm run dev`), opened embedded in the admin
(Section 1.3). All bundles from this guide not yet created; the store is
eligible (no "Bundles are unavailable for this store" banner).

#### A1 — Empty state (do this BEFORE creating anything)

| # | Step |
| --- | --- |
| 1 | If any "BS …" bundle already exists in the app list, delete it first (Section 5) so the app-owned list is empty. Note: first-party bundles never appear in this list — the list only shows bundles created/registered by Bundle Studio. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Header | Page heading **"Bundles"**; buttons **"View in product list"** and **"Create bundle"** (primary) | | |
| Metrics strip | A card with a **"30 days"** period label and four tiles: **"Bundle total sales"**, **"Bundle orders"**, **"Top total sales"**, **"Most ordered"**; totals `$0` and `0`, rankings show subdued **"No data"**; under it the note **"Figures cover the last 30 days and are gross of refunds."** | | |
| Empty state | Box with heading **"Create a bundle to get started"**, text **"Group products and sell them as a bundle to offer more value to customers."**, and a primary **"Create bundle"** button | | |
| Footer | **"Learn more about creating bundles"** linking to `https://help.shopify.com/en/manual/products/bundles` | | |

#### A2 — "View in product list"

| # | Step |
| --- | --- |
| 1 | Click **"View in product list"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Opens the Shopify admin Products page filtered with `query=bundles:true` in the URL; first-party bundles ("Alpine Trio Collection Set.", "Complete Rider Starter Pack", "Liquid Snowboard Twin Pack", "REF Quantity Option", "REF Duplicate") and "BS Fixed Test" appear if they still exist | | |

#### A3 — List columns and badges (after Section B creates "BS T1 Fixed")

Run after B. Open `/app`.

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Table columns | Image, **Title**, **Status**, **Inventory**, **Price** | | |
| New row "BS T1 Fixed" | Status badge **"Draft"** (warning tone); Inventory **"Bundle with N in stock"** where N is the sellable count <<VERIFY: compare with the bundle product page's sellable count>>; Price **"$1,774.95"** (single value, because min = max) | | |
| Active bundle row (e.g. a published test bundle) | Status badge **"Active"** (success tone) | | |
| Multi-variant bundle row (e.g. "BS T3 Qty Option" after Section E) | Inventory text **"Bundle with 3 variants"** | | |

#### A4 — Price range

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Bundle whose variants share one price (BS T1 Fixed) | Single formatted price, e.g. **"$1,774.95"** | | |
| Bundle whose variants differ (BS T3 Qty Option: 1,774.95 / 2,524.90 / 3,274.85) | Range **"$1,774.95 - $3,274.85"** | | |

#### A5 — Thumbnail fallback

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Bundle with no product image (a freshly created BS bundle) | The thumbnail falls back to the **first component's image**; if the component also has no image, a gray placeholder icon is shown | | |

#### A6 — Row click

| # | Step |
| --- | --- |
| 1 | Click the title **"BS T1 Fixed"** in the list. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Navigation | Opens the editor `/app/bundles/<numeric id>` with heading **"Edit bundle"** and breadcrumb **"Bundles"** | | |

#### A7 — Metrics strip with data

Run after Section N places a test order.

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Tiles | "Bundle total sales" and "Bundle orders" show the numbers from N3, each with a small sparkline; "Top total sales" and "Most ordered" are links to the editor of the ranked bundle showing its sales/units and its title | | |
| Note | **"Figures cover the last 30 days and are gross of refunds."** | | |

#### A8 — Footer link

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Link | "Learn more about **creating bundles**" opens Shopify's help page in a new tab | | |

---

### B. Create a fixed bundle

**Goal:** create the simplest bundle — two single-variant products at quantity
1 — and verify the platform defaults (status, price, option mapping).

**Preconditions:** A1 done (empty list).

#### B1 — Open the create page

| # | Step |
| --- | --- |
| 1 | On `/app`, click **"Create bundle"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Page | Heading **"Create bundle"** with a back button (labeled for screen readers "Back to bundles"); **Title** text field with placeholder **"T-Shirt Bundle"**; empty products area with illustration, text **"Select the products you want to bundle."** and a primary **"Select products"** button; right column has the **"Components"** card with counters **0/30 bundled products**, **0/3 options**, **0/2048 variants**. (The **"Options"** card is hidden until a product with real options is added — see Section G.) | | |

#### B2 — Select products with the picker

| # | Step |
| --- | --- |
| 1 | Click **"Select products"**. |
| 2 | In the App Bridge product picker, search and tick **"The Collection Snowboard: Liquid"** and **"The Collection Snowboard: Oxygen"**, then confirm. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Rows | Two component rows, each with product image/title, a **"Quantity"** number field showing **1**, and a **"⋯"** button; no value checkboxes appear (these products have only the implicit "Title" option) | | |
| Hint | Under the rows: **"Set the bundle price on its product page after saving."** and **"Use each product's "⋯" menu to add quantity options, duplicate a product with its own value selection, or remove it."** | | |
| Counters | **2/30 bundled products, 0/3 options, 1/2048 variants** (two single-variant components produce one bundle variant) | | |

#### B3 — Title

| # | Step |
| --- | --- |
| 1 | In **Title**, type **`BS T1 Fixed`**. |

Expected result: the field accepts up to 255 characters (typing is capped).

#### B4 — Save and verify the created bundle

| # | Step |
| --- | --- |
| 1 | Click **"Save and continue"** (primary button at the bottom of the Components card). Wait a few seconds (create is asynchronous; the button shows a spinner). |
| 2 | The app opens the new bundle's Shopify admin product page via an edit intent. If the browser blocks it, the page shows the banner **"The bundle was created. Open it in Shopify admin to set its price and status."** with an **"Open product in Shopify admin"** link — use it. |
| 3 | On the Shopify product page, inspect status, price, variants and the Bundled products card (Section L). |
| 4 | Go back to the app home (`/app`). |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Status | New bundle is **Draft** (never auto-published; per the home list badge and the product page) | | |
| Price | **$1,774.95** — the default price is the sum of the component variant prices (749.95 + 1,025.00, verified in Phase 0) | | |
| Variants | Exactly **1** variant ("Default Title") | | |
| Option mapping | Each component maps its product's **implicit "Title" option** ("Title: Default Title") — verified read-back shape; no buyer-facing selector is created for it | | |
| Home list | "BS T1 Fixed" appears with Draft badge and price `$1,774.95` | | |
| Handle | The product handle is auto-generated: storefront URL will be `https://barcode-studio-dev.myshopify.com/products/bs-t1-fixed` | | |

---

### C. Variant selection and option mapping

**Goal:** verify option-value subsets, the "2+ selected values" rule for
parent options, and the variant-count math.

**Preconditions:** none (uses "The Complete Snowboard" read-only).

| # | Step |
| --- | --- |
| 1 | From `/app`, click **"Create bundle"**; title **`BS T6 Subsets`**. |
| 2 | **"Select products"** → pick **"The Complete Snowboard"** and **"The Collection Snowboard: Liquid"**. |
| 3 | On the "The Complete Snowboard" row you now see a checkbox list headed **"Color: included values"** with all five values (Ice, Dawn, Powder, Electric, Sunset) checked. |
| 4 | Uncheck **Powder**, **Electric**, **Sunset** (leave **Ice** and **Dawn** checked). |
| 5 | Leave both quantities at 1. Verify the counters, then **"Save and continue"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| C1 Parent option | A parent option named **"The Complete Snowboard (Color)"** is created on the bundle with exactly the selected values **Ice** and **Dawn** (naming convention `<Product title> (<Option name>)`, verified against first-party bundles). Liquid's implicit Title maps with no selector | | |
| C2 No selector for one value | *(Separate check)* repeat with only "Ice" checked on a throwaway draft: the counter shows **0/3 options** and saving would create **no** buyer-facing selector — a mapping with a single selected value creates no parent option (verified Phase 1). Don't save this draft; discard it | | |
| C3 Variant math | Counters before saving: **2/30 products, 1/3 options, 2/2048 variants** — variant count = product of selected value counts (2 values × 1). After saving: bundle has **2 variants** titled **"Ice"** and **"Dawn"**, each priced **$1,449.90** (= 699.95 + 749.95, assuming the Complete Snowboard price from Section 2) <<VERIFY: if the current per-variant price differs, expected variant price = that price + $749.95>> | | |
| Read-back of unselected values | Open the bundle later in the editor — the checkbox list shows only the selected values checked; Shopify stores unselected values with `selectionStatus: DESELECTED` (verified in probes) | | |

---

### D. Multipack

**Goal:** one component with quantity N — the minimum-size rule and the
expected result.

| # | Step |
| --- | --- |
| 1 | Create a bundle titled **`BS T2 Multipack`** with only **"The Collection Snowboard: Liquid"**, and set its **Quantity** field to **2**. |
| 2 | Note the counters, then **"Save and continue"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| D1 Multipack accepted | Counters **1/30 products, 0/3 options, 1/2048 variants**; saves fine — one product at quantity 2 is a valid bundle (the rule is **at least 2 total units**, not at least 2 component entries; verified Phase 1) | | |
| Price | **$1,499.90** = 2 × 749.95 (verified by the dev harness scenario "Run multipack price check") | | |
| Stock | Home list Inventory column shows **"Bundle with N in stock"** where N = floor(Liquid sellable ÷ 2) — with Liquid at 50 that is **25** <<VERIFY: read Liquid's sellable count on its product page and divide>> | | |
| D2 Minimum rule | On a new create draft, add Liquid alone and leave Quantity **1** → the Components card shows the issue **"A bundle needs at least 2 items in total. Increase a product's quantity to create a multipack."** and "Save and continue" does nothing. Discard the draft | | |

---

### E. Quantity as an option

**Goal:** the buyer picks this component's quantity from a parent option
("Quantity": 1 / 2 / 3) instead of a fixed quantity — mirroring the protected
first-party reference bundle "REF Quantity Option".

**Preconditions:** know the protected "REF Quantity Option" bundle (3
variants priced 1,774.95 / 2,524.90 / 3,274.85) for comparison.

| # | Step |
| --- | --- |
| 1 | Create a bundle titled **`BS T3 Qty Option`** with **Liquid** and **Oxygen**, both quantity 1. |
| 2 | On the **Liquid** row, click **"⋯" → "Add quantity as an option"**. |
| 3 | The row switches from the fixed "Quantity" field to three inline number fields pre-filled **1, 2, 3** (plus an **"Add quantity"** button). |
| 4 | Leave 1/2/3 as-is. Note the counters, then **"Save and continue"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| E1 Defaults | Quantity option is named **"Quantity"** with values 1, 2, 3 — identical modeling to "REF Quantity Option"; the row also shows the summary line `Quantity option "Quantity": 1, 2, 3` | | |
| E2 Counters | Adding the option moves the counters from 0/3 options, 1 variant to **1/3 options, 3/2048 variants** — a quantity option counts as ONE of the 3 parent options and multiplies the variant count (verified probe: Color×{1,2} → 2 options, 4 variants) | | |
| E3 Created bundle | Status Draft; **3 variants** titled **"1", "2", "3"**; prices **$1,774.95 / $2,524.90 / $3,274.85** (= N × 749.95 + 1,025.00) — matches the reference bundle's price ladder | | |
| E4 Editing values | Back in the editor: the ⋯ menu now shows **"Remove quantity option"**; each value has a small **"×"** remove button; **"Add quantity"** is disabled at 10 values (UI limit). Removing values down to one shows **"The quantity option for "The Collection Snowboard: Liquid" needs at least 2 quantities to choose from (the platform rejects fewer)."** | | |
| Custom value names | Value names default to the string of the quantity; Shopify accepts arbitrary names (probe verified "Solo"/"Duo" → variant titles "Solo", "Duo"). Not exposed as a separate field in this UI — editing the number renames the value to the new number | | |
| Mutually exclusive with fixed quantity | The UI swaps the fixed Quantity field out when the option is present. The platform rejects sending both — the app never sends both, and the server validation message is **""X" cannot have both a fixed quantity and a quantity as an option. Choose one."** | | |
| Reverse | In the editor, **"⋯" → "Remove quantity option"** → the row returns to a fixed Quantity field (default 1); saving removes the parent "Quantity" option (verified probe: back to 1 variant) | | |

---

### F. Duplicate product

**Goal:** the same product twice as separate component rows with independent
selections — mirroring the protected reference bundle "REF Duplicate".

| # | Step |
| --- | --- |
| 1 | Create a bundle titled **`BS T4 Duplicate`** with **"The Complete Snowboard"**. |
| 2 | On its row, click **"⋯" → "Duplicate product"**. A second "The Complete Snowboard" row appears below. |
| 3 | Note the two rows' option lines, then **"Save and continue"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- |
| F1 Distinct parent names | Row 1 line shows **"The Complete Snowboard (Color): Ice, Dawn, Powder, Electric, Sunset"**; row 2 shows **"The Complete Snowboard (2) (Color): Ice, Dawn, Powder, Electric, Sunset"** — the first-party `(n)` convention (`<Title> (n) (<Option>)`, first copy unsuffixed), exactly as on "REF Duplicate" | | |
| Counters / variants | **2/30 products, 2/3 options, 25/2048 variants** (5 × 5 independent choices). Created bundle has 25 variants, each priced 2 × 699.95 = **$1,399.90** <<VERIFY: adjust if the current Complete Snowboard variant price differs>> | | |
| F2 Identical duplicates merge | *(Separate check)* create a throwaway bundle titled **"BS F2 Merge (auto-delete)"**: add **"The Collection Snowboard: Liquid"**, then **"⋯" → "Duplicate product"** on its row (two identical rows appear). Click **"Save and continue"**. The app merges identical duplicate entries into **one** component with **quantity 2** (multipack semantics) — the platform rejects identical duplicates with an opaque asynchronous error, so they must never reach the API unmerged (verified probes D1/D3). Expected: reopening "BS F2 Merge" shows a single Liquid row with Quantity **2**. Delete it afterwards | | |

---

### G. Combine options with matching names

**Goal:** two components sharing an option name with identical values are
presented as ONE buyer-facing selector.

**Preconditions:** two plain products with identical Color values. Create them
in the Shopify admin first (**Products → Add product**), because Bundle
Studio cannot create plain products:

1. **"BS Combine A"** — option **Color** with values **Red**, **Blue**; both
   variants priced **$10.00**.
2. **"BS Combine B"** — option **Color** with values **Red**, **Blue**; both
   variants priced **$20.00**.
3. Note: Shopify creates the first variant automatically; add the second via
   the product page's **Variants** section (bulk editor) so both values exist.

| # | Step |
| --- | --- |
| 1 | Create a bundle titled **`BS T5 Combine`** with **"BS Combine A"** and **"BS Combine B"** (quantity 1 each, all values checked). |
| 2 | Both rows' option lines read **"Color: Red, Blue"**… but with distinct default names `BS Combine A (Color)` / `BS Combine B (Color)`. The Options card shows **"Can combine:" "Color" into one selector shared by BS Combine A, BS Combine B**. |
| 3 | Check **"Combine options with matching names"**. The counters should now read **2/30 products, 1/3 options, 2/2048 variants**. |
| 4 | **"Save and continue"**. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| G1 Combined | Created bundle has ONE parent option **"Color"** with values Red, Blue and **2 variants** ("Red", "Blue"), each priced **$30.00** (10 + 20) — one combined option counts as ONE of the 3 options and multiplies variants once (verified probe C1) | | |
| Storefront | With the bundle published (Section K), the product page shows a single "Color" selector | | |
| G2 Ungroup | Reopen "BS T5 Combine" in the editor: the combine checkbox is checked (detected from the shared parent option name). Uncheck **"Combine options with matching names"** → counters **2/3 options, 4/2048 variants**; **"Save changes"** → two separate options `BS Combine A (Color)` and `BS Combine B (Color)`, **4 variants**, price range **"$30.00 - $30.00"** → shown as **"$30.00"** | | |
| G3 Re-group | Re-check the combine checkbox, save → back to ONE "Color" option and 2 variants (verified probe C6: combine/uncombine round trips cleanly) | | |
| Differing values not combinable | *(Optional negative check)* on a new draft add "The Complete Snowboard" (Color: Ice…Sunset) and "BS Combine A" (Color: Red, Blue): the combine checkbox is disabled and the Options card explains **"Not all matching options can be combined: "Color" (the selected values differ across these products, and the platform drops values that don't match)."** Discard the draft | | |
| Duplicate rows not combined | Duplicated rows (same product twice) never combine — they keep their `(2)` names; the UI lists them under the blocked reasons ("this product appears more than once in the bundle; duplicated rows keep their own options") | | |

---

### H. Validation and error cases

**Goal:** verify every user-visible validation message. All cases run on the
create page (`/app/bundles/new`); each "issue" appears in the red
**"Fix these issues to continue"** box in the Components card, and
**"Save and continue"** is blocked while any issue shows.

| ID | Steps | Exact expected message | Actual | Pass/Fail |
| --- | --- | --- | --- | --- |
| H1 | Title empty; add Liquid at quantity 2; click **"Save and continue"** | Title field error: **"Title is required."** | | |
| H2 | Title filled; **no** products; click **"Save and continue"** | **"Add at least one product to the bundle."** | | |
| H3 | Liquid only, Quantity 1; save | **"A bundle needs at least 2 items in total. Increase a product's quantity to create a multipack."** | | |
| H4 | >3 options: create a draft with "The Complete Snowboard" duplicated twice (3 rows → 3 Color options), then **"⋯" → "Add quantity as an option"** on any row | **"A bundle can have at most 3 options (currently 4)."** | | |
| H5 | >2048 variants *(OPTIONAL — heavy setup)*: only practical with a component product that has ≥ 13 option values per option; three such options give 13 × 13 × 13 = 2,197 > 2,048 | **"A bundle can have at most 2048 variants (currently 2197)."** (The rule is unit-tested with 16×16×9 = 2,304; the platform limit is 2048, **not** 100 — the research doc's "100" is wrong) | | |
| H6 | Quantity field: type **2001** (the field's max is 2000) | Either the field's own max validation, or the issue **"Quantity for "The Collection Snowboard: Liquid" cannot be greater than 2000."** (the server enforces 2000 as the maximum per component) | | |
| H7 | Quantity field: type **0** (or clear it) | **"Quantity for "The Collection Snowboard: Liquid" must be a whole number of at least 1."** | | |
| H8 | Quantity option with < 2 values: **"⋯" → "Add quantity as an option"**, then remove values with the **×** buttons until only one remains | **"The quantity option for "The Collection Snowboard: Liquid" needs at least 2 quantities to choose from (the platform rejects fewer)."** | | |
| H8b | Quantity option with two equal values (e.g. set two fields to 2) | **"The quantity option for "The Collection Snowboard: Liquid" has duplicate values."** | | |
| H9 | >30 products: with the picker open, select more than 30 products total (or 30 rows already present and select more) | Picker error banner: **"Select no more than 30 products."** (The server-side rule "A bundle can contain at most 30 bundled products." exists as a backstop; the picker blocks it first) | | |
| H10 | Asynchronous platform errors: how they surface | The red banner **"Bundle could not be saved"** lists Shopify's `userErrors` **verbatim**, including opaque background failures, e.g. the historic `#<ActiveModel::Errors:...>` GENERIC_ERROR text (surfaced after the create/update operation completes). Normal UI flows prevent the known triggers — identical duplicates are merged app-side, and combined bundles always re-send the combination input — so if you ever see one, record the exact text | | |

---

### I. Edit a bundle

**Goal:** the edit page reloads everything correctly and saves only what
changed. Uses "BS T2 Multipack" (from Section D).

| # | Step |
| --- | --- |
| 1 | Open **"BS T2 Multipack"** from the home list. |

Expected result (I1 — reload):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Reload | Heading **"Edit bundle"**; breadcrumb "Bundles"; top actions **"Save changes"**, **"Discard"**, **"View product in Shopify admin"**; Title shows the bundle title; one Liquid row with Quantity **2**; right column cards: **Components** (counters), **Stock**, **Publishing**, **Delete bundle** | | |

| # | Step |
| --- | --- |
| 2 | Change the Title to **`BS T2 Multipack Renamed`**, click **"Save changes"**. |

Expected result (I2 — title-only update):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Title-only save | Saves quickly; only the title is sent to Shopify (components untouched — verified service behavior); the home list and the Shopify product page show the new title | | |

| # | Step |
| --- | --- |
| 3 | Click **"Add products"**, add **Oxygen** (quantity 1). Click **"Save changes"**. |

Expected result (I3 — component replacement):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Full replacement | Components are **replaced wholesale** (platform semantics): the bundle now contains Liquid ×2 + Oxygen ×1. **The bundle variant prices do NOT change** — Shopify keeps the already-set prices; only the composition changes. Counters: 2/30 products, 1 variant. | | |

| # | Step |
| --- | --- |
| 4 | Change Liquid's Quantity from 2 to **3**. Save. |
| 5 | Remove the Oxygen row (**"⋯" → "Remove product"**), then save. |

Expected result (I4/I5 — quantity change, removal):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Quantity change | Saves; Liquid ×3 + Oxygen ×1. Prices unchanged (no recalculation) | | |
| Removal | After removing Oxygen the draft is Liquid ×3 (valid, 3 total units) and saves; if a removal leaves fewer than 2 total units, the red issue box blocks saving first | | |
| What stays the same across saves | The product's handle/URL, status, prices and media are untouched by the app; what is recalculated is only the parent options/variants derived from the components | | |
| Unsaved changes | With a dirty form, navigating away shows the banner **"You have unsaved changes"** with **"Stay on this page"** / **"Discard changes"**; a browser reload asks for confirmation | | |

---

### J. Delete a bundle

**Goal:** delete flow removes both the Shopify product and the local record;
protected bundles are unaffected. Uses "BS T6 Subsets" (from Section C).

| # | Step |
| --- | --- |
| 1 | Open **"BS T6 Subsets"** in the editor; in the **"Delete bundle"** card click **"Delete bundle"**. |
| 2 | A modal appears. Click **"Cancel"** — nothing happens. |
| 3 | Click **"Delete bundle"** again, this time confirm with the modal's primary **"Delete bundle"** button. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- |
| J1 Confirmation | Modal heading **"Delete this bundle?"** with text **"This permanently deletes the bundle product. Its component products are unchanged."** and buttons **"Cancel"** / **"Delete bundle"** (critical) | | |
| J2 Removed | You are returned to `/app`; "BS T6 Subsets" is gone from the app list; it is gone from the Shopify admin Products list; its local `BundleRecord` is deleted (opening `/app/bundles/<its id>` 404s with "Bundle not found") | | |
| J3 Protected bundles | The five first-party bundles and "BS Fixed Test" are still listed under **"View in product list"** and are unchanged | | |

---

### K. Publish / unpublish to Online Store

**Goal:** the Publishing card takes the bundle Draft → Active+published →
back to Draft. Uses "BS T1 Fixed".

**Preconditions:** "BS T1 Fixed" exists (Section B). Know the storefront URL
`https://barcode-studio-dev.myshopify.com/products/bs-t1-fixed`. If the dev
store's storefront has password protection, disable it for the test
(**Online Store → Preferences** → password protection)
<<VERIFY: whether the dev store currently has password protection on>>.

| # | Step |
| --- | --- |
| 1 | Open "BS T1 Fixed" in the editor and read the **Publishing** card. |

Expected result (K1 — initial state):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Publishing card | **"Status: DRAFT"** (info-tone badge showing the raw status `DRAFT`) and **"Published to Online Store: no"**; the primary button **"Set to Active and publish to Online Store"** is enabled, **"Unpublish / set to Draft"** is disabled; helper text **"Publishing makes the bundle visible on your storefront. New bundles start as drafts."** | | |

| # | Step |
| --- | --- |
| 2 | Click **"Set to Active and publish to Online Store"**. Wait for the spinner; the card refreshes. |
| 3 | Open `https://barcode-studio-dev.myshopify.com/products/bs-t1-fixed` in a browser. |
| 4 | Back in the editor, click **"Unpublish / set to Draft"**. Refresh the storefront tab. |

Expected result (K2/K3):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- |
| K2 After publish | Card shows **"Status: ACTIVE"** (success badge) and **"Published to Online Store: yes"**; home list badge switches to **"Active"**; the storefront product page renders the bundle as a normal product with the bundle price `$1,774.95` and an add-to-cart button (fixed bundles need no theme changes) | | |
| K3 After unpublish | Card shows **"Status: DRAFT"**, **"Published to Online Store: no"**; the storefront page now 404s (or shows "not found"); home badge back to **"Draft"** | | |
| DRAFT no-op pitfall | Documented platform behavior (verified probe): publishing a **Draft** product is a **silent no-op** — `publishablePublish` returns success but publishes nothing. The app therefore always sets the product **Active first**, then publishes, in that order. When publishing fails for a real reason, the card shows the red banner **"Publishing action failed"** with Shopify's `userErrors` verbatim | | |
| Leave published | Publish "BS T1 Fixed" once more (it stays published for Section O), and leave it | | |

---

### L. Bundled products card (admin UI extension)

**Goal:** the Phase 4 admin UI extension card on the product page and the
variant page. Uses "BS T3 Qty Option" (Section E) — it exercises both a fixed
component and a quantity option.

| # | Step |
| --- | --- |
| 1 | Open "BS T3 Qty Option"'s Shopify admin product page (**"View product in Shopify admin"** from the editor). |
| 2 | Find the **"Bundled products"** card. |

Expected result (L1 — product page card):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Card contents | Heading **"Bundled products"**; one block per component: the Liquid row shows image, **"The Collection Snowboard: Liquid"**, **"Quantity option: 1, 2, 3"**, the mapping line **"Title: Default Title"** (implicit Title mappings render with the component option's own name), and **"1 variant"**; the Oxygen row shows **"Quantity: 1"**, **"Title: Default Title"** and **"1 variant"** | | |
| Card missing? | If the card does not render at all, that is the **known open question from Phase 4**: whether `productBundleCreate` assigns the app the bundle ownership Shopify requires to render another app's configuration card. Record it as a finding instead of Pass | | |

| # | Step |
| --- | --- |
| 3 | Open one of the bundle's variants (e.g. variant **"2"**) from the product page's Variants section. |

Expected result (L2 — variant page card):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Variant card | Heading **"Bundled products"**; rows resolved for THIS exact parent variant: **"The Collection Snowboard: Liquid"** with variant title **"Default Title"**, its selected-options line **"Title: Default Title"**, and **"Quantity: 2"**; plus **"The Collection Snowboard: Oxygen"** — **"Default Title"** — **"Quantity: 1"** (Shopify's `productVariantComponents` resolution; duplicates and quantity options resolve per variant) | | |

| # | Step |
| --- | --- |
| 4 | In the card, use its edit affordance to open the Bundle Studio editor. <<VERIFY: the exact label/placement of the edit affordance on the configuration card in this admin — Phase 4's docs check did not confirm it renders; look for an "Edit" action in the card header>> |
| 5 | Also open the product page of a **first-party** bundle (e.g. "REF Duplicate") and use its card's edit affordance, if present. |

Expected result (L3 — edit link):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Managed product | The card's edit URL (`/bundles/products/{product_id}`) opens the app route that **redirects** straight to `/app/bundles/<numeric id>` (the Bundle Studio editor) for any bundle with a Bundle Studio record | | |
| Unmanaged product | For bundles without a Bundle Studio record (all first-party ones), the app shows the page **"This product is not a bundle managed by Bundle Studio."** with a **"Return to product"** link back to the product page | | |

---

### M. Inventory and stock text

**Goal:** the stock headline and the per-component Stock card.

| # | Step |
| --- | --- |
| 1 | Open "BS T2 Multipack Renamed" (now Liquid ×3, per Section I) in the editor and read the **Stock** card. |
| 2 | Note the home list Inventory column for it. |

Expected result (M1/M2):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Headline | Single-variant bundles show **"Shopify bundle stock: N"** (N = Shopify's sellable count for the bundle, `inventoryQuantity`); multi-variant bundles show **"Shopify total inventory across variants: N"** | | |
| Home list | Single-variant bundle rows read **"Bundle with N in stock"**; multi-variant rows read **"Bundle with M variants"**; a zero-stock single-variant bundle (or zero total inventory) renders the text in red (critical tone) | | |
| Component rows | Each selected component variant line: **"<Title> — <qty> per bundle: <available> available ÷ <qty> = <bundles> bundles"** where bundles = **floor(available ÷ qty)** — the min over components is the bundle's limit; with Liquid at 50 and quantity 3, expect **"50 available ÷ 3 = 16 bundles"** <<VERIFY: read Liquid's sellable count on its product page first and recompute with the live number>>. The tightest row is marked **"· limiting component"** | | |
| Quantity-option rows | On "BS T3 Qty Option" the Liquid component shows one row per quantity value: **"— 2 (qty 2): 50 available ÷ 2 = 25 bundles"** style lines (each value divides by its own quantity) <<VERIFY: recompute with live stock>> | | |
| Helper text | **"Component limits use sellable inventory across locations. Shopify's bundle quantity above is authoritative."** | | |

| # | Step (M3 — non-constraining components) |
| --- | --- |
| 3 | Create a throwaway bundle **"BS M3 Stock Rules"**: Liquid ×2 + "The Complete Snowboard" (any subset). In the Shopify admin, set the Complete Snowboard's variant inventory policy to **"Continue selling when out of stock"** (product page → variant → Inventory). Reload the editor. |
| 4 | Then turn **off** inventory tracking for that variant and reload again. |

Expected result (M3):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Continue selling | The component row shows **"— does not limit stock (continue selling)"** and is excluded from the limiting calculation | | |
| Untracked | The row shows **"— does not limit stock (inventory untracked)"** | | |
| Unknown | If Shopify returns no availability for a tracked, deny-when-out-of-stock variant, the row shows **"— availability not returned by Shopify"** | | |
| Mismatch | If the computed single-variant minimum disagrees with Shopify's headline, the card shows the warning **"The component calculation differs from Shopify's bundle stock. Shopify's number above is authoritative."** (Shopify's value is always kept) | | |
| Cleanup | Restore the Complete Snowboard variant's original inventory policy and delete "BS M3 Stock Rules" | | |

| Check (M4 — worked example) | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Min-over-components math | "Liquid Snowboard Twin Pack" (protected — read-only): its sellable count is the min over components of floor(available ÷ required qty) = floor(Liquid available ÷ 2). With Liquid at 50 → **25**. Compare the bundle product page's sellable count <<VERIFY: read Liquid's available count and the Twin Pack's sellable count on their product pages>> | | |

---

### N. Orders and metrics

**Goal:** place one paid test order containing a Bundle Studio bundle and
verify the home metrics. **Preconditions:** Protected customer data (orders)
approved (Section 1.4), otherwise expect the "Metrics could not be loaded"
banner (N5).

| # | Step |
| --- | --- |
| 1 | Create and publish a bundle **"BS P5 Liquid Oxygen Hydrogen"**: Liquid with fixed Quantity **2**, Oxygen **1**, Hydrogen **1** (Section B/K for the exact clicks; publish it). |
| 2 | Record the home metrics **before** the order (screenshot). |
| 3 | Place a **draft order** for the bundle (the documented Phase 5 procedure): Admin → **Orders → Drafts → Create draft** → add "BS P5 Liquid Oxygen Hydrogen" with quantity **2**; apply no discounts; click **… → Mark as paid** (mark as paid without payment). *(Alternative: buy 2 units through the dev-store storefront checkout — both create a real order.)* |
| 4 | The order now appears under **Orders**. Open it and inspect the line items. |

Expected result (N1/N2):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| N1 Order | Order exists containing the bundle; default bundle price shown was **$3,124.90** (= 2 × 749.95 + 1,025.00 + 600.00; per the researched Hydrogen price <<VERIFY: recompute with the live Hydrogen price>>) and the order total for the bundle lines is **$6,249.80** for 2 units, before taxes/shipping | | |
| N2 Line grouping | The bundle's lines are **grouped**: the component lines (2 × Liquid, 1 × Oxygen, 1 × Hydrogen) sit under the bundle parent grouping (the group carries the bundle title and its unit count). Screenshot the order page. <<VERIFY: the Phase 5 design assumed Shopify records a draft order marked as paid as one bundle group — if the group or the metrics don't appear, record the exact order-page line structure as a finding (this live check is exactly what Phase 5 could not complete)>> | | |

| # | Step |
| --- | --- |
| 5 | Go to the app home (`/app`) and read the metrics strip. |

Expected result (N3 — metrics):

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Totals | **Bundle total sales: $6,249.80** and **Bundle orders: 1** higher than your "before" screenshot; the window is the **last 30 days**, figures are **gross of refunds** (refunds are NOT subtracted), taxes/shipping excluded, discounts netted via Shopify's line discount allocations | | |
| Rankings | **Top total sales: $6,249.80 BS P5 Liquid Oxygen Hydrogen** and **Most ordered: 2 BS P5 Liquid Oxygen Hydrogen** — both are links that open that bundle's editor; "most ordered" counts bundle units (group quantity), not component quantity | | |
| Sparklines | One filled bucket for today on both sparklines | | |
| Scope | Only bundles with a Bundle Studio record count. If other "BS …" bundles from this session were ordered within 30 days, they add to the totals — compare with your "before" screenshot, not with absolute numbers | | |

| Check (N4 — first-party order excluded) | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Order #1001 | The first-party "Alpine Trio Collection Set." order **#1001** is NOT counted: its parent product has no Bundle Studio `BundleRecord`, so the metrics ignore its bundle group no matter its value <<VERIFY: open order #1001 in the Admin and confirm it contains the Alpine Trio bundle; confirm its amount does not appear in the totals by comparing before/after screenshots — it should contribute nothing>> | | |

| Check (N5 — order permission error) | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Missing approval | If Protected customer data (orders) is not yet approved, the home shows a critical banner **"Metrics could not be loaded"** with the raw Shopify error text; the bundle list still loads <<VERIFY: capture the exact wording before approving, per Section 1.4>>. Fix: approve the Order data access as described in Section 1.4, then reload | | |

---

### O. Storefront `/cart.js` check

**Goal:** capture what the classic storefront cart JSON contains for a bundle
line, as evidence. Uses published "BS T1 Fixed".

| # | Step |
| --- | --- |
| 1 | On the storefront, add "BS T1 Fixed" (1 unit) to the cart. |
| 2 | In the same browser, open `https://barcode-studio-dev.myshopify.com/cart.js`. |
| 3 | Save the JSON response to a file (e.g. `evidence/cart.json`) — this is the required evidence. |

Expected result:

| Check | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- |
| Parent line | `items[]` contains a line for the bundle parent: `product_title` "BS T1 Fixed", price `1774.95` in cents (`177495`) and quantity 1. | | |
| Components in cart.js | **Not established in our research.** The documented cart surface for components is Liquid `line_item.item_components` (cart page rendering) and the Storefront Cart API — the classic `/cart.js` may or may not expose component data or bundle-related line-item properties. **Record whatever JSON you get as the evidence; if components are absent, that is the expected platform behavior, not a bug.** <<VERIFY: capture the JSON — its exact fields for a bundle line (any `properties`, `_components`-style keys, etc.) can only be read from the live response>> | | |

---

### P. Dev harness `/app/dev/bundle-test`

**Goal:** run every live scenario button. The route is dev-only (404 when the
server runs with `NODE_ENV=production` — enforced by code; on your dev server
it always loads), requires your authenticated admin session, and **each
scenario cleans up everything it created in a `finally` block** (temporary
titles are prefixed `BS Phase1…`/`BS Phase3…`).

**Preconditions:** app open in the admin; navigate to `/app/dev/bundle-test`.
Page heading: **"Bundle Studio live test"**, section **"Development only"**.

| ID | Button | What it creates & verifies | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- | --- | --- |
| P1 | **"Run fixed bundle round trip"** | Creates "BS Phase1 Test (auto-delete)" (Liquid + Oxygen), reads it, renames it (title-only update), replaces components with Liquid ×2, lists it, deletes it; verifies product + record are gone | Output section **"Result: PASS"** with all steps `"status": "PASS"`, ending with `"Confirm product and BundleRecord are gone"`; no "BS Phase1…" product remains | | |
| P2 | **"Run multipack price check"** | Creates Liquid ×2 and verifies the bundle price = 2 × current Liquid variant price | PASS; the step "Read multipack and verify 2x component price" contains the expected price `$1,499.90` (if Liquid still costs $749.95) | | |
| P3 | **"Run quantity option round trip"** | Creates "BS Phase3 Quantity Test (auto-delete)" with Liquid quantity option 1/2/3 + Oxygen; verifies 3 variants, null fixed quantity, parent option "Quantity"; then replaces with fixed quantity 2 and verifies the selector is gone | PASS with steps "Quantity option read-back" (variantsCount 3) and "Quantity option removed on update" (variantsCount 1, quantity 2) | | |
| P4 | **"Run duplicate product round trip"** | Creates "BS Phase3 Duplicate Test (auto-delete)" with "The Complete Snowboard" twice (first-party `(2)` naming); verifies 2 components, both parent option names, **25 variants**; separately verifies identical rows merge into one ×2 component (a second temporary bundle, deleted inside the scenario) | PASS with steps "Duplicate rows read-back" (parentOptionNames ["The Complete Snowboard (Color)", "The Complete Snowboard (2) (Color)"], variantsCount 25) and "Identical rows merged into multipack" | | |
| P5 | **"Run combined options round trip"** | Creates two temporary products "BS Phase3 Combine A"/"B" (option Color: Red, Blue), creates a combined bundle; verifies ONE "Color" option with **2 variants**; ungroups → **4 variants**, two option names; re-groups → **2 variants**. Deletes the bundle and both products | PASS with "Combined read-back" (variantsCount 2, ["Color"]), "Ungrouped read-back" (variantsCount 4), "Re-grouped read-back" (variantsCount 2); finally cleanup removes bundle + both products | | |
| P6 | **"Run publish/unpublish round trip"** | Creates "BS Phase3 Publish Test (auto-delete)"; verifies it starts **DRAFT**; publishes (ACTIVE + published to Online Store); unpublishes and returns to DRAFT; deletes it | PASS with steps "Bundle starts as DRAFT" (`"status": "DRAFT"`), "Set to Active and published to Online Store" (`{"status": "ACTIVE", "published": true}`), "Unpublished and set back to Draft" (`{"status": "DRAFT", "published": false}`) | | |
| P7 | **"Run metrics and stock check (read only)"** | **Creates/deletes nothing.** Prints the live 30-day metrics for your managed bundles plus each bundle's Shopify stock and the per-component stock rows (the same numbers as the home page and Stock card) | Result JSON with `metrics` (totalSales, orderCount, topSales, mostOrdered, daily) and `stocks` per bundle; compare the numbers with the home page — they must match | | |
| P8 | Production guard | `requireDevelopmentMode()` throws a 404 when `NODE_ENV=production`; cannot be observed on the dev server — confirm by code review (`app/routes/app.dev.bundle-test.tsx`) or note "not testable on dev" | Recorded as reviewed | | |

After all buttons: check **Admin → Products** for any leftover
"BS Phase1…"/"BS Phase3…" products — there must be none.

---

### Q. Authentication and session

**Goal:** the embedded session behaves.

| ID | Steps | Expected | Actual | Pass/Fail |
| --- | --- | --- | --- | --- |
| Q1 | Open the app from **Apps → Bundle Studio** in the admin | The app loads embedded in the admin iframe; no OAuth prompt (the offline session for `barcode-studio-dev.myshopify.com` is stored in the app's Prisma DB); the home page loads with the metrics strip | | |
| Q2 | Restart `npm run dev` (new tunnel URL), then reopen the app from the admin | The CLI updates the app URLs on dev (`automatically_update_urls_on_dev`); the app opens on the new tunnel without re-installing; if the embedded page errors, open the freshly printed preview URL once (it re-authenticates the session), then return to the admin. Note: the **CLI's own** store session (`shopify store execute`) is separate from the app's session — an expired CLI session does not affect the app | | |
| Q3 | *(Optional)* Uninstall/reinstall guard | If the app is uninstalled from the admin, the `app/uninstalled` webhook deletes the shop's sessions (the `BundleRecord`s remain — the app home then lists bundles again after reinstall because records persist). Do NOT actually uninstall during this session — treat as code-reviewed behavior | | |

---

## 4. Edge cases and known limitations

1. **Async operations & timeouts.** Create/update run as a background
   `ProductBundleOperation`; the app polls it (1 s interval, 60 s timeout).
   Very large bundles may take several seconds — the Save button shows a
   spinner until the poll completes. If the operation never completes you get
   a timeout error ("The bundle operation … did not complete within 60000
   ms."); if it completes with background `userErrors`, they are shown
   verbatim in the "Bundle could not be saved" banner.
2. **Plus not required** on this dev store (verified in Phase 0:
   `shop.features.bundles.eligibleForBundles` is true on the non-Plus
   "Basic App Development" store). **Re-check on a real non-Plus store before
   App Store submission** — that has not been done.
3. **Mix-and-match (customized) bundles** — not implemented. The app only
   creates **fixed bundles** (and quantity options on fixed bundles). No
   Cart Transform, no dynamic bundles.
4. **Discounts** — no discount features. Metrics account for Shopify's
   discount allocations on component lines, but no discounts are created or
   managed.
5. **Multi-location** — not implemented; stock is the aggregate sellable
   quantity across locations (per Shopify's bundle model, bundles don't track
   inventory by location).
6. **Refunds** — deliberately ignored by the metrics ("gross of refunds").
7. **The app list only shows Bundle Studio bundles** — first-party bundles are
   never imported; deleting a bundle outside the app leaves a stale record
   which the home page auto-removes on the next load; opening such a bundle's
   editor directly shows the "Bundle no longer exists" page with
   **"Remove stale record"**.
8. **Prices never auto-recalculate.** After creation, changing components or
   component prices does not change the bundle's variant prices (verified
   platform behavior); merchants edit prices on the Shopify product page.
9. **Quantity options** are capped at 10 values in the editor (Shopify's own
   minimum is 2; the platform maximum for the value list is not established).
10. **Combined options + duplicate rows** are deliberately never combined
    (same `componentOptionId` twice in one consolidation map is untested
    platform behavior) — duplicates keep their `(n)` names.
11. **Re-saving a combined bundle must keep the toggle on** — saving with the
    same shared names but the toggle off fails asynchronously on the platform
    ("The variant 'Red' already exists…" GENERIC_ERROR); the app prevents
    this by re-deriving the combination input whenever the toggle is on.
12. **Bundled products card ownership** (Phase 4): whether Shopify renders this
    app's configuration card for `productBundleCreate`-made bundles is the
    documented open question — that is exactly what L1/L3 tests.

---

## 5. Cleanup checklist

Work through every item; tick as you go.

**Bundles created by this session (delete from the app editor → "Delete
bundle", or the Shopify admin product page → Delete):**

- [ ] "BS T1 Fixed" (Sections B, K, O)
- [ ] "BS T2 Multipack" / "BS T2 Multipack Renamed" (Sections D, I — one product, possibly renamed)
- [ ] "BS T3 Qty Option" (Sections E, L)
- [ ] "BS T4 Duplicate" (Section F)
- [ ] "BS T5 Combine" (Section G)
- [ ] "BS T6 Subsets" (Section C — already deleted in J)
- [ ] "BS F2 Merge (auto-delete)" (Section F2 — delete if you have not already)
- [ ] "BS M3 Stock Rules" (Section M — already deleted in M)
- [ ] "BS P5 Liquid Oxygen Hydrogen" (Section N)

**Plain products created by this session (Shopify admin → Products →
Delete):**

- [ ] "BS Combine A"
- [ ] "BS Combine B"

**Orders** (Shopify does not allow deleting most orders outright; orders are
first canceled/archived, then deletable in some cases — check the current
[order deletion steps](https://help.shopify.com/en/manual/fulfilling-orders/canceling-orders#delete-an-order)
before deleting):

- [ ] Unpaid drafts from Section N's practice (if any): **Orders → Drafts →
      delete**
- [ ] The paid test order from Section N: **cancel** it (restock items if you
      want the stock back) and **archive** it; optionally delete it if the
      admin offers Delete (dev-store test orders usually allow it once
      canceled/archived). Order numbers are never reused — note the number you
      used
- [ ] Restore the "The Complete Snowboard" variant's inventory policy if you
      changed it in M3 (back to its original tracked/deny state)
      <<VERIFY: check its product page → variant → Inventory before and after>>

**Final verification that protected data is untouched:**

- [ ] "Alpine Trio Collection Set." — still ACTIVE with its 3 components
- [ ] "Complete Rider Starter Pack" — still ACTIVE, parent option
      "The Complete Snowboard (Color)", 5 variants
- [ ] "Liquid Snowboard Twin Pack" — still ACTIVE, Liquid ×2
- [ ] "REF Quantity Option" — still ACTIVE, 3 variants (1/2/3)
- [ ] "REF Duplicate" — still ACTIVE, 25 variants, both "(Color)" option names
- [ ] "BS Fixed Test" — still present, untouched
- [ ] "The Complete Snowboard" and the three "Collection Snowboard" products —
      unchanged (prices, options, inventory policies)
- [ ] `Admin → Products` search `title:BS*` shows only "BS Fixed Test"
- [ ] The app home list shows no leftover "BS …" bundles

---

## 6. Results summary table

Fill one row per test at the end of the session.

| Test ID | Name | Pass/Fail | Notes |
| --- | --- | --- | --- |
| A1 | Home empty state | | |
| A2 | View in product list | | |
| A3 | List columns and badges | | |
| A4 | Price range | | |
| A5 | Thumbnail fallback | | |
| A6 | Row click opens editor | | |
| A7 | Metrics strip with data | | |
| A8 | Footer link | | |
| B1 | Create page renders | | |
| B2 | Product picker and rows | | |
| B3 | Title field | | |
| B4 | Save: DRAFT, price sum, mappings | | |
| C1 | Parent option with subset values | | |
| C2 | No selector for single value | | |
| C3 | Variant count math and prices | | |
| D1 | Multipack accepted, price, stock | | |
| D2 | Minimum 2-units rule | | |
| E1 | Quantity option defaults | | |
| E2 | Counters with quantity option | | |
| E3 | Created bundle: 3 variants, price ladder | | |
| E4 | Editing/removing quantity option | | |
| F1 | Duplicate naming and 25 variants | | |
| F2 | Identical duplicates merge | | |
| G1 | Combine → one option, 2 variants | | |
| G2 | Ungroup → two options, 4 variants | | |
| G3 | Re-group round trip | | |
| H1 | Empty title message | | |
| H2 | No products message | | |
| H3 | 1-unit message | | |
| H4 | >3 options message | | |
| H5 | >2048 variants message (optional) | | |
| H6 | Quantity >2000 | | |
| H7 | Quantity <1 | | |
| H8 | Quantity option <2 values (+duplicates) | | |
| H9 | >30 products picker message | | |
| H10 | Async error surfacing | | |
| I1 | Edit page reload | | |
| I2 | Title-only save | | |
| I3 | Component replacement (prices unchanged) | | |
| I4 | Quantity change | | |
| I5 | Remove component; unsaved-changes guard | | |
| J1 | Delete confirmation modal | | |
| J2 | Removed from Shopify, list, records | | |
| J3 | Protected bundles unaffected | | |
| K1 | Publishing card initial state | | |
| K2 | Publish: ACTIVE + Online Store + storefront | | |
| K3 | Unpublish → DRAFT, storefront gone | | |
| L1 | Product page Bundled products card | | |
| L2 | Variant page card (resolved components) | | |
| L3 | Edit link: managed redirect / unmanaged page | | |
| M1 | Stock headline and home inventory text | | |
| M2 | Component min-over rule rows | | |
| M3 | Continue-selling / untracked / unknown labels | | |
| M4 | Twin Pack worked example | | |
| N1 | Test order created | | |
| N2 | Order line grouping | | |
| N3 | Home metrics delta | | |
| N4 | First-party order #1001 excluded | | |
| N5 | Order permission error and fix | | |
| O1 | /cart.js captured (evidence saved) | | |
| P1 | Harness: fixed round trip | | |
| P2 | Harness: multipack price check | | |
| P3 | Harness: quantity option | | |
| P4 | Harness: duplicate | | |
| P5 | Harness: combined options | | |
| P6 | Harness: publish/unpublish | | |
| P7 | Harness: metrics/stock read-only | | |
| P8 | Harness: production guard (code-reviewed) | | |
| Q1 | Embedded app opens | | |
| Q2 | Restart + re-auth | | |

---

## 7. Appendix

### 7.1 Automated checks

Run from `bundle-studio/` (read-only with respect to the store — these never
touch Shopify):

```powershell
npm run typecheck      # react-router typegen + tsc --noEmit
npm run lint           # eslint (cached)
npx vitest run         # unit tests
```

Also for the Phase 4 extension alone:

```powershell
npm run typecheck --workspace=extensions/bundle-studio-bundled-products
```

**Expected test count:** the current tree contains **77 test cases across 9
files** in `tests/` — bundle-form 7, bundle-publishing 3, bundle-validation 27,
bundles-service 22, dashboard-format 2, dashboard-metrics-fetcher 2,
phase4-bundle-summary 4, phase5-bundle-stock 5, phase5-dashboard-metrics 5.
That count comes from counting `it()` cases in the current files (the docs'
last recorded live run is only the Phase 4 file: "4 tests passed"); if
`npx vitest run` reports a different number, note which tests changed. All
tests are pure unit tests with mocked GraphQL — the dev harness is **not** run
by vitest and must not be run from a test runner (it needs your live admin
session).

### 7.2 Glossary

| Term | Meaning |
| --- | --- |
| **Component** | An existing product (or one of its variants) included inside a bundle, in a fixed quantity |
| **Parent option** | A variant option created on the bundle parent product by a component's option mapping with 2+ selected values, e.g. "The Complete Snowboard (Color)" |
| **Multipack** | A bundle of one product at quantity > 1 (e.g. Liquid × 2); the minimum bundle size is 2 total units |
| **Quantity option** | A parent option ("Quantity": 1/2/3) that lets the buyer choose how many of that component the bundle contains; mutually exclusive with a fixed quantity on the same component |
| **Combine options** | "Combine options with matching names": several components sharing an option name with identical values are exposed as ONE parent selector (sent to Shopify as `consolidatedOptions`) |
| **Bundle operation** | The asynchronous `ProductBundleOperation` returned by bundle create/update; polled with the `productOperation` query until `COMPLETE` |
| **BundleRecord** | The app's local Prisma row (shop, product ID, title, status) marking a bundle as managed by Bundle Studio |
| **Sellable stock** | Shopify's bundle availability: the minimum over components of floor(available ÷ required quantity); the app's Stock card reproduces this and marks the limiting component |
| **App Bridge resource picker** | Shopify's embedded product-picker modal used by the create/edit pages |
| **Product configuration extension** | The Phase 4 admin UI extension that renders the "Bundled products" card on product/variant pages |
| **Protected customer data (Level 1)** | Shopify's approval gate (order data) that the app's `read_orders` scope needs before order metrics work |
