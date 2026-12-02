import type { Money, Product, ProductVariant } from "@/lib/types";

/** Sellable variants only — ignore out of stock and prices under $1. */
export function variantIsSellable(variant: ProductVariant) {
  if (!variant.available) return false;
  if (variant.quantity != null && variant.quantity <= 0) return false;
  const amount = Number(variant.price.amount);
  return Number.isFinite(amount) && amount >= 1;
}

export function productIsSellable(product: Pick<Product, "variants">) {
  return product.variants.some(variantIsSellable);
}

export function sellablePrices(product: Pick<Product, "variants">) {
  return product.variants
    .filter(variantIsSellable)
    .map((variant) => Number(variant.price.amount))
    .filter((amount) => Number.isFinite(amount) && amount >= 1);
}

export function sellablePriceRange(
  variants: ProductVariant[],
  fallbackMin: Money,
  fallbackMax: Money,
): { minPrice: Money; maxPrice: Money } {
  const amounts = variants
    .filter(variantIsSellable)
    .map((variant) => Number(variant.price.amount))
    .filter((amount) => Number.isFinite(amount) && amount >= 1);
  if (!amounts.length) {
    return { minPrice: fallbackMin, maxPrice: fallbackMax };
  }
  const currencyCode =
    variants.find(variantIsSellable)?.price.currencyCode || fallbackMin.currencyCode || "USD";
  return {
    minPrice: { amount: String(Math.min(...amounts)), currencyCode },
    maxPrice: { amount: String(Math.max(...amounts)), currencyCode },
  };
}

export function sellableMinAmount(product: Pick<Product, "variants" | "minPrice">) {
  const amounts = sellablePrices(product);
  if (amounts.length) return Math.min(...amounts);
  const fallback = Number(product.minPrice.amount);
  return Number.isFinite(fallback) && fallback >= 1 ? fallback : Number.POSITIVE_INFINITY;
}
