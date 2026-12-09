"use client";

import { CartBagIcon } from "@/components/account-empty-state";
import { useCart } from "@/components/cart-provider";
import type { SavedAddress } from "@/lib/address-book";
import { countryChoices, isCountryCode } from "@/lib/countries";
import { isUsState, usStateChoices } from "@/lib/us-states";
import { taxSummary, type CartCostQuote, type QuoteMoney, type TaxEstimate } from "@/lib/checkout-quote";
import { AUTH_EVENT, isLoggedIn, loadProfile, refreshSession } from "@/lib/auth";
import { discountPercent, formatExactMoney, formatMoney } from "@/lib/format";
import { getDict, isLocale } from "@/lib/i18n";
import {
  customerShippingChoices,
  selectedShippingTotal,
  formatDayRange,
  shippingComparison,
  shippingFacts,
  type ShippingChoice,
  type ShippingSelection,
} from "@/lib/shipping-choices";
import { path } from "@/lib/path";
import { withCheckoutDiscount } from "@/lib/shopify/config";
import type { CartLine, Locale, Money } from "@/lib/types";
import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

function Steps({ labels, active }: { labels: string[]; active: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {labels.map((label, index) => {
        const on = index === active;
        return (
          <li key={label} className="flex items-center gap-3">
            {index > 0 ? <span className="h-px w-8 bg-[#e1e1e1] sm:w-14" /> : null}
            <span className={`flex items-center gap-2 ${on ? "text-[#1f6b45]" : "text-[#b5b5b5]"}`}>
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs ${
                  on ? "border-[#1f6b45]" : "border-[#d7d7d7]"
                }`}
              >
                {index + 1}
              </span>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path strokeLinecap="round" d="M4 7h16" />
      <path strokeLinecap="round" d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 7l.8 12.2A1.5 1.5 0 0 0 8.8 20.5h6.4a1.5 1.5 0 0 0 1.5-1.3L17.5 7" />
      <path strokeLinecap="round" d="M10 11v6M14 11v6" />
    </svg>
  );
}

function sizeLabel(title: string) {
  const cleaned = title.trim();
  if (!cleaned || /^default title$/i.test(cleaned)) return "";
  return cleaned.replace(/\s*\/\s*[\d.]+\s*oz$/i, "");
}


export default function CartPage() {
  const params = useParams<{ locale: string }>();
  const locale = isLocale(params.locale) ? params.locale : "en";
  const t = getDict(locale);
  const { cart, count, displayLines, updateQty, applyPromo } = useCart();
  const [authReady, setAuthReady] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [shopifyLinked, setShopifyLinked] = useState(false);
  const [code, setCode] = useState("");
  const [appliedCode, setAppliedCode] = useState("");
  const [codeNote, setCodeNote] = useState("");
  const [promoPending, setPromoPending] = useState(false);
  const [step, setStep] = useState(0);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const checkoutPayUrl = withCheckoutDiscount(payUrl, appliedCode);
  const [shippingOptions, setShippingOptions] = useState<ShippingChoice[]>([]);
  const [shippingSelection, setShippingSelection] = useState<ShippingSelection[]>([]);
  const [shippingNotice, setShippingNotice] = useState("");
  const [ratesPending, setRatesPending] = useState(false);
  // Shopify's tax for the saved address + chosen rate, tagged with the bag/discount it was calculated for.
  const [deliveryTax, setDeliveryTax] = useState<{ key: string; tax: QuoteMoney | null } | null>(null);
  const shippingCost = selectedShippingTotal(shippingOptions, shippingSelection);
  const cartKey = cart.lines.map((line) => `${line.merchandiseId}:${line.quantity}`).join("|");
  const currency = cart.lines[0]?.price.currencyCode ?? cart.subtotal?.currencyCode ?? "AMD";
  const money = (amount: number): Money => ({ amount: String(amount), currencyCode: currency });

  let products = 0;
  let payable = 0;
  for (const line of cart.lines) {
    const price = Number(line.price.amount);
    const compare = Number(line.compareAtPrice?.amount);
    const list = compare > price ? compare : price;
    products += list * line.quantity;
    payable += price * line.quantity;
  }
  const compareDiscount = Math.max(0, products - payable);
  const promoDiscount = Number(cart.discountAmount?.amount || 0);
  const discount = compareDiscount + Math.max(0, promoDiscount);
  const originalTotal = payable;
  const discountedTotal =
    cart.total && Number(cart.total.amount) >= 0 && promoDiscount > 0
      ? Number(cart.total.amount)
      : Math.max(0, payable - Math.max(0, promoDiscount));
  const shippingDue = shippingAmount(shippingCost, currency);
  const totalExTax = discountedTotal + shippingDue;
  // Anything that changes the taxable amount. A tax figure calculated for an older key is not shown.
  const quoteKey = `${cartKey}#${appliedCode.trim().toUpperCase()}#${cart.discountAmount?.amount ?? ""}`;
  const deliveryEstimate: TaxEstimate = ratesPending
    ? { status: "loading" }
    : deliveryTax && deliveryTax.key === quoteKey && deliveryTax.tax
      ? { status: "ready", tax: deliveryTax.tax }
      : { status: "unavailable" };

  useEffect(() => {
    const active = cart.discountCodes?.find((item) => item.applicable)?.code;
    if (active) {
      setAppliedCode(active);
      setCode((prev) => prev || active);
      if (Number(cart.discountAmount?.amount || 0) > 0) setCodeNote(t.promoSaved);
      return;
    }
    let savedCode = "";
    try {
      savedCode = (localStorage.getItem("scentoria_subscribe_code") || "").trim();
    } catch {
      savedCode = "";
    }
    if (!savedCode || appliedCode) return;
    setCode(savedCode);
    void applyPromo(savedCode).then((result) => {
      if (!result.ok) return;
      setAppliedCode(savedCode);
      setCodeNote(t.promoSaved);
    });
  }, [cart.discountCodes, cart.discountAmount, appliedCode, applyPromo, t.promoSaved]);

  useEffect(() => {
    let alive = true;
    const sync = () => {
      if (!alive) return;
      setLoggedIn(isLoggedIn());
      setShopifyLinked(Boolean(loadProfile().shopifyLinked || loadProfile().provider === "shopify"));
      setAuthReady(true);
    };
    void refreshSession().then(sync);
    window.addEventListener(AUTH_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(AUTH_EVENT, sync);
    };
  }, []);

  const loginCheckoutHref = path(locale, `/login?next=${encodeURIComponent(path(locale, "/cart"))}`);

  if (!authReady) {
    return (
      <section className="bg-white px-4 py-10 md:px-8 md:py-14">
        <div className="mx-auto max-w-[min(100%,67.5rem)]">
          <p className="text-sm text-[#6b635c]">…</p>
        </div>
      </section>
    );
  }

  if (displayLines.length === 0) {
    return (
      <section className="bg-white px-4 py-10 md:px-8 md:py-14">
        <div className="mx-auto max-w-[min(100%,67.5rem)]">
          <Steps labels={checkoutSteps(t)} active={0} />
          <h1 className="mt-8 font-serif text-4xl text-[#161616] md:text-5xl">{t.yourOrder}</h1>
          <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
            <CartBagIcon className="h-14 w-14 text-[#9a9188]" />
            <p className="mt-5 text-[15px] leading-7 text-[#083534]">{t.emptyCart}</p>
            <p className="mt-2 max-w-md text-sm leading-6 text-[#6b7280]">{t.emptyCartHint}</p>
            <Link
              href={path(locale, "/products")}
              className="mt-6 inline-flex rounded-[2px] bg-[#083534] px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#f7f2ea]"
            >
              {t.viewAllProducts}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-white px-[clamp(1rem,2.5vw,2rem)] py-[clamp(1.75rem,3vw,3rem)]">
      <div className="mx-auto max-w-[min(100%,67.5rem)]">
        <Steps labels={checkoutSteps(t)} active={step} />
        <div className="mt-6 flex flex-wrap items-baseline gap-2 sm:mt-8 sm:gap-3">
          <h1 className="heading-display font-serif text-[#161616]">
            {step === 0 ? t.yourOrder : step === 1 ? t.addressTitle : step === 2 ? t.deliveryTitle : t.paymentTitle}
          </h1>
          {step === 0 ? (
            <p className="text-sm text-[#8a8a8a]">{count === 1 ? t.oneItem : t.itemsCount.replace("{count}", String(count))}</p>
          ) : null}
        </div>

        {step > 0 ? (
          <div className={step === 1 ? "" : "hidden"}>
            <DeliveryStep
              locale={locale}
              labels={t}
              step={step}
              quoteKey={quoteKey}
              preference={shippingSelection}
              onPending={setRatesPending}
              onBack={() => setStep(0)}
              productsLabel={formatMoney(money(products), locale)}
              onReady={(result) => {
                setDeliveryTax({ key: result.key, tax: result.tax });
                setShippingOptions(result.options);
                setShippingSelection(result.selection);
                setPayUrl(result.selectionMissing || !result.options.length ? null : result.checkoutUrl);
                setShippingNotice(
                  result.notice
                    ? result.notice
                    : result.selectionMissing
                      ? t.shippingSelectionGone
                      : result.options.length
                        ? ""
                        : t.shippingUnavailable,
                );
                setStep(2);
              }}
            />
          </div>
        ) : null}
        {step === 2 ? (
          <ShippingStep
            labels={t}
            options={shippingOptions}
            selection={shippingSelection}
            notice={shippingNotice}
            ratesPending={ratesPending}
            initialUrl={payUrl}
            productsLabel={formatMoney(money(discountedTotal), locale)}
            totalExTax={money(totalExTax)}
            tax={deliveryEstimate}
            onBack={() => setStep(1)}
            onChosen={(selection, options, url, tax) => {
              setDeliveryTax({ key: quoteKey, tax });
              setShippingSelection(selection);
              setShippingOptions(options);
              setPayUrl(url);
              setShippingNotice("");
            }}
            onPay={(url) => {
              setPayUrl(url);
              setStep(3);
            }}
          />
        ) : null}
        {step === 3 && checkoutPayUrl ? (
          <PaymentStep
            labels={t}
            payUrl={checkoutPayUrl}
            productsLabel={formatMoney(money(discountedTotal), locale)}
            shipping={shippingCost}
            totalExTax={money(totalExTax)}
            tax={deliveryEstimate}
            onBack={() => setStep(2)}
          />
        ) : null}
        <div className={`mt-6 rounded-[28px] bg-[#083534] px-4 py-5 text-white md:px-8 md:py-8 ${step === 0 ? "" : "hidden"}`}>
          <div className="flex flex-col gap-8 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1 space-y-6">
              {displayLines.map((line) => (
                <OrderLine
                  key={line.isGiftBox ? "gift-box" : line.id}
                  line={line}
                  locale={locale}
                  removeLabel={t.remove}
                  onQty={updateQty}
                  promoFactor={promoDiscount > 0 && originalTotal > 0 ? Math.max(0, 1 - promoDiscount / originalTotal) : 1}
                />
              ))}
            </div>

            <aside className="flex w-full shrink-0 flex-col rounded-[22px] border border-white/25 p-4 lg:w-[360px] lg:p-5">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = code.trim();
                  if (!next) {
                    setAppliedCode("");
                    setCodeNote(t.promoInvalid);
                    void applyPromo("");
                    return;
                  }
                  setPromoPending(true);
                  void applyPromo(next).then((result) => {
                    setPromoPending(false);
                    if (!result.ok) {
                      setAppliedCode("");
                      setCodeNote(t.promoInvalid);
                      return;
                    }
                    setAppliedCode(next);
                    setCodeNote(t.promoSaved);
                  });
                }}
              >
                <input
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value);
                    setCodeNote("");
                  }}
                  placeholder={t.promoCode}
                  className="h-11 min-w-0 flex-1 rounded-xl border border-white/20 bg-black/20 px-3 text-sm text-white outline-none placeholder:text-white/45"
                />
                <button
                  type="submit"
                  disabled={promoPending}
                  className="h-11 shrink-0 rounded-xl border border-white/30 px-4 text-sm text-white disabled:opacity-60"
                >
                  {t.filterApply}
                </button>
              </form>
              {codeNote ? <p className="mt-2 text-xs text-white/70">{codeNote}</p> : null}
              {!codeNote ? <p className="mt-2 text-xs text-white/55">{t.promoHint}</p> : null}

              <dl className="mt-5 space-y-3 text-sm text-white/80">
                <div className="flex items-center justify-between gap-4">
                  <dt>{t.productsTotal}</dt>
                  <dd className="text-white">{formatMoney(money(originalTotal), locale)}</dd>
                </div>
                {discount > 0 ? (
                  <div className="flex items-center justify-between gap-4">
                    <dt>{t.discounts}{appliedCode ? ` (${appliedCode})` : ""}</dt>
                    <dd className="text-white">-{formatMoney(money(discount), locale)}</dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-4">
                  <dt>{t.delivery}</dt>
                  <dd className="text-white">—</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt>{t.tax}</dt>
                  <dd className="text-white">—</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs leading-5 text-white/55">{t.freeShippingHint}</p>

              <div className="mt-4 border-t border-white/15 pt-4">
                <div className="flex items-end justify-between gap-4">
                  <p className="text-sm text-white/80">{t.orderTotal}</p>
                  <div className="text-right">
                    {promoDiscount > 0 ? (
                      <p className="text-sm text-white/45 line-through">{formatMoney(money(originalTotal), locale)}</p>
                    ) : null}
                    <p className="text-2xl font-medium tracking-tight">{formatMoney(money(discountedTotal), locale)}</p>
                  </div>
                </div>
                <p className="mt-2 text-xs leading-5 text-white/55">{t.totalTaxNote}</p>
              </div>

              {cart.checkoutUrl ? (
                <div className="mt-5 space-y-3">
                  {loggedIn && !shopifyLinked ? (
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="flex h-12 w-full items-center justify-center rounded-xl bg-white text-sm font-medium text-[#083534]"
                    >
                      {t.nextAddress} →
                    </button>
                  ) : null}
                  <a
                    href={withCheckoutDiscount(cart.checkoutUrl, appliedCode) || cart.checkoutUrl}
                    className={`flex h-12 w-full items-center justify-center rounded-xl text-sm font-medium ${
                      loggedIn && !shopifyLinked
                        ? "border border-white/30 bg-transparent text-white"
                        : "bg-white text-[#083534]"
                    }`}
                  >
                    {t.buyNow} →
                  </a>
                  {!loggedIn ? (
                    <Link
                      href={loginCheckoutHref}
                      className="flex h-12 w-full items-center justify-center rounded-xl border border-white/30 bg-transparent text-sm font-medium text-white"
                    >
                      {t.signIn} →
                    </Link>
                  ) : null}
                </div>
              ) : (
                <p className="mt-5 text-center text-sm leading-6 text-white/70">
                  Connect the Shopify Storefront token to enable checkout. See ADMIN.md.
                </p>
              )}
            </aside>
          </div>
        </div>
      </div>
    </section>
  );
}

const checkoutSteps = (t: ReturnType<typeof getDict>) => [t.stepBag, t.stepAddress, t.stepDelivery, t.stepPayment];

type DeliveryRates = {
  options: ShippingChoice[];
  checkoutUrl: string;
  selection: ShippingSelection[];
  selectionMissing: boolean;
  cost: CartCostQuote | null;
  tax: QuoteMoney | null;
  /** The quote key the rates and tax were calculated for. */
  key: string;
  notice?: string;
};

function TaxRow({ labels: t, estimate }: { labels: ReturnType<typeof getDict>; estimate: TaxEstimate }) {
  const value =
    estimate.status === "ready"
      ? formatExactMoney(estimate.tax)
      : estimate.status === "loading"
        ? t.taxCalculating
        : estimate.status === "incomplete"
          ? t.taxAfterAddress
          : t.taxAtCheckout;
  return (
    <div className="flex items-center justify-between gap-4">
      <dt>{t.tax}</dt>
      <dd aria-live="polite" className={`max-w-[65%] text-right ${estimate.status === "ready" ? "text-white" : "text-xs leading-5 text-white/70"}`}>
        {value}
      </dd>
    </div>
  );
}

function SummaryTotal({
  labels: t,
  totalExTax,
  estimate,
}: {
  labels: ReturnType<typeof getDict>;
  totalExTax: Money;
  estimate: TaxEstimate;
}) {
  const summary = taxSummary(totalExTax, estimate);
  return (
    <div className="mt-4 border-t border-white/15 pt-4">
      <div className="flex items-end justify-between gap-4">
        <p className="text-sm text-white/80">{summary.includesTax ? t.estimatedTotal : t.orderTotal}</p>
        <p className="text-2xl font-medium tracking-tight">{formatExactMoney(summary.total)}</p>
      </div>
      <p className="mt-2 text-xs leading-5 text-white/55">{summary.includesTax ? t.estimatedTaxNote : t.totalTaxNote}</p>
    </div>
  );
}

/** The address as Shopify needs it for tax, or "" while it is incomplete. */
function taxAddressKey(form: { address1: string; city: string; zip: string; countryCode: string; provinceCode: string }) {
  const address1 = form.address1.trim();
  const city = form.city.trim();
  const zip = form.zip.trim();
  const countryCode = form.countryCode.trim().toUpperCase();
  const provinceCode = form.provinceCode.trim().toUpperCase();
  if (!address1 || !city || !zip || !isCountryCode(countryCode)) return "";
  if (countryCode === "US" && !isUsState(provinceCode)) return "";
  return JSON.stringify({ address1, city, zip, countryCode, provinceCode });
}

function shippingAmount(money: Money | null, currency: string) {
  if (!money || money.currencyCode !== currency) return 0;
  const amount = Number(money.amount);
  return Number.isFinite(amount) ? amount : 0;
}

type AddressSuggestion = {
  id: string;
  label: string;
  address1: string;
  city: string;
  zip: string;
  countryCode: string;
  provinceCode?: string;
  magicKey?: string;
};

const countryChevron = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7.5 10 12.5 15 7.5"/></svg>`,
)}")`;

function DeliveryStep({
  locale,
  labels: t,
  step,
  quoteKey,
  preference,
  onPending,
  onBack,
  productsLabel,
  onReady,
}: {
  locale: Locale;
  labels: ReturnType<typeof getDict>;
  step: number;
  quoteKey: string;
  preference: ShippingSelection[];
  onPending: (pending: boolean) => void;
  onBack: () => void;
  productsLabel: string;
  onReady: (result: DeliveryRates) => void;
}) {
  const [form, setForm] = useState({
    email: "",
    firstName: "",
    lastName: "",
    phone: "",
    address1: "",
    city: "",
    zip: "",
    countryCode: "US",
    provinceCode: "",
  });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const pickedAddress = useRef("");
  const formRef = useRef(form);
  const preferenceRef = useRef(preference);
  const ratedKey = useRef<string | null>(null);
  const requestId = useRef(0);
  const countries = useMemo(() => countryChoices(locale), [locale]);
  const states = useMemo(() => usStateChoices(), []);
  const [addressTax, setAddressTax] = useState<{ key: string; estimate: TaxEstimate } | null>(null);
  const taxAddress = taxAddressKey(form);
  const taxRequestKey = taxAddress ? `${taxAddress}#${quoteKey}` : "";
  const addressEstimate: TaxEstimate = !taxRequestKey
    ? { status: "incomplete" }
    : addressTax?.key === taxRequestKey
      ? addressTax.estimate
      : { status: "loading" };
  const field = "h-11 w-full rounded-xl border border-white/20 bg-black/20 px-3 text-sm text-white outline-none placeholder:text-white/40";

  useEffect(() => {
    formRef.current = form;
    preferenceRef.current = preference;
  }, [form, preference]);

  useEffect(() => {
    void fetch("/api/addresses").then(async (response) => {
      if (!response.ok) return;
      const data = (await response.json()) as { addresses?: SavedAddress[] };
      setSavedAddresses(data.addresses ?? []);
    });
  }, []);

  useEffect(() => {
    let alive = true;
    void refreshSession().then(() => {
      if (!alive) return;
      const profile = loadProfile();
      const email = profile.email.trim();
      if (!email) return;
      const parts = profile.name.trim().split(/\s+/).filter(Boolean);
      setForm((current) => ({
        ...current,
        email: current.email || email,
        firstName: current.firstName || parts[0] || current.firstName,
        lastName: current.lastName || parts.slice(1).join(" ") || current.lastName,
      }));
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const query = form.address1.trim();
    if (query.length < 3 || query === pickedAddress.current) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/address?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const matches = (await res.json()) as AddressSuggestion[];
        if (pickedAddress.current === query) return;
        setSuggestions(matches);
        setSuggestOpen(matches.length > 0);
      } catch {
        if (!controller.signal.aborted) setSuggestions([]);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [form.address1]);

  // Ask Shopify for tax once the address is complete, and again whenever it, the bag, or the discount changes.
  useEffect(() => {
    if (step !== 1 || !taxRequestKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      let estimate: TaxEstimate = { status: "unavailable" };
      try {
        const res = await fetch("/api/cart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "tax",
            address: {
              ...(JSON.parse(taxAddress) as Record<string, string>),
              firstName: formRef.current.firstName.trim(),
              lastName: formRef.current.lastName.trim(),
            },
          }),
          signal: controller.signal,
        });
        const data = (await res.json()) as { ok?: boolean; tax?: QuoteMoney };
        if (res.ok && data.ok && data.tax) estimate = { status: "ready", tax: data.tax };
      } catch {
        if (controller.signal.aborted) return;
      }
      if (!controller.signal.aborted) setAddressTax({ key: taxRequestKey, estimate });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [step, taxRequestKey, taxAddress]);

  function applyAddress(match: AddressSuggestion) {
    pickedAddress.current = match.address1;
    setForm((current) => ({
      ...current,
      address1: match.address1,
      city: match.city || current.city,
      zip: match.zip || current.zip,
      countryCode: isCountryCode(match.countryCode) ? match.countryCode : current.countryCode,
      provinceCode: isUsState(match.provinceCode ?? "")
        ? (match.provinceCode ?? "").toUpperCase()
        : match.countryCode && match.countryCode !== "US"
          ? ""
          : current.provinceCode,
    }));
    setError("");
  }

  async function chooseAddress(match: AddressSuggestion) {
    setSuggestions([]);
    setSuggestOpen(false);
    applyAddress(match);
    if (!match.magicKey) return;
    try {
      const res = await fetch(
        `/api/address?magicKey=${encodeURIComponent(match.magicKey)}&text=${encodeURIComponent(match.label)}`,
      );
      if (!res.ok) return;
      const detail = (await res.json()) as AddressSuggestion;
      if (detail.address1) applyAddress(detail);
    } catch {
      /* the street line is already filled */
    }
  }

  function applySaved(address: SavedAddress) {
    pickedAddress.current = address.address1;
    setForm((current) => ({
      ...current,
      firstName: address.firstName,
      lastName: address.lastName,
      phone: address.phone,
      address1: address.address1,
      city: address.city,
      zip: address.zip,
      countryCode: isCountryCode(address.countryCode) ? address.countryCode : current.countryCode,
      provinceCode: address.provinceCode,
    }));
    setError("");
  }

  function set(key: keyof typeof form, value: string) {
    setForm((current) => ({
      ...current,
      [key]: value,
      ...(key === "countryCode" && value !== "US" ? { provinceCode: "" } : {}),
    }));
    setError("");
  }

  async function requestRates(delivery: typeof form, key: string) {
    const id = ++requestId.current;
    setPending(true);
    onPending(true);
    setError("");
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delivery", delivery, selected: preferenceRef.current }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        checkoutUrl?: string;
        options?: ShippingChoice[];
        selection?: ShippingSelection[];
        selectionMissing?: boolean;
        cost?: CartCostQuote | null;
        tax?: QuoteMoney | null;
      };
      if (id !== requestId.current) return;
      if (!data.ok || !data.checkoutUrl || !data.options) {
        const message =
          data.error === "rate"
            ? t.tooManyAttempts
            : data.error === "stock"
              ? t.deliveryStock
              : data.error === "market"
                ? t.deliveryMarketError
                : data.error === "address"
                  ? t.deliveryAddressError
                  : data.error === "shipping"
                    ? t.shippingUnavailable
                    : t.deliverySaveError;
        setError(message);
        if (ratedKey.current) {
          onReady({ options: [], checkoutUrl: "", selection: [], selectionMissing: false, cost: null, tax: null, key, notice: message });
        }
        return;
      }
      ratedKey.current = key;
      onReady({
        options: data.options,
        checkoutUrl: data.checkoutUrl,
        selection: data.selection ?? [],
        selectionMissing: Boolean(data.selectionMissing),
        cost: data.cost ?? null,
        tax: data.tax ?? null,
        key,
      });
    } catch {
      if (id === requestId.current) {
        setError(t.deliverySaveError);
        if (ratedKey.current) {
          onReady({ options: [], checkoutUrl: "", selection: [], selectionMissing: false, cost: null, tax: null, key, notice: t.deliverySaveError });
        }
      }
    } finally {
      if (id === requestId.current) {
        setPending(false);
        onPending(false);
      }
    }
  }

  useEffect(() => {
    if (step < 2 || !ratedKey.current || ratedKey.current === quoteKey) return;
    void requestRates(formRef.current, quoteKey);
    // Rates and tax are refreshed only after the bag or its discount changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, step]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void requestRates(form, quoteKey);
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded-[28px] bg-[#083534] px-4 py-5 text-white md:px-8 md:py-8">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onBack} className="text-sm text-white/70">
            ← {t.backToBag}
          </button>
          {savedAddresses.length ? (
            <label className="mt-4 block text-xs text-white/70">
              {t.useSavedAddress}
              <select
                defaultValue=""
                onChange={(event) => {
                  const address = savedAddresses.find((item) => String(item.id) === event.target.value);
                  if (address) applySaved(address);
                }}
                className={`${field} mt-1`}
              >
                <option value="" className="text-[#083534]">
                  {t.useSavedAddress}
                </option>
                {savedAddresses.map((address) => (
                  <option key={address.id} value={address.id} className="text-[#083534]">
                    {address.label || `${address.firstName} ${address.lastName}, ${address.city}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-white/70">
              {t.email}
              <input required type="email" value={form.email} onChange={(event) => set("email", event.target.value)} className={`${field} mt-1`} />
            </label>
            <label className="text-xs text-white/70">
              {t.phone}
              <input required value={form.phone} onChange={(event) => set("phone", event.target.value)} className={`${field} mt-1`} />
            </label>
            <label className="text-xs text-white/70">
              {t.firstName}
              <input required value={form.firstName} onChange={(event) => set("firstName", event.target.value)} className={`${field} mt-1`} />
            </label>
            <label className="text-xs text-white/70">
              {t.lastName}
              <input required value={form.lastName} onChange={(event) => set("lastName", event.target.value)} className={`${field} mt-1`} />
            </label>
            <label className={`relative text-xs text-white/70 sm:col-span-2 ${suggestOpen ? "z-30" : ""}`}>
              {t.address}
              <input
                required
                autoComplete="off"
                value={form.address1}
                onChange={(event) => set("address1", event.target.value)}
                onFocus={() => suggestions.length && setSuggestOpen(true)}
                onBlur={() => window.setTimeout(() => setSuggestOpen(false), 150)}
                className={`${field} mt-1`}
              />
              {suggestOpen && suggestions.length ? (
                <ul className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-white/20 bg-[#062826] shadow-lg">
                  {suggestions.map((match) => (
                    <li key={match.id}>
                      <button
                        type="button"
                        onMouseDown={(event) => {
                          event.preventDefault();
                          chooseAddress(match);
                        }}
                        className="w-full px-3 py-2 text-left text-sm text-white hover:bg-white/10"
                      >
                        {match.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </label>
            <label className="text-xs text-white/70">
              {t.city}
              <input required value={form.city} onChange={(event) => set("city", event.target.value)} className={`${field} mt-1`} />
            </label>
            {form.countryCode === "US" ? (
              <label className="text-xs text-white/70">
                {t.state}
                <select
                  required
                  value={form.provinceCode}
                  onChange={(event) => set("provinceCode", event.target.value)}
                  className={`${field} mt-1 appearance-none bg-no-repeat pr-12 [background-position:right_22px_center] [background-size:14px_14px]`}
                  style={{ backgroundImage: countryChevron }}
                >
                  <option value="" className="text-[#083534]">
                    {t.state}
                  </option>
                  {states.map((state) => (
                    <option key={state.code} value={state.code} className="text-[#083534]">
                      {state.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="text-xs text-white/70">
              {t.postalCode}
              <input required value={form.zip} onChange={(event) => set("zip", event.target.value)} className={`${field} mt-1`} />
            </label>
            <label className="text-xs text-white/70 sm:col-span-2">
              {t.country}
              <select
                required
                value={form.countryCode}
                onChange={(event) => set("countryCode", event.target.value)}
                className={`${field} mt-1 appearance-none bg-no-repeat pr-12 [background-position:right_22px_center] [background-size:14px_14px]`}
                style={{ backgroundImage: countryChevron }}
              >
                {countries.map((country) => (
                  <option key={country.code} value={country.code} className="text-[#083534]">
                    {country.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error ? <p className="mt-4 text-sm text-white/80">{error}</p> : null}
        </div>
        <aside className="flex w-full shrink-0 flex-col rounded-[22px] border border-white/25 p-4 lg:w-[360px] lg:p-5">
          <dl className="space-y-3 text-sm text-white/80">
            <div className="flex items-center justify-between gap-4">
              <dt>{t.productsTotal}</dt>
              <dd className="text-white">{productsLabel}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt>{t.delivery}</dt>
              <dd className="text-white">—</dd>
            </div>
            <TaxRow labels={t} estimate={addressEstimate} />
          </dl>
          <button type="submit" disabled={pending} className="mt-5 flex h-12 items-center justify-center rounded-xl bg-white text-sm font-medium text-[#083534] disabled:opacity-60">
            {pending ? t.shippingLoading : `${t.nextDelivery} →`}
          </button>
          <p className="mt-3 text-center text-xs leading-5 text-white/60">{t.paymentOnShopify}</p>
        </aside>
      </div>
    </form>
  );
}

function shippingPrice(option: ShippingChoice, freeLabel: string) {
  if (Number(option.amount) === 0) return freeLabel;
  return formatExactMoney(option);
}

function optionHeading(option: ShippingChoice, t: ReturnType<typeof getDict>) {
  if (option.kind === "cheapest") return t.shippingCheapest;
  if (option.kind === "faster") return t.shippingFaster;
  return option.title || t.shippingMethod;
}

function optionDetail(option: ShippingChoice) {
  const facts = shippingFacts(option);
  const lines: string[] = [];
  const title = option.title.trim();
  const named = facts.carrier && !title.toLowerCase().startsWith(facts.carrier.toLowerCase())
    ? `${facts.carrier} · ${title}`
    : title;
  if ((option.kind === "cheapest" || option.kind === "faster") && named) lines.push(named);
  else if (option.kind === "option" && facts.carrier && named !== title) lines.push(facts.carrier);
  if (option.description && option.description !== option.title && !lines.includes(option.description) && !deliveryAlreadyShown(option)) {
    lines.push(option.description);
  }
  return lines.join(" — ");
}

function deliveryAlreadyShown(option: ShippingChoice) {
  return Boolean(shippingFacts(option).days && option.description && /^\d/.test(option.description.trim()));
}

function optionDays(option: ShippingChoice, t: ReturnType<typeof getDict>) {
  const days = shippingFacts(option).days;
  if (!days) return "";
  return t.shippingBusinessDays.replace("{range}", formatDayRange(days));
}

function optionComparison(option: ShippingChoice, options: ShippingChoice[], t: ReturnType<typeof getDict>) {
  const compared = shippingComparison(option, options);
  const parts: string[] = [];
  if (compared.daysDifference) {
    const count = Math.abs(compared.daysDifference);
    const sooner = compared.daysDifference > 0;
    const label = count === 1
      ? (sooner ? t.shippingSooner : t.shippingLater)
      : (sooner ? t.shippingSoonerPlural : t.shippingLaterPlural);
    parts.push(label.replace("{count}", String(count)));
  }
  if (compared.priceDifference) {
    parts.push(`+${formatExactMoney({ amount: compared.priceDifference, currencyCode: option.currencyCode })}`);
  }
  return parts.join(" · ");
}

function ShippingStep({
  labels: t,
  options,
  selection,
  notice,
  ratesPending,
  initialUrl,
  productsLabel,
  totalExTax,
  tax,
  onBack,
  onChosen,
  onPay,
}: {
  labels: ReturnType<typeof getDict>;
  options: ShippingChoice[];
  selection: ShippingSelection[];
  notice: string;
  ratesPending: boolean;
  initialUrl: string | null;
  productsLabel: string;
  totalExTax: Money;
  tax: TaxEstimate;
  onBack: () => void;
  onChosen: (selection: ShippingSelection[], options: ShippingChoice[], url: string, tax: QuoteMoney | null) => void;
  onPay: (url: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const cost = selectedShippingTotal(options, selection);
  const ready = Boolean(cost && initialUrl && !ratesPending && !pending);
  const estimate: TaxEstimate = pending ? { status: "loading" } : tax;

  async function choose(option: ShippingChoice) {
    if (ratesPending || pending) return;
    const next = [
      ...selection.filter((item) => item.groupId !== option.groupId),
      { groupId: option.groupId, handle: option.handle },
    ];
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "shipping", selected: next }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        checkoutUrl?: string;
        confirmed?: {
          groupId: string;
          handle: string;
          title: string;
          description: string;
          amount: string;
          currencyCode: string;
        }[];
        cost?: CartCostQuote | null;
        tax?: QuoteMoney | null;
      };
      if (!data.ok || !data.checkoutUrl || !data.confirmed) {
        setError(data.error === "unavailable" ? t.shippingSelectionGone : t.shippingUpdateError);
        return;
      }
      const priced = customerShippingChoices(options.map((item) => {
        const match = data.confirmed?.find((confirmed) => confirmed.groupId === item.groupId && confirmed.handle === item.handle);
        if (!match) return item;
        return {
          ...item,
          title: match.title || item.title,
          description: match.description || item.description,
          amount: match.amount,
          currencyCode: match.currencyCode,
        };
      }));
      onChosen(next, priced, data.checkoutUrl, data.tax ?? null);
    } catch {
      setError(t.deliverySaveError);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-6 rounded-[28px] bg-[#083534] px-4 py-5 text-white md:px-8 md:py-8">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onBack} className="text-sm text-white/70">
            ← {t.backToAddress}
          </button>
          <fieldset className="mt-5" disabled={ratesPending || pending}>
            <legend className="text-xs uppercase tracking-[0.14em] text-white/55">{t.shippingMethod}</legend>
            {ratesPending ? <p className="mt-3 text-sm text-white/70">{t.shippingLoading}</p> : null}
            {notice ? <p className="mt-3 text-sm text-white/80">{notice}</p> : null}
            {error ? <p className="mt-3 text-sm text-white/80">{error}</p> : null}
            {!ratesPending && !options.length && !notice ? <p className="mt-3 text-sm text-white/80">{t.shippingUnavailable}</p> : null}
            <div className="mt-3 space-y-3">
              {options.map((option) => {
                const key = `${option.groupId}:${option.handle}`;
                const on = selection.some((item) => item.groupId === option.groupId && item.handle === option.handle);
                const detail = optionDetail(option);
                const days = optionDays(option, t);
                const comparison = optionComparison(option, options, t);
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-center justify-between gap-4 rounded-2xl border px-4 py-4 transition-colors ${
                      on ? "border-[#c5a059] bg-[#c5a059]/12" : "border-white/15 bg-black/15 hover:border-white/35"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <input
                        type="radio"
                        name={`shipping-${option.groupId}`}
                        checked={on}
                        onChange={() => void choose(option)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          on ? "border-[#c5a059]" : "border-white/40"
                        }`}
                      >
                        <span className={`h-2.5 w-2.5 rounded-full bg-[#c5a059] ${on ? "opacity-100" : "opacity-0"}`} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[15px] font-medium leading-5">{optionHeading(option, t)}</span>
                        {detail ? <span className="mt-0.5 block text-xs leading-4 text-white/55">{detail}</span> : null}
                        {days ? <span className="mt-0.5 block text-xs leading-4 text-white/55">{days}</span> : null}
                        {comparison ? (
                          <span className={`mt-0.5 block text-xs leading-4 ${on ? "text-[#c5a059]" : "text-white/80"}`}>{comparison}</span>
                        ) : null}
                      </span>
                    </span>
                    <span className={`shrink-0 text-sm font-medium tabular-nums ${on ? "text-[#c5a059]" : "text-white"}`}>
                      {shippingPrice(option, t.shippingFree)}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
        <aside className="flex w-full shrink-0 flex-col rounded-[22px] border border-white/25 p-4 lg:w-[360px] lg:p-5">
          <dl className="space-y-3 text-sm text-white/80">
            <div className="flex items-center justify-between gap-4">
              <dt>{t.productsTotal}</dt>
              <dd className="text-white">{productsLabel}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt>{t.delivery}</dt>
              <dd className="text-white">{cost ? (Number(cost.amount) === 0 ? t.shippingFree : formatExactMoney(cost)) : "—"}</dd>
            </div>
            <TaxRow labels={t} estimate={estimate} />
          </dl>
          <SummaryTotal labels={t} totalExTax={totalExTax} estimate={estimate} />
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              if (!initialUrl || !cost) return;
              onPay(initialUrl);
            }}
            className="mt-5 flex h-12 items-center justify-center rounded-xl bg-white text-sm font-medium text-[#083534] disabled:opacity-60"
          >
            {ratesPending || pending ? t.shippingLoading : `${t.nextPayment} →`}
          </button>
        </aside>
      </div>
    </div>
  );
}

function PaymentStep({
  labels: t,
  payUrl,
  productsLabel,
  shipping,
  totalExTax,
  tax,
  onBack,
}: {
  labels: ReturnType<typeof getDict>;
  payUrl: string;
  productsLabel: string;
  shipping: Money | null;
  totalExTax: Money;
  tax: TaxEstimate;
  onBack: () => void;
}) {
  const payClass = "mt-5 flex h-12 items-center justify-center rounded-xl bg-white text-sm font-medium text-[#083534] disabled:opacity-60";
  return (
    <div className="mt-6 rounded-[28px] bg-[#083534] px-4 py-5 text-white md:px-8 md:py-8">
      <button type="button" onClick={onBack} className="text-sm text-white/70">
        ← {t.backToDelivery}
      </button>
      <div className="mt-6 rounded-[22px] border border-white/25 p-4 md:p-6">
        <dl className="space-y-3 text-sm text-white/80">
          <div className="flex items-center justify-between gap-4">
            <dt>{t.productsTotal}</dt>
            <dd className="text-white">{productsLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt>{t.delivery}</dt>
            <dd className="text-white">
              {shipping ? (Number(shipping.amount) === 0 ? t.shippingFree : formatExactMoney(shipping)) : "—"}
            </dd>
          </div>
          <TaxRow labels={t} estimate={tax} />
        </dl>
        <SummaryTotal labels={t} totalExTax={totalExTax} estimate={tax} />
        <a href={payUrl} className={`${payClass} w-full`}>
          {t.payNow} →
        </a>
      </div>
    </div>
  );
}

function OrderLine({
  line,
  locale,
  removeLabel,
  onQty,
  promoFactor = 1,
}: {
  line: CartLine;
  locale: Locale;
  removeLabel: string;
  onQty: (lineId: string, change: -1 | 1 | "remove") => void;
  promoFactor?: number;
}) {
  const labels = getDict(locale);
  if (line.isGiftBox) {
    const amount = Number(line.price.amount) * line.quantity;

    return (
      <div className="flex items-start gap-3 sm:items-center sm:gap-6">
        <div className="flex h-16 w-16 shrink-0 sm:h-[88px] sm:w-[88px] items-center justify-center rounded-2xl bg-white p-2">
          {line.image ? (
            <Image src={line.image} alt="" width={72} height={72} className="h-full w-full object-contain" />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-medium leading-6">{labels.giftBox}</p>
          <p className="mt-1 text-sm text-white/60">× {line.quantity}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end justify-end self-stretch sm:ml-2">
          <p className="whitespace-nowrap text-lg font-medium">
            {amount === 0 ? labels.giftBoxFree : formatMoney({ ...line.price, amount: String(amount) }, locale)}
          </p>
        </div>
      </div>
    );
  }
  const percent = discountPercent(line.price, line.compareAtPrice);
  const size = sizeLabel(line.variantTitle);
  const color =
    line.bottleColor === "random" ? labels.randomColor : line.bottleColor ? line.bottleColor : "";
  const meta = [size, color, percent ? `-${percent}%` : ""].filter(Boolean).join(" · ");
  const rawLine = Number(line.price.amount) * line.quantity;
  const hasPromo = promoFactor > 0 && promoFactor < 1;
  const linePrice: Money = {
    ...line.price,
    amount: String(hasPromo ? Math.round(rawLine * promoFactor * 100) / 100 : rawLine),
  };
  const lineCompare: Money | null = hasPromo
    ? { ...line.price, amount: String(rawLine) }
    : percent && line.compareAtPrice
      ? { ...line.compareAtPrice, amount: String(Number(line.compareAtPrice.amount) * line.quantity) }
      : null;

  const quantityButtonClass = "flex h-11 w-11 shrink-0 touch-manipulation cursor-pointer select-none items-center justify-center rounded-full text-lg leading-none text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white";

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 sm:flex sm:items-center sm:gap-6">
      <Link
        href={path(locale, `/products/${line.handle}`)}
        className="row-span-2 flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white p-2 sm:h-[88px] sm:w-[88px]"
      >
        {line.image ? (
          <Image src={line.image} alt="" width={72} height={72} className="h-full w-full object-contain" />
        ) : null}
      </Link>
      <div className="contents sm:block sm:min-w-0 sm:flex-1">
        <div className="col-start-2 row-start-1 min-w-0">
          <Link href={path(locale, `/products/${line.handle}`)} className="block text-lg font-medium leading-6">
            {line.title}
          </Link>
          {meta ? <p className="mt-1 text-sm text-white/60">{meta}</p> : null}
        </div>
        <div className="col-span-2 col-start-2 row-start-2 inline-flex items-center justify-self-start gap-1 rounded-full bg-black/20 px-1.5 py-1 text-base sm:mt-3">
          <button
            type="button"
            onClick={() => onQty(line.id, -1)}
            disabled={line.quantity === 0}
            className={quantityButtonClass}
            aria-label="Decrease quantity"
          >
            −
          </button>
          <span className="min-w-6 text-center text-base font-medium tabular-nums">{line.quantity}</span>
          <button
            type="button"
            onClick={() => onQty(line.id, 1)}
            disabled={line.quantity === 0}
            className={quantityButtonClass}
            aria-label="Increase quantity"
          >
            +
          </button>
        </div>
      </div>
      <div className="col-start-3 row-start-1 flex shrink-0 flex-col items-end gap-1 self-stretch sm:ml-2 sm:justify-between sm:gap-3">
        <button
          type="button"
          onClick={() => onQty(line.id, "remove")}
          className="flex h-10 w-10 items-center justify-center text-white/80 transition hover:text-white"
          aria-label={removeLabel}
        >
          <TrashIcon />
        </button>
        <div className="flex flex-wrap items-baseline justify-end gap-x-2 whitespace-nowrap">
          <p className="text-lg font-medium">{formatMoney(linePrice, locale)}</p>
          {lineCompare ? (
            <p className="text-sm text-white/45 line-through">{formatMoney(lineCompare, locale)}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
