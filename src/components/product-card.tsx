"use client";

import { useEffect, useState } from "react";
import { useWishlist } from "@/components/wishlist-provider";
import { formatPriceRange } from "@/lib/format";
import { productIsSellable } from "@/lib/product-price";
import { showWishlistNotice } from "@/lib/wishlist-notice";
import { isLoggedIn, refreshSession } from "@/lib/auth";
import { getDict } from "@/lib/i18n";
import { path } from "@/lib/path";
import type { Locale, Product } from "@/lib/types";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

function genderKeysOnProduct(product: Product) {
  const tags = product.tags.map((tag) => tag.toLowerCase().trim());
  const keys: Array<"men" | "women" | "unisex"> = [];
  if (tags.some((tag) => ["men", "man", "male", "homme", "masculin"].includes(tag))) keys.push("men");
  if (tags.some((tag) => ["women", "woman", "female", "femme", "feminin", "féminin"].includes(tag))) keys.push("women");
  if (tags.some((tag) => ["unisex", "unysex"].includes(tag))) keys.push("unisex");
  if (
    (product.gender === "men" || product.gender === "women" || product.gender === "unisex") &&
    !keys.includes(product.gender)
  ) {
    keys.push(product.gender);
  }
  return keys;
}

function genderLabelsOnCard(
  product: Product,
  t: ReturnType<typeof getDict>,
  highlight?: Array<"men" | "women" | "unisex">,
) {
  const keys = genderKeysOnProduct(product);
  const matched = highlight?.length ? keys.filter((key) => highlight.includes(key)) : keys;
  const shown = matched.length ? matched : keys;
  return shown.map((key) => (key === "men" ? t.men : key === "women" ? t.women : t.unisex)).join(" · ");
}

function productDisplayName(brand: string | undefined, title: string) {
  const name = title.trim();
  const label = (brand || "").trim();
  if (!label) return name;
  if (!name) return label;
  if (name.toLowerCase().startsWith(label.toLowerCase())) return name;
  return `${label} ${name}`;
}

export function ProductCard({
  product,
  locale,
  variant = "grid",
  highlightGenders,
}: {
  product: Product;
  locale: Locale;
  variant?: "grid" | "slider" | "feature" | "catalog";
  highlightGenders?: Array<"men" | "women" | "unisex">;
}) {
  const t = getDict(locale);
  const router = useRouter();
  const img = product.images[0];
  const { has, toggle } = useWishlist();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const saved = ready && has(product.handle);
  const slider = variant === "slider";
  const feature = variant === "feature";
  const catalog = variant === "catalog";
  const inStock = productIsSellable(product);
  const priceLabel = inStock ? formatPriceRange(product.minPrice, product.maxPrice, locale) : t.outOfStock;
  const displayName = productDisplayName(product.brand, product.title);

  function onHeartClick(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    void refreshSession().then(() => {
      if (!isLoggedIn()) {
        router.push(path(locale, "/login"));
        return;
      }
      const adding = !saved;
      toggle({
        handle: product.handle,
        title: product.title,
        brand: product.brand,
        image: img?.url,
      });
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        button.animate(
          [{ transform: "scale(1)" }, { transform: "scale(1.35)" }, { transform: "scale(1)" }],
          { duration: 320, easing: "ease" },
        );
      }
      if (adding) showWishlistNotice(t.addedToWishlist);
    });
  }

  const badgeBase =
    "inline-flex w-fit max-w-full items-center rounded-full px-1.5 py-0.5 text-[9px] font-medium leading-none tracking-[0.02em] text-white sm:px-2 sm:text-[10px]";
  const badgeClass = `${badgeBase} bg-black`;
  const badges = (
    <div className="absolute left-1.5 top-1.5 z-[1] flex flex-col items-start gap-1 sm:left-2 sm:top-2 sm:gap-1.5">
      {product.featured ? <span className={badgeClass}>Best Seller</span> : null}
      {product.isNew ? <span className={badgeClass}>New</span> : null}
      {product.onSale ? (
        <span className={`${badgeBase} bg-[#c53030]`}>{product.discountLabel ?? "Sale"}</span>
      ) : null}
    </div>
  );

  const heartIcon = (size: { width: number; height: number; className?: string }) => (
    <svg
      width={size.width}
      height={size.height}
      viewBox="0 0 25 22"
      fill="none"
      aria-hidden
      className={size.className}
    >
      <path
        d="M22.5737 1.49585C19.8979 -0.784421 15.9185 -0.374265 13.4624 2.15991L12.5005 3.15112L11.5386 2.15991C9.0874 -0.374265 5.10303 -0.784421 2.42725 1.49585C-0.63916 4.11304 -0.800293 8.8103 1.94385 11.6472L11.3921 21.4031C12.0024 22.033 12.9937 22.033 13.604 21.4031L23.0522 11.6472C25.8013 8.8103 25.6401 4.11304 22.5737 1.49585Z"
        fill={saved ? "#c5a059" : "#ffffff"}
        stroke={saved ? "#c5a059" : "#083534"}
        strokeWidth="1.2"
      />
    </svg>
  );

  const heart = (
    <button
      type="button"
      aria-label={t.wishlist}
      onClick={onHeartClick}
      className={
        slider
          ? "flex h-8 w-8 items-center justify-center"
          : "absolute right-5 top-5 z-10 rounded-full bg-[#083534]/45 p-1.5"
      }
    >
      {heartIcon({ width: 20, height: 18, className: "h-3.5 w-3.5 md:h-5 md:w-[22px]" })}
    </button>
  );

  if (catalog) {
    const categoryLabel = genderLabelsOnCard(product, t, highlightGenders);
    const titleOnly = (() => {
      const name = product.title.trim();
      const label = (product.brand || "").trim();
      if (!label || !name) return name || displayName;
      if (name.toLowerCase().startsWith(label.toLowerCase())) {
        return name.slice(label.length).replace(/^[\s\-–—|:]+/, "").trim() || name;
      }
      return name;
    })();

    return (
      <div className="flex h-full flex-col overflow-hidden rounded-md border border-[#D8D0C4] bg-[#F7F2EA] text-[#083534]">
        <Link href={path(locale, `/products/${product.handle}`)} className="relative block aspect-square overflow-hidden bg-white">
          {img ? (
            <Image src={img.url} alt={img.alt} fill sizes="220px" className="object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-[#083534]/50">{t.brand}</div>
          )}
        </Link>
        <div className="flex flex-1 flex-col px-3 pb-3 pt-3">
          {product.brand ? (
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#083534]/55">
              {product.brand}
            </p>
          ) : null}
          <h3 className={`line-clamp-2 font-serif text-base font-medium leading-5 ${product.brand ? "mt-1" : ""}`}>
            {titleOnly}
          </h3>
          {categoryLabel ? (
            <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-[#c5a059]">{categoryLabel}</p>
          ) : null}
          <p className="mt-3 text-xs tracking-[0.08em] text-[#c5a059]">
            ★★★★★ <span className="tracking-normal text-[#083534]/70">({product.reviewCount})</span>
          </p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className={`text-sm ${inStock ? "" : "text-[#9a6b6b]"}`}>{priceLabel}</p>
            <button
              type="button"
              aria-label={t.wishlist}
              onClick={onHeartClick}
              className="shrink-0"
            >
              {heartIcon({ width: 18, height: 16 })}
            </button>
          </div>
          <div className="mt-auto flex justify-center pt-3">
            <Link
              href={path(locale, `/products/${product.handle}`)}
              className="inline-flex rounded-[2px] bg-[#c5a059] px-3 py-1.5 text-xs font-semibold text-[#083534]"
            >
              {t.viewProduct}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (feature) {
    return (
      <div className="flex h-full w-full flex-col text-left text-[#f7f2ea]">
        <Link
          href={path(locale, `/products/${product.handle}`)}
          className="relative block aspect-square overflow-hidden"
        >
          {img ? (
            <Image
              src={img.url}
              alt={img.alt}
              fill
              sizes="260px"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center bg-[#0e4544] text-[#f7f2ea]/70">
              {t.brand}
            </div>
          )}
        </Link>
        <div className="flex flex-1 flex-col bg-[#284747] px-3 pb-4 pt-3 md:px-4 md:pb-5 md:pt-4">
          <h3 className="font-serif text-lg font-medium leading-6 md:min-h-14 md:text-[22px] md:leading-7">
            {displayName}
          </h3>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs tracking-[0.08em] text-[#c5a059] md:text-sm md:tracking-[0.12em]">
                ★★★★★{" "}
                <span className="tracking-normal text-[#f7f2ea]/80">({product.reviewCount})</span>
              </p>
              <p className={`mt-1 text-sm md:text-[15px] ${inStock ? "text-[#f7f2ea]" : "text-[#f7f2ea]/70"}`}>
                {priceLabel}
              </p>
            </div>
            <button
              type="button"
              aria-label={t.wishlist}
              onClick={onHeartClick}
              className="shrink-0"
            >
              {heartIcon({ width: 25, height: 22 })}
            </button>
          </div>
          <div className="mt-auto flex justify-center pt-4">
            <Link
              href={path(locale, `/products/${product.handle}`)}
              className="inline-flex rounded-[2px] bg-[#c5a059] px-5 py-[6.5px] text-sm font-semibold text-[#083534]"
            >
              {t.viewProduct}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (slider) {
    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/20 bg-white/5 text-left text-[#f7f2ea]">
        <Link
          href={path(locale, `/products/${product.handle}`)}
          className="relative block aspect-square overflow-hidden bg-[#083534]"
        >
          {img ? (
            <Image
              src={img.url}
              alt={img.alt}
              fill
              sizes="(max-width: 768px) 50vw, 300px"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-muted">{t.brand}</div>
          )}
          {badges}
        </Link>
        <span className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-[#083534]/55">
          {heart}
        </span>
        <div className="flex flex-1 flex-col px-4 pb-4 pt-4">
          <h3 className="font-serif text-xl font-medium leading-7">
            {displayName}
          </h3>
          <p className="mt-1.5 text-sm tracking-[0.12em] text-[#c5a059]">
            ★★★★★ <span className="tracking-normal text-[#f7f2ea]/70">({product.reviewCount})</span>
          </p>
          <p className={`mt-2 text-lg font-semibold ${inStock ? "text-[#c5a059]" : "text-[#f7f2ea]/70"}`}>
            {priceLabel}
          </p>
          <div className="mt-auto flex justify-center pt-4">
            <Link
              href={path(locale, `/products/${product.handle}`)}
              className="btn-green w-full text-center"
            >
              {t.viewPerfume}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group relative flex h-full flex-col rounded-2xl bg-bg-2 p-3">
      {heart}
      <Link href={path(locale, `/products/${product.handle}`)} className="flex min-h-0 flex-1 flex-col">
        <div className="relative overflow-hidden rounded-xl bg-white">
          <div className="relative aspect-square">
            {img ? (
              <Image
                src={img.url}
                alt={img.alt}
                fill
                sizes="(min-width: 768px) 25vw, 50vw"
                className="object-contain p-4 transition duration-500 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-muted">{t.brand}</div>
            )}
          </div>
          <div className="absolute left-1.5 top-1.5 flex flex-col items-start gap-1 sm:left-2.5 sm:top-2.5 sm:gap-1.5">
            {product.featured ? <span className={badgeClass}>Best Seller</span> : null}
            {product.isNew ? <span className={badgeClass}>New</span> : null}
            {product.onSale ? (
              <span className={`${badgeBase} bg-sale`}>{product.discountLabel ?? "Sale"}</span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-1 flex-col px-1 pb-3 pt-3">
          {product.brand ? <p className="text-xs font-bold uppercase tracking-wide">{product.brand}</p> : null}
          <h3 className="mt-1 font-serif text-lg">{product.title}</h3>
          <p className="mt-1 text-sm text-star">
            ★★★★★ <span className="text-muted">({product.reviewCount})</span>
          </p>
          <p className={`mt-1 text-sm font-medium ${inStock ? "" : "text-[#9a6b6b]"}`}>
            {priceLabel}
          </p>
          <p className="mt-auto pt-3 text-center text-[11px] font-semibold uppercase tracking-[0.16em] text-gold group-hover:underline">
            {t.viewPerfume}
          </p>
        </div>
      </Link>
    </div>
  );
}
