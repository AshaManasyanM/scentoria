import { clientKey, consumeLimit, readJson, tooManyRequests } from "@/lib/rate-limit";
import { addLine, applyDiscountCode, getCart, setLineQuantity } from "@/lib/shopify/cart";
import type { ShippingSelection } from "@/lib/shipping-choices";
import { estimateTax, saveDelivery, selectShipping, type DeliveryDraft, type TaxAddressDraft } from "@/lib/shopify/checkout";
import { NextResponse } from "next/server";

export async function GET() {
  const cart = await getCart();
  return NextResponse.json(cart);
}

export async function POST(request: Request) {
  const body = await readJson<{
    action?: string;
    merchandiseId?: string;
    lineId?: string;
    quantity?: number;
    bottleColor?: string;
    code?: string;
    delivery?: DeliveryDraft;
    groupId?: string;
    handle?: string;
    selected?: ShippingSelection[];
    address?: TaxAddressDraft;
  }>(request, 16_000);
  if (!body) return NextResponse.json({ error: "Invalid cart payload" }, { status: 400 });
  // Tax estimates follow the address as it is typed, so they get their own budget.
  if (body.action === "tax") {
    if (!(await consumeLimit(clientKey(request, "cart-tax"), 60, 60_000))) return tooManyRequests();
    if (!body.address || typeof body.address !== "object") {
      return NextResponse.json({ ok: false, error: "address" }, { status: 400 });
    }
    return NextResponse.json(await estimateTax(body.address));
  }
  if (!(await consumeLimit(clientKey(request, "cart-post"), 40, 60_000))) return tooManyRequests();
  const selected = (Array.isArray(body.selected) ? body.selected : [])
    .filter((item) => item?.groupId && item?.handle)
    .map((item) => ({ groupId: item.groupId, handle: item.handle }));
  if (body.action === "delivery" && body.delivery) {
    return NextResponse.json(await saveDelivery(body.delivery, selected));
  }
  if (body.action === "shipping" && selected.length) {
    return NextResponse.json(await selectShipping(selected));
  }
  if (body.action === "shipping" && body.groupId && body.handle) {
    return NextResponse.json(await selectShipping([{ groupId: body.groupId, handle: body.handle }]));
  }
  if (body.action === "discount") {
    const result = await applyDiscountCode(typeof body.code === "string" ? body.code : "");
    return NextResponse.json(result.cart, {
      status: result.ok ? 200 : 400,
      headers: result.message ? { "x-promo-message": result.message } : undefined,
    });
  }
  if (body.action === "update" && body.lineId) {
    const cart = await setLineQuantity(body.lineId, body.quantity ?? 0);
    return NextResponse.json(cart);
  }
  if (body.merchandiseId) {
    const cart = await addLine(body.merchandiseId, body.quantity ?? 1, body.bottleColor);
    const added = cart.lines.some((line) => line.merchandiseId === body.merchandiseId && line.quantity > 0);
    if (!added) {
      return NextResponse.json(cart, { status: 409 });
    }
    return NextResponse.json(cart);
  }
  return NextResponse.json({ error: "Invalid cart payload" }, { status: 400 });
}
