import { cache } from "react";
import { productIsSellable, sellableMinAmount, sellablePrices } from "../product-price";
import type { Locale, Product, Testimonial } from "../types";
import { giftBoxHandle, hasStorefrontToken } from "./config";
import { storefrontFetch } from "./fetch";
import { publishedReviewSummaries, publishedReviews } from "./reviews";
import { brandHandle as brandHandleFromMap, genderKeysFromTags, mapProduct } from "./map";
import { mockProducts, mockTestimonials } from "./mock";
import { noteTiles } from "../note-tiles";
import { popularBrands } from "../popular-brands";
import {
  COLLECTIONS_QUERY,
  NOTES_QUERY,
  PRODUCT_BY_HANDLE_QUERY,
  PRODUCTS_QUERY,
  SEARCH_QUERY,
  SHOP_POLICIES_QUERY,
  SUGGEST_QUERY,
  TESTIMONIALS_QUERY,
} from "./queries";

async function attachReviews(products: Product[]) {
  const summaries = await publishedReviewSummaries(products.map((product) => product.handle));
  return products.map((product) => {
    const summary = summaries.get(product.handle);
    if (!summary?.count) return { ...product, rating: 0, reviewCount: 0 };
    return { ...product, rating: summary.rating, reviewCount: summary.count };
  });
}

export type CatalogSource = "shopify" | "sample" | "empty";

export type Catalog = {
  products: Product[];
  source: CatalogSource;
};

type ProductsData = {
  products: {
    pageInfo?: { hasNextPage: boolean; endCursor?: string | null };
    nodes: Parameters<typeof mapProduct>[0][];
  };
};

async function fetchAllProductNodes(locale: Locale) {
  type Node = Parameters<typeof mapProduct>[0];
  const nodes: Node[] = [];
  let cursor: string | undefined;
  // Storefront allows up to 250 per page — paginate until the catalog is complete.
  for (let page = 0; page < 20; page += 1) {
    const variables: { first: number; after?: string } = { first: 250 };
    if (cursor) variables.after = cursor;
    const data = (await storefrontFetch(PRODUCTS_QUERY, variables, { locale })) as ProductsData | null;
    const batch: Node[] = data?.products?.nodes ?? [];
    if (!batch.length) break;
    nodes.push(...batch);
    if (!data?.products?.pageInfo?.hasNextPage) break;
    const next: string | null | undefined = data.products.pageInfo.endCursor;
    if (!next) break;
    cursor = next;
  }
  return nodes;
}

const loadCatalog = cache(async (locale: Locale): Promise<Catalog> => {
  if (hasStorefrontToken()) {
    let nodes = await fetchAllProductNodes(locale);
    // English fallback when a market language is not enabled in Shopify.
    if (!nodes.length && locale !== "en") {
      nodes = await fetchAllProductNodes("en");
    }
    if (nodes.length) {
      const products = await attachReviews(nodes.filter((node) => node.handle !== giftBoxHandle).map(mapProduct));
      return { products, source: products.length ? "shopify" : "empty" };
    }
    return { products: [], source: "empty" };
  }
  return { products: await attachReviews(mockProducts), source: "sample" };
});

export async function getCatalog(locale: Locale = "en"): Promise<Catalog> {
  return loadCatalog(locale);
}

export async function getProduct(handle: string, locale: Locale = "en"): Promise<Product | undefined> {
  if (handle === giftBoxHandle) return undefined;
  const { products, source } = await getCatalog(locale);
  const local = products.find((p) => p.handle === handle);
  if (local) return local;
  if (source === "sample") return undefined;

  let data = await storefrontFetch<{
    product: Parameters<typeof mapProduct>[0] | null;
  }>(PRODUCT_BY_HANDLE_QUERY, { handle }, { locale });
  if (!data?.product && locale !== "en") {
    data = await storefrontFetch<{
      product: Parameters<typeof mapProduct>[0] | null;
    }>(PRODUCT_BY_HANDLE_QUERY, { handle }, { locale: "en" });
  }
  if (!data?.product) return undefined;
  return (await attachReviews([mapProduct(data.product)]))[0];
}

function productMatchesTextQuery(product: Product, raw: string) {
  const needle = raw.trim().toLowerCase();
  if (!needle) return true;
  const tokens = needle.split(/\s+/).filter(Boolean);
  const haystack = [
    product.title,
    product.brand,
    product.handle,
    product.concentration,
    product.fragranceCategory,
    ...product.tags,
    ...product.notes,
    ...product.accords.map((accord) => accord.name),
    ...product.variants.map((variant) => variant.title),
  ]
    .join(" ")
    .toLowerCase();
  if (haystack.includes(needle)) return true;
  return tokens.every((token) => haystack.includes(token));
}

export async function searchProducts(query: string, locale: Locale = "en"): Promise<Product[]> {
  const raw = query.trim();
  const q = raw.toLowerCase();
  if (!q) return [];

  if (hasStorefrontToken()) {
    const data = await storefrontFetch<{
      search: { edges: { node: Parameters<typeof mapProduct>[0] }[] };
    }>(SEARCH_QUERY, { query: raw }, { locale });
    if (data?.search?.edges) {
      return await attachReviews(
        data.search.edges
          .map((e) => e.node)
          .filter((node) => node && node.handle !== giftBoxHandle)
          .map(mapProduct),
      );
    }
  }

  const { products } = await getCatalog(locale);
  return products.filter((product) => productMatchesTextQuery(product, raw));
}

/** Full-store search when possible, then keep only products that still match active filters. */
export async function catalogProductsForQuery(
  products: Product[],
  textQuery: string,
  locale: Locale = "en",
): Promise<Product[]> {
  const raw = textQuery.trim();
  if (!raw) return products;

  const remote = await searchProducts(raw, locale);
  const local = products.filter((product) => productMatchesTextQuery(product, raw));
  const byHandle = new Map<string, Product>();
  for (const product of [...remote, ...local]) {
    if (!byHandle.has(product.handle)) byHandle.set(product.handle, product);
  }
  return [...byHandle.values()];
}

export type ProductSuggestion = {
  handle: string;
  title: string;
  image?: string;
  brand?: string;
};

function scoreSuggestion(product: { title: string; brand?: string; tags?: string[] }, q: string) {
  const title = product.title.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  const words = title.split(/[^a-z0-9à-öø-ÿ]+/i).filter(Boolean);
  if (title === q) return 100;
  if (title.startsWith(q)) return 90;
  if (tokens.length > 1 && tokens.every((token) => title.includes(token))) return 85;
  if (words.some((word) => word.startsWith(q))) return 80;
  if (title.includes(q)) return 65;
  if (tokens.length === 1 && (product.brand || "").toLowerCase().includes(q)) return 35;
  if (tokens.length === 1 && (product.tags || []).some((tag) => tag.toLowerCase().includes(q))) return 20;
  return 0;
}

function rankSuggestions(
  products: { handle: string; title: string; image?: string; brand?: string; tags?: string[] }[],
  q: string,
  limit: number,
): ProductSuggestion[] {
  return products
    .map((product) => {
      const score = scoreSuggestion(product, q);
      if (!score) return null;
      return {
        score,
        handle: product.handle,
        title: product.title,
        image: product.image,
        brand: product.brand,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map(({ handle, title, image, brand }) => ({ handle, title, image, brand }));
}

export async function suggestProducts(
  query: string,
  limit = 8,
  locale: Locale = "en",
): Promise<ProductSuggestion[]> {
  const raw = query.trim();
  const q = raw.toLowerCase();
  if (q.length < 1) return [];

  // Name suggestions are title-based: only show perfumes whose name actually matches.
  const { products } = await getCatalog(locale);
  const local = rankSuggestions(
    products.map((product) => ({
      handle: product.handle,
      title: product.title,
      image: product.images[0]?.url,
      brand: product.brand,
      tags: product.tags,
    })),
    q,
    limit,
  );
  if (local.length) return local;

  if (!hasStorefrontToken()) return [];

  try {
    const data = await storefrontFetch<{
      search: { edges: { node: { handle: string; title: string; featuredImage?: { url: string } | null } | null }[] };
    }>(SUGGEST_QUERY, { query: raw, first: Math.max(limit * 3, 16) }, { fresh: true, locale });
    return rankSuggestions(
      (data?.search?.edges || [])
        .map((edge) => edge.node)
        .filter((node): node is NonNullable<typeof node> => Boolean(node?.handle && node?.title && node.handle !== giftBoxHandle))
        .map((node) => ({
          handle: node.handle,
          title: node.title,
          image: node.featuredImage?.url || undefined,
        })),
      q,
      limit,
    );
  } catch {
    return [];
  }
}

export function uniqueBrands(products: Product[]) {
  const byKey = new Map<string, string>();
  for (const product of products) {
    const name = product.brand?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

export type ShopBrand = {
  name: string;
  handle: string;
  logo?: string;
  description: string;
};

const hiddenCollections = new Set(["frontpage"]);

function brandLogo(fields: NoteField[]) {
  const imageKeys = new Set(["logo", "image", "photo", "picture"]);
  const field = fields.find((item) => imageKeys.has(item.key.toLowerCase()));
  return field?.reference?.image?.url || field?.reference?.url || (field?.value?.startsWith("http") ? field.value : "");
}

export async function getBrands(locale: Locale = "en"): Promise<ShopBrand[]> {
  const localLogos = new Map<string, string>(popularBrands.map((brand) => [brand.handle, brand.logo]));
  const fallback = popularBrands.map((brand) => ({
    name: brand.name,
    handle: brand.handle,
    logo: brand.logo,
    description: "",
  }));

  if (!hasStorefrontToken()) return fallback;

  const [collectionsData, metaData] = await Promise.all([
    storefrontFetch<{
      collections: {
        nodes: { handle: string; title: string; description: string; image?: { url: string } | null }[];
      };
    }>(COLLECTIONS_QUERY, { first: 100 }, { locale }),
    storefrontFetch<{
      metaobjects: { nodes: { handle: string; fields: NoteField[] }[] };
    }>(NOTES_QUERY, { type: "brand", first: 100 }, { locale }),
  ]);

  const byHandle = new Map<string, ShopBrand>();

  for (const collection of collectionsData?.collections?.nodes ?? []) {
    if (!collection.title.trim() || hiddenCollections.has(collection.handle)) continue;
    byHandle.set(collection.handle, {
      name: collection.title.trim(),
      handle: collection.handle,
      logo: collection.image?.url || localLogos.get(collection.handle),
      description: collection.description.trim(),
    });
  }

  for (const entry of metaData?.metaobjects?.nodes ?? []) {
    const name = metaValue(entry.fields, ["name", "title", "label"]) || entry.handle;
    if (!name.trim()) continue;
    const handle = entry.handle || brandHandle(name);
    const existing = byHandle.get(handle);
    const logo = brandLogo(entry.fields) || existing?.logo || localLogos.get(handle);
    const description = metaValue(entry.fields, ["description", "body", "text"]) || existing?.description || "";
    byHandle.set(handle, {
      name: name.trim(),
      handle,
      logo,
      description,
    });
  }

  const brands = [...byHandle.values()].sort((a, b) => a.name.localeCompare(b.name));
  return brands.length ? brands : fallback;
}

function metaValue(fields: { key: string; value?: string | boolean | number | null }[], keys: string[]) {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  const raw = fields.find((field) => wanted.has(field.key.toLowerCase()))?.value;
  if (raw === false || raw === 0) return "false";
  if (raw === true || raw === 1) return "true";
  if (raw == null) return "";
  return String(raw).trim();
}

export async function getHomeReviews(products: Product[]): Promise<Testimonial[]> {
  const reviews = await publishedReviews();
  const titles = new Map(products.map((product) => [product.handle, product.title]));
  return reviews
    .filter((review) => review.body.trim())
    .map((review) => ({
      name: review.name || "Customer",
      product: titles.get(review.productHandle) || review.productHandle,
      text: review.body.trim(),
      date: review.createdAt,
    }));
}

export async function getTestimonials(): Promise<Testimonial[]> {
  if (!hasStorefrontToken()) return mockTestimonials;

  // Fresh fetch so Active/Draft toggles show up immediately on the homepage.
  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: { key: string; value: string }[] }[] };
  }>(TESTIMONIALS_QUERY, { type: "testimonial", first: 20 }, { fresh: true });

  // Storefront only returns Active entries. Empty Parfume/product is allowed.
  return (data?.metaobjects?.nodes ?? [])
    .map((entry) => ({
      name: metaValue(entry.fields, ["name", "author", "customer"]) || "Customer",
      product: metaValue(entry.fields, ["product", "perfume", "parfume", "title"]),
      text: metaValue(entry.fields, ["text", "quote", "review", "opinion"]),
      date: metaValue(entry.fields, ["date"]),
    }))
    .filter((item) => item.text.trim().length > 0);
}

const sectionNames = [
  "hero",
  "types",
  "bestsellers",
  "brands",
  "arrivals",
  "notes",
  "sale",
  "testimonials",
  "share",
  "faq",
  "about",
] as const;
export type SectionName = (typeof sectionNames)[number];

export const getSectionVisibility = cache(async () => {
  const visible = Object.fromEntries(sectionNames.map((name) => [name, true])) as Record<SectionName, boolean>;
  if (!hasStorefrontToken()) return visible;

  // Preferred: metaobject type "section", handle = section name, field visible/show/enabled = true|false
  const named = await sectionEntries("section", true);
  for (const entry of named) {
    if (!sectionNames.includes(entry.handle as SectionName)) continue;
    const value = sectionFlag(entry);
    if (value !== null) visible[entry.handle as SectionName] = value;
  }

  // Fallback: a metaobject whose type matches the section name (e.g. type "notes") with a visibility field
  await Promise.all(
    sectionNames.map(async (name) => {
      if (named.some((entry) => entry.handle === name && sectionFlag(entry) !== null)) return;
      const entries = await sectionEntries(name === "faq" ? "faqs" : name, true);
      for (const entry of entries) {
        const flag = sectionFlag(entry);
        if (flag === null) continue;
        visible[name] = flag;
        break;
      }
    }),
  );

  return visible;
});

export async function isSectionVisible(name: SectionName) {
  return (await getSectionVisibility())[name];
}

async function sectionEntries(type: string, fresh = false) {
  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: { key: string; value: string | boolean | null }[] }[] };
  }>(TESTIMONIALS_QUERY, { type, first: 20 }, fresh ? { fresh: true } : undefined);
  return data?.metaobjects?.nodes ?? [];
}

function sectionFlag(entry: { fields: { key: string; value?: string | boolean | number | null }[] }) {
  // Prefer explicit visibility flags; `section` is legacy and may hold a label like "section".
  for (const key of ["visible", "show", "enabled", "section"] as const) {
    const value = metaValue(entry.fields, [key]).toLowerCase();
    if (!value) continue;
    if (["false", "no", "0", "off", "hide"].includes(value)) return false;
    if (["true", "yes", "1", "on", "show"].includes(value)) return true;
    // Skip unrecognized labels (e.g. section = "section").
  }
  return null;
}

const contactEmail = "support@scentoriaprive.com";

export async function getContactEmail() {
  return contactEmail;
}

export type ShopPolicy = {
  handle: string;
  title: string;
  body: string;
};

const policyOrder = ["privacy-policy", "refund-policy", "shipping-policy", "terms-of-service"] as const;

export const getShopPolicies = cache(async (locale: Locale = "en"): Promise<ShopPolicy[]> => {
  if (!hasStorefrontToken()) return [];
  const data = await storefrontFetch<{
    shop: {
      privacyPolicy: { title: string; handle: string; body: string } | null;
      refundPolicy: { title: string; handle: string; body: string } | null;
      shippingPolicy: { title: string; handle: string; body: string } | null;
      termsOfService: { title: string; handle: string; body: string } | null;
    };
  }>(SHOP_POLICIES_QUERY, undefined, { locale });
  if (!data?.shop) return [];
  const list = [
    data.shop.privacyPolicy,
    data.shop.refundPolicy,
    data.shop.shippingPolicy,
    data.shop.termsOfService,
  ]
    .filter((policy): policy is { title: string; handle: string; body: string } => Boolean(policy?.handle && policy.body?.trim()))
    .map((policy) => ({
      handle: policy.handle,
      title: policy.title,
      body: policy.body,
    }));
  return [...list].sort((a, b) => {
    const ai = policyOrder.indexOf(a.handle as (typeof policyOrder)[number]);
    const bi = policyOrder.indexOf(b.handle as (typeof policyOrder)[number]);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
});

export async function getShopPolicy(handle: string, locale: Locale = "en") {
  const policies = await getShopPolicies(locale);
  return policies.find((policy) => policy.handle === handle) ?? null;
}

export async function getFaqs(locale: Locale = "en"): Promise<{ question: string; answer: string }[]> {
  if (!hasStorefrontToken()) return [];

  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: { key: string; value: string }[] }[] };
  }>(TESTIMONIALS_QUERY, { type: "faq", first: 50 }, { locale });

  return (data?.metaobjects?.nodes ?? [])
    .map((entry) => ({
      question: metaValue(entry.fields, ["question", "q", "title"]),
      answer: metaValue(entry.fields, ["answer", "a", "text", "body"]),
    }))
    .filter((item) => item.question && item.answer);
}

export type ShopNote = {
  key: string;
  label: string;
  image: string;
};

type NoteField = {
  key: string;
  value: string;
  reference?: { image?: { url: string } | null; url?: string | null } | null;
};

function noteImage(fields: NoteField[]) {
  const imageKeys = new Set(["image", "photo", "picture"]);
  const field = fields.find((item) => imageKeys.has(item.key.toLowerCase()));
  return field?.reference?.image?.url || field?.reference?.url || (field?.value?.startsWith("http") ? field.value : "");
}

export type HeroSlideTheme = "dark" | "light";

export type HeroSlide = {
  url: string;
  alt: string;
  title?: string;
  description?: string;
  buttonText?: string;
  buttonHref?: string;
  /** dark = green text (light images); light = cream text (dark images) */
  theme: HeroSlideTheme;
};

function parseHeroTheme(value: string): HeroSlideTheme {
  const theme = value.trim().toLowerCase().replace(/['"]/g, "");
  if (["light", "white", "cream"].includes(theme)) return "light";
  return "dark";
}

const fallbackHeroSlides: HeroSlide[] = [
  {
    url: "/hero/citrus.jpg",
    alt: "Solune Citrus Mist",
    title: "Your Favorite Scent, Wherever You Go",
    description: "Luxury fragrances in elegant travel atomizers.",
    buttonText: "Explore the Collection",
    buttonHref: "/products",
    theme: "dark",
  },
  { url: "/hero/amber.jpg", alt: "Noirvale Amber Wood", theme: "dark" },
  { url: "/hero/rose.jpg", alt: "Aurelia Rose Velour", theme: "dark" },
];

export async function getHeroSlides(): Promise<HeroSlide[]> {
  if (!hasStorefrontToken()) return fallbackHeroSlides;

  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: NoteField[] }[] };
  }>(NOTES_QUERY, { type: "slide", first: 20 });

  const entries = data?.metaobjects?.nodes ?? [];
  if (!entries.length) return fallbackHeroSlides;

  return entries
    .filter((entry) => sectionFlag(entry) !== false)
    .map((entry, index) => {
      const orderRaw = metaValue(entry.fields, ["order", "position", "sort"]);
      const order = Number(orderRaw);
      const title = metaValue(entry.fields, ["title", "headline", "heading"]);
      const description = metaValue(entry.fields, ["description", "body", "subtitle", "text"]);
      const buttonText = metaValue(entry.fields, [
        "button text",
        "button_text",
        "buttontext",
        "cta",
        "cta_text",
        "button",
      ]);
      const buttonHref = metaValue(entry.fields, [
        "button_link",
        "button link",
        "link",
        "url",
        "href",
        "cta_link",
      ]);
      return {
        url: noteImage(entry.fields),
        alt: metaValue(entry.fields, ["alt", "name", "caption"]) || title || "Scentoria Prive",
        title: title || undefined,
        description: description || undefined,
        buttonText: buttonText || undefined,
        buttonHref: buttonHref || undefined,
        theme: parseHeroTheme(metaValue(entry.fields, ["theme", "text_theme", "text theme", "tone"])),
        order: orderRaw && Number.isFinite(order) ? order : index,
      };
    })
    .filter((slide) => slide.url)
    .sort((a, b) => a.order - b.order)
    .map(({ order: _order, ...slide }) => slide);
}

export const pageBannerKeys = ["products", "sales", "brands", "about"] as const;
export type PageBannerKey = (typeof pageBannerKeys)[number];

export type PageBanner = {
  url: string;
  alt: string;
};

const fallbackPageBanners: Record<PageBannerKey, PageBanner> = {
  products: { url: "/hero/citrus.jpg", alt: "Perfumes" },
  sales: { url: "/hero/amber.jpg", alt: "Sales" },
  brands: { url: "/hero/amber.jpg", alt: "Brands" },
  about: { url: "/hero/rose.jpg", alt: "About" },
};

function pageBannerKey(handle: string, fields: NoteField[]): PageBannerKey | null {
  const raw = (metaValue(fields, ["page", "key", "slug"]) || handle).trim().toLowerCase();
  return pageBannerKeys.find((key) => key === raw) ?? null;
}

export const getPageBanners = cache(async (): Promise<Record<PageBannerKey, PageBanner>> => {
  const banners = { ...fallbackPageBanners };
  if (!hasStorefrontToken()) return banners;

  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: NoteField[] }[] };
  }>(NOTES_QUERY, { type: "page_banner", first: 20 });

  for (const entry of data?.metaobjects?.nodes ?? []) {
    if (sectionFlag(entry) === false) continue;
    const key = pageBannerKey(entry.handle, entry.fields);
    if (!key) continue;
    const url = noteImage(entry.fields);
    if (!url) continue;
    banners[key] = {
      url,
      alt: metaValue(entry.fields, ["alt", "name", "caption", "title"]) || banners[key].alt,
    };
  }
  return banners;
});

export async function getPageBanner(page: PageBannerKey): Promise<PageBanner> {
  const banners = await getPageBanners();
  return banners[page];
}

const filterGroupIds = ["gender", "brand", "season", "occasion", "size"] as const;
export type FilterGroupId = (typeof filterGroupIds)[number];
export type FilterChoice = { value: string; label: string };
export type CatalogFilterGroup = { id: FilterGroupId; title: string; items: FilterChoice[] };
export type ShopFilterConfig = Partial<Record<FilterGroupId, { title: string; items: FilterChoice[] }>>;

const filterGroupAliases: Record<string, FilterGroupId> = {
  brand: "brand",
  brands: "brand",
  vendor: "brand",
  vendors: "brand",
  "բրենդ": "brand",
  "բրենդեր": "brand",
  occasion: "occasion",
  occasions: "occasion",
  "ocasión": "occasion",
  ocasion: "occasion",
  "առիթ": "occasion",
  gender: "gender",
  genders: "gender",
  "սեռ": "gender",
  "género": "gender",
  genero: "gender",
  season: "season",
  seasons: "season",
  "սեզոն": "season",
  "սեզոններ": "season",
  temporada: "season",
  size: "size",
  sizes: "size",
  "չափս": "size",
  "չափսեր": "size",
};

function normalizeOccasionKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^occasion:\s*/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function filterShown(value: string) {
  if (!value) return true;
  return !["false", "no", "0", "off", "hide"].includes(value.toLowerCase());
}

function filterValue(group: FilterGroupId, value: string) {
  const text = value.trim();
  if (group === "gender") {
    const gender = text.toLowerCase();
    if (["men", "man", "male", "տղամարդ"].includes(gender)) return "men";
    if (["women", "woman", "female", "կին"].includes(gender)) return "women";
    if (["unisex", "յունիսեքս"].includes(gender)) return "unisex";
    return gender;
  }
  if (group === "size") {
    const size = text.toLowerCase();
    if (size === "travel" || /5\s*[-–]\s*10/.test(size)) return "travel";
    if (size === "medium" || /10\s*[-–]\s*100/.test(size)) return "medium";
    if (size === "large" || /100\s*ml\s*\+/.test(size)) return "large";
    return size;
  }
  if (group === "season") {
    const season = text.toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
    if (/spring\s*summer|summer\s*spring/.test(season)) return "spring-summer";
    if (/(?:fall|autumn)\s*winter|winter\s*(?:fall|autumn)/.test(season)) return "fall-winter";
    if (["winter", "ձմեռ", "invierno"].includes(season)) return "winter";
    if (["spring", "գարուն", "primavera"].includes(season)) return "spring";
    if (["summer", "ամառ", "verano"].includes(season)) return "summer";
    if (["autumn", "fall", "աշուն", "otoño", "otono"].includes(season)) return "autumn";
    return season;
  }
  if (group === "occasion") return normalizeOccasionKey(text);
  return text;
}

const knownSeasonKeys = new Set(["winter", "spring", "summer", "autumn", "spring-summer", "fall-winter"]);

/** Expand season filter values (including Spring/Summer, Fall/Winter) to product.season keys. */
function seasonMatchKeys(value: string): string[] {
  const key = filterValue("season", value.replace(/^season:\s*/i, ""));
  if (key === "spring-summer") return ["spring", "summer", "spring-summer"];
  if (key === "fall-winter") return ["autumn", "winter", "fall-winter"];
  return key && knownSeasonKeys.has(key) ? [key] : key ? [key] : [];
}

function productSeasonTagKeys(product: Product) {
  const keys = new Set<string>(product.seasons);
  for (const tag of product.tags) {
    const raw = tag.trim().replace(/^season:\s*/i, "");
    const normalized = filterValue("season", raw);
    // Only keep real season keys — ignore unrelated tags like "Date Night".
    if (knownSeasonKeys.has(normalized)) keys.add(normalized);
    for (const key of seasonMatchKeys(raw)) {
      if (knownSeasonKeys.has(key)) keys.add(key);
    }
  }
  return keys;
}

function productMatchesTagFilter(product: Product, values: string[], kind: "note" | "season" = "note") {
  if (!values.length) return true;
  if (kind === "season") {
    const tags = productSeasonTagKeys(product);
    return values.some((value) => seasonMatchKeys(value).some((key) => tags.has(key)));
  }
  const tags = product.tags.map((tag) => tag.toLowerCase());
  return values.some((value) => product.notes.includes(value) || tags.includes(value));
}

/** Match occasion filter values against product tags (e.g. Daily, Date Night, occasion:office). */
function productMatchesOccasionFilter(product: Product, values: string[]) {
  if (!values.length) return true;
  const tags = product.tags.map((tag) => normalizeOccasionKey(tag));
  return values.some((value) => {
    const needle = normalizeOccasionKey(value);
    return Boolean(needle) && tags.includes(needle);
  });
}

export function shopFiltersFromEntries(
  entries: { handle: string; fields: { key: string; value: string }[] }[],
): ShopFilterConfig {
  const grouped = new Map<FilterGroupId, { value: string; label: string; order: number; title: string }[]>();
  const seen = new Set<FilterGroupId>();
  entries.forEach((entry, index) => {
    const group = filterGroupAliases[metaValue(entry.fields, ["group", "type", "category", "filter"]).toLowerCase()];
    if (!group) return;
    const shown = filterShown(metaValue(entry.fields, ["show", "visible", "enabled"]));
    const label =
      metaValue(entry.fields, [
        "display_name",
        "display name",
        "displayname",
        "label",
        "name",
        "title",
      ]) || "";
    // Prefer explicit value; fall back to display name / handle so tags can match either.
    const rawValue = metaValue(entry.fields, ["value", "key"]) || label || entry.handle;
    const fromValue = filterValue(group, rawValue);
    const fromLabel = label ? filterValue(group, label) : "";
    const value =
      (group === "season" && knownSeasonKeys.has(fromLabel) ? fromLabel : "") ||
      fromValue ||
      fromLabel;
    if (!shown) {
      seen.add(group);
      return;
    }
    if (!value) return;
    seen.add(group);
    const orderRaw = metaValue(entry.fields, ["order", "position", "sort"]);
    const order = orderRaw && Number.isFinite(Number(orderRaw)) ? Number(orderRaw) : index;
    const items = grouped.get(group) ?? [];
    items.push({
      value,
      label: label || rawValue,
      order,
      title: metaValue(entry.fields, ["group_label", "heading"]),
    });
    grouped.set(group, items);
  });

  const config: ShopFilterConfig = {};
  for (const group of seen) {
    const items = grouped.get(group) ?? [];
    const sorted = [...items]
      .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
      .filter((item, index, list) => list.findIndex((other) => other.value === item.value) === index);
    config[group] = {
      title: sorted.find((item) => item.title)?.title ?? "",
      items: sorted.map(({ value, label }) => ({ value, label })),
    };
  }
  return config;
}

export const getShopFilters = cache(async (): Promise<ShopFilterConfig> => {
  if (!hasStorefrontToken()) return {};
  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: { key: string; value: string }[] }[] };
  }>(TESTIMONIALS_QUERY, { type: "filter", first: 250 });
  const entries = data?.metaobjects?.nodes ?? [];
  if (!entries.length) return {};
  return shopFiltersFromEntries(entries);
});

export function catalogFilterGroups(
  shop: ShopFilterConfig,
  titles: Record<FilterGroupId, string>,
  defaults: Partial<Record<FilterGroupId, FilterChoice[]>> = {},
): CatalogFilterGroup[] {
  return filterGroupIds.flatMap((id) => {
    const custom = shop[id];
    // Brand choices always come from storefront products (defaults), not manual filter metaobjects.
    // Occasion / season / gender options come from `filter` metaobjects when present.
    const items = id === "brand" ? (defaults.brand ?? []) : custom?.items.length ? custom.items : (defaults[id] ?? []);
    if (!items.length) return [];
    // Prefer localized UI titles so EN/HY/ES headings stay correct.
    return [{ id, title: titles[id] || custom?.title || id, items }];
  });
}

/** Brand filter choices from storefront products; prefer /brands display names when they match. */
export function catalogBrandFilterChoices(products: Product[], shopBrands: ShopBrand[] = []): FilterChoice[] {
  return uniqueBrands(products)
    .map((name) => {
      const match = shopBrands.find(
        (brand) =>
          brand.name.toLowerCase() === name.toLowerCase() ||
          brandHandleFromMap(brand.name) === brandHandleFromMap(name),
      );
      return { value: name, label: match?.name || name };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export type BottleColorOption = {
  key: string;
  label: string;
  image: string;
  sizes: string[];
};

export const getBottleColors = cache(async (): Promise<BottleColorOption[]> => {
  if (!hasStorefrontToken()) return [];
  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: NoteField[] }[] };
  }>(NOTES_QUERY, { type: "bottle_color", first: 50 });
  const entries = data?.metaobjects?.nodes ?? [];
  return entries
    .map((entry, index) => {
      const shown = filterShown(metaValue(entry.fields, ["show", "visible", "enabled"]));
      if (!shown) return null;
      const label = metaValue(entry.fields, ["label", "name", "title"]) || entry.handle;
      const key = (metaValue(entry.fields, ["value", "key"]) || entry.handle).trim().toLowerCase();
      const image = noteImage(entry.fields);
      if (!key || !label || !image) return null;
      const orderRaw = metaValue(entry.fields, ["order", "position", "sort"]);
      const order = orderRaw && Number.isFinite(Number(orderRaw)) ? Number(orderRaw) : index;
      const sizes = metaValue(entry.fields, ["sizes", "size", "variants"])
        .split(/[,|/]/)
        .map((item) => item.trim().toLowerCase().replace(/\s+/g, ""))
        .filter(Boolean);
      return { key, label, image, sizes, order };
    })
    .filter((item): item is BottleColorOption & { order: number } => Boolean(item))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    .map(({ key, label, image, sizes }) => ({ key, label, image, sizes }));
});

function normalizeBottleSize(value: string) {
  const compact = value.toLowerCase().replace(/\s+/g, "");
  const ml = compact.match(/(\d+(?:\.\d+)?)ml/);
  return ml ? `${ml[1]}ml` : compact;
}

export function bottleColorsForSize(colors: BottleColorOption[], variantTitle: string) {
  const title = normalizeBottleSize(variantTitle);
  if (!title) return [];
  return colors.filter((color) => {
    if (!color.sizes.length) return false;
    return color.sizes.some((size) => normalizeBottleSize(size) === title);
  });
}

export async function getNotes(): Promise<ShopNote[]> {
  const fallback = noteTiles.map((note) => ({
    key: note.key,
    label: "",
    image: note.image,
  }));

  if (!hasStorefrontToken()) return fallback;

  const data = await storefrontFetch<{
    metaobjects: { nodes: { handle: string; fields: NoteField[] }[] };
  }>(NOTES_QUERY, { type: "note", first: 50 });

  const notes = (data?.metaobjects?.nodes ?? [])
    .map((entry) => ({
      key: entry.handle,
      label: metaValue(entry.fields, ["name", "title", "label"]),
      image: noteImage(entry.fields) || fallback.find((note) => note.key === entry.handle)?.image || "",
    }))
    .filter((note) => note.label || note.key);

  return notes.length ? notes : fallback;
}

function asList(value?: string | string[]) {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((item) => item.split(",")).filter(Boolean);
}

function variantMl(title: string) {
  const match = title.match(/(\d+(?:\.\d+)?)\s*ml/i);
  return match ? Number(match[1]) : null;
}

export function productSizeKeys(product: Product) {
  const sizes = new Set<string>();
  for (const variant of product.variants) {
    const ml = variantMl(variant.title);
    if (ml == null) continue;
    if (ml >= 5 && ml <= 10) sizes.add("travel");
    if (ml > 10 && ml < 100) sizes.add("medium");
    if (ml >= 100) sizes.add("large");
  }
  return sizes;
}

export function productDiscountBucket(product: Product) {
  const match = product.discountLabel?.match(/(\d+)/);
  const percent = match ? Number(match[1]) : product.onSale ? 10 : null;
  if (percent == null) return null;
  const buckets = [10, 20, 30, 40, 50, 60, 70];
  return buckets.find((bucket) => percent >= bucket && percent < bucket + 10) ?? (percent >= 70 ? 70 : null);
}

export function catalogPriceBounds(products: Product[]) {
  const amounts = products.flatMap((product) => sellablePrices(product));
  if (!amounts.length) {
    return { min: 1, max: 1, currencyCode: products[0]?.minPrice.currencyCode ?? "USD" };
  }
  return {
    min: 1,
    max: Math.ceil(Math.max(...amounts)),
    currencyCode: products[0]?.minPrice.currencyCode ?? "USD",
  };
}

/** Match Men/Women/Unisex filters against all gender tags + Target gender metafield labels. */
function productMatchesGenderFilter(product: Product, genders: string[]) {
  if (!genders.length) return true;
  const keys = new Set(genderKeysFromTags(product.tags));
  if (product.gender === "men" || product.gender === "women" || product.gender === "unisex") {
    keys.add(product.gender);
  }
  // No gender signal → only show when no gender filter is active (already handled above).
  if (!keys.size) return product.gender === "all";
  return genders.some((gender) => keys.has(gender as "men" | "women" | "unisex"));
}

export function filterProducts(
  products: Product[],
  opts: {
    gender?: string | string[];
    brand?: string | string[];
    note?: string | string[];
    occasion?: string | string[];
    season?: string | string[];
    size?: string | string[];
    discount?: string | string[];
    minPrice?: string | number;
    maxPrice?: string | number;
    sale?: boolean;
    isNew?: boolean;
    featured?: boolean;
    sort?: string;
    query?: string;
  },
) {
  const genders = asList(opts.gender).filter((g) => g !== "all");
  const brands = asList(opts.brand);
  const notes = asList(opts.note).map((value) => value.toLowerCase());
  const occasions = asList(opts.occasion).map((value) => normalizeOccasionKey(value)).filter(Boolean);
  const seasons = asList(opts.season).map((value) => filterValue("season", value));
  const sizes = asList(opts.size);
  const discounts = asList(opts.discount);
  const minPrice = opts.minPrice != null && opts.minPrice !== "" ? Number(opts.minPrice) : null;
  const maxPrice = opts.maxPrice != null && opts.maxPrice !== "" ? Number(opts.maxPrice) : null;

  let list = products.filter((p) => {
    if (genders.length && !productMatchesGenderFilter(p, genders)) {
      return false;
    }
    if (brands.length && !brands.some((b) => p.brand.toLowerCase() === b.toLowerCase())) {
      return false;
    }
    if (!productMatchesTagFilter(p, notes, "note")) return false;
    if (!productMatchesOccasionFilter(p, occasions)) return false;
    if (!productMatchesTagFilter(p, seasons, "season")) return false;
    if (sizes.length && !sizes.some((size) => productSizeKeys(p).has(size))) return false;
    if (discounts.length) {
      const bucket = productDiscountBucket(p);
      if (bucket == null || !discounts.includes(String(bucket))) return false;
    }
    const amount = Number(p.minPrice.amount);
    if (minPrice != null && Number.isFinite(minPrice) && amount < minPrice) return false;
    if (maxPrice != null && Number.isFinite(maxPrice) && amount > maxPrice) return false;
    if (opts.sale && !p.onSale) return false;
    if (opts.isNew && !p.isNew) return false;
    if (opts.featured && !p.featured) return false;
    return true;
  });

  if (opts.query?.trim()) {
    list = list.filter((product) => productMatchesTextQuery(product, opts.query || ""));
  }

  if (opts.sort === "price-asc" || opts.sort === "price-desc") {
    // Price sorts only include sellable products ($1+ in-stock variants).
    list = list.filter(productIsSellable);
    list = [...list].sort((a, b) => {
      const left = sellableMinAmount(a);
      const right = sellableMinAmount(b);
      return opts.sort === "price-asc" ? left - right : right - left;
    });
  } else if (opts.sort === "name") {
    list = [...list].sort((a, b) => a.title.localeCompare(b.title));
  }
  return list;
}

export function exactSearchFacet(
  raw: string,
  brands: string[],
  notes: { key: string; label: string }[],
  genders: { value: string; label: string }[],
) {
  const query = raw.trim().toLowerCase();
  if (!query) return null;
  const brand = brands.find((item) => item.toLowerCase() === query);
  if (brand) return { brand };
  const note = notes.find((item) => item.key.toLowerCase() === query || item.label.toLowerCase() === query);
  if (note) return { note: note.key };
  const gender = genders.find((item) => item.value.toLowerCase() === query || item.label.toLowerCase() === query);
  if (gender) return { gender: gender.value };
  return null;
}

export const brandHandle = brandHandleFromMap;
