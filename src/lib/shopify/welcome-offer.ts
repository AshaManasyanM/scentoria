import { browserCookieOptions } from "@/lib/security";
import { createHash } from "node:crypto";

export const WELCOME_DISCOUNT_CODE = (process.env.NEXT_PUBLIC_SUBSCRIBE_DISCOUNT_CODE || "WELCOME10").trim();
export const WELCOME_BROWSER_COOKIE = "scentoria_welcome_browser";
export const WELCOME_BROWSER_ATTRIBUTE = "_scentoria_welcome_browser";
export const welcomeBrowserCookieOptions = {
  ...browserCookieOptions(true),
  maxAge: 365 * 24 * 60 * 60,
};

export function isWelcomeDiscount(code: string) {
  return code.trim().toUpperCase() === WELCOME_DISCOUNT_CODE.toUpperCase();
}

// The original cart ID includes the Storefront key. Deriving the initial token
// keeps concurrent requests for that cart from setting different browser cookies.
export function welcomeBrowserTokenForCart(cartId: string) {
  return createHash("sha256").update("scentoria:welcome-browser:").update(cartId).digest("hex");
}

export function welcomeBrowserHash(token: string | undefined) {
  return token && /^[a-f0-9]{64}$/.test(token)
    ? createHash("sha256").update(token).digest("hex")
    : null;
}
