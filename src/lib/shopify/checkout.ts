import { getCart } from "./cart";
import { cookies } from "next/headers";
import { costWithCalculatedTax, type CartCostQuote, type QuoteMoney } from "@/lib/checkout-quote";
import { isCountryCode } from "@/lib/countries";
import { customerShippingChoices, type ShippingChoice, type ShippingSelection } from "@/lib/shipping-choices";
import { isUsState } from "@/lib/us-states";
import { calculateSalesTax, type TaxAddress } from "./tax";
import { shopifyCheckoutUrl } from "./config";
import { storefrontFetch, storefrontFetchDeferred } from "./fetch";

const CART_COOKIE = "scentoria_cart_id";
const QTY_COOKIE = "scentoria_cart_qty";
const PROMO_COOKIE = "scentoria_promo_code";

export type DeliveryDraft = {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  address1: string;
  city: string;
  zip: string;
  countryCode: string;
  provinceCode?: string;
};

export type ShippingOption = ShippingChoice;

/** The parts of a shipping address that decide sales tax. */
export type TaxAddressDraft = {
  firstName?: string;
  lastName?: string;
  address1: string;
  city: string;
  zip: string;
  countryCode: string;
  provinceCode?: string;
};

type DeliveryOptionNode = {
  handle: string;
  title: string | null;
  code: string | null;
  description: string | null;
  estimatedCost: { amount: string; currencyCode: string };
};

type CartNode = {
  id: string;
  checkoutUrl: string;
  lines: { nodes: { id: string; quantity: number; merchandise: { id: string } }[] };
  deliveryGroups?: {
    nodes: {
      id: string;
      deliveryOptions: DeliveryOptionNode[];
      selectedDeliveryOption?: DeliveryOptionNode | null;
    }[];
  };
};

const CART_FIELDS = `
  id
  checkoutUrl
  lines(first: 50) {
    nodes {
      id
      quantity
      merchandise { ... on ProductVariant { id } }
    }
  }
  deliveryGroups(first: 5) {
    nodes {
      id
      deliveryOptions {
        handle
        title
        code
        description
        estimatedCost { amount currencyCode }
      }
    }
  }
`;

async function cartId() {
  return (await cookies()).get(CART_COOKIE)?.value ?? null;
}

async function desiredQuantities() {
  const raw = (await cookies()).get(QTY_COOKIE)?.value;
  if (!raw) return {} as Record<string, number>;
  try {
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {} as Record<string, number>;
  }
}

async function loadCart(id: string) {
  const data = await storefrontFetch<{ cart: CartNode | null }>(
    `query Cart($id: ID!) { cart(id: $id) { ${CART_FIELDS} } }`,
    { id },
    { fresh: true },
  );
  return data?.cart ?? null;
}

function optionsFrom(cart: CartNode): Omit<ShippingOption, "kind">[] {
  const options: Omit<ShippingOption, "kind">[] = [];
  for (const group of cart.deliveryGroups?.nodes ?? []) {
    for (const option of group.deliveryOptions ?? []) {
      options.push({
        groupId: group.id,
        handle: option.handle,
        title: option.title?.trim() || option.code?.trim() || "",
        description: option.description?.trim() ?? "",
        amount: option.estimatedCost.amount,
        currencyCode: option.estimatedCost.currencyCode,
      });
    }
  }
  return options;
}

function shopifyPhone(phone: string, countryCode: string) {
  const compact = phone.replace(/[^\d+]/g, "");
  if (!compact) return null;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  if (countryCode === "US" && /^\d{10}$/.test(compact)) return `+1${compact}`;
  return null;
}

async function variantSellable(ids: string[]) {
  if (!ids.length) return false;
  const data = await storefrontFetch<{
    nodes: ({ availableForSale: boolean; quantityAvailable: number | null } | null)[];
  }>(
    `query VariantStock($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on ProductVariant { availableForSale quantityAvailable }
      }
    }`,
    { ids },
    { fresh: true },
  );
  return (data?.nodes ?? []).some((node) => node?.availableForSale && node.quantityAvailable !== 0);
}

async function loadRatedCart(id: string) {
  const data = await storefrontFetchDeferred<{ cart: CartNode | null }>(
    `query CartRates($id: ID!) {
      cart(id: $id) {
        id
        checkoutUrl
        ...CarrierRates @defer
      }
    }
    fragment CarrierRates on Cart {
      deliveryGroups(first: 10, withCarrierRates: true) {
        nodes {
          id
          deliveryOptions {
            handle
            title
            code
            description
            estimatedCost { amount currencyCode }
          }
        }
      }
    }`,
    { id },
  );
  return data?.cart ?? null;
}

async function pushQuantities(id: string, cart: CartNode) {
  const desired = await desiredQuantities();
  const quantities = new Map<string, number>();
  for (const line of cart.lines.nodes) {
    const merchandiseId = line.merchandise.id;
    quantities.set(merchandiseId, (quantities.get(merchandiseId) ?? 0) + Math.max(0, line.quantity));
  }

  const updates: { id: string; quantity: number }[] = [];
  const dead: string[] = [];
  const adds: { merchandiseId: string; quantity: number }[] = [];
  for (const [merchandiseId, wanted] of Object.entries(desired)) {
    const missing = wanted - (quantities.get(merchandiseId) ?? 0);
    if (missing <= 0) continue;
    const matching = cart.lines.nodes.filter((line) => line.merchandise.id === merchandiseId);
    const live = matching.find((line) => line.quantity > 0);
    if (live) {
      updates.push({ id: live.id, quantity: live.quantity + missing });
    } else {
      dead.push(...matching.map((line) => line.id));
      adds.push({ merchandiseId, quantity: missing });
    }
  }

  if (updates.length) {
    await storefrontFetch(
      `mutation CartLinesUpdate($cartId: ID!, $lines: [CartLineUpdateInput!]!) {
        cartLinesUpdate(cartId: $cartId, lines: $lines) {
          cart { id }
          userErrors { message }
        }
      }`,
      { cartId: id, lines: updates },
      { fresh: true },
    );
  }
  if (dead.length) {
    await storefrontFetch(
      `mutation CartLinesRemove($cartId: ID!, $lineIds: [ID!]!) {
        cartLinesRemove(cartId: $cartId, lineIds: $lineIds) {
          cart { id }
          userErrors { message }
        }
      }`,
      { cartId: id, lineIds: dead },
      { fresh: true },
    );
  }
  if (adds.length) {
    await storefrontFetch(
      `mutation CartLinesAdd($cartId: ID!, $lines: [CartLineInput!]!) {
        cartLinesAdd(cartId: $cartId, lines: $lines) {
          cart { id }
          userErrors { message }
        }
      }`,
      { cartId: id, lines: adds },
      { fresh: true },
    );
  }
  if (!updates.length && !dead.length && !adds.length) return cart;
  return (await loadCart(id)) ?? cart;
}

export async function saveDelivery(input: DeliveryDraft, preferred: ShippingSelection[] = []) {
  const id = await cartId();
  const countryCode = input.countryCode.toUpperCase();
  const provinceCode = input.provinceCode?.trim().toUpperCase() ?? "";
  if (!id || !isCountryCode(countryCode)) return { ok: false as const, error: "save" as const };
  if (
    !input.email.includes("@") ||
    !input.firstName.trim() ||
    !input.lastName.trim() ||
    !input.phone.trim() ||
    !input.address1.trim() ||
    !input.city.trim() ||
    !input.zip.trim()
  ) {
    return { ok: false as const, error: "address" as const };
  }
  if (countryCode === "US" && !isUsState(provinceCode)) return { ok: false as const, error: "address" as const };

  const identity = await storefrontFetch<{
    cartBuyerIdentityUpdate: { userErrors: { message: string }[] };
  }>(
    `mutation CartBuyer($cartId: ID!, $buyerIdentity: CartBuyerIdentityInput!) {
      cartBuyerIdentityUpdate(cartId: $cartId, buyerIdentity: $buyerIdentity) {
        userErrors { message }
      }
    }`,
    {
      cartId: id,
      buyerIdentity: {
        email: input.email.trim(),
        phone: shopifyPhone(input.phone, countryCode),
        countryCode,
      },
    },
    { fresh: true },
  );
  if (!identity || identity.cartBuyerIdentityUpdate.userErrors.length) {
    return { ok: false as const, error: "address" as const };
  }

  const address = {
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    phone: shopifyPhone(input.phone, countryCode),
    address1: input.address1.trim(),
    city: input.city.trim(),
    zip: input.zip.trim() || null,
    countryCode,
    ...(provinceCode ? { provinceCode } : {}),
  };
  const saved = await storefrontFetch<{
    cartDeliveryAddressesReplace: { userErrors: { message: string }[]; warnings: { message: string }[] };
  }>(
    `mutation CartAddress($cartId: ID!, $addresses: [CartSelectableAddressInput!]!) {
      cartDeliveryAddressesReplace(cartId: $cartId, addresses: $addresses) {
        userErrors { message }
        warnings { message }
      }
    }`,
    {
      cartId: id,
      addresses: [{ selected: true, oneTimeUse: true, validationStrategy: "COUNTRY_CODE_ONLY", address: { deliveryAddress: address } }],
    },
    { fresh: true },
  );
  if (!saved || saved.cartDeliveryAddressesReplace.userErrors.length) {
    return { ok: false as const, error: "address" as const };
  }

  const current = await loadCart(id);
  if (!current) return { ok: false as const, error: "save" as const };
  const synced = await pushQuantities(id, current);
  if (!synced.lines.nodes.some((line) => line.quantity > 0)) {
    const ids = [...new Set([
      ...synced.lines.nodes.map((line) => line.merchandise.id),
      ...Object.keys(await desiredQuantities()),
    ])];
    return { ok: false as const, error: (await variantSellable(ids)) ? "market" as const : "stock" as const };
  }

  await getCart(id);
  const next = await loadRatedCart(id);
  if (!next) return { ok: false as const, error: "save" as const };
  const quoted = customerShippingChoices(optionsFrom(next));
  if (!quoted.length) {
    return {
      ok: true as const,
      checkoutUrl: shopifyCheckoutUrl(next.checkoutUrl) || next.checkoutUrl,
      options: [],
      selection: [] as ShippingSelection[],
      selectionMissing: false,
      cost: null,
      tax: null,
    };
  }

  const groups = new Map<string, ShippingOption[]>();
  for (const option of quoted) {
    const list = groups.get(option.groupId) ?? [];
    list.push(option);
    groups.set(option.groupId, list);
  }
  const picks: ShippingSelection[] = [];
  let selectionMissing = false;
  for (const [groupId, list] of groups) {
    const wanted = preferred.find((item) => item.groupId === groupId);
    if (wanted) {
      const still = list.find((option) => option.handle === wanted.handle);
      if (!still) {
        selectionMissing = true;
        continue;
      }
      picks.push({ groupId, handle: still.handle });
      continue;
    }
    const cheapest = list.find((option) => option.kind === "cheapest") ?? list[0];
    picks.push({ groupId, handle: cheapest.handle });
  }
  if (selectionMissing) {
    return {
      ok: true as const,
      checkoutUrl: shopifyCheckoutUrl(next.checkoutUrl) || next.checkoutUrl,
      options: quoted,
      selection: picks,
      selectionMissing: true,
      cost: null,
      // No rate is chosen yet, so keep the address-only estimate until the shopper picks one.
      tax: await savedAddressTax(),
    };
  }

  const applied = await applyDeliveryOptions(picks);
  if (!applied.ok) return { ok: false as const, error: "shipping" as const };
  return {
    ok: true as const,
    checkoutUrl: shopifyCheckoutUrl(applied.checkoutUrl) || applied.checkoutUrl,
    options: withConfirmedAmounts(quoted, applied.confirmed),
    selection: picks,
    selectionMissing: false,
    cost: applied.cost,
    tax: applied.tax,
  };
}

export async function selectShipping(selected: ShippingSelection[]) {
  const picks = selected.filter((item) => item.groupId && item.handle);
  if (!picks.length) return { ok: false as const, error: "shipping" as const };
  await getCart();
  const applied = await applyDeliveryOptions(picks);
  if (!applied.ok) return applied;
  return {
    ok: true as const,
    checkoutUrl: shopifyCheckoutUrl(applied.checkoutUrl) || applied.checkoutUrl,
    confirmed: applied.confirmed,
    cost: applied.cost,
    tax: applied.tax,
  };
}

function withConfirmedAmounts(
  options: ShippingOption[],
  confirmed: ConfirmedRate[],
) {
  return customerShippingChoices(options.map((option) => {
    const match = confirmed.find((item) => item.groupId === option.groupId && item.handle === option.handle);
    if (!match) return option;
    return {
      ...option,
      title: match.title || option.title,
      description: match.description || option.description,
      amount: match.amount,
      currencyCode: match.currencyCode,
    };
  }));
}

type ConfirmedRate = ShippingSelection & {
  title: string;
  description: string;
  amount: string;
  currencyCode: string;
};

function cartCost(cost: CartCostQuote | null | undefined): CartCostQuote | null {
  if (!cost) return null;
  return {
    subtotalAmount: cost.subtotalAmount ?? null,
    totalAmount: cost.totalAmount ?? null,
    totalAmountEstimated: cost.totalAmountEstimated ?? null,
    totalTaxAmount: cost.totalTaxAmount ?? null,
    totalTaxAmountEstimated: cost.totalTaxAmountEstimated ?? null,
  };
}

async function applyDeliveryOptions(picks: ShippingSelection[]) {
  const id = await cartId();
  if (!id || !picks.length) return { ok: false as const, error: "shipping" as const };
  const data = await storefrontFetch<{
    cartSelectedDeliveryOptionsUpdate: {
      cart: {
        checkoutUrl: string;
        cost?: CartCostQuote | null;
        deliveryGroups?: { nodes: { id: string; selectedDeliveryOption: DeliveryOptionNode | null }[] };
      } | null;
      userErrors: { message: string }[];
    };
  }>(
    `mutation CartShipping($cartId: ID!, $selectedDeliveryOptions: [CartSelectedDeliveryOptionInput!]!) {
      cartSelectedDeliveryOptionsUpdate(cartId: $cartId, selectedDeliveryOptions: $selectedDeliveryOptions) {
        cart {
          checkoutUrl
          cost {
            subtotalAmount { amount currencyCode }
            totalAmount { amount currencyCode }
            totalAmountEstimated
            totalTaxAmount { amount currencyCode }
            totalTaxAmountEstimated
          }
          deliveryGroups(first: 10) {
            nodes {
              id
              selectedDeliveryOption {
                handle
                title
                code
                description
                estimatedCost { amount currencyCode }
              }
            }
          }
        }
        userErrors { message }
      }
    }`,
    {
      cartId: id,
      selectedDeliveryOptions: picks.map((pick) => ({ deliveryGroupId: pick.groupId, deliveryOptionHandle: pick.handle })),
    },
    { fresh: true },
  );
  const payload = data?.cartSelectedDeliveryOptionsUpdate;
  if (!payload?.cart || payload.userErrors.length) return { ok: false as const, error: "unavailable" as const };
  const confirmed: ConfirmedRate[] = [];
  for (const pick of picks) {
    const group = payload.cart.deliveryGroups?.nodes.find((item) => item.id === pick.groupId);
    const selected = group?.selectedDeliveryOption;
    if (!selected || selected.handle !== pick.handle || selected.estimatedCost?.amount == null) {
      return { ok: false as const, error: "unavailable" as const };
    }
    confirmed.push({
      groupId: pick.groupId,
      handle: selected.handle,
      title: selected.title?.trim() || selected.code?.trim() || "",
      description: selected.description?.trim() ?? "",
      amount: selected.estimatedCost.amount,
      currencyCode: selected.estimatedCost.currencyCode,
    });
  }
  const quoted = await costWithSalesTax(cartCost(payload.cart.cost), confirmed);
  return {
    ok: true as const,
    checkoutUrl: shopifyCheckoutUrl(payload.cart.checkoutUrl) || payload.cart.checkoutUrl,
    confirmed,
    cost: quoted.cost,
    tax: quoted.tax,
  };
}

/** Tax for the saved address, the chosen shipping rates, and the cart's discount. `tax` is null when Shopify can't say. */
async function costWithSalesTax(
  cost: CartCostQuote | null,
  confirmed: ConfirmedRate[],
): Promise<{ cost: CartCostQuote | null; tax: QuoteMoney | null }> {
  if (!confirmed.length) return { cost, tax: null };
  const currency = confirmed[0]?.currencyCode;
  if (!currency || confirmed.some((item) => item.currencyCode !== currency)) return { cost, tax: null };
  const shippingCents = confirmed.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
  if (!Number.isFinite(shippingCents)) return { cost, tax: null };
  const context = await taxContext();
  if (!context) return { cost, tax: null };
  const tax = await calculateSalesTax({
    lines: context.lines,
    address: context.address,
    discountCodes: context.discountCodes,
    shipping: {
      title: confirmed.map((item) => item.title).filter(Boolean).join(", ") || "Shipping",
      amount: (shippingCents / 100).toFixed(2),
      currencyCode: currency,
    },
  });
  if (!tax) return { cost, tax: null };
  return { cost: (cost && costWithCalculatedTax(cost, tax, (shippingCents / 100).toFixed(2))) ?? cost, tax };
}

/**
 * Estimates tax for an address the customer is still typing, before it is saved to the cart
 * and before a shipping rate is chosen. Shopify Checkout still sets the amount charged.
 */
export async function estimateTax(input: TaxAddressDraft) {
  const countryCode = String(input.countryCode ?? "").trim().toUpperCase();
  const provinceCode = String(input.provinceCode ?? "").trim().toUpperCase();
  const address1 = String(input.address1 ?? "").trim();
  const city = String(input.city ?? "").trim();
  const zip = String(input.zip ?? "").trim();
  if (!isCountryCode(countryCode) || !address1 || !city || !zip) return { ok: false as const, error: "address" as const };
  if (countryCode === "US" && !isUsState(provinceCode)) return { ok: false as const, error: "address" as const };
  const context = await taxContext({
    firstName: String(input.firstName ?? "").trim(),
    lastName: String(input.lastName ?? "").trim(),
    address1,
    city,
    zip,
    countryCode,
    provinceCode: provinceCode || null,
  });
  if (!context) return { ok: false as const, error: "unavailable" as const };
  const tax = await calculateSalesTax({ lines: context.lines, address: context.address, discountCodes: context.discountCodes });
  if (!tax) return { ok: false as const, error: "unavailable" as const };
  return { ok: true as const, tax };
}

/** Tax for the address saved on the cart, before a shipping rate is chosen. */
async function savedAddressTax() {
  const context = await taxContext();
  if (!context) return null;
  return calculateSalesTax({ lines: context.lines, address: context.address, discountCodes: context.discountCodes });
}

/** Codes Shopify accepted on the cart, or the code the shopper entered (Checkout receives it via `?discount=`). */
async function cartDiscountCodes(codes: { code: string; applicable: boolean }[] | undefined) {
  const applicable = (codes ?? []).filter((item) => item.applicable).map((item) => item.code);
  if (applicable.length) return applicable;
  const promo = ((await cookies()).get(PROMO_COOKIE)?.value || "").trim();
  return promo ? [promo] : [];
}

async function taxContext(override?: TaxAddress) {
  const id = await cartId();
  if (!id) return null;
  const data = await storefrontFetch<{
    cart: {
      lines: { nodes: { quantity: number; merchandise: { id?: string } }[] };
      discountCodes?: { code: string; applicable: boolean }[];
      delivery?: {
        addresses: {
          selected?: boolean;
          address?: {
            firstName?: string | null;
            lastName?: string | null;
            address1?: string | null;
            address2?: string | null;
            city?: string | null;
            zip?: string | null;
            provinceCode?: string | null;
            countryCode?: string | null;
          } | null;
        }[];
      };
    } | null;
  }>(
    `query CartTax($id: ID!) {
      cart(id: $id) {
        lines(first: 50) { nodes { quantity merchandise { ... on ProductVariant { id } } } }
        discountCodes { code applicable }
        delivery {
          addresses {
            selected
            address {
              ... on CartDeliveryAddress {
                firstName lastName address1 address2 city zip provinceCode countryCode
              }
            }
          }
        }
      }
    }`,
    { id },
    { fresh: true },
  );
  const cart = data?.cart;
  if (!cart) return null;
  const lines = cart.lines.nodes
    .filter((line) => line.merchandise.id && line.quantity > 0)
    .map((line) => ({ variantId: line.merchandise.id as string, quantity: line.quantity }));
  if (!lines.length) return null;
  const discountCodes = await cartDiscountCodes(cart.discountCodes);
  if (override) return { lines, discountCodes, address: override };
  const selected = cart.delivery?.addresses?.find((item) => item.selected) ?? cart.delivery?.addresses?.[0];
  const address = selected?.address;
  if (!address?.address1 || !address.city || !address.countryCode) return null;
  return {
    lines,
    discountCodes,
    address: {
      firstName: address.firstName ?? "",
      lastName: address.lastName ?? "",
      address1: address.address1,
      address2: address.address2,
      city: address.city,
      zip: address.zip ?? "",
      countryCode: address.countryCode,
      provinceCode: address.provinceCode,
    },
  };
}
