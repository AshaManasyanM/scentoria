# Shopify Admin — add a new perfume

Admin: https://gfc5xh-m1.myshopify.com/admin

1. **Products → Add product**
2. Title, photos, description
3. Variants for each size (5 ml / 10 ml decant, 50 ml, 100 ml) with price and stock
4. Fill **Category metafields** (Season / Occasion / Target gender) — preferred for filters — or Tags (see below)
5. **Save** and **Publish**

### Category metafields → site filters (preferred)

On the product, under **Category metafields** (e.g. Perfumes & Colognes), set:

- **Season** — `Spring`, `Summer`, `Fall`/`Autumn`, `Winter` (pick one or both for Spring/Summer or Fall/Winter filters)
- **Occasion** — `Daily`, `Office`, `date night`, etc.
- **Target gender** — `Unisex`, `Female`, `Male`

These are read from Shopify `shopify.season` / `shopify.occasion` / `shopify.target-gender` and drive the Products sidebar filters. **Tags are no longer required** for those three.

Storefront access: Settings → Custom data → Products → each of those definitions → enable **Storefront API access** (standard category metafields usually already allow it).

### Dynamic filter checkboxes + optional tags

Sidebar checkbox **options** still come from **`filter` metaobjects**. Matching uses category metafields first; **tags still work** as a fallback (or for notes / sale / new / bestseller).

**1. Add a filter option (sidebar checkbox)**  
Content → Metaobjects → type **`filter`** → Add entry:

- `group` — `occasion`, `season`, or `gender`
- `value` — short id, e.g. `date-night`, `spring-summer`, `office`
- `display_name` — label shown in the sidebar, e.g. `Date Night`, `Spring/Summer`
- optional `order`, `show` / `visible` / `enabled`

**2. On the product**, set the matching **Category metafield** (or the same name as a Tag).

| Filter group | Category metafield | Optional tag fallback |
| --- | --- | --- |
| Occasion | Occasion → Daily / Office / date night | `Daily`, `Office`, `Date Night` |
| Season | Season → Spring + Summer, etc. | `Spring/Summer`, `Fall/Winter` |
| Gender | Target gender → Unisex / Female / Male | `Men`, `Women`, `Unisex` |
| Notes / badges | — | `floral`, `woody`, `sale`, `new`, `bestseller` |

Case, spaces, `-`, `_`, and `/` are normalized (`date-night` = `Date Night`, `Spring`+`Summer` = Spring/Summer filter).

The Scentoria Prive site reads the Storefront API. Until `SHOPIFY_STOREFRONT_ACCESS_TOKEN` is set in `.env.local`, the site shows a sample catalog.

## Storefront token

1. Shopify Admin → Settings → Apps and sales channels → Develop apps
2. Create an app → Storefront API → `unauthenticated_read_product_listings`, `unauthenticated_read_product_inventory`, `unauthenticated_write_checkouts` (cart)
3. Install, copy the Storefront token
4. Create `.env.local`:

```
SHOPIFY_STORE_DOMAIN=gfc5xh-m1.myshopify.com
SHOPIFY_STOREFRONT_ACCESS_TOKEN=your_token
```

Restart `npm run dev`.

## Shopify login (Customer Account API)

1. Shopify Admin → Sales channels → **Headless** (or Hydrogen) → Customer Account API
2. Copy the client ID (and secret if confidential)
3. Add callback URL: `https://YOUR_DOMAIN/api/auth/shopify/callback` (local: `http://localhost:3000/api/auth/shopify/callback`)
4. In `.env.local` / production env:

```
NEXT_PUBLIC_SITE_URL=https://scentoriaprive.com
SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID=your_client_id
SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_SECRET=your_secret
NEXT_PUBLIC_SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID=your_client_id
```

`NEXT_PUBLIC_SITE_URL` (or `SITE_URL`) sets the OAuth `redirect_uri` when Next runs behind a reverse proxy that would otherwise report `localhost`. Locally you can omit it and the app uses `http://localhost:3000`.

Restart `npm run dev`. The login page shows **Continue with Shopify**.

## Auto-sync brands (Collections + metaobjects)

When a product is created or updated with a **Vendor** (brand), the site webhook ensures:

1. A Shopify **Collection** with that brand name/handle exists (powers `/brands` logos when an image is set)
2. A **`brand` metaobject** with field `name` exists (optional `logo`, `description`)

### One-time Admin setup

1. **Metaobject definition** → Create type `brand` with fields:
   - `name` — single line text (required)
   - `logo` — file or URL (optional)
   - `description` — multi-line text (optional)
2. **Custom app** (Develop apps) client credentials scopes:
   - `read_products`, `write_products`
   - `read_publications`, `write_publications` (publish brand collections to **Online Store** + **Scentoria Headless**)
   - `read_metaobjects`, `write_metaobjects`, `read_metaobject_definitions`
3. Env (production / `.env.local`):

```
SHOPIFY_CLIENT_ID=your_client_id
SHOPIFY_CLIENT_SECRET=your_client_secret
SHOPIFY_WEBHOOK_SECRET=your_webhook_secret
```

`SHOPIFY_WEBHOOK_SECRET` can match the app client secret if you use that for HMAC.

4. **Webhooks** → Subscribe:
   - `products/create` → `https://YOUR_DOMAIN/api/webhooks/shopify`
   - `products/update` → `https://YOUR_DOMAIN/api/webhooks/shopify`

Set product **Vendor** to the brand name (not “My Store”). Logos stay manual: add a collection image or a `logo` on the brand metaobject.

Brand collections are published to **Online Store** + **Scentoria Headless** only (not Shop / POS).

### One-time sync of existing vendors

After deploy, run once on the production server (idempotent, safe to re-run):

```bash
BRAND_SYNC_CONFIRM=YES npm run sync:brands
```

If `BRAND_SYNC_SECRET` is set in env:

```bash
BRAND_SYNC_CONFIRM=YES BRAND_SYNC_TOKEN="$BRAND_SYNC_SECRET" npm run sync:brands
```

This paginates all Admin products, groups by Vendor, ensures Collection + `brand` metaobject, links products, and publishes both sales channels. It does **not** change prices, inventory, or vendor names.

## Unisex gender filters

**Unisex** products stay under the Unisex filter only. The webhook does **not** auto-add `Men` / `Women` tags. Add those yourself on a product when you want it to also appear under Men or Women.

If older Unisex products still have leftover `Men` / `Women` tags from the previous auto-tagger, remove those tags in Shopify Admin when you want Unisex-only.

## Welcome Offer redemption

- Give the Shopify Admin API app access to orders (`read_orders`) and the protected customer data needed to look up orders by email. Request `read_all_orders` alongside `read_orders` so redemption checks include orders older than Shopify's default 60-day window.
- Send the `orders/create` and `orders/updated` webhooks to `https://YOUR_DOMAIN/api/webhooks/shopify` using the existing webhook signing secret. Include the full payload, or include `confirmed`, `test`, `discount_codes`, and `note_attributes` if limiting fields.
- The storefront associates new checkouts with a browser cookie via a Shopify cart attribute. Guest orders placed before this tracking was in place can only be recognized through signed-in order history.

## Complimentary Gift Box

Publish a physical **Gift Box** product to the storefront sales channel and the markets in which the gift is offered. Upload the box photo as the product's featured image and make a variant available at zero price in each market. Use the handle `gift-box`, or set `SHOPIFY_GIFT_BOX_HANDLE` to the existing product's handle.

The storefront counts 5, 10, and 15 ml decants separately and packs each size into the fewest boxes with two or three bottles per box. A size with only one bottle receives no box. Fragrances and bottle colors can vary. Shopify receives one Gift Box line with the total box quantity and packing instructions that list the decant count and size for each box. The product is hidden from the Scentoria perfume catalog and search.

## Contact and welcome emails

Set `BREVO_API_KEY` and `BREVO_FROM_EMAIL` in the server environment. Use a Brevo API key and a sender verified in Brevo. The app sends over HTTPS using the [Brevo Transactional Email API](https://developers.brevo.com/docs/send-a-transactional-email), so mailbox SMTP Authentication can stay off.

Contact messages and subscriber notifications go to `support@scentoriaprive.com` by default. Set `CONTACT_TO_EMAIL` to route them to another inbox. Welcome discount emails go directly to the subscriber. After deploying, submit the live contact form and check that the message arrives in the support inbox with the visitor's email as Reply-To.
