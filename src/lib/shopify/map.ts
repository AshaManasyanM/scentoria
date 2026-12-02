import { discountPercent } from "../format";
import { sellablePriceRange } from "../product-price";
import type { Money, Product, StatBar } from "../types";
import {
  defaultLongevity,
  defaultSeason,
  defaultSillage,
  defaultTimeOfDay,
  noteKeys,
} from "./mock";

type ShopifyMetaobjectRef = {
  handle?: string | null;
  fields?: { key: string; value?: string | null }[] | null;
};

type ShopifyCategoryMetafield = {
  key?: string | null;
  type?: string | null;
  value?: string | null;
  reference?: ShopifyMetaobjectRef | null;
  references?: { nodes?: (ShopifyMetaobjectRef | null)[] | null } | null;
} | null;

type ShopifyProduct = {
  id: string;
  handle: string;
  title: string;
  description: string;
  vendor: string;
  productType?: string | null;
  tags: string[];
  season?: ShopifyCategoryMetafield;
  occasion?: ShopifyCategoryMetafield;
  targetGender?: ShopifyCategoryMetafield;
  featuredImage?: { url: string; altText?: string | null } | null;
  images?: { nodes: { url: string; altText?: string | null }[] };
  priceRange: {
    minVariantPrice: Money;
    maxVariantPrice: Money;
  };
  variants: {
    nodes: {
      id: string;
      title: string;
      availableForSale: boolean;
      quantityAvailable?: number | null;
      price: Money;
      compareAtPrice?: Money | null;
      image?: { url: string; altText?: string | null } | null;
    }[];
  };
};

function metaobjectLabel(entry: ShopifyMetaobjectRef | null | undefined) {
  if (!entry) return "";
  const fields = entry.fields ?? [];
  for (const key of ["name", "label", "display_name", "display name", "value", "title"]) {
    const match = fields.find((field) => field.key.toLowerCase() === key)?.value?.trim();
    if (match) return match;
  }
  const handle = entry.handle?.trim();
  if (!handle) return "";
  return handle.replace(/[-_]+/g, " ");
}

/** Read Shopify category metafield labels (Season / Occasion / Target gender). */
export function labelsFromCategoryMetafield(metafield: ShopifyCategoryMetafield | undefined): string[] {
  if (!metafield) return [];
  const labels: string[] = [];
  const push = (value: string) => {
    const text = value.trim();
    if (text && !labels.some((item) => item.toLowerCase() === text.toLowerCase())) labels.push(text);
  };

  for (const node of metafield.references?.nodes ?? []) {
    const label = metaobjectLabel(node);
    if (label) push(label);
  }
  const single = metaobjectLabel(metafield.reference);
  if (single) push(single);

  const raw = metafield.value?.trim() ?? "";
  if (raw && !raw.startsWith("gid://") && !raw.startsWith("[")) push(raw);
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string" && !item.startsWith("gid://")) push(item);
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return labels;
}

function categoryFilterLabels(product: Pick<ShopifyProduct, "season" | "occasion" | "targetGender">) {
  return [
    ...labelsFromCategoryMetafield(product.season),
    ...labelsFromCategoryMetafield(product.occasion),
    ...labelsFromCategoryMetafield(product.targetGender),
  ];
}

const storeVendors = new Set(["мой магазин", "my store"]);

export function brandFromVendor(vendor: string) {
  const name = vendor.trim();
  if (!name || storeVendors.has(name.toLowerCase())) return "";
  return name;
}

export function brandHandle(brand: string) {
  return brand.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

const menGenderTags = new Set(["men", "man", "male", "homme", "masculin"]);
const womenGenderTags = new Set(["women", "woman", "female", "femme", "feminin", "féminin"]);
const unisexGenderTags = new Set(["unisex", "unysex"]);

/** Every gender signal on the product (Female + Unisex → both women and unisex). */
export function genderKeysFromTags(tags: string[]): Array<"men" | "women" | "unisex"> {
  const lower = tags.map((tag) => tag.toLowerCase().trim());
  const keys: Array<"men" | "women" | "unisex"> = [];
  if (lower.some((tag) => menGenderTags.has(tag))) keys.push("men");
  if (lower.some((tag) => womenGenderTags.has(tag))) keys.push("women");
  if (lower.some((tag) => unisexGenderTags.has(tag))) keys.push("unisex");
  return keys;
}

function genderFromTags(tags: string[]): Product["gender"] {
  const keys = genderKeysFromTags(tags);
  // Badge: prefer an explicit Male/Female over Unisex-only when both are set.
  if (keys.includes("men") && !keys.includes("women")) return "men";
  if (keys.includes("women") && !keys.includes("men")) return "women";
  if (keys.includes("men") && keys.includes("women")) return "unisex";
  if (keys.includes("unisex")) return "unisex";
  return "all";
}

function bareTag(tag: string) {
  return tag.trim().toLowerCase().replace(/^note:/, "").replace(/:\d{1,3}$/, "");
}

function notesFromTags(tags: string[]): string[] {
  const lower = tags.map(bareTag);
  return noteKeys.filter((note) => lower.includes(note));
}

const seasonKeys = ["winter", "spring", "summer", "autumn"] as const;

function normalizeSeasonKey(value: string) {
  const season = value.toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
  if (season === "fall") return "autumn";
  return seasonKeys.find((key) => key === season) ?? "";
}

/** Accept Spring/Summer or Fall/Winter product tags as both seasons. */
function seasonsFromComboTag(value: string): string[] {
  const season = value.toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
  if (/spring\s*summer|summer\s*spring/.test(season)) return ["spring", "summer"];
  if (/(?:fall|autumn)\s*winter|winter\s*(?:fall|autumn)/.test(season)) return ["autumn", "winter"];
  return [];
}

function weightedSeasonTags(tags: string[]) {
  const values = new Map<string, number>();
  for (const tag of tags) {
    const parts = tag.split(":").map((part) => part.trim());
    if (parts.length < 3 || parts[0].toLowerCase() !== "season") continue;
    const name = parts.slice(1, -1).join(" ");
    const level = Number(parts[parts.length - 1]);
    if (!Number.isFinite(level)) continue;
    const keys = seasonsFromComboTag(name);
    const single = normalizeSeasonKey(name);
    for (const key of keys.length ? keys : single ? [single] : []) {
      values.set(key, Math.min(100, Math.max(0, Math.round(level))));
    }
  }
  return values;
}

function seasonsFromTags(tags: string[]): string[] {
  const found = new Set<string>();
  for (const tag of tags) {
    const bare = bareTag(tag);
    for (const key of seasonsFromComboTag(bare)) found.add(key);
    const key = normalizeSeasonKey(bare);
    if (key) found.add(key);
  }
  const weighted = weightedSeasonTags(tags);
  if (weighted.size) {
    const max = Math.max(...weighted.values());
    const floor = Math.max(25, Math.round(max * 0.55));
    for (const [key, level] of weighted) {
      if (level >= floor) found.add(key);
    }
  }
  return seasonKeys.filter((key) => found.has(key));
}

const systemTags = new Set(["men", "male", "women", "female", "unisex", "bestseller", "best-seller", "new", "sale"]);
const accordNames = new Set<string>([...noteKeys, "amber", "balsamic", "smoky", "warm spicy", "oud"]);

const CONCENTRATION_PATTERNS: { match: RegExp; label: string }[] = [
  { match: /\bextrait(?:\s+de\s+parfum)?\b|\bpure\s+perfume\b|\bperfume\s+extrait\b/i, label: "Extrait de Parfum" },
  { match: /\beau\s*de\s*parfum\b|\bedp\b/i, label: "Eau de Parfum" },
  { match: /\beau\s*de\s*toilette\b|\bedt\b/i, label: "Eau de Toilette" },
  { match: /\beau\s*de\s*cologne\b|\bedc\b|\bcologne\b/i, label: "Eau de Cologne" },
  { match: /\beau\s*fra[iî]che\b/i, label: "Eau Fraîche" },
  { match: /\bparfum\b(?!\s)/i, label: "Parfum" },
];

function titleCaseWords(value: string) {
  return value
    .split(/[\s/_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function looksLikeConcentration(value: string) {
  return CONCENTRATION_PATTERNS.some((item) => item.match.test(value));
}

export function concentrationFromProduct(productType: string | null | undefined, tags: string[]) {
  const type = (productType || "").trim();
  for (const item of CONCENTRATION_PATTERNS) {
    if (item.match.test(type)) return item.label;
  }
  for (const tag of tags) {
    for (const item of CONCENTRATION_PATTERNS) {
      if (item.match.test(tag)) return item.label;
    }
  }
  if (type && looksLikeConcentration(type)) return titleCaseWords(type);
  return "";
}

export function fragranceCategoryFromProduct(
  productType: string | null | undefined,
  tags: string[],
  notes: string[],
) {
  if (notes.length) {
    return notes
      .slice(0, 2)
      .map((note) => titleCaseWords(note))
      .join(" & ");
  }
  const type = (productType || "").trim();
  if (type && !looksLikeConcentration(type)) return titleCaseWords(type);

  const familyTags = tags
    .map(bareTag)
    .filter((tag) => noteKeys.includes(tag as (typeof noteKeys)[number]) || accordNames.has(tag));
  if (familyTags.length) {
    return [...new Set(familyTags)]
      .slice(0, 2)
      .map((tag) => titleCaseWords(tag))
      .join(" & ");
  }
  return "";
}

function accordsFromTags(tags: string[]) {
  const found: { name: string; level: number | null }[] = [];
  for (const tag of tags) {
    const raw = tag.trim().toLowerCase();
    const named = raw.startsWith("accord:") ? raw.slice("accord:".length).trim() : raw;
    const levelMatch = named.match(/^(.*):(\d{1,3})$/);
    const name = (levelMatch ? levelMatch[1] : named).trim().replace(/-/g, " ");
    const level = levelMatch ? Math.min(100, Math.max(12, Number(levelMatch[2]))) : null;
    if (!name || systemTags.has(name)) continue;
    if (!raw.startsWith("accord:") && !accordNames.has(name)) continue;
    const existing = found.find((item) => item.name === name);
    if (existing) {
      if (level !== null) existing.level = level;
      continue;
    }
    found.push({ name, level });
  }
  return found;
}

function statsFromTags(tags: string[], prefix: string, defaults: StatBar[]): StatBar[] {
  const values = new Map<string, number>();
  for (const tag of tags) {
    const parts = tag.split(":").map((part) => part.trim());
    if (parts.length < 3 || parts[0].toLowerCase() !== prefix) continue;
    const name = parts.slice(1, -1).join(" ").toLowerCase().replace(/-/g, " ");
    const level = Number(parts[parts.length - 1]);
    if (!name || !Number.isFinite(level)) continue;
    const key = prefix === "season" ? normalizeSeasonKey(name) || name : name;
    values.set(key, Math.min(100, Math.max(0, Math.round(level))));
  }
  if (prefix === "season" && !values.size) {
    const plain = seasonsFromTags(tags);
    if (plain.length) {
      for (const key of seasonKeys) values.set(key, plain.includes(key) ? 70 : 10);
    }
  }
  if (!values.size) return defaults;
  return defaults.map((item) => ({
    ...item,
    value: values.get(normalizeSeasonKey(item.label) || item.label.toLowerCase()) ?? item.value,
  }));
}

export function mapProduct(p: ShopifyProduct): Product {
  const shopTags = p.tags ?? [];
  // Category metafields (Season / Occasion / Target gender) feed the same filter matchers as tags.
  const tags = [...shopTags, ...categoryFilterLabels(p)];
  const images = (p.images?.nodes?.length
    ? p.images.nodes
    : p.featuredImage
      ? [p.featuredImage]
      : []
  ).map((img) => ({ url: img.url, alt: img.altText || p.title }));

  const lower = tags.map((t) => t.toLowerCase());
  const discounts = p.variants.nodes
    .map((variant) => (variant.compareAtPrice?.amount ? discountPercent(variant.price, variant.compareAtPrice) : null))
    .filter((percent): percent is number => percent != null && percent > 0);
  const maxDiscount = discounts.length ? Math.max(...discounts) : 0;
  const notes = notesFromTags(tags);
  const accords = accordsFromTags(tags);
  const concentration = concentrationFromProduct(p.productType, tags);
  const rankedAccords = [...accords].sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  const fragranceFromAccords = rankedAccords
    .slice(0, 2)
    .map((accord) => titleCaseWords(accord.name))
    .join(" & ");
  const fragranceCategory =
    fragranceFromAccords || fragranceCategoryFromProduct(p.productType, tags, notes);

  const variants = p.variants.nodes.map((v) => ({
    id: v.id,
    title: v.title,
    available: v.availableForSale,
    quantity: typeof v.quantityAvailable === "number" ? v.quantityAvailable : null,
    price: v.price,
    compareAtPrice: v.compareAtPrice?.amount ? v.compareAtPrice : null,
    image: v.image?.url ? { url: v.image.url, alt: v.image.altText || v.title } : null,
  }));
  // Catalog prices start at $1 and use in-stock variants only (ignore OOS / $0 placeholders).
  const prices = sellablePriceRange(variants, p.priceRange.minVariantPrice, p.priceRange.maxVariantPrice);

  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    brand: brandFromVendor(p.vendor),
    description: p.description || "",
    tags,
    gender: genderFromTags(tags),
    concentration,
    fragranceCategory,
    notes,
    seasons: seasonsFromTags(tags),
    accords,
    images,
    variants,
    minPrice: prices.minPrice,
    maxPrice: prices.maxPrice,
    rating: 5,
    reviewCount: 0,
    featured: lower.includes("bestseller") || lower.includes("best-seller"),
    isNew: lower.includes("new"),
    onSale: maxDiscount > 0 || lower.includes("sale"),
    discountLabel: maxDiscount > 0 ? `-${maxDiscount}%` : lower.includes("sale") ? "10%+" : undefined,
    longevity: statsFromTags(tags, "longevity", defaultLongevity),
    season: statsFromTags(tags, "season", defaultSeason),
    sillage: statsFromTags(tags, "sillage", defaultSillage),
    timeOfDay: statsFromTags(tags, "time", defaultTimeOfDay),
  };
}
