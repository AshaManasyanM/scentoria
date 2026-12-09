import { giftBoxSizeGroups } from "@/lib/gift-box";
import { browserCookieOptions } from "@/lib/security";
import { cookies } from "next/headers";
import type { Cart, CartLine, Money } from "../types";
import { giftBoxHandle, hasStorefrontToken, shopifyCheckoutUrl } from "./config";
import { storefrontFetch } from "./fetch";
import {
  CART_CREATE,
  CART_DISCOUNT_CODES_UPDATE,
  CART_LINES_ADD,
  CART_LINES_REMOVE,
  CART_LINES_UPDATE,
  CART_QUERY,
} from "./queries";
import { getCatalog } from "./catalog";
import { brandFromVendor } from "./map";
import {
  isWelcomeDiscount, welcomeBrowserCookieOptions, welcomeBrowserHash, welcomeBrowserTokenForCart,
  WELCOME_BROWSER_ATTRIBUTE, WELCOME_BROWSER_COOKIE,
} from "./welcome-offer";

const CART_COOKIE = "scentoria_cart_id";
const LOCAL_COOKIE = "scentoria_local_cart";
const QTY_COOKIE = "scentoria_cart_qty";
const PROMO_COOKIE = "scentoria_promo_code";

export const BOTTLE_COLOR_ATTR = "Bottle color";
export const RANDOM_BOTTLE_COLOR = "random";
export const WELCOME_DISCOUNT_PERCENT = Math.min(
  100,
  Math.max(0, Number(process.env.NEXT_PUBLIC_SUBSCRIBE_DISCOUNT_PERCENT || "10") || 10),
);

type LocalLine = {
  merchandiseId: string;
  quantity: number;
  bottleColor?: string;
};

function lineAttributes(bottleColor?: string) {
  const value = bottleColor?.trim();
  if (!value) return [];
  return [{ key: BOTTLE_COLOR_ATTR, value }];
}

function attributeColor(attributes?: { key: string; value: string }[] | null) {
  return attributes?.find((item) => item.key === BOTTLE_COLOR_ATTR)?.value?.trim() || undefined;
}

async function readLocal(): Promise<LocalLine[]> {
  const jar = await cookies();
  const raw = jar.get(LOCAL_COOKIE)?.value;
  if (!raw) return [];
  try {
    return JSON.parse(raw) as LocalLine[];
  } catch {
    return [];
  }
}

async function writeLocal(lines: LocalLine[]) {
  const jar = await cookies();
  jar.set(LOCAL_COOKIE, JSON.stringify(lines), browserCookieOptions(false));
}

async function readDesired(): Promise<Record<string, number>> {
  const raw = (await cookies()).get(QTY_COOKIE)?.value;
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

async function writeDesired(quantities: Record<string, number>) {
  const jar = await cookies();
  jar.set(QTY_COOKIE, JSON.stringify(quantities), browserCookieOptions(true));
}

async function readPromoCode() {
  return ((await cookies()).get(PROMO_COOKIE)?.value || "").trim();
}

async function writePromoCode(code: string) {
  const jar = await cookies();
  if (!code) {
    jar.delete(PROMO_COOKIE);
    return;
  }
  jar.set(PROMO_COOKIE, code, browserCookieOptions(true));
}

function moneyOf(amount: number, currencyCode: string): Money {
  return { amount: String(Math.round(amount * 100) / 100), currencyCode };
}

function sumDiscount(allocations?: { discountedAmount: Money }[] | null) {
  if (!allocations?.length) return null;
  const currency = allocations[0]?.discountedAmount.currencyCode || "USD";
  const total = allocations.reduce((sum, item) => sum + Number(item.discountedAmount.amount || 0), 0);
  if (!(total > 0)) return null;
  return moneyOf(total, currency);
}

function withLocalPromo(cart: Cart, code: string): Cart {
  const normalized = code.trim();
  if (!normalized || !cart.lines.length) {
    return {
      ...cart,
      discountCodes: normalized ? [{ code: normalized, applicable: false }] : [],
      discountAmount: null,
      subtotal: null,
      total: null,
    };
  }
  const currency = cart.lines[0]?.price.currencyCode || "USD";
  const subtotal = cart.lines.reduce((sum, line) => sum + Number(line.price.amount) * line.quantity, 0);
  const welcome = isWelcomeDiscount(normalized);
  if (!welcome || !(WELCOME_DISCOUNT_PERCENT > 0)) {
    return {
      ...cart,
      discountCodes: [{ code: normalized, applicable: false }],
      discountAmount: null,
      subtotal: moneyOf(subtotal, currency),
      total: moneyOf(subtotal, currency),
    };
  }
  const discountAmount = (subtotal * WELCOME_DISCOUNT_PERCENT) / 100;
  return {
    ...cart,
    discountCodes: [{ code: normalized, applicable: true }],
    discountAmount: moneyOf(discountAmount, currency),
    subtotal: moneyOf(subtotal, currency),
    total: moneyOf(Math.max(0, subtotal - discountAmount), currency),
  };
}

async function localCart(): Promise<Cart> {
  const { products } = await getCatalog();
  const stored = await readLocal();
  const lines: CartLine[] = [];
  for (const item of stored) {
    const product = products.find((p) => p.variants.some((v) => v.id === item.merchandiseId));
    const variant = product?.variants.find((v) => v.id === item.merchandiseId);
    if (!product || !variant) continue;
    lines.push({
      id: item.bottleColor ? `${item.merchandiseId}::${item.bottleColor}` : item.merchandiseId,
      merchandiseId: item.merchandiseId,
      handle: product.handle,
      title: product.title,
      brand: product.brand,
      variantTitle: variant.title,
      bottleColor: item.bottleColor,
      image: variant.image?.url || product.images[0]?.url,
      quantity: item.quantity,
      price: variant.price,
      compareAtPrice: variant.compareAtPrice,
    });
  }
  const promo = await readPromoCode();
  return withLocalPromo({ id: "local", checkoutUrl: null, lines }, promo);
}

type CartMutationResult<T = { id: string; checkoutUrl?: string | null }> = {
  cart: T | null;
  userErrors: { message: string }[];
};

type ShopifyCart = {
  id: string;
  checkoutUrl: string;
  attributes: { key: string; value: string }[];
  discountCodes?: { code: string; applicable: boolean }[];
  cost?: {
    subtotalAmount?: Money | null;
    totalAmount?: Money | null;
  } | null;
  discountAllocations?: { discountedAmount: Money }[] | null;
  lines: {
    nodes: {
      id: string;
      quantity: number;
      attributes?: { key: string; value: string }[] | null;
      merchandise: {
        id: string;
        title: string;
        selectedOptions: { name: string; value: string }[];
        price: Money;
        compareAtPrice?: Money | null;
        product: { title: string; handle: string; vendor: string; featuredImage?: { url: string } | null };
      };
    }[];
  };
};

async function loadShopifyCart(id: string) {
  const data = await storefrontFetch<{ cart: ShopifyCart | null }>(CART_QUERY, { id }, { fresh: true });
  return data?.cart ?? null;
}

const GIFT_PACKING_KEY = "Packing instructions";

async function giftBoxVariant(fresh = true) {
  const data = await storefrontFetch<{
    product: {
      title: string;
      featuredImage: { url: string } | null;
      variants: { nodes: { id: string; title: string; availableForSale: boolean; price: Money }[] };
    } | null;
  }>(
    `query GiftBox($handle: String!) {
      product(handle: $handle) {
        title
        featuredImage { url }
        variants(first: 30) {
          nodes { id title availableForSale price { amount currencyCode } }
        }
      }
    }`,
    { handle: giftBoxHandle },
    { fresh },
  );
  const product = data?.product;
  const variant = product?.variants.nodes.find((item) =>
    item.availableForSale && Number(item.price.amount) === 0,
  );
  return variant && product ? { ...variant, product } : undefined;
}

async function syncGiftBox(cartId: string, cart: ShopifyCart, desired: Record<string, number>) {
  // Re-read Shopify's actual lines after each mutation to repair merged quantities
  // and overlapping cart edits using the latest eligible bottle count.
  let removedPaidGift = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const gifts = cart.lines.nodes.filter((line) => line.merchandise.product.handle === giftBoxHandle);
    for (const gift of gifts) delete desired[gift.merchandise.id];
    const groups = giftBoxSizeGroups(
      cart.lines.nodes.filter((line) => line.merchandise.product.handle !== giftBoxHandle).map((line) => ({
        size: line.merchandise.selectedOptions.find(({ name }) => name.trim().toLowerCase() === "size")?.value ?? "",
        variantTitle: line.merchandise.title,
        quantity: line.quantity,
      })),
    );
    const quantity = groups.reduce((total, group) => total + group.boxes, 0);
    const packing = {
      key: GIFT_PACKING_KEY,
      value: groups.map(({ sizeMl, boxes, bottlesPerBox }) =>
        `${sizeMl} ml: ${boxes} ${boxes === 1 ? "box" : "boxes"}, ${bottlesPerBox} bottles per box.`,
      ).join(" "),
    };
    const gift = quantity > 0 ? gifts.find((line) => Number(line.merchandise.price.amount) === 0) : undefined;
    removedPaidGift ||= gifts.some((line) => Number(line.merchandise.price.amount) !== 0);
    const removeIds = gifts.filter((line) => line !== gift).map((line) => line.id);

    if (removeIds.length) {
      const result = await storefrontFetch<{ cartLinesRemove: CartMutationResult }>(
        CART_LINES_REMOVE, { cartId, lineIds: removeIds }, { fresh: true },
      );
      if (!result?.cartLinesRemove.cart || result.cartLinesRemove.userErrors.length) break;
    } else if (gift) {
      if (gift.quantity === quantity && gift.attributes?.some(({ key, value }) =>
        key === packing.key && value === packing.value,
      )) return cart;

      const result = await storefrontFetch<{ cartLinesUpdate: CartMutationResult }>(
        CART_LINES_UPDATE,
        { cartId, lines: [{ id: gift.id, quantity, attributes: [packing] }] },
        { fresh: true },
      );
      if (!result?.cartLinesUpdate.cart || result.cartLinesUpdate.userErrors.length) break;
    } else if (quantity > 0 && !removedPaidGift) {
      const variant = await giftBoxVariant();
      if (!variant) return cart;
      const result = await storefrontFetch<{ cartLinesAdd: CartMutationResult }>(
        CART_LINES_ADD,
        { cartId, lines: [{ merchandiseId: variant.id, quantity, attributes: [packing] }] },
        { fresh: true },
      );
      if (!result?.cartLinesAdd.cart || result.cartLinesAdd.userErrors.length) break;
    } else {
      return cart;
    }

    const updated = await loadShopifyCart(cartId);
    if (!updated) break;
    cart = updated;
  }

  console.error("[shopify-cart] Could not reconcile the gift box");
  return cart;
}

export async function getCart(cartIdOverride?: string, initialCart?: ShopifyCart): Promise<Cart> {
  if (!hasStorefrontToken()) return localCart();

  const jar = await cookies();
  const id = cartIdOverride || jar.get(CART_COOKIE)?.value;
  if (!id) return { id: null, checkoutUrl: null, lines: [] };

  let cart = initialCart ?? await loadShopifyCart(id);
  if (!cart) {
    // Drop stale cart ids so the next add can create a fresh cart.
    if (!cartIdOverride && jar.get(CART_COOKIE)?.value === id) {
      jar.delete(CART_COOKIE);
    }
    return { id: null, checkoutUrl: null, lines: [] };
  }

  const desired = await readDesired();
  const desiredSize = Object.keys(desired).length;
  cart = await syncGiftBox(id, cart, desired);
  if (Object.keys(desired).length !== desiredSize) await writeDesired(desired);

  const browserToken = jar.get(WELCOME_BROWSER_COOKIE)?.value;
  const token = browserToken && welcomeBrowserHash(browserToken) ? browserToken : welcomeBrowserTokenForCart(id);
  const hash = welcomeBrowserHash(token);
  const attribute = cart.attributes.find((item) => item.key === WELCOME_BROWSER_ATTRIBUTE);
  let checkoutUrl = cart.checkoutUrl;
  if (hash && attribute?.value !== hash) {
    const attributes = cart.attributes.filter((item) => item.key !== WELCOME_BROWSER_ATTRIBUTE);
    attributes.push({ key: WELCOME_BROWSER_ATTRIBUTE, value: hash });
    const updated = await storefrontFetch<{ cartAttributesUpdate: CartMutationResult }>(
      `mutation WelcomeBrowser($cartId: ID!, $attributes: [AttributeInput!]!) {
        cartAttributesUpdate(cartId: $cartId, attributes: $attributes) {
          cart { id checkoutUrl }
          userErrors { message }
        }
      }`,
      { cartId: id, attributes },
      { fresh: true },
    );
    const payload = updated?.cartAttributesUpdate;
    if (payload?.cart && !payload.userErrors.length) {
      checkoutUrl = payload.cart.checkoutUrl || checkoutUrl;
    }
  }

  if (token !== browserToken) jar.set(WELCOME_BROWSER_COOKIE, token, welcomeBrowserCookieOptions);

  const mapped: Cart = {
    id: cart.id,
    checkoutUrl: shopifyCheckoutUrl(checkoutUrl),
    discountCodes: cart.discountCodes ?? [],
    subtotal: cart.cost?.subtotalAmount ?? null,
    total: cart.cost?.totalAmount ?? null,
    discountAmount: sumDiscount(cart.discountAllocations),
    lines: cart.lines.nodes.flatMap((line) => {
      const quantity = line.quantity > 0 ? line.quantity : desired[line.merchandise.id] ?? 0;
      if (quantity <= 0) return [];
      return [{
        id: line.id,
        merchandiseId: line.merchandise.id,
        handle: line.merchandise.product.handle,
        title: line.merchandise.product.title,
        brand: brandFromVendor(line.merchandise.product.vendor),
        variantTitle: line.merchandise.title,
        sizeOption: line.merchandise.selectedOptions.find(({ name }) => name.trim().toLowerCase() === "size")?.value,
        bottleColor: attributeColor(line.attributes),
        isGiftBox: line.merchandise.product.handle === giftBoxHandle,
        image: line.merchandise.product.featuredImage?.url,
        quantity,
        price: line.merchandise.price,
        compareAtPrice: line.merchandise.compareAtPrice?.amount ? line.merchandise.compareAtPrice : null,
      }];
    }),
  };
  if (mapped.lines.length && !mapped.lines.some((line) => line.isGiftBox)) {
    const gift = await giftBoxVariant(false);
    if (gift) {
      mapped.giftBoxPreview = {
        id: "gift-box-preview",
        merchandiseId: gift.id,
        title: gift.product.title,
        handle: giftBoxHandle,
        brand: "",
        variantTitle: gift.title,
        image: gift.product.featuredImage?.url,
        price: gift.price,
        quantity: 0,
        isGiftBox: true,
      };
    }
  }
  const promo = await readPromoCode();
  if (mapped.discountAmount || mapped.discountCodes?.some((item) => item.applicable)) return mapped;
  return withLocalPromo(mapped, promo || mapped.discountCodes?.[0]?.code || "");
}

export async function addLine(merchandiseId: string, quantity: number, bottleColor?: string): Promise<Cart> {
  const color = bottleColor?.trim() || undefined;
  if (!hasStorefrontToken()) {
    const stored = await readLocal();
    const existing = stored.find(
      (l) => l.merchandiseId === merchandiseId && (l.bottleColor || undefined) === color,
    );
    if (existing) existing.quantity += quantity;
    else stored.push({ merchandiseId, quantity, bottleColor: color });
    await writeLocal(stored);
    return localCart();
  }

  const desired = await readDesired();
  desired[merchandiseId] = (desired[merchandiseId] ?? 0) + quantity;
  await writeDesired(desired);

  const jar = await cookies();
  const attributes = lineAttributes(color);
  const lines = [{ merchandiseId, quantity, ...(attributes.length ? { attributes } : {}) }];

  async function createCart() {
    const created = await storefrontFetch<{ cartCreate: CartMutationResult<ShopifyCart> }>(
      CART_CREATE, { lines }, { fresh: true },
    );
    const payload = created?.cartCreate;
    if (!payload?.cart || payload.userErrors.length) return null;
    jar.set(CART_COOKIE, payload.cart.id, browserCookieOptions(true));
    return payload.cart;
  }

  const cartId = jar.get(CART_COOKIE)?.value;
  if (cartId) {
    const added = await storefrontFetch<{ cartLinesAdd: CartMutationResult<ShopifyCart> }>(
      CART_LINES_ADD,
      { cartId, lines },
      { fresh: true },
    );
    const payload = added?.cartLinesAdd;
    if (payload?.cart && !payload.userErrors.length) {
      return getCart(payload.cart.id, payload.cart);
    }

    // Stale or invalid cart id — recreate.
    jar.delete(CART_COOKIE);
  }

  const created = await createCart();
  return created ? getCart(created.id, created) : { id: null, checkoutUrl: null, lines: [] };
}

export async function setLineQuantity(lineId: string, quantity: number): Promise<Cart> {
  if (!hasStorefrontToken()) {
    const stored = await readLocal();
    const next =
      quantity <= 0
        ? stored.filter((l) => {
            const id = l.bottleColor ? `${l.merchandiseId}::${l.bottleColor}` : l.merchandiseId;
            return id !== lineId;
          })
        : stored.map((l) => {
            const id = l.bottleColor ? `${l.merchandiseId}::${l.bottleColor}` : l.merchandiseId;
            return id === lineId ? { ...l, quantity } : l;
          });
    await writeLocal(next);
    return localCart();
  }
  const current = await getCart();
  const line = current.lines.find((item) => item.id === lineId);
  if (!line || line.isGiftBox) return current;
  const desired = await readDesired();
  const otherUnits = current.lines.reduce((total, item) =>
    item.merchandiseId === line.merchandiseId && item.id !== lineId ? total + item.quantity : total,
  0);
  const wanted = otherUnits + Math.max(0, quantity);
  if (wanted > 0) desired[line.merchandiseId] = wanted;
  else delete desired[line.merchandiseId];
  await writeDesired(desired);
  const cartId = current.id;
  if (!cartId) return current;
  if (quantity <= 0) {
    await storefrontFetch(CART_LINES_REMOVE, { cartId, lineIds: [lineId] }, { fresh: true });
  } else {
    await storefrontFetch(CART_LINES_UPDATE, {
      cartId,
      lines: [{ id: lineId, quantity }],
    }, { fresh: true });
  }
  return getCart();
}

export async function applyDiscountCode(code: string): Promise<{ cart: Cart; ok: boolean; message?: string }> {
  const normalized = code.trim();
  await writePromoCode(normalized);

  if (!hasStorefrontToken()) {
    const cart = await localCart();
    const applicable = Boolean(cart.discountCodes?.some((item) => item.applicable));
    return {
      cart,
      ok: applicable || !normalized,
      message: applicable || !normalized ? undefined : "invalid",
    };
  }

  const jar = await cookies();
  const cartId = jar.get(CART_COOKIE)?.value;
  if (!cartId) {
    const cart = await getCart();
    return { cart, ok: false, message: "empty" };
  }

  const codes = normalized ? [normalized] : [];
  const data = await storefrontFetch<{
    cartDiscountCodesUpdate: {
      cart: {
        id: string;
        checkoutUrl: string;
        discountCodes?: { code: string; applicable: boolean }[];
        cost?: { subtotalAmount?: Money | null; totalAmount?: Money | null } | null;
        discountAllocations?: { discountedAmount: Money }[] | null;
      } | null;
      userErrors: { message: string }[];
    };
  }>(CART_DISCOUNT_CODES_UPDATE, { cartId, discountCodes: codes }, { fresh: true });

  const errors = data?.cartDiscountCodesUpdate.userErrors ?? [];
  const updated = data?.cartDiscountCodesUpdate.cart;
  const cart = await getCart();
  if (errors.length) return { cart, ok: false, message: errors[0]?.message || "invalid" };

  const applicable = Boolean(
    updated?.discountCodes?.some((item) => item.code.toLowerCase() === normalized.toLowerCase() && item.applicable) ||
      cart.discountCodes?.some((item) => item.code.toLowerCase() === normalized.toLowerCase() && item.applicable) ||
      (cart.discountAmount && Number(cart.discountAmount.amount) > 0),
  );

  if (normalized && !applicable) {
    // Fallback preview for the known welcome code if Shopify rejects until checkout.
    const preview = withLocalPromo(cart, normalized);
    if (preview.discountCodes?.some((item) => item.applicable)) {
      return { cart: preview, ok: true };
    }
    return { cart, ok: false, message: "invalid" };
  }

  return { cart, ok: true };
}
