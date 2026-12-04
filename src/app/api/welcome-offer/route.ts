import { hasRedeemedWelcomeOffer } from "@/lib/shopify/orders";
import { WELCOME_BROWSER_COOKIE, welcomeBrowserHash } from "@/lib/shopify/welcome-offer";
import { browserRedeemedWelcomeOffer, findUserBySession } from "@/lib/users-db";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const jar = await cookies();
    const token = jar.get("scentoria_session")?.value;
    const user = token ? await findUserBySession(token) : undefined;
    if (user) {
      const redeemed = await hasRedeemedWelcomeOffer(user.email, user.shopifySub);
      return NextResponse.json({ redeemed }, { headers });
    }

    const hash = welcomeBrowserHash(jar.get(WELCOME_BROWSER_COOKIE)?.value);
    const redeemed = hash ? await browserRedeemedWelcomeOffer(hash) : false;
    return NextResponse.json({ redeemed }, { headers });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { headers, status: 503 });
  }
}
