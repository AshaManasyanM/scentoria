import { CatalogBanner } from "@/components/catalog-banner";
import { CatalogPageHero } from "@/components/catalog-page-hero";
import { CatalogPagination } from "@/components/catalog-pagination";
import { ProductFilters } from "@/components/product-filters";
import { ProductGrid } from "@/components/product-grid";
import { catalogHref, catalogQuery, catalogSlice } from "@/lib/catalog-page";
import { getDict } from "@/lib/i18n";
import { localeFrom } from "@/lib/locale-params";
import { localizedFilterGroups } from "@/lib/filter-labels";
import {
  catalogBrandFilterChoices,
  catalogFilterGroups,
  catalogProductsForQuery,
  filterProducts,
  getBrands,
  getCatalog,
  getPageBanner,
  getShopFilters,
  isSectionVisible,
} from "@/lib/shopify/catalog";
import { redirect } from "next/navigation";
import { Suspense } from "react";

export default async function SalesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    gender?: string | string[];
    note?: string | string[];
    occasion?: string | string[];
    season?: string | string[];
    brand?: string | string[];
    size?: string | string[];
    sort?: string;
    new?: string;
    page?: string;
    q?: string;
  }>;
}) {
  const locale = await localeFrom(params);
  if (!(await isSectionVisible("sale"))) redirect(`/${locale}`);
  const query = await searchParams;
  const t = getDict(locale);
  const { products, source } = await getCatalog(locale);
  const shopBrands = await getBrands(locale);
  const saleProducts = filterProducts(products, { sale: true });
  const shopFilters = await getShopFilters();
  const groups = localizedFilterGroups(
    locale,
    catalogFilterGroups(
      shopFilters,
      {
        brand: t.filterBrand,
        occasion: t.filterOccasion,
        gender: t.filterGender,
        season: t.filterSeason,
        size: t.size,
      },
      {
        brand: catalogBrandFilterChoices(saleProducts, shopBrands),
        season: [
          { value: "winter", label: t.seasons.winter },
          { value: "spring", label: t.seasons.spring },
          { value: "summer", label: t.seasons.summer },
          { value: "autumn", label: t.seasons.autumn },
        ],
        gender: [
          { value: "men", label: t.men },
          { value: "women", label: t.women },
          { value: "unisex", label: t.unisex },
        ],
      },
    ),
  );
  const banner = await getPageBanner("sales");
  const textQuery = (Array.isArray(query.q) ? query.q[0] : query.q)?.trim() ?? "";
  const searched = await catalogProductsForQuery(products, textQuery, locale);
  const list = filterProducts(searched, {
    gender: query.gender,
    note: query.note,
    occasion: query.occasion,
    season: query.season,
    brand: query.brand,
    size: query.size,
    isNew: query.new === "1",
    sort: query.sort,
    sale: true,
  });
  const paging = catalogSlice(list, query.page);
  if (paging.needsRedirect) redirect(catalogHref(locale, "/sales", query, paging.page));
  const selectedGenders = Array.isArray(query.gender) ? query.gender : query.gender ? [query.gender] : [];
  const hasNarrowing =
    Boolean(textQuery) ||
    Boolean(query.note) ||
    Boolean(query.sort) ||
    query.new === "1" ||
    ["gender", "brand", "occasion", "season", "size"].some((key) => {
      const value = query[key as keyof typeof query];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    });

  return (
    <>
      <CatalogPageHero
        eyebrow={t.nav.sales}
        title={t.salesHero}
        subtitle={t.salesSub}
        image={banner.url}
        alt={banner.alt}
      />
      <CatalogBanner locale={locale} source={source} />

      <section id="catalog" className="bg-[#f7f2ea] px-4 py-10 md:px-8 md:py-16">
        <div className="mx-auto max-w-[min(100%,82.5rem)]">
          <Suspense fallback={null}>
            <ProductFilters locale={locale} groups={groups} basePath="/sales" />
          </Suspense>
          <ProductGrid
            products={paging.items}
            locale={locale}
            variant="catalog"
            emptyMessage={hasNarrowing ? t.noResultsCatalog : undefined}
            highlightGenders={selectedGenders
              .map((item) => item.toLowerCase())
              .filter((item): item is "men" | "women" | "unisex" =>
                item === "men" || item === "women" || item === "unisex",
              )}
          />
          <CatalogPagination
            locale={locale}
            page={paging.page}
            totalPages={paging.totalPages}
            basePath="/sales"
            query={catalogQuery(query)}
          />
        </div>
      </section>
    </>
  );
}
