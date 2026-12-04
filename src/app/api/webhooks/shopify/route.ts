import { isWelcomeDiscount, WELCOME_BROWSER_ATTRIBUTE } from "@/lib/shopify/welcome-offer";
import { rememberWelcomeRedemption } from "@/lib/users-db";
import { ensureBrandFromVendor } from "@/lib/shopify/brand-sync";
import { createHmac, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function webhookSecret() {
  return process.env.SHOPIFY_WEBHOOK_SECRET || process.env.SHOPIFY_CLIENT_SECRET || "";
}

function verifyHmac(rawBody: string, hmacHeader: string | null) {
  const secret = webhookSecret();
  if (!secret || !hmacHeader) return false;
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  try {
    const expected = Buffer.from(digest, "utf8");
    const received = Buffer.from(hmacHeader, "utf8");
    if (expected.length !== received.length) return false;
    return timingSafeEqual(expected, received);
  } catch {
    return false;
  }
}

type ProductWebhook = {
  id?: number | string;
  admin_graphql_api_id?: string;
  vendor?: string;
  title?: string;
  tags?: string | string[];
};

type OrderWebhook = {
  confirmed?: boolean;
  test?: boolean;
  discount_codes?: { code: string }[];
  note_attributes?: { name: string; value: string }[];
};

async function recordWelcomeRedemption(order: OrderWebhook) {
  if (!order.confirmed || order.test || !order.discount_codes?.some(({ code }) => isWelcomeDiscount(code))) return;

  const browserHash = order.note_attributes?.find(({ name }) => name === WELCOME_BROWSER_ATTRIBUTE)?.value;
  if (browserHash && /^[a-f0-9]{64}$/.test(browserHash)) await rememberWelcomeRedemption(browserHash);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const hmac = request.headers.get("x-shopify-hmac-sha256");
  if (!verifyHmac(rawBody, hmac)) {
    return NextResponse.json({ error: "invalid hmac" }, { status: 401 });
  }

  const topic = (request.headers.get("x-shopify-topic") || "").toLowerCase();
  const orderTopic = topic === "orders/create" || topic === "orders/updated";
  if (!orderTopic && topic !== "products/create" && topic !== "products/update") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  let payload: ProductWebhook & OrderWebhook;
  try {
    payload = JSON.parse(rawBody) as ProductWebhook & OrderWebhook;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  if (orderTopic) {
    try {
      await recordWelcomeRedemption(payload);
      return NextResponse.json({ ok: true });
    } catch (error) {
      console.error("[webhooks/shopify] welcome redemption failed", error);
      return NextResponse.json({ error: "welcome redemption failed" }, { status: 500 });
    }
  }

  const vendor = payload.vendor ?? "";
  const productGid =
    payload.admin_graphql_api_id ||
    (payload.id != null ? `gid://shopify/Product/${payload.id}` : undefined);

  try {
    // Unisex no longer auto-adds Men/Women — assign those tags manually when needed.
    let brandResult = null;
    if (vendor.trim()) {
      brandResult = await ensureBrandFromVendor(vendor, productGid);
    }

    return NextResponse.json({
      ok: true,
      brandResult,
      skipped: !vendor.trim(),
    });
  } catch (error) {
    console.error("[webhooks/shopify] product sync failed", error);
    // Non-2xx so Shopify retries; handlers are idempotent.
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "product sync failed" },
      { status: 500 },
    );
  }
}
