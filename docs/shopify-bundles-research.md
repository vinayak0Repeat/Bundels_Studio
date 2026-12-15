# Shopify Bundles — Deep Research: The First-Party "Bundles" App and the Shopify Bundles Platform

> **Scope:** The first-party **Shopify Bundles** app (App Store listing `shopify-bundles`) and the underlying Shopify bundles platform (bundles product APIs, Cart Transform Function API, Admin/Storefront GraphQL behavior, Liquid behavior).
> **Research date:** December 15, 2026. All Shopify doc URLs were read on this date; page contents reflect the live documentation at that moment.
> **Method:** Every factual claim in this file is traceable to the source URL printed under the section (and, where useful, inline). Items that could not be verified from primary sources are explicitly marked **UNVERIFIED**.
> **Conventions:** "Bundles app" = the first-party Shopify Bundles app. "Bundle platform" = Shopify's platform-level bundle support (Admin/Storefront/checkout/orders behavior plus the public bundle APIs). "Parent" = the synthetic bundle product a customer buys; "components" = the individual products/variants that make it up.

---

## Table of contents

1. [Overview](#1-overview)
2. [Bundle types: Fixed, Multipack, Mix-and-match, Customized](#2-bundle-types)
3. [Complete admin walkthrough (Bundles app)](#3-complete-admin-walkthrough)
4. [Inventory behavior](#4-inventory-behavior)
5. [Storefront behavior](#5-storefront-behavior)
6. [Orders and fulfillment](#6-orders-and-fulfillment)
7. [Under the hood: technical architecture](#7-under-the-hood-technical-architecture)
8. [Limitations and incompatibilities](#8-limitations-and-incompatibilities)
9. [Permissions/scopes and data access](#9-permissions-and-data-access)
10. [Known issues and merchant complaints](#10-known-issues-and-merchant-complaints)
11. [Comparison: Shopify Bundles vs. typical third-party bundle apps](#11-comparison-shopify-bundles-vs-third-party-apps)
12. [Build-your-own plan: replicating a fixed-bundle + multipack app](#12-build-your-own-plan)
13. [Test checklist for a dev store](#13-test-checklist)
14. [Glossary and full source list](#14-glossary-and-full-source-list)

---

## 1. Overview

### 1.1 What a bundle is on Shopify

A bundle is a set of two or more related products sold together as a single unit, commonly (but not necessarily) offered at a discount. On Shopify, a bundle is materialized as a **separate parent product** in the merchant's catalog; the parent product references the **component products** (and, when components have variants, component *variants*) that make it up. The customer adds one bundle parent to the cart; Shopify's platform keeps track of the components for cart presentation, checkout grouping, inventory, and order/fulfillment purposes.

Selling bundles is possible only when a **bundles app** is installed on the store — either the first-party Shopify Bundles app or a third-party app built on the same platform APIs. Without a bundles app installed, the bundle product types and storefront behaviors described in this document are not available to a merchant.

Source: <https://help.shopify.com/en/manual/products/bundles>

### 1.2 Why merchants use bundles

Shopify's own documentation lists five merchant benefits of selling bundles:

| Benefit | Explanation |
| --- | --- |
| **Increase average order value (AOV)** | Customers spend more per transaction because multiple products are purchased in one action. |
| **Curation as value** | The merchant assembles a coherent set ("a skincare routine", "a desk setup"), which is perceived value beyond the individual products. |
| **Pass along discounts** | A bundle price can be lower than the sum of component prices; the customer sees explicit savings. |
| **Clear out old inventory** | Slow-moving stock can be attached to popular items to liquidate it. |
| **More product visibility** | Bundle listings create additional storefront surface for the same catalog. |

The developer documentation adds the platform rationale: bundles are a "critical merchandising strategy" that helps merchants increase average order value, decrease marketing and distribution costs, and reduce inventory waste.

Sources: <https://help.shopify.com/en/manual/products/bundles>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles>

### 1.3 Where bundles can be sold

| Surface | Bundle support |
| --- | --- |
| **Online Store** (including custom themes) | Yes — fixed bundles work on existing product pages without theme changes; customized bundles typically need a theme app block. |
| **Shop channel** | Yes. |
| **Shopify POS** | Yes. |
| **Google & YouTube channel** | Fixed product bundles only. |
| **Custom (headless) storefronts** | Yes — via the Storefront API, with bundle publishing enabled. |
| **Other app-based sales channels / product feeds** | Bundles are **excluded from sales-channel product feeds by default** (channel apps must opt in; see §5.6). |

Sources: <https://help.shopify.com/en/manual/products/bundles>, <https://shopify.dev/docs/apps/build/sales-channels/about-publishing-bundles>

### 1.4 First-party app vs. third-party apps

- **Shopify Bundles** is a **free, first-party** app built by Shopify, available on **all Shopify plans**, that creates **fixed bundles and multipacks** from inside the Shopify admin. Because it is built on the platform's native bundle support, its data (components, inventory links, order behavior) is first-class: the admin, checkout, orders, and analytics all understand the bundle natively, and no theme modification is required for fixed bundles.
- **Third-party bundle apps** range from simple "fake bundle" apps (a discounted product with manual inventory deduction) to apps built on the same platform APIs (Bundles product API, Cart Transform). Shopify's help center explicitly directs merchants who want **mix-and-match** bundles either to a curated collection of third-party apps that "integrate directly into the Shopify admin and include real-time inventory syncing," or — on **Shopify Plus** — to build a custom bundle offering with the Bundles APIs.
- The **only** way to get a *fully* native bundle (one whose components appear in orders, whose inventory is calculated by Shopify, and which is grouped in checkout) is to use an app built on the bundles platform. The first-party app is the reference implementation of that platform.

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

---

## 2. Bundle types

### 2.1 The four types

Shopify's documentation names three merchant-facing bundle types and one technical umbrella term. Note that the merchant docs (help center) and developer docs use slightly different vocabularies; the mapping is given in §2.3.

| Type | Definition | Example (from Shopify's docs) | When to use |
| --- | --- | --- | --- |
| **Fixed bundle** | A set of *different* products (or specific variants) curated by the merchant; every customer who buys the bundle gets the same set. | A "home office" bundle of 2 chairs + 1 desk; a haircare bundle of shampoo + conditioner. | Curation use cases: routines, kits, gift sets. You want inventory, checkout, and orders handled natively. |
| **Multipack** | Multiple units of the *same* product sold as one listing. | A 6-pack of granola bars. | Volume discounts, per-unit price positioning, reducing listing clutter. |
| **Mix-and-match** | The customer *chooses* some or all of the components (e.g., "pick any 6 flavors"). | Build-your-own 6-pack of candles. | Customer choice; requires either a third-party app or Shopify Plus custom development (Cart Transform Function). |
| **Customized bundle** (developer term) | The technical umbrella for bundles implemented with a **Cart Transform Function** instead of the fixed-bundle product API; used "for more complex use cases, particularly when offering more choices to customers, or modelling a more complex composition of products, such as Mix-and-match bundles." | A bundle whose component set is picked by the buyer on the product page. | When fixed-bundle variant modeling (max 3 options / 100 variants) is too restrictive, or components must be computed dynamically. |

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles>

### 2.2 Which types the first-party Shopify Bundles app supports

- The first-party app supports **Fixed bundles and Multipacks** — this is stated verbatim on both the help page ("allows you to create and edit fixed product bundles and multipacks") and the App Store listing ("Create fixed bundles and multipacks").
- **Mix-and-match is not supported** by the first-party app. Merchants are directed to third-party apps, or (on Plus) to the Cart Transform API path.
- On the platform level, the developer docs split implementations into exactly two buckets: **Fixed bundles** (the default implementation, which "include[s] Standard bundles and Multipack bundles that fit within Shopify's variant limits") and **Customized bundles** (Cart Transform-based). "Mix-and-match" is thus a *merchant experience* pattern, implemented technically as a customized bundle.

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles>

### 2.3 Vocabulary mapping (merchant docs ↔ developer docs)

| Help-center term | Developer-docs term | Implementation |
| --- | --- | --- |
| Fixed bundle | Fixed bundle (product-level) | `productBundleCreate` with `components` on the bundle product |
| Multipack | Fixed bundle (variant-level, same variant repeated) | `productBundleCreate` with the same component variant repeated at a quantity, or via variant-level bundles |
| Mix-and-match | Customized bundle | Cart Transform Function (`expand`/`merge`/`update` operations) + metafield/metaobject configuration + theme app block |

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 2.4 Choosing between fixed and customized (developer framing)

The "Start building bundles" page provides this comparison, reproduced here in condensed form:

| Dimension | Fixed bundle (`productBundleCreate`) | Customized bundle (`cartTransform` Function) |
| --- | --- | --- |
| Where the bundle is defined | GraphQL Admin API (bundle product + components) | Cart Transform Function + its metafields/metaobjects |
| Pricing | Price taken from the parent bundle variant; allocated across components by weighted price in cart/checkout/orders | `expand`: price from parent; `merge`: price from components with function-based adjustment; then the same weighted allocation |
| Discounts | Applied on the parent, allocated to components | Same |
| Taxes | Calculated on components | Same |
| Buyer choice on the product page | The parent bundle variant; **no Liquid/theme change needed**; sellable quantity available via Liquid and Storefront API | Multiple component variants; the app must provide its own picker (theme app block replacing the variant picker); sellable quantity only via the Storefront API |
| Add-to-cart input | The parent variant (grouped display; query `cart.line.components` in Storefront API) | Multiple components (grouped display; query `cart.line.components`) |
| Oversell protection | Always — parent quantity is the minimum of component quantities | Storefront side must be maintained by the app; after add-to-cart, components are always checked |
| Line grouping | By parent variant ID added to cart | By parent variant ID assigned by the function |
| Orders | No fulfillment constraint; components stored with a reference to the parent; refunds and reporting at component level | Same |

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

---

## 3. Complete admin walkthrough

This section documents every documented merchant workflow in the first-party Shopify Bundles app (desktop and mobile), plus the behaviors that surround them (pricing, images, variants, publishing, duplication, deletion).

### 3.1 Prerequisites and installation

1. A Shopify store on **any plan** (the app is free and available on all plans).
2. The store must use the **Online Store sales channel or a custom storefront**.
3. The store must use an **upgraded checkout** — stores on `checkout.liquid`-customized checkouts are incompatible with bundles.
4. Install **Shopify Bundles** from the Shopify App Store: <https://apps.shopify.com/shopify-bundles> (from the admin: **Apps** → install/visit; the help page links the App Store listing directly).
5. Before creating a bundle, **create the component products first** — the bundle references existing products.

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.2 Creating a bundle (desktop)

Per the help center, step by step:

1. From the Shopify admin, go to **Apps > Bundles**.
2. Click **Create bundle**.
3. In the **Title** field, enter a title for the bundle.
4. Click **Select products**.
5. In the **Add products** dialog, select the products to include, then click **Select**.
6. Optional steps (the dialog lets the merchant adjust per-bundle settings; see §3.4–§3.6).
7. Click **Save and continue** — this creates the parent product.
8. You are redirected to the **product details page**, where normal product details (description, media, price, SEO, etc.) can be added.
9. Optional: in the **Publishing** section, use **⋯ > Manage sales channels** to choose channels; in the **Status** section, switch **Draft → Active**.
10. Click **Save**.

**Critical default behavior:** after creation, the bundle product's status is **Draft**. It is not visible on any storefront until the merchant explicitly sets it to **Active**.

**Mobile flow (Shopify mobile app):** Menu → **Apps** → **Bundles** → **Create bundle** → title → **Select products** → tap products → **Save/✓** → **Save and continue** → product details page → optionally edit sales channels and flip status Draft → Active → **Save/✓**.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.3 Where bundles appear in the admin after creation

- The bundle gets **its own product listing** in the **Products** section of the admin.
- In the product list, the **Inventory column** displays **"Bundle with XX variants"** instead of a stock count.
- On the bundle's product details page, a **"Bundled products"** block (a card provided by the app) lists the component products; the app icon in that card opens the bundle editor.
- Merchants can **filter the Products page** to include/exclude bundle products (standard product-list filtering).

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.4 Editing a bundle

Two entry points:

1. **From the Bundles app:** Admin → **Apps > Bundles** → select the bundle → edit → **Save and continue** (redirects to the bundle product page) → optionally edit product details → **Save**.
2. **From the product details page:** open the bundle product → in the **Bundled products** section, click the Bundles app icon to edit the bundle.

Normal product details (price, description, media, collections, etc.) of the bundle *and of its component products* are edited in the regular **Products** section of the admin, not in the Bundles app.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.5 Quantity as an option; variant behavior

Documented behaviors around options and variants in the Bundles app:

- **Component quantity:** when adding a product to a bundle the merchant sets the **quantity per component** (e.g., 2 chairs + 1 desk). Quantity is per component product, and multi-unit quantities are also how multipacks are expressed (one component, quantity > 1).
- **Options:** the app supports up to **3 options** and **100 variants total per bundle** (platform variant limits: 3 options/100 variants).
- **Variant titles can be customized** when multiple variant options are selected (the app generates variant titles from component option combinations, and lets the merchant rename them).
- If a component product **has no variants or only one variant**, the storefront **does not display a variant selector** for it — the bundle page only shows selectors where a real choice exists ("to streamline the shopping experience").
- A component's variant choice is surfaced on the bundle parent as a bundle-level option the customer must select (e.g., "Shirt size").
- **Limit (units):** up to **2,000 units per component**.

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.6 Combining options with matching names

When several component products share an **option name with identical values** (e.g., multiple products each with a "Size" option of S/M/L), the merchant can present the customer with a **single selector** that applies to all those products:

1. Admin → **Apps > Bundles** → open the bundle.
2. Select **Combine options with matching names**.
3. Click **Save and continue**.

Effects and rules:

- Option values must **match** across products to combine.
- The combined option **counts as one of the three options** available in the Bundles app.
- Customers see **one selector**; the selection applies to every product in the bundle that uses that option name (e.g., pick "Medium" once and every component's size option is set to Medium).
- To undo: open the bundle, **deselect** "Combine options with matching names", **Save and continue** ("Ungroup bundle options").

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.7 Pricing a bundle

- The bundle parent has **its own price** set on the bundle product page — Shopify does **not** auto-compute it from components. Merchants typically price below the component sum to pass along a discount.
- **Component price changes do not propagate:** "When the price of one of the bundled products updates, either manually or from price imports, the bundle price doesn't update. You need to manually update the bundle price in your Shopify admin." (Documented limitation.)
- The bundle is assigned its **own SKU, separate from the component SKUs**. If a component's SKU changes, the entire bundle must be **deleted and recreated** (documented limitation; see §4.6 and §8).
- Discount codes/automatic discounts work on bundles; see §6.4 for the weighted-allocation mechanics.

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 3.8 Images and other product details

Because the bundle is a real product, all standard product capabilities apply: featured image/media, gallery, description, SEO, collections, tags, metafields, and market pricing are managed on the bundle's product details page like any other product. The Bundles app itself does not generate composite imagery — the merchant provides bundle media. (**UNVERIFIED**: the help docs do not state whether the app offers any image-generation helper; none is documented.)

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles> (flow around the product details page)

### 3.9 Publishing a bundle

- Bundle products publish like any product: set status **Active** and choose sales channels via **Manage sales channels** (Online Store, Shop, POS; headless/custom storefronts require bundle publishing, see §5.6).
- Publishing is additionally gated by **store eligibility** — if the store is or becomes ineligible (e.g., a `checkout.liquid` customization), fixed bundles are forced back to **draft** and not published (see §8.1).

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 3.10 Duplicating and deleting

- **Duplicating:** the help center does not document a bundle-specific duplicate action. Duplicating the bundle product from the Products page (standard **Duplicate** product action) copies the parent listing's details; whether the *component linkage* survives duplication is **not documented — UNVERIFIED**. Merchants should assume only a fresh bundle creation is reliable. (Flagged as an open question; the platform treats components as app-owned data, so a plain product duplicate would at minimum lose the "Bundles app" management card if the app doesn't copy its own records.)
- **Deleting:** deleting the bundle product from the Products page removes the parent listing. **UNVERIFIED** whether the Bundles app surfaces a dedicated "delete bundle" flow; the documented failure-recovery guidance (§3.12) says a bundle must be deleted and recreated when a component SKU changes, which confirms deletion via the product page is a normal, supported action.
- **Uninstalling the app:** not documented in the help pages read. **UNVERIFIED** what happens to existing bundles when the first-party app is uninstalled (open question, see §15).

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.11 Tracking bundle performance

The Bundles app includes a built-in metrics view (accessible in the app):

| Metric | Meaning |
| --- | --- |
| **Bundle total sales** | Total sales of bundles. |
| **Bundle orders** | Number of orders containing bundles. |
| **Top total sales** | Ranking of bundles by total sales. |
| **Most ordered** | The most frequently ordered bundle. |

Each metric is clickable and opens a **detailed view in the Reports page**; additional bundle reports exist under **Analytics** in the admin.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 3.12 Troubleshooting: "bundle keeps changing to draft"

A documented failure mode with its own help section. If a bundle product repeatedly flips from Active back to Draft:

- **Cause:** a variant or option linked to the bundle was **removed** or its **title was changed** on the component product. Deleted variants/options are still considered "connected" until the bundle is re-saved, and renaming a variant/option title automatically forces the bundle into Draft because it is "no longer considered valid."
- **Fix:** open the bundle's product page → in the **Bundled products** section click the Bundles app icon → the app shows the message *"Option values were updated on the product and removed from the bundle: \<variant/option name\>"* → click **Save and continue** next to the product to update the bundle. Alternatively, remove the affected product from the bundle and re-add it.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

---

## 4. Inventory behavior

### 4.1 How bundle stock is calculated

Bundle inventory is **not a stored quantity** — it is a live **estimate derived from component inventory**:

1. For each product in the bundle, divide the product's **total available inventory** by the **quantity required** for one bundle.
2. Round each result **down** to the nearest whole number.
3. The **lowest** resulting number is how many complete bundles can be sold.

Worked example from Shopify's docs (a "home office" bundle = 2 chairs + 1 desk):
- Chair: 15 available ÷ 2 per bundle = 7.5 → **7**
- Desk: 8 available ÷ 1 per bundle = **8**
- Bundle availability = **min(7, 8) = 7** — "You can only create as many bundles as you have complete sets of products."

Source: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 4.2 Real-time updates

Product inventory levels are updated **in real time**, and the bundle's availability recalculates with them. When any component's stock changes (purchase, manual adjustment, restock, another bundle consuming it), every bundle containing that component reflects the new availability immediately.

Source: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 4.3 Untracked inventory and "Continue selling when out of stock"

A component product's inventory is **excluded from the bundle calculation** if:
- the product's inventory is **not tracked**, or
- the product is set to **"Continue selling when out of stock."**

In those cases the component is treated as unconstrained and ignored when determining bundle quantity. Practical consequence: a bundle of 2 tracked chairs + 1 untracked gift card is limited only by chair stock.

Source: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 4.4 Oversell protection (platform behavior)

- **Fixed bundles:** oversell protection is **always on** at the platform level — the parent's sellable quantity "is the minimum of component quantities," and checkout enforces it. (Developer-docs table, "Oversell protection: Always".)
- **Customized (Cart Transform) bundles:** on the storefront, sellable-quantity display is the **app's responsibility**; after add-to-cart, components are **always checked**, so checkout-level protection still applies.

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 4.5 Multi-location and location-level tracking

The Bundles app **does not track inventory by location — only overall stock** (verbatim limitation: "Bundles don't track inventory by location, but by overall stock"). Component inventory is aggregated across locations for the bundle calculation; if a merchant needs per-location bundle availability, that is a gap to be covered by third-party inventory apps.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 4.6 Known inventory-adjacent problems

| Problem | Status | Source |
| --- | --- | --- |
| Component price changes don't update bundle price (manual re-pricing needed) | Documented limitation | Shopify Bundles help page |
| Component SKU change invalidates the bundle → delete & recreate | Documented limitation | Eligibility page |
| No per-location bundle inventory | Documented limitation | Shopify Bundles help page |
| Detailed component-level tracking (e.g., COGS per component in reports) requires metafields or third-party inventory apps | Documented guidance | Eligibility page |
| Component removed/renamed → bundle flips to Draft | Documented troubleshooting | Shopify Bundles help page |

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

---

## 5. Storefront behavior

### 5.1 Product page (PDP)

- **Fixed bundles and multipacks** render as a normal product with the bundle's options exposed as standard variant selectors — **no theme changes are required**. The developer docs state this explicitly ("Fixed bundles work on existing product pages, without theme changes"), and it is the first-party app's core selling point.
- The bundle's option selectors are built from the component products' options (see §3.5): single-variant or variant-less components contribute no selector; shared option names can be combined into one selector (§3.6).
- Sellable quantity is exposed to themes via Liquid and to custom storefronts via the Storefront API (fixed bundles); for customized bundles it is only available via the Storefront API, and storefront-side enforcement is the app's responsibility (§4.4).
- **Customized (Cart Transform) bundles** require the app to supply a **theme app block that replaces the variant picker** on the product details page, because the buyer must select multiple component variants rather than one parent variant.

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles> (lifecycle table), <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 5.2 Cart (Online Store / Liquid)

- The cart shows the **bundle parent line**. Themes that want to display the individual components use Liquid's `line_item.item_components`, which the developer docs describe as the way to "return bundle components" for the cart page.
- **Liquid `line_item` object (officially documented):**
  - `item_components` — an **array of `line_item` objects**: "The components of a line item." *Applicable for cart line items only.* Returns `null`/empty for non-bundle lines.
  - `parent_relationship` — "The parent relationship for a nested line item" (also cart-only); lets a theme render a child line under its parent.
  - Each component is a full `line_item`, so themes can render `component.product`, `component.variant`, `component.quantity`, `component.url`, `component.image`, `component.sku`, prices (`final_price`, `final_line_price`, `original_price`, …), and `component.selling_plan_allocation`.
  - Caveat documented on the same page: `discount_allocations` and `line_level_discount_allocations` are **not applicable for item components** — "discounts are applied to the parent line item."
- **Cart Transform title/image overrides** appear in cart, checkout and order notification emails, but themes must render `item.title` (cart) and `line.title` (order notification emails) to surface them.
- **Components + purchase options in the cart (new, 2026):** Shopify published a help page, *Displaying bundle components and purchase options in the online store cart*, with Liquid for `item.item_components` and per-component `selling_plan_allocation`. Display rules it documents:
  - **Expand bundles** (parent line split into components): the parent's selling plan passes to components → show the parent's plan once, not one per component.
  - **Merge bundles** (components grouped under a parent): plans stay on the components while the parent has none → show each component's plan where present.
  - Neither has a plan → show no plan text (avoid empty "No component selling plan" labels).
  - Keep component names, variants, and quantities visible in all cases; update **both the cart page and cart drawer** (e.g., Dawn: `sections/main-cart-items.liquid` and `snippets/cart-drawer.liquid`; Horizon: `snippets/cart-products.liquid`).

```liquid
{%- if item.selling_plan_allocation -%}
  <p>{{ item.selling_plan_allocation.selling_plan.name | escape }}</p>
{%- endif -%}

{%- if item.item_components.size > 0 -%}
  <ul class="bundle-components" role="list">
    {%- for component in item.item_components -%}
      <li>
        <span>{{ component.quantity }} × {{ component.product.title | escape }}</span>
        {%- unless component.product.has_only_default_variant -%}
          <p>{{ component.variant.title | escape }}</p>
        {%- endunless -%}
        {%- unless item.selling_plan_allocation -%}
          {%- if component.selling_plan_allocation -%}
            <p>{{ component.selling_plan_allocation.selling_plan.name | escape }}</p>
          {%- endif -%}
        {%- endunless -%}
      </li>
    {%- endfor -%}
  </ul>
{%- endif -%}
```
*(Official sample from the help page, reproduced from the documentation; "the outer `unless` hides component plans when the parent has a plan".)*

Sources: <https://shopify.dev/docs/api/liquid/objects/line_item>, <https://shopify.dev/docs/api/functions/latest/cart-transform> (image/title override section), <https://help.shopify.com/en/manual/products/bundles/bundles-cart-theme-updates>

### 5.3 Storefront API (custom/headless storefronts)

- The Storefront API supports **fixed and customized bundles** across its cart/checkout surfaces (dev docs: "Storefront API supports fixed and customized bundles across the APIs").
- Apps query **`cart.line.components`** to fetch the components of a bundle line (documented in the Start building comparison for both fixed and customized bundles).
- The data model behind it: **`ComponentizableCartLine.lineComponents`** (the parent bundle line exposes child lines) and **`CartLineParentRelationship.parent`** (a child line points back to its parent). `CartLine.merchandise` is a union (ProductVariant or custom merchandise), with `cost`/`discountAllocations` on the line.
- To sell bundles on a headless storefront at all, the storefront/channel must **enable bundle publishing** (see §5.6).

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>, <https://shopify.dev/docs/api/storefront/latest/objects/CartLine>

### 5.4 Checkout

- Checkout is Shopify's responsibility in the bundle lifecycle: "**Checkout lines present bundle products as a group of lines**." The customer sees the bundle as a titled group (bundle title, bundle price, and each item's title and quantity — the same grouping used in order notifications and abandoned checkout records).
- Oversell protection applies at checkout for fixed bundles (parent sellable quantity = min over components; §4.4).
- Cart Transform behavior in checkout is *partially supported*: Shopify **rejects `lineExpand`, `linesMerge`, and `lineUpdate` operations when a selling plan is present** on the line (per the Functions API "Compatibility with Shopify surfaces" table). The `2027-01` release changes this: a selling plan group with `preservesTransformations: true`, combined with a Function targeting API `2027-01`+, opts lines with selling plans into eligible cart transform operations (see §7.9).
- If a cart transform run **fails**, Shopify ignores that run's output and checkout continues — unless the transform was created with `blockOnFailure: true`. Bundle variants that `requiresComponents` and remain unexpanded are **removed** by Shopify.

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles> (lifecycle), <https://shopify.dev/docs/api/functions/latest/cart-transform>, <https://shopify.dev/changelog/posts/selling-plans-x-bundles>

### 5.5 Sales channels and surfaces

| Surface | Behavior |
| --- | --- |
| **Online Store** | Full support. Fixed bundles need no theme change; customized bundles need a theme app block; component/purchase-option display in cart needs theme Liquid (§5.2). |
| **Shop channel** | Supported (per help docs: bundles sell on Online Store, Shop, POS). |
| **Shopify POS** | Supported, but cart transform functions only get *complete* support on POS when the parent variant has `ProductVariant.requiresComponents = true`; POS carts are detectable via `cart.retailLocation` in the Function input. |
| **Google & YouTube channel** | **Fixed product bundles only** (help docs; corroborated by the changelog post *Sell fixed bundles on Google*). |
| **Custom/headless storefronts** | Supported via Storefront API, but **bundle publishing must be enabled** (§5.6). Only **product-level fixed bundles** can be published to custom storefront channels; **variant fixed bundles are not supported** there. |
| **Other channel apps (feeds)** | Bundle products are **excluded by default**; channels must opt in via `capabilities.bundles = true` and then receive `isBundle` flags in product feed webhooks. |
| **Draft orders** | Cart transform functions run during draft order calculations; draft-order custom attributes surface in `cart.attribute(key:)` once the draft order is completed (including staff-completed payment). |

Sources: <https://help.shopify.com/en/manual/products/bundles>, <https://shopify.dev/docs/api/functions/latest/cart-transform>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/turn-on-publishing>, <https://shopify.dev/docs/apps/build/sales-channels/about-publishing-bundles>, <https://changelog.shopify.com/posts/sell-fixed-bundles-on-google>

### 5.6 Bundle publishing for channels

1. The channel app sets `[capabilities] bundles = true` in its channel specification (channel config extension) and deploys; legacy apps used a "Sell bundles" toggle in the (now deprecated) Partner Dashboard app setup.
2. Admin-created **custom apps** already have bundle publishing **enabled by default**.
3. The merchant then publishes the bundle product like any product: **Products → ⋮ → Manage sales channels → select channels → Save.**
4. In contextual product feeds (`PRODUCT_FEEDS_INCREMENTAL_SYNC`, `PRODUCT_FEEDS_FULL_SYNC` webhooks), bundle products carry `"isBundle": true`. **If bundle publishing is off, Shopify sends no webhooks for bundle products at all** (the field is omitted or null).

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/turn-on-publishing>, <https://shopify.dev/docs/apps/build/sales-channels/about-publishing-bundles>

---

## 6. Orders and fulfillment

### 6.1 How a bundle appears in an order

- **Admin UI (Shopify's own surfaces):** bundles display as a **nested group of line items** — the group shows the bundle title, the bundle price, and the title and quantity of each included item. This grouping appears in: the **checkout order summary**, **order-related notifications**, and **abandoned checkouts**.
- **Where lines are handled separately** — orders with **split fulfillments**, **returns and exchanges** — the bundle's included items display as **individual line items** instead of a group.
- **Platform contract (developer docs):** "Order lines return bundle components, with a reference to the bundle parent." Grouping is by the parent variant ID (added to cart, or assigned by the function).
- **SKUs:** orders list SKUs for the **individual component items**, not the bundle's own SKU (documented Bundles-app limitation). The bundle *does* have its own SKU on the product (§3.7) — it just isn't what appears per order line.
- **Weight:** shipping weight is derived from the **individual item weights**, not from the bundle product's weight field (documented limitation — set the bundle product's weight correctly anyway for edge surfaces, but expect rates to use components).

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles>

### 6.2 Admin API data model for ordered bundles

- `LineItem.lineItemGroup` → **`LineItemGroup`**: the parent-bundle grouping for component line items. Fields: `id`, `title`, `quantity`, `productId`, `variantId`, `variantSku`, `customAttributes` (`[Attribute!]!`). Requires the **`read_orders`** (or `read_buyer_membership_orders`) scope. Each component line item references its `LineItemGroup` to maintain the relationship with the bundle.
- `Order` queries can filter for bundle-containing orders (order query argument `bundles: true` — "return only orders with bundles").
- Community-reported gap (unresolved in the thread, no Shopify staff reply): after an API-created bundle sells, the order shows only component lines and there is **no documented method to recover the parent bundle's GID** from order data.

Sources: <https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItem>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItemGroup>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/Order>, <https://community.shopify.com/t/creating-bundles-via-api-productbundlecreate-is-not-the-same-as-via-the-bundle-app/408194>

### 6.3 Fulfillment and 3PLs

- There is **no fulfillment constraint** on bundle orders (developer-docs comparison table: "Orders: No fulfillment constraint"). Components are fulfilled like normal line items — the group reference is metadata for display and reporting, not a fulfillment rule.
- **Partner fulfillment apps have access to bundle information** (lifecycle table), i.e., a 3PL app reading the order sees the components and their grouping the same way the admin does.
- Because split fulfillments display lines individually (§6.1), a 3PL that fulfills per-SKU sees each component as its own fulfillable line — which is the practical reason component SKUs, not the bundle SKU, are what appear in order lines.

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 6.4 Discounts, weighted allocation, and taxes

- Bundle products **support discount codes and automatic discounts**, including supported discount combinations.
- To discount a bundle, the discount must target the **parent bundle product** (or its collection); selecting only component products will **not** apply the discount.
- Mechanics: the discount calculates **on the parent bundle product first**; the amount is then **allocated to component products by weighted price**, and **taxes calculate on the individual components**. Weighted allocation example from the docs: a product representing 80% of the bundle price receives 80% of the discount.
- Alternative ways to discount: a discount code for the bundle, manually editing the bundle price, or (customized bundles) the Cart Transform's price adjustment.

Source: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>

### 6.5 Refunds and returns

- You **cannot define bundles as final sale** in return rules. The return eligibility of a bundle is inherited from the **individual component products** — if a component is marked final-sale, that component cannot be returned; the rest can.
- In **self-serve returns**, customers submit return requests per eligible product (not per bundle).
- Refunds and reporting operate **at the component level** (developer-docs comparison table), matching the per-line order structure.

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 6.6 Analytics and reports

- The first-party app surfaces **Bundle total sales, Bundle orders, Top total sales, Most ordered** metrics, each clickable into a **Reports** detail view; additional bundle reports live under **Analytics**.
- Admin API: order queries accept the `bundles: true` filter for bundle-order analytics.
- The Cart Transform tutorial notes one analytics gap for customized bundles configured in metafields: analytics **cannot group by `list.variant_reference`** component references (line item properties-based customizations are "never reportable").

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/Order>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>

---

## 7. Under the hood: technical architecture

### 7.1 Two implementation paths, one platform

The platform exposes exactly two ways for an app to create bundles:

1. **Bundles product API (fixed bundles & multipacks):** the bundle is a real product whose variants are mapped to component products/variants. Used by the first-party Shopify Bundles app, and available to any app (with the shop having "access to bundles feature").
2. **Cart Transform Function API (customized bundles, e.g., mix-and-match):** a Shopify Function (`cart.transform.run`) rewrites cart lines at runtime — expanding a parent line into components, merging components into a parent line, or updating a line's price/title/image.

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 7.2 Bundle product data model (Admin GraphQL)

- **`productBundleCreate(input: ProductBundleCreateInput!)`** — input: `title`, `components: [Component!]` where each component has `productId: ID!`, `quantity: Int!`, and `optionSelections: [OptionSelection!]` (`componentOptionId`, `name`, `values`). Returns **`productBundleOperation`** (async job) + `userErrors`. Component **quantity > 2000 is rejected** (example error: *"Quantity cannot be greater than 2000. The following products have a quantity that exceeds the maximum: [1072273255]"*).
- **Async job:** the mutation returns status `CREATED`; poll the **`productOperation`** query until `status = "COMPLETE"`, then read the created bundle product from the operation's `product` field.
- **`productBundleUpdate(input: ProductBundleUpdateInput!)`** — same payload pattern (`productBundleOperation` + `userErrors`); `components` is a **full replacement** (send the whole desired set, not just additions). The input is documented as covering "a product bundle **or componentized product**" (i.e., also the parents of Cart Transform bundles). If the bundle product was deleted, returns a *"Product does not exist"* user error and `productBundleOperation: null`.
- **`Product.bundleComponents`** → connection of **`ProductBundleComponent`**: `componentProduct (Product!)`, `componentVariants (ProductVariantConnection!)`, `componentVariantsCount (Count)`, `optionSelections ([ProductBundleComponentOptionSelection!]!)` — "parent bundle options, their linked component options, and the selected option values shown in the bundle", `quantity (Int)` — "null if there's a `quantityOption` present", and `quantityOption (ProductBundleComponentQuantityOption)`. Requires **`read_products`**.
- **Granularity:** fixed bundles come in two shapes — **product fixed bundles** (configured at the product level via products + option values; "the API handles mapping all the underlying variants of the bundle parent product to the component products") and **variant fixed bundles** (configured per variant, referencing component variants directly). Multipacks are the special case of either shape with one component repeated at quantity > 1.
- **Scopes/eligibility:** both mutations require **`write_products`** and "the shop must have access to bundles feature."

Sources: <https://shopify.dev/docs/api/admin-graphql/latest/mutations/productBundleCreate>, <https://shopify.dev/docs/api/admin-graphql/latest/mutations/productBundleUpdate>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductBundleComponent>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-fixed-bundle>

### 7.3 Store eligibility: `BundlesFeature`

```graphql
{
  shop {
    features {
      bundles {
        eligibleForBundles   # Boolean! — shop configured properly to sell bundles
        ineligibilityReason  # String   — why the shop is not eligible
        sellsBundles         # Boolean! — has fixed bundle products OR a cartTransform installed
      }
    }
  }
}
```
- If the store is not eligible, **Shopify prevents publishing bundled products to sales channels**.
- What happens to existing bundles when a store becomes ineligible: fixed bundles are **set to draft** and unpublished; customized bundles **remain visible on the storefront but items are added as individual items** in cart and checkout (grouping silently stops).

Sources: <https://shopify.dev/docs/api/admin-graphql/latest/objects/BundlesFeature>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 7.4 Cart Transform Function API

**Fundamentals**

- Target: **`cart.transform.run`**. "To modify the appearance of cart items, such as updating titles and images, changing prices, and bundling items, you can only use the Cart Transform API."
- **One cart transform function per app** per store. Multiple apps' transforms **all run**, with deterministic collision handling (§7.4.4).
- Input query fields (function sees only what it requests): `cart` (attributes incl. draft-order passthrough attributes, buyerIdentity, cost, lines with `attributes/cost/discountAllocations/merchandise/parentLine/quantity/sellingPlan`, `metafield`, `retailLocation`), `cartTransform` (its own metafields), `localization`, `presentmentCurrencyRate`, `shop` (metafields; **app-owned metaobjects only**, `$app` reserved prefix).
- Output: **`CartTransformRunResult.operations`** — an ordered list (see below).

**The three operations**

| Operation | What it does | Key fields | Availability |
| --- | --- | --- | --- |
| `lineExpand` | Expands a single cart line (the bundle parent) into component lines. | `cartLineId`; `expandedCartItems[]` each with `merchandiseId`, `quantity` (max **2000**), optional per-item `price` (fixed price per unit) and attributes; plus optional parent `title`, `image`, group `priceAdjustment` (percentage decrease). | All plans |
| `linesMerge` | Merges multiple cart lines into one line representing a bundle. | `cartItems[]` (`cartLineId`, `quantity` ≤ 2000); `parentVariantId` (**must exist** — the synthetic parent variant); optional `title`, `image`, `priceAdjustment` (percentage decrease). | All plans |
| `lineUpdate` | Overrides price, title, or image of a single line. | `cartLineId`, optional `title`, `image` (checkout-only, not persisted to orders), `price` (fixed price per unit, presentment currency). | **Shopify Plus (or Development store) only** |

**Pricing semantics**

- `linesMerge`: final bundle price = **sum of component prices + adjustment** (if any).
- `lineExpand`: final bundle price = **sum of per-component `fixedPricePerUnit` values, or the bundle product price, + adjustment**. This split exists "so the correct price appears for expand operations on the Product details page and in Liquid."
- You cannot combine a group-level price adjustment with per-component prices (`cannot_combine_price_adjustment_and_price_per_component`).
- **Weighted allocation** (when no per-component prices are given on expand): component weight = `unit_price × quantity`; the bundle amount is split proportionally. Docs example: allocate $100 across weights 10/40/90 (total 140) → $7.14 / $28.57 / $64.29.
- Presentment currency: inputs and outputs are in the customer's presentment currency; use `presentmentCurrencyRate` to convert from shop currency.

**Images & titles**

- Operation images must be hosted on the **Shopify CDN** (`https://cdn.shopify.com/`, `https://cdn.shopifycdn.net/`, or the shop's domain `/cdn/*` path); otherwise `invalid_image_url`. No size suffix (cart requests sized variants automatically).
- Title/image overrides show in cart, checkout, and order notification emails; themes must render `item.title` (cart) / `line.title` (emails).

**Limits & errors (documented)**

- Max **150 expanded cart items** per expand operation; `exceeded_maximum_number_of_supported_merged_cart_items` for merges (count not stated numerically in the error text).
- `expanded_items_missing_prices`: either all components have prices or none.
- Invalid scenarios: negative quantities, nonexistent lines/variants/parents, merges with quantity greater than the line's quantity, `lineUpdate` targeting a line that is being expanded/merged, `lineUpdate` on a non-Plus shop, etc.

**Failure behavior**

- A failed run's output is **ignored**; by default cart/checkout continue. Bundle variants that `requiresComponents` and remain unexpanded are **removed**.
- `cartTransformCreate(blockOnFailure: true)` makes a run failure **block** cart and checkout.

**Surface compatibility**

- Checkout: partially supported — operations are **rejected when a selling plan is present** (superseded for opted-in groups by the 2027-01 changes, §7.9).
- POS: complete support only when `ProductVariant.requiresComponents = true`; POS carts are identified via `cart.retailLocation`.
- Draft orders: functions run during calculate/create/update; completed draft orders expose custom attributes via `cart.attribute(key:)`.

**7.4.4 Collision rules across apps**

Operations from all apps are combined into one ordered list (ordered by each app's `cartTransformCreate` activation time, earliest first), then: first `lineExpand` wins per line; first `linesMerge` wins; **expand beats merge**; first `lineUpdate` wins; **expand beats merge and update**; and a **fixed** bundle's `lineExpand` beats a **customized** one's.

Source: <https://shopify.dev/docs/api/functions/latest/cart-transform>

### 7.5 `cartTransformCreate` (activation)

```graphql
cartTransformCreate(
  blockOnFailure: Boolean      # default false
  functionHandle: String!      # handle from shopify.extension.toml; must be YOUR app's cart transform function
  metafields: [MetafieldInput!]  # configuration shipped with the transform
): CartTransformCreatePayload  # { cartTransform, userErrors }
```
- Requires the **`write_cart_transforms`** access scope; the shop must have **upgraded to Checkout Extensibility**; the merchant user needs **products and preferences** permission. (`functionId` is deprecated in favor of `functionHandle`.)
- `Could not find Function` errors mean: dev server not running, wrong handle, or missing scope.

Sources: <https://shopify.dev/docs/api/admin-graphql/latest/mutations/cartTransformCreate>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>

### 7.6 `requiresComponents` and ownership

- Parent variants of customized bundles that cannot be purchased alone are marked **`requiresComponents: true`** (set via `productVariantsBulkUpdate`). The platform then prevents selling the bare parent and removes unexpanded parents (§7.4).
- **Ownership:** only the app that assigned a bundle's components can manage them (documented limitation in the tutorial; the community thread confirms the corollary — API-created bundles don't appear in the Bundles app and app-created bundles can't be updated via the API).
- Parent products created for the configuration extension use `productCreate` with **`claimOwnership: { bundles: true }`** so the app owns the product's bundle data.

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>, <https://community.shopify.com/t/creating-bundles-via-api-productbundlecreate-is-not-the-same-as-via-the-bundle-app/408194>

### 7.7 Where the bundle configuration lives: metafields vs. line item properties

| Dimension | **Metafields** (e.g., `custom.component_reference`, type `list.variant_reference`, on `PRODUCTVARIANT`) | **Line item properties** |
| --- | --- | --- |
| Best for | Fixed, merchant-defined bundle composition | Buyer-customizable (mix-and-match) selections |
| Security | Cannot be modified by the browser; no extra validation needed | Modifiable in the browser; "should not be relied upon for security or validation" |
| Flexibility | Every variation must be pre-defined; no buyer choice | Arbitrary customer choices at add-to-cart |
| Analytics | Reportable per product/variant, but **cannot group by `list.variant_reference`** | "Never reportable in analytics" |

Source: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/create-bundle-app>

### 7.8 Admin UI extensions on product pages

- A **product configuration extension** (scaffold: `shopify app generate extension --template product_configuration`) renders inside the **"Bundled products" card** on the admin product details and variant details pages. Both targets are required:
  - `admin.product-details.configuration.render`
  - `admin.product-variant-details.configuration.render`
- Optional **edit URL** in `shopify.extension.toml` (RFC 6570 template, only `{product_id}` supported) deep-links the card to the app's bundle editor.
- The card is what the first-party app uses for its "Bundled products" block (§3.3); the lifecycle table describes it as "an app-powered UI extension [that] summarizes bundle information and links to the related bundle management page within the app."
- **Product configuration *link* extensions are deprecated** (cannot be newly created).

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/product-configuration-extension/add-merchant-config-ui>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles> (lifecycle table)

### 7.9 Selling plans × bundles (API `2027-01`, changelog Nov 27, 2026)

The merchant docs still state bundles are incompatible with purchase options (§8), but the platform is changing; from the `2027-01` release candidate (also on `unstable`; `2026-10` and earlier keep existing schemas):

- **`preservesTransformations`** on `SellingPlanGroupInput` (`sellingPlanGroupCreate`/`Update`, default **false**; readable on `SellingPlanGroup.preservesTransformations` and in `selling_plan_groups/create|update` webhooks as `preserves_transformations` when the webhook subscription uses `2027-01`+): opts lines sold with the group's selling plans into eligible Cart Transform operations — bundle **expand**, bundle **merge**, and `lineUpdate` on standalone selling plan lines.
- **Draft orders:** `DraftOrderLineItemComponentInput` / `BundlesDraftOrderBundleLineItemComponentInput` (deprecated `bundleComponents` → use `components`) accept **`sellingPlanId`** per merged-bundle component, so component purchase options survive draft-order calculate/create/update round trips. You cannot change a saved merged component's plan in place (omit to keep, or resend the same).
- **Subscription contracts:** `SubscriptionContractCalculationProductVariantParentLineInput.id` accepts the `groupedLines` parent-line ID or the legacy `SubscriptionLine` ID encoding the same bundle-parent UUID; `SubscriptionContract.lines` excludes bundle parents; restate every field of the identified line.
- **Functions:** the deployed Cart Transform Function itself must target API version **`2027-01`+** — upgrading the GraphQL Admin API request does not upgrade the Function; Shopify rejects older/ineligible dynamic transformations. "Shopify is rolling out static bundle support. Dynamic Cart Transform support still follows separate rollout and eligibility requirements."
- **Themes:** for merged bundles, themes must show component selling plans via `line_item.item_components` + per-component `selling_plan_allocation` (§5.2 rules), because the parent's plan no longer describes every component. "Merge bundles with purchase options are in early access" (help page).

Sources: <https://shopify.dev/changelog/posts/selling-plans-x-bundles>, <https://help.shopify.com/en/manual/products/bundles/bundles-cart-theme-updates>

### 7.10 Component limits (consolidated)

| Limit | Value | Applies to | Source |
| --- | --- | --- | --- |
| Components per fixed bundle | 30 (raised from 10 in Jan 2024) | Bundles app + API fixed bundles | changelog + app help page |
| Components per dynamic/customized bundle | 150 | Bundles app "dynamic bundles"; cart transform `lineExpand` | app help page; Functions API error table |
| Units per component | 2,000 | app + API (rejected server-side) | app help page; `productBundleCreate` error |
| Expanded item quantity | 2,000 per component line | cart transform | Functions API |
| Options / variants per bundle | 3 / 100 | app + platform variant limits | app help page |
| Cart transform functions per app | 1 per store | all apps | Functions API |
| Line transforms per app collision | deterministic (§7.4.4) | multi-app stores | Functions API |

Sources: <https://changelog.shopify.com/posts/support-for-up-to-30-products-in-a-bundle>, <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://shopify.dev/docs/api/functions/latest/cart-transform>, <https://shopify.dev/docs/api/admin-graphql/latest/mutations/productBundleCreate>

---

## 8. Limitations and incompatibilities

### 8.1 Store-eligibility blockers

| Condition | Effect on bundles |
| --- | --- |
| No bundles app installed | Bundles cannot be created (a bundles app is required). |
| Store not on Online Store channel or a custom storefront | Not eligible. |
| `checkout.liquid` customizations / legacy checkout features | **Incompatible.** The store must use an upgraded checkout. |
| Ineligible store (detected via `BundlesFeature`) | Shopify blocks publishing; fixed bundles are forced to **draft**; customized bundles stop grouping in cart/checkout (items sell individually). |
| Shopify Plus required for… | **Custom bundle APIs** (the "build your own custom bundle offering using our APIs" path) and **Cart Transform `update` operations** (update is Plus/dev-store only; expand and merge are not Plus-gated). |

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://changelog.shopify.com/posts/shopify-now-offers-native-support-for-product-bundles>, <https://shopify.dev/docs/api/functions/latest/cart-transform>

### 8.2 Purchase options and subscriptions

- **Merchant-facing rule (help center, current as of Dec 2026):** bundles are **not compatible with purchase options** — subscriptions, pre-orders, and try-before-you-buy — and are **not compatible with the Shopify Subscriptions app**.
- **Platform evolution (developer changelog, Nov 27, 2026):** the `2027-01` API adds explicit support for selling plans alongside cart transforms (`preservesTransformations`, component `sellingPlanId` in draft orders, bundle-parent IDs in subscription contracts — see §7.9). Static bundle support is rolling out; dynamic cart transform support "still follows separate rollout and eligibility requirements." The help page for cart themes adds that **merge bundles with purchase options are in early access**, and native static bundles (e.g., Shopify Bundles) don't need a Function for this.
- **Legacy behavior (pre-2027-01 Functions):** cart transform operations are **rejected outright when a selling plan is present** on the line.
- Practical consequence today: a merchant who wants "subscribe & save" on a bundle should verify their combination on a dev store; the documented default is *no*.

Sources: <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>, <https://shopify.dev/changelog/posts/selling-plans-x-bundles>, <https://help.shopify.com/en/manual/products/bundles/bundles-cart-theme-updates>, <https://shopify.dev/docs/api/functions/latest/cart-transform>

### 8.3 Scripts and checkout apps

The Cart Transform Function API is documented as "the only" way to modify cart item appearance/pricing in the upgraded checkout. Legacy **Shopify Scripts** ran only on `checkout.liquid`-era checkouts, which bundles exclude by definition (§8.1). Conclusion (derived from those two documented facts): **Scripts and bundles cannot coexist on one store** — any Scripts-style cart-line customization must be rebuilt as a Cart Transform Function for bundles to work. *(Derived statement; no Shopify doc pairs Scripts with bundles explicitly.)*

Source: <https://shopify.dev/docs/api/functions/latest/cart-transform>, <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>

### 8.4 Catalog, pricing, and SKU limitations

| Limitation | Detail | Source |
| --- | --- | --- |
| Bundle SKU is separate | If a **component's SKU changes, the entire bundle must be deleted and recreated**. | eligibility page |
| Price drift | Component price changes (manual or import) **never** update the bundle price. | Bundles app page |
| Discounts must target the parent | Product/collection discounts apply only if the **parent bundle product** is included; selecting just components does nothing. | Bundles app page |
| Variant limits | Max **3 options / 100 variants** per bundle (component option combinations multiply quickly — a documented merchant pain point for apparel). | Bundles app page; App Store reviews |
| Single-variant components | Products without variants (or with one variant) show no selector on the bundle page. | Bundles app page |
| Search & Discovery | Bundle products **don't appear under option filters** "due to index naming". | Bundles app page |
| No bundle shipping profiles | Merchant-reported and support-confirmed "working as designed" (App Store review); not stated in help docs. | App Store review (§10) |
| Free-shipping thresholds | A 2-component bundle counts as **one** item toward quantity-based free shipping, while inventory/shipping still use components — merchant-reported, support-confirmed "working as designed". | App Store review (§10) |

### 8.5 Channel and storefront limitations

- **Google & YouTube:** fixed product bundles only.
- **Custom (headless) storefronts:** only **product fixed bundles** can be published; **variant fixed bundles are not supported** on custom storefront channels.
- **Channel product feeds:** bundles excluded unless the channel opts in (`capabilities.bundles = true`); with publishing off, **no webhooks are sent for bundle products**.
- **POS:** cart transform support requires `requiresComponents = true` parents to be complete; community threads show merchants historically waited for POS bundle availability (it is now listed as a supported channel in help docs).

Sources: <https://help.shopify.com/en/manual/products/bundles>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/turn-on-publishing>, <https://shopify.dev/docs/apps/build/sales-channels/about-publishing-bundles>, <https://community.shopify.com/t/when-will-bundle-support-be-available-in-the-pos-channel/253016>

### 8.6 Order-side limitations

- Order lines list **component SKUs** (not the bundle SKU) and weight derives from components — 3PL flows designed around bundle SKUs must be adapted. (Bundles app page; §6.)
- Returning a bundle cannot be globally marked final-sale; eligibility follows components. (§6.5.)
- **API-created bundles can't be managed in the Bundles app and vice-versa** (community-reported; §7.6).
- **`orderCreate` (creating orders that contain bundle lines via Admin API):** no primary documentation found on constructing `LineItemGroup`/bundle-parent lines via `orderCreate`. A developer community thread ("How to create orders with bundle line items?") treats it as an open question. **UNVERIFIED** whether the Admin API can create orders that carry bundle grouping natively — flagged as an open question (§15).
- Community-reported: no documented way to recover the **parent bundle GID from order data** once only component lines are present (§6.2).

Sources: <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>, <https://community.shopify.com/t/creating-bundles-via-api-productbundlecreate-is-not-the-same-as-via-the-bundle-app/408194>, <https://community.shopify.dev/t/how-to-create-orders-with-bundle-line-items/13223>

### 8.7 Customized-bundle-specific limitations

- Up to **150 components**; up to three options; **can't combine quantity options**; **nested bundles unsupported**; **only the assigning app can manage a bundle's components**.
- Storefront oversell display is the app's responsibility (checkout-side protection still applies).
- Metafield-configured components aren't groupable in analytics (`list.variant_reference`); line-item-property selections are never reportable.

Sources: <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>

### 8.8 Themes and email templates

- Customized/theme-modified carts must render `item.title`/`line.title` to show cart transform overrides.
- Stores with customized order-confirmation or cart email templates must update them for the bundles grouped view (help pages: *Updating customized email templates for product bundles* and *…with purchase options*).
- Cart pages/drawers need Liquid changes to show components and their purchase options (§5.2), and both surfaces must be updated separately.

Sources: <https://shopify.dev/docs/api/functions/latest/cart-transform>, <https://help.shopify.com/en/manual/products/bundles/bundles-grouped-view-email-template-updates>, <https://help.shopify.com/en/manual/products/bundles/bundles-purchase-options-email-template-updates>, <https://help.shopify.com/en/manual/products/bundles/bundles-cart-theme-updates>

---

## 9. Permissions/scopes and data access

### 9.1 What the first-party Shopify Bundles app requests (App Store listing)

| Category | Requested access |
| --- | --- |
| **View staff/contributor data** | Store owner (name, email, phone, address); staff member names and emails. |
| **Edit store data** | **Products and collections**; **publications of products on sales channels**. |
| **View store analytics** | Analytics, overviews, reports; staff account additional data. |

Notes: the app is **free**, developed by **Shopify** (developer address: Ottawa, ON, Canada), launched on the App Store **July 11, 2023**, and supports ~20 languages (incl. English, German, French, Japanese, Chinese simplified/traditional, Portuguese, etc.). As a first-party app its data handling is Shopify-internal rather than a third-party processor.

Source: <https://apps.shopify.com/shopify-bundles>

### 9.2 Access scopes an app needs to implement bundles (developer-facing)

| Scope / permission | Used for | Where documented |
| --- | --- | --- |
| `write_products` | `productBundleCreate`, `productBundleUpdate`, component/variant creation, `requiresComponents` | mutation docs; tutorial |
| `read_products` | Reading `Product.bundleComponents` / `ProductBundleComponent` | object docs |
| `write_cart_transforms` | `cartTransformCreate` (activating the function) | mutation docs; tutorial |
| `write_publications` | `publishablePublish` for Online Store publication in the tutorial flow | tutorial |
| `read_orders` (or `read_buyer_membership_orders`) | Reading `LineItemGroup` on order lines | LineItemGroup docs |
| Metafield definition creation | `metafieldDefinitionCreate` (e.g., `custom.component_reference`, `list.variant_reference`, owner `PRODUCTVARIANT`) | tutorial |
| Merchant-user permission | "Products and preferences" (admin user permission for cart transform creation) | cartTransformCreate docs |
| Shop requirement | Upgraded checkout (Checkout Extensibility) | cartTransformCreate docs; eligibility page |
| Channel capability | `capabilities.bundles = true` in channel specification (sales channel apps) | turn-on-publishing docs |

Sources: as cited in the right-hand column — <https://shopify.dev/docs/api/admin-graphql/latest/mutations/cartTransformCreate>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductBundleComponent>, <https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItemGroup>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>, <https://shopify.dev/docs/apps/build/product-merchandising/bundles/turn-on-publishing>

---

## 10. Known issues and merchant complaints

### 10.1 Aggregate signal

The App Store listing shows **2.9 / 5** across **559 reviews** (222×5★, 60×4★, 79×3★, 69×2★, 129×1★) — a polarized distribution typical of "free but basic" first-party apps: merchants who need simple fixed bundles rate it highly; those needing discount logic, shipping control, or mix-and-match rate it low.

Source: <https://apps.shopify.com/shopify-bundles> (read Dec 15, 2026)

### 10.2 Complaint themes (with sources)

| # | Theme | Detail | Source |
| --- | --- | --- | --- |
| 1 | **Free shipping thresholds count a bundle as one item** | A 2-item bundle counts as one item toward quantity-based free shipping, while shipping/inventory still use components; support confirmed "working as designed". | 1★ review (STORE STARTRC, US, 2026) on the App Store listing |
| 2 | **No bundle shipping profiles** | Bundles can't have their own shipping profiles; free-shipping discounts can't be restricted to bundles (same review; support-confirmed "working as designed"). | Same App Store review |
| 3 | **Variant/option ceiling** | Apparel sellers exhaust the 3-option / 100-variant limit quickly (e.g., item 1 color/size × item 2 color). | 1★ review (MITSUBOSHI 1887, JP) |
| 4 | **Price drift** | Component price changes don't update the bundle — merchants must re-price manually. | Documented limitation (§8.4) |
| 5 | **Component SKU change breaks the bundle** | Requires delete-and-recreate. | Documented limitation (§8.4) |
| 6 | **No per-location bundle inventory** | Only overall stock; multi-location merchants complain about allocation accuracy. | Documented limitation; r/shopify thread "Shopify bundles app + Inventory tracking" <https://www.reddit.com/r/shopify/comments/1rczmmn/shopify_bundles_app_inventory_tracking> |
| 7 | **Better inventory management wanted** | Long-standing community thread requesting stronger bundle inventory/COGS tooling. | <https://community.shopify.com/t/i-need-better-inventory-management-for-bundles/318457> |
| 8 | **API bundles ≠ app bundles** | `productBundleCreate` bundles show no components in admin UI, are invisible to the Bundles app, and app-created bundles can't be updated via API; orders expose only components with no parent GID recovery. | <https://community.shopify.com/t/creating-bundles-via-api-productbundlecreate-is-not-the-same-as-via-the-bundle-app/408194> |
| 9 | **Bundle flips to Draft** | Removing/renaming a component variant or option silently drafts the bundle (documented troubleshooting §3.12; merchants report confusion). | Help troubleshooting; community reports |
| 10 | **App regressions on variant adds** | Thread: "Bundles stopped allowing add of product with variant". | <https://community.shopify.com/t/bundles-stopped-allowing-add-of-product-with-variant/362217> |
| 11 | **POS availability timeline** | Merchants historically asked when POS bundle support would land (now a supported channel). | <https://community.shopify.com/t/when-will-bundle-support-be-available-in-the-pos-channel/253016> |
| 12 | **Cart Transform edge cases (developers)** | Merge can't reliably add attributes to lines; transform bundles break after AJAX cart API calls; `lineUpdate` price not applying on the cart page (only checkout); merge regression on API version 2025-01; web-pixel/`shop_events_listener.js` drops add-to-cart analytics when lines merge; update-price doesn't work with selling plans. | <https://community.shopify.com/t/cart-transform-api-merge-operation-adding-new-attributes-to-cartlines-during-mergeoperation/336623>, <https://community.shopify.dev/t/cart-transform-bundles-break-after-ajax-api-calls/22989>, <https://community.shopify.com/t/cart-transform-changes-on-cart-page/332732>, <https://community.shopify.dev/t/cart-transform-api-not-working-on-version-2025-01/22709>, <https://community.shopify.dev/t/shop-events-listener-js-drops-add-to-cart-analytics-when-a-cart-transform-function-merges-line-items/35573>, <https://community.shopify.com/t/cart-transform-update-price-action-does-not-appear-to-work-with-selling-plans/294074> |
| 13 | **Liquid gaps** | `line_item.item_components` is documented but has quirks; a thread reports it missing on the cart object in some contexts and an undocumented `has_component` boolean. | <https://community.shopify.com/t/no-line-item-item-components-on-cart-object/249502> |
| 14 | **Purchase options friction** | Pre-order apps note bundles can't carry purchase options (matches the incompatibility in §8.2; new 2027-01 APIs are changing this). | <https://timesact.com/blogs/news/shopify-bundle-preorder> (third-party) + §8.2 sources |
| 15 | **Positive counterweight** | Merchants value the app as a genuinely free bundle backend with real-time inventory sync, clear checkout/packing-slip visibility of components — "a real gift for stores needing kits" (paraphrase of 5★ review, sewecofabrics UK), with the ask being easier custom-variant creation inside bundles. | App Store reviews |

### 10.3 Reading the pattern

The recurring structure: **native bundle mechanics (inventory, orders, checkout grouping) are solid and free; the product surface (pricing rules, shipping, discount logic, option space, mix-and-match) is thin.** That is precisely the gap the help center routes to third-party apps or Plus custom development (§2.2), and the complaint list maps one-to-one onto that routing.

---

## 11. Comparison: Shopify Bundles vs. typical third-party apps

Third-party bundle apps (e.g., the apps in Shopify's own "functions-bundles" App Store collection and its *Best bundle apps* blog list — Bundler, Pumper, Rapi Bundle, etc.) split into two architectural camps: (a) **discount-driven** apps that create ordinary products/discount codes with bundle marketing UI, and (b) **platform-native** apps built on the same Bundles product API / Cart Transform APIs described in §7. The table compares the first-party app against the *typical capability pattern* of each camp — specific apps vary, so treat third-party columns as the common marketing-feature set rather than claims about any named app.

| Capability | Shopify Bundles (first-party) | Typical third-party bundle apps |
| --- | --- | --- |
| Price | Free, all plans | Freemium; commonly $9.99–$49.99/mo tiers |
| Fixed bundles & multipacks | ✓ (core) | ✓ |
| Mix-and-match / build-your-own | ✗ (routes to third-party apps or Plus APIs) | ✓ (common headline feature) |
| Frequently-bought-together / recommendation widgets | ✗ | ✓ (AI/algorithm cross-sell widgets) |
| Volume/quantity discounts, tiered pricing ("buy 2 save 10%") | ✗ (manual bundle pricing only) | ✓ (typically via discount functions) |
| BOGO offers | ✗ (use Shopify discount codes) | ✓ |
| Real-time component inventory sync (native) | ✓ — platform-computed availability (§4) | ✓ if built on bundles APIs; else app-side deduction logic |
| Components visible in orders / checkout grouping | ✓ native (`LineItemGroup`, grouped checkout) | ✓ if built on bundles APIs; ✗ (plain discounted product) otherwise |
| Sellable-quantity display on PDP | ✓ (Liquid + Storefront API for fixed) | Depends on architecture |
| Discount codes targeting bundles | ✓ (target the parent product) | ✓, often auto-generated |
| Bundle-specific shipping profiles | ✗ (support-confirmed "working as designed") | ✗ natively; some apps work around with app-based rates |
| Analytics | ✓ (bundle reports in admin; app metrics) | ✓ app-side dashboards (native order analytics weaker for app-created bundles) |
| Multi-location bundle inventory | ✗ (overall stock only) | ✗ natively; third-party inventory apps add it |
| Purchase options on bundles | ✗ per merchant docs (platform support rolling out, §8.2) | Varies; historically incompatible natively |
| Headless/storefront API | ✓ (product fixed bundles; publishing toggle) | Varies |
| Admin-native management (Bundled products card, no app UI needed) | ✓ | Varies (external dashboard) |
| Support SLA | Shopify support | App developer |

**Feature gaps that send merchants to third-party apps** (each documented in §2.2, §8, §10): mix-and-match, quantity/volume discount logic, recommendation widgets, per-location inventory, shipping control, and discount automation.

Sources: <https://apps.shopify.com/shopify-bundles>, <https://changelog.shopify.com/posts/shopify-now-offers-native-support-for-product-bundles> (points to the third-party collection <https://apps.shopify.com/collections/functions-bundles>), <https://www.shopify.com/blog/bundle-app>, plus the limitation sources cited in §8.

---

## 12. Build-your-own plan: replicating a fixed-bundle + multipack app

Goal: an app functionally equivalent to Shopify Bundles — merchants create **fixed bundles and multipacks** in the admin, sell them natively (grouped checkout, component-level orders, platform inventory math), with the same platform guarantees and as few of the first-party app's gaps as your budget allows.

### 12.1 Recommended architecture (MVP = product-level fixed bundles)

```
Merchant admin (Polaris app, App Bridge embedded)
  └─ Bundles CRUD UI ── calls your app backend ── Admin GraphQL:
        productBundleCreate / productBundleUpdate / publishablePublish
        (bundle parent + components live in Shopify, not in your DB)
  └─ Product configuration UI extension (Bundled products card on product pages)
        targets: admin.product-details.configuration.render
                admin.product-variant-details.configuration.render
Storefront
  └─ Fixed bundle = normal product + options; NO theme changes
  └─ (Later: theme app block for customized-bundle picking)
Platform (no code needed)
  └─ Sellable quantity = min(component availability ÷ qty), real-time
  └─ Checkout groups lines; orders expose components + LineItemGroup
```

**Data model:** Shopify owns the bundle product and its `bundleComponents` (§7.2). Your app stores only **bookkeeping**: `(shop, bundle_product_gid, created_via, title, last_sync_status)` — enough to list bundles in your UI and survive the async `ProductBundleOperation` flow. Components/options are read live from Admin GraphQL; don't cache prices.

### 12.2 Step-by-step build

1. **Setup.** Shopify partner account; dev store (`shopify store create dev`); app dev permissions; scaffold the app with Shopify CLI (`npm create shopify-app@latest` → Remix/Node template; or use the CLI's app scaffold directly). Confirm the dev store shows `shop.features.bundles { eligibleForBundles }` = true.
2. **Scopes** (`shopify.app.toml`): `write_products, read_products, write_publications` (+ `write_cart_transforms` later for customized bundles). Request **`read_orders`** only if you surface sold-bundle reporting via `LineItemGroup`.
3. **Bundle creation flow (backend).**
   - Validate: components ≤ 30, per-component quantity ≤ 2000, resulting option/variant matrix ≤ 3 options / 100 variants (reject early with actionable errors — the first-party app's own limits are exactly these, §7.10).
   - `productBundleCreate(input: { title, components: [{ productId, quantity, optionSelections }] })`.
   - Poll the `productOperation` query until `status = COMPLETE`; surface `userErrors` verbatim (e.g., the quantity > 2000 message).
   - Publish via `publishablePublish` when the merchant activates the product (respect the Draft → Active flow, §3.2).
4. **Bundle edit flow.** `productBundleUpdate` with the **entire** component set (full replacement semantics, §7.2). Guard against the documented drift trap: if a component's SKU changed, instruct re-creation (§3.7); if a component variant/option was removed/renamed, your UI should proactively offer the "update bundle" repair from §3.12 *before* Shopify drafts the product.
5. **Admin UI.**
   - **App home** (Polaris + App Bridge): bundle list, metrics (mirror the first-party app's four metrics — total sales, bundle orders, top sales, most ordered — from order data).
   - **Product configuration extension** (`shopify app generate extension --template product_configuration`): render the component summary in the **Bundled products card** on product and variant pages, with an edit link `"/bundles/products/{product_id}"`. Both targets are mandatory (§7.8).
6. **Inventory.** For fixed bundles, **do not build inventory sync** — the platform computes availability in real time (§4). If you mirror stock in your UI, subscribe to `inventory_levels` webhooks for component products and recompute `floor(min(available ÷ qty))` for display only. The platform's checkout-side oversell protection needs no code.
7. **Multipacks.** No special path: a fixed bundle whose single component has `quantity > 1` is a multipack. Enforce a per-component unit-count sanity cap (≤ 2000) and label it in UI.
8. **Testing.** Dev store + Dev Dashboard logs; walk the §13 checklist end-to-end before submitting for App Store review.
9. **Deployment.** `shopify app deploy` (use `--no-release` + later release for staged rollout). Version releases replace the active version; upgrades take several minutes (§7.8). Keep `functionHandle`-free MVPs simple: no Functions to version in phase 1.
10. **App Store review.** Expect scrutiny on scope minimality (`read_orders` only if justified), on not writing bundle data outside the APIs (ownership rules, §7.6), and on handling ineligible stores (`BundlesFeature` checks with clear merchant messaging).

### 12.3 Phase 2 (the "later" list)

| Feature | API surface | Notes |
| --- | --- | --- |
| Mix-and-match (customized bundles) | Cart Transform Function (`expand` or `merge`), metafields (`list.variant_reference` component refs), `cartTransformCreate`, theme app block replacing the variant picker | Plus-gated *only* for `lineUpdate`; expand/merge all plans. 150-component cap. |
| Dynamic pricing at cart time | `lineUpdate` (Plus) or expand per-component prices | Weighted allocation is automatic otherwise. |
| Cart/checkout presentation overrides | Expand/merge `title` + `image` (Shopify CDN only) | Themes must render `item.title`/`line.title`. |
| `blockOnFailure` hard-stop mode | `cartTransformCreate` arg | Choose deliberately; default is fail-open. |
| Bundle + selling plans support | API `2027-01`: `preservesTransformations`, Function must target `2027-01`+ | Rollout in progress (§7.9); track eligibility. |
| Component purchase options in cart | Liquid `item_components` guidance + help-page sample | Ship theme snippet; both cart page and drawer. |
| Multi-location availability | App-side via `inventory_levels` per location | Platform gives overall stock only (§4.5). |
| Variant fixed bundles | `productBundleUpdate` per-variant components | Note: variant fixed bundles can't publish to custom storefronts (§8.5). |

### 12.4 Scope discipline (MVP recommendation)

**Ship:** product-level fixed bundles + multipacks, create/edit/duplicate/repair flows, the Bundled-products-card extension, publish flow, the four metrics, and the §13 test checklist.
**Defer:** cart transform anything, quantity discounts, recommendation widgets, multi-location, subscription interplay, Google-channel publishing. Each of those is a separate compliance/testing surface; the fixed-bundle path alone is what the first-party app itself ships.

---

## 13. Test checklist (dev store)

Run on a development store with a clean Dawn/Horizon theme, 3+ component products (one variant-less, one multi-variant with a shared "Size" option, one tracked-inventory item), and the app installed.

**Creation & admin**

1. Create a fixed bundle of 3 products (one with variants). Verify: parent appears as Draft; "Bundle with XX variants" in the Products inventory column; Bundled products card lists components.
2. Publish: set Active + Manage sales channels → Online Store. Verify PDP renders bundle options as selectors; variant-less component contributes no selector.
3. Create a multipack (1 product × 6). Verify PDP is a normal product page; stock math uses component ÷ 6.
4. Combine matching options (two products with identical Size values) → one selector on PDP; deselect and verify selectors split again.
5. Set per-component quantity (2 chairs + 1 desk). Edit the bundle via the app **and** via the product page card; verify both entry points reflect the same state.
6. Rename a component product's variant option → verify the bundle flips to Draft and the app's repair message appears (§3.12); run the documented fix.
7. Duplicate a bundle product from the Products page; record whether components survive (expected: **UNVERIFIED** — see §15).
8. Delete a bundle; verify parent product removal.

**Inventory**

9. Chair 15, desk 8, bundle = 2 chairs + 1 desk → sellable quantity must be **7** (§4.1 worked example).
10. Drop chair stock to 3 → bundle shows 1; add to cart ×2 is refused/adjusted.
11. Mark one component "continue selling when out of stock" (or untracked) → verify it no longer constrains bundle availability.
12. Two bundles sharing one component: sell out via bundle A; verify bundle B's quantity drops accordingly in real time (no cache).
13. Set a component to 0 with tracking on → bundle shows sold out on PDP and cart.

**Cart, checkout, order**

14. Add bundle to cart; verify the parent line renders; render `item_components` in a cart snippet; verify components listed with quantities and that component `discount_allocations` are empty (parent carries discounts).
15. Apply a discount code that targets the parent product → verify weighted allocation across components in the order; apply one targeting only components → verify it does **not** apply.
16. Complete checkout → order shows the nested bundle group (title, price, per-item titles/quantities); Admin API: `lineItems { lineItemGroup { id title quantity variantSku } }` returns the parent group; component SKUs (not bundle SKU) appear on lines.
17. Fulfill one component only (split fulfillment) → verify the order view switches to individual lines for the split portion (§6.1).
18. Refund one component; verify refund amount matches the allocated component price, not the bundle total.
19. Self-serve return of an eligible component with a final-sale component excluded (§6.5).
20. Check shipping weight on the order reflects summed component weights (§6.1).

**Edge cases**

21. Ineligible store simulation (or read `BundlesFeature.ineligibilityReason`): verify publishing is blocked and existing fixed bundles draft themselves.
22. Purchase-option app test: attempt a subscription bundle purchase; verify the documented incompatibility (or the app's 2027-01 opt-in behavior if testing with `unstable`).
23. Google & YouTube channel: verify only fixed bundles are publishable; channel apps without `capabilities.bundles=true` receive no bundle webhooks (§5.6).
24. Theme cart update: apply the help-center Liquid (§5.2) to a duplicated theme; run the page's own test matrix (expand w/ parent plan, standalone subscription, merge w/ component plans, mixed, no plans, quantity updates, drawer + page).
25. Cart transform build only: force a Function error → default behavior (transform ignored, `requiresComponents` parents removed) vs `blockOnFailure: true` behavior.
26. Same bundle in POS (requiresComponents true) and headless (bundle publishing on, product fixed bundles only).

---

## 14. Glossary and full source list

### 14.1 Glossary

| Term | Definition |
| --- | --- |
| **Bundle (parent)** | A product that groups two or more component products and is sold as one unit; owns the bundle SKU and price. |
| **Component** | A product (and selected variants/option values) referenced by a bundle; its stock constrains bundle availability; its SKUs/weights appear in orders. |
| **Fixed bundle** | Platform-native bundle (standard or multipack) defined via the bundles product API; all buyers get the same set. |
| **Multipack** | Fixed bundle of one product repeated at a quantity. |
| **Mix-and-match** | Buyer-selected component set; merchant-facing term for what developers build as a customized bundle. |
| **Customized bundle** | Cart Transform-based bundle whose grouping/pricing is computed at runtime (`expand`/`merge`/`update`). |
| **Componentized product** | Admin-GraphQL term covering bundle parents (including cart-transform parents) addressable via `productBundleUpdate`. |
| **Cart Transform Function** | Shopify Function (`cart.transform.run`) that rewrites cart lines; the only API that can bundle/pricing-adjust cart items in upgraded checkout. |
| `lineExpand` / `linesMerge` / `lineUpdate` | The three cart transform operations (expand parent → components; merge components → parent; override a line's price/title/image — Plus-only). |
| `requiresComponents` | Variant flag preventing a bundle parent from being sold unexpanded; required for full POS cart-transform support. |
| `LineItemGroup` | Admin-GraphQL object grouping component order lines under their bundle parent. |
| `item_components` | Liquid `line_item` array of components (cart-only); paired with `parent_relationship`. |
| `ComponentizableCartLine.lineComponents` | Storefront-API parent-line → child-lines field. |
| `ProductBundleOperation` | Async job object (`CREATED` → `COMPLETE`) returned by `productBundleCreate`/`Update`; polled via `productOperation`. |
| `BundlesFeature` | `shop.features.bundles` eligibility object (`eligibleForBundles`, `ineligibilityReason`, `sellsBundles`). |
| **Weighted allocation** | Splitting bundle price/discount across components proportional to `unit_price × quantity`. |
| `preservesTransformations` | `2027-01` selling-plan-group flag opting subscription lines into cart transform operations. |
| **Bundle publishing** | Channel capability (`capabilities.bundles = true`) controlling whether channel apps receive bundle products. |
| **Quantity option** | `ProductBundleComponentQuantityOption` — component quantity expressed as a buyer-facing option rather than a fixed number. |

### 14.2 Full source list (all read December 15, 2026)

**Shopify Help Center**

1. Product bundles (index) — <https://help.shopify.com/en/manual/products/bundles>
2. Shopify Bundles (app manual) — <https://help.shopify.com/en/manual/products/bundles/shopify-bundles>
3. Eligibility and considerations for using product bundles — <https://help.shopify.com/en/manual/products/bundles/eligibility-and-considerations>
4. Updating customized email templates for product bundles — <https://help.shopify.com/en/manual/products/bundles/bundles-grouped-view-email-template-updates>
5. Displaying bundle components and purchase options in the online store cart — <https://help.shopify.com/en/manual/products/bundles/bundles-cart-theme-updates>
6. Updating customized email templates for product bundles with purchase options — <https://help.shopify.com/en/manual/products/bundles/bundles-purchase-options-email-template-updates>

**Shopify developer docs (shopify.dev)**

7. About product bundles — <https://shopify.dev/docs/apps/build/product-merchandising/bundles>
8. Start building bundles — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building>
9. Add a fixed bundle — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-fixed-bundle>
10. Add a product fixed bundle — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-product-fixed-bundle>
11. Add a variant fixed bundle — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-variant-fixed-bundle>
12. Add a customized bundle function — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/add-customized-bundle-function>
13. Create a bundle app — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/create-bundle-app>
14. Turn on bundle publishing — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/turn-on-publishing>
15. Add a UI for merchant customization — <https://shopify.dev/docs/apps/build/product-merchandising/bundles/product-configuration-extension/add-merchant-config-ui>
16. About bundle products in product feeds — <https://shopify.dev/docs/apps/build/sales-channels/about-publishing-bundles>
17. Cart Transform Function API — <https://shopify.dev/docs/api/functions/latest/cart-transform>
18. `cartTransformCreate` mutation — <https://shopify.dev/docs/api/admin-graphql/latest/mutations/cartTransformCreate>
19. `productBundleCreate` mutation — <https://shopify.dev/docs/api/admin-graphql/latest/mutations/productBundleCreate>
20. `productBundleUpdate` mutation — <https://shopify.dev/docs/api/admin-graphql/latest/mutations/productBundleUpdate>
21. `ProductBundleComponent` object — <https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductBundleComponent>
22. `BundlesFeature` object — <https://shopify.dev/docs/api/admin-graphql/latest/objects/BundlesFeature>
23. `LineItem` object — <https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItem>
24. `LineItemGroup` object — <https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItemGroup>
25. `Order` object — <https://shopify.dev/docs/api/admin-graphql/latest/objects/Order>
26. Storefront API `CartLine` object — <https://shopify.dev/docs/api/storefront/latest/objects/CartLine>
27. Liquid `line_item` object — <https://shopify.dev/docs/api/liquid/objects/line_item>
28. Sell bundles with selling plans — <https://shopify.dev/docs/apps/build/purchase-options/subscriptions/selling-plans/sell-bundles-with-selling-plans> *(listed for completeness; not fully read — see §15)*

**Changelogs**

29. Shopify now offers native support for product bundles (Jul 26, 2023) — <https://changelog.shopify.com/posts/shopify-now-offers-native-support-for-product-bundles>
30. Support for up to 30 products in a bundle (Jan 31, 2024) — <https://changelog.shopify.com/posts/support-for-up-to-30-products-in-a-bundle>
31. Sell fixed bundles on Google — <https://changelog.shopify.com/posts/sell-fixed-bundles-on-google> *(not fully read — see §15)*
32. Selling plans and bundles: API updates in 2027-01 (Nov 27, 2026) — <https://shopify.dev/changelog/posts/selling-plans-x-bundles>

**App Store & community**

33. Shopify Bundles App Store listing (rating, permissions, reviews) — <https://apps.shopify.com/shopify-bundles>
34. Functions-bundles app collection — <https://apps.shopify.com/collections/functions-bundles>
35. API vs app bundle differences thread — <https://community.shopify.com/t/creating-bundles-via-api-productbundlecreate-is-not-the-same-as-via-the-bundle-app/408194>
36. How to create orders with bundle line items? — <https://community.shopify.dev/t/how-to-create-orders-with-bundle-line-items/13223>
37. Cart Transform merge attributes thread — <https://community.shopify.com/t/cart-transform-api-merge-operation-adding-new-attributes-to-cartlines-during-mergeoperation/336623>
38. Cart transform 2025-01 regression — <https://community.shopify.dev/t/cart-transform-api-not-working-on-version-2025-01/22709>
39. Cart page price thread — <https://community.shopify.com/t/cart-transform-changes-on-cart-page/332732>
40. AJAX breakage thread — <https://community.shopify.dev/t/cart-transform-bundles-break-after-ajax-api-calls/22989>
41. Analytics listener drop — <https://community.shopify.dev/t/shop-events-listener-js-drops-add-to-cart-analytics-when-a-cart-transform-function-merges-line-items/35573>
42. Update price + selling plans — <https://community.shopify.com/t/cart-transform-update-price-action-does-not-appear-to-work-with-selling-plans/294074>
43. No `line_item.item_components` on Cart object — <https://community.shopify.com/t/no-line-item-item-components-on-cart-object/249502>
44. POS bundle support thread — <https://community.shopify.com/t/when-will-bundle-support-be-available-in-the-pos-channel/253016>
45. Variant-add regression thread — <https://community.shopify.com/t/bundles-stopped-allowing-add-of-product-with-variant/362217>
46. Inventory management wishlist — <https://community.shopify.com/t/i-need-better-inventory-management-for-bundles/318457>
47. Reddit: bundles app + inventory tracking — <https://www.reddit.com/r/shopify/comments/1rczmmn/shopify_bundles_app_inventory_tracking>

---

## 15. Open questions and UNVERIFIED items

**UNVERIFIED (explicitly flagged in the text):**

- **§3.8** Whether the Bundles app offers any bundle-image generation helper (nothing documented; assumed none).
- **§3.10** Whether duplicating a bundle product preserves the component linkage — undocumented; assumed unreliable; re-creation recommended (test case §13-7).
- **§3.10** What happens to existing bundles when the first-party app is uninstalled — undocumented.
- **§8.6 / §13** Whether the Admin API `orderCreate` can construct orders with native bundle grouping (`LineItemGroup`) — no primary doc found; community thread treats it as open.
- **§8.4** The "no bundle shipping profiles" and "free-shipping counts a bundle as one item" limits rest on merchant reviews quoting Shopify support ("working as designed"), not on help-center pages.

**Sources listed but not fully read (context budget):**

- "Sell bundles with selling plans" dev page and the "Sell fixed bundles on Google" changelog (contents inferred from titles + surrounding verified docs).
- "CartTransform operations on nested cart lines" (linked from the Functions API page; existence verified, contents not read).
- The three help-center email-template sub-pages (URLs verified; cart-theme-updates sibling page was read in full).

**Open questions for further research:**

1. Can `orderCreate`/`orderUpdate` attach `LineItemGroup` parents to injected lines (§8.6)?
2. Is there an official path to recover a **parent bundle GID from an order** (the community couldn't find one; `lineItemGroup.productId`/`variantId` are the closest documented fields)?
3. Does bundle duplication copy `bundleComponents` ownership to the same app (§3.10)?
4. Exact rollout state (as of Dec 2026) of static bundle support for selling plans beyond the `2027-01` release candidate — "rolling out" per the changelog, store-eligibility dependent.
5. The numeric maximum for `linesMerge` component counts (the error message doesn't state a number; 150 is only confirmed for expand).

---

*End of research document.*
