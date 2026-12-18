"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CalendarCheck, CalendarDays, Grid2X2, MapPin, PackageCheck, Search, Sparkles } from "lucide-react";
import { cityByName, cityBySlug, type ListingCard as Listing, type ListingDetail } from "@rentsathi/shared";
import { useI18n } from "@/components/i18n-provider";
import { LocationPicker } from "@/components/location-picker";
import { placeParams, usePlace } from "@/components/place-provider";
import { CardSkeleton, ListingCard } from "@/components/listing-card";
import { EquipmentImage } from "@/components/equipment-image";
import { Alert, Button, Pill } from "@/components/ui";
import { Sheet } from "@/components/ui/sheet";
import { CategoryRail } from "@/components/category-rail";
import { SearchField } from "@/components/search-field";
import { SearchDates } from "@/components/search-dates";
import { winQuery, type Win } from "@/components/window-picker";
import { useCategories, useSearch, type Category, type SearchPage } from "@/lib/catalog";
import { api, catalogSignal } from "@/lib/api";
import { useRecentListings } from "@/lib/recent";
import { useCompare } from "@/lib/compare";
import { cityLabel, fmt, mediaUrl, money, titleOf } from "@/lib/format";

export type Kit = { id: string; slug: string; titleEn: string; titleUr: string | null; discountBps: number; city: string; area: string; itemCount: number; fromPrice: number; photos: { path: string; slug: string }[] };

type StorefrontProps = {
  categoriesSeed?: { items: Category[] };
  listingsSeed?: SearchPage;
  kitsSeed?: { items: Kit[] };
};

export default function Storefront({ categoriesSeed, listingsSeed, kitsSeed }: StorefrontProps) {
  const { t, locale } = useI18n();
  const { place, choosePlace } = usePlace();
  const router = useRouter();
  const categories = useCategories(categoriesSeed);
  const [window, setWindow] = useState<Win | null>(null);
  const [locationOpen, setLocationOpen] = useState(false);

  const city = place.city ? cityBySlug(place.city) : undefined;
  const location = city ? cityLabel(city.nameEn, locale) : t(place.lat === undefined ? "home.everywhere" : "search.nearMe");
  const localParams = placeParams(place);
  const nearby = useSearch(new URLSearchParams([...localParams, ["limit", "24"]]), true, localParams.size ? undefined : listingsSeed);
  const href = (extra?: Record<string, string>) => {
    const params = new URLSearchParams(localParams);
    if (extra) for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value);
    return `/search${params.size ? `?${params}` : ""}`;
  };
  const date = window && new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${window.date}T00:00:00Z`));
  const listings = nearby.isPlaceholderData ? [] : nearby.data?.pages[0]?.items ?? [];
  const searchLink = href();
  // Equipment has to be collected, so with no city chosen each city gets its own row.
  const byCity = localParams.size ? [] : [...new Set(listings.map((item) => item.city))].map((name) => [name, listings.filter((item) => item.city === name)] as const);

  return (
    <div className="space-y-12 sm:space-y-14">
      <section aria-labelledby="home-title" className="relative isolate flex flex-col gap-6 rounded-3xl bg-[#05231b] p-4 pt-24 text-white sm:p-9 sm:pt-28 lg:min-h-[27rem] lg:justify-center lg:px-12 lg:py-10">
        <div className="absolute inset-0 -z-10 overflow-hidden rounded-3xl rtl:-scale-x-100">
          <Image priority fill src="/marketplace/hero.webp" alt="" sizes="(min-width: 1320px) 1260px, 100vw" className="object-cover object-[82%_center]" />
          <div className="absolute inset-0 bg-linear-to-t from-[#031a14] via-[#031a14]/75 to-[#031a14]/10 lg:bg-linear-to-r lg:via-[#031a14]/60 lg:via-45% lg:to-transparent" />
        </div>
        <div className="max-w-xl px-1">
          <h1 id="home-title" className="text-[2.1rem] leading-[1.08] font-extrabold tracking-[-.035em] sm:text-5xl lg:text-[3.4rem] rtl:leading-snug">{t("home.title")}</h1>
          <p className="mt-3 max-w-[46ch] leading-relaxed text-white/85 sm:text-lg">{t("home.subtitle")}</p>
        </div>
        <form role="search" className="rs-searchbar" onSubmit={(event) => {
          event.preventDefault();
          const query = String(new FormData(event.currentTarget).get("q") ?? "").trim();
          const searchWindow = window ? Object.fromEntries(new URLSearchParams(winQuery(window))) : {};
          router.push(href({ q: query, ...searchWindow }));
        }}>
          <label className="flex min-h-14 min-w-0 items-center gap-3 rounded-2xl px-3 md:rounded-full">
            <Search size={19} className="shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold">{t("home.what")}</span>
              <input name="q" dir="auto" maxLength={120} placeholder={t("home.example")} className="w-full min-w-0 bg-transparent py-0.5 text-start text-sm" />
            </span>
          </label>
          <SearchDates value={window} onChange={setWindow}>
            <SearchField icon={CalendarDays} label={t("home.date")} value={date || t("home.anyDate")} />
          </SearchDates>
          <Sheet title={t("home.where")} closeLabel={t("common.close")} open={locationOpen} onOpenChange={setLocationOpen}
            trigger={<SearchField icon={MapPin} label={t("home.where")} value={location} />}>
            <LocationPicker value={place} onChange={(value) => { choosePlace(value); setLocationOpen(false); }} />
          </Sheet>
          <Button type="submit" size="large" className="min-h-14"><Search size={18} aria-hidden />{t("search.button")}</Button>
        </form>
      </section>

      <section aria-label={t("home.categories")} className="min-w-0">
        {(categories.isError || categories.fetchStatus === "paused") && <Alert tone="error">{t(categories.fetchStatus === "paused" ? "search.offline" : "search.error")} <Button variant="ghost" onClick={() => categories.refetch()}>{t("common.retry")}</Button></Alert>}
        {categories.isPending && categories.fetchStatus !== "paused" && <p role="status" className="text-sm text-muted">{t("common.loading")}</p>}
        {categories.data && <CategoryRail items={categories.data.items} href={(category) => href({ category })} />}
      </section>

      {byCity.map(([name, items], index) => (
        <Shelf key={name} id={index ? `city-${index}` : "nearby"} items={items} eager={index === 0}
          title={fmt(t("home.inCity"), { city: cityLabel(name, locale) })} href={`/search?city=${cityByName(name)?.slug ?? ""}`} extra={index === 0 && <CompareLink />} />
      ))}
      {!byCity.length && <section className="min-w-0" aria-labelledby="nearby" aria-busy={nearby.isFetching}>
        <SectionHeading id="nearby" title={city ? fmt(t("home.inCity"), { city: cityLabel(city.nameEn, locale) }) : t(place.lat === undefined ? "home.featured" : "home.nearby")}
          href={searchLink} label={t("home.allEquipment")} extra={<CompareLink />} />
        {(nearby.isError || nearby.fetchStatus === "paused") && <Alert tone="error">{t(nearby.fetchStatus === "paused" ? "search.offline" : "search.error")} <Button variant="ghost" onClick={() => nearby.refetch()}>{t("common.retry")}</Button></Alert>}
        <div className="rs-cardgrid">
          {listings.map((item, index) => <ListingCard key={item.id} item={item} eager={index < 4} />)}
          {(nearby.isPending || nearby.isPlaceholderData) && nearby.fetchStatus !== "paused" && Array.from({ length: 4 }, (_, index) => <CardSkeleton key={index} />)}
        </div>
        {nearby.isSuccess && !nearby.isPlaceholderData && listings.length === 0 && (
          <div className="rs-panel flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted">{t("home.noPhotos")}</p>
            <Button asChild variant="ghost"><Link href={searchLink}>{t("home.allEquipment")}</Link></Button>
          </div>
        )}
      </section>}

      <RecentlyViewed />
      <Kits city={place.city} initialData={place.city ? undefined : kitsSeed} />
      <HowItWorks />

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby="owner-cta" className="relative isolate flex min-h-72 flex-col items-start justify-end gap-2 overflow-hidden rounded-3xl bg-[#17110a] p-6 text-white sm:p-8">
          <Image src="/marketplace/tools.webp" alt="" fill sizes="(min-width: 768px) 40rem, 100vw" className="-z-10 object-cover" />
          <div className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/60 to-black/15" />
          <h2 id="owner-cta" className="text-2xl font-bold">{t("home.owner.t")}</h2>
          <p className="mb-3 max-w-[44ch] text-white/85">{t("home.owner.d")}</p>
          <Button asChild variant="onDark"><Link href="/owner/start">{t("home.owner.cta")}</Link></Button>
        </section>
        <section aria-labelledby="assistant-cta" className="flex min-h-72 flex-col items-start justify-end gap-2 rounded-3xl bg-accent p-6 sm:p-8">
          <span className="mb-auto grid size-12 place-items-center rounded-2xl bg-primary text-primary-fg"><Sparkles size={22} aria-hidden /></span>
          <h2 id="assistant-cta" className="text-2xl font-bold">{t("home.assistantHeading")}</h2>
          <p className="mb-3 max-w-[44ch] text-muted">{t("home.helper")}</p>
          <Button asChild><Link href="/assistant">{t("home.help")}</Link></Button>
        </section>
      </div>
    </div>
  );
}

/** A sideways row of cards with a heading, "see all" and arrows on wide screens. */
function Shelf({ id, title, items, href, extra, eager }: { id: string; title: string; items: Listing[]; href?: string; extra?: React.ReactNode; eager?: boolean }) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const move = (by: number) => {
    const el = row.current;
    if (el) el.scrollBy({ left: by * el.clientWidth * 0.8 * (getComputedStyle(el).direction === "rtl" ? -1 : 1) });
  };
  const arrow = "hidden size-11 place-items-center rounded-full border border-line bg-surface hover:border-ink lg:grid";
  return (
    <section aria-labelledby={id} className="min-w-0">
      <SectionHeading id={id} title={title} href={href} label={t("home.seeAll")} extra={extra}>
        {items.length > 5 && <>
          <button type="button" className={arrow} aria-label={`${t("home.prev")}: ${title}`} onClick={() => move(-1)}><ArrowLeft size={18} className="rtl:-scale-x-100" aria-hidden /></button>
          <button type="button" className={arrow} aria-label={`${t("home.next")}: ${title}`} onClick={() => move(1)}><ArrowRight size={18} className="rtl:-scale-x-100" aria-hidden /></button>
        </>}
      </SectionHeading>
      <div ref={row} className="rs-row">{items.map((item, index) => <ListingCard key={item.id} item={item} eager={eager && index < 5} />)}</div>
    </section>
  );
}

function SectionHeading({ id, title, href, label, extra, children }: { id: string; title: string; href?: string; label?: string; extra?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 id={id} className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h2>
      <div className="flex flex-wrap items-center gap-3">
        {extra}
        {href && <Link href={href} className="inline-flex min-h-11 items-center gap-2 rounded-full text-sm font-semibold text-primary hover:underline">
          {label}<ArrowRight size={17} className="rtl:-scale-x-100" aria-hidden />
        </Link>}
        {children}
      </div>
    </div>
  );
}

function CompareLink() {
  const { t } = useI18n();
  const compare = useCompare();
  if (!compare.ids.length) return null;
  return <Button asChild variant="ghost"><Link href={`/compare?ids=${compare.ids.join(",")}`}>{fmt(t("compare.open"), { n: compare.ids.length })}</Link></Button>;
}

function HowItWorks() {
  const { t } = useI18n();
  return (
    <section aria-labelledby="how" className="border-t border-line pt-10">
      <h2 id="how" className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">{t("home.how")}</h2>
      <ol className="mt-6 grid gap-7 md:grid-cols-3 md:gap-10">
        {([[Search, 1], [CalendarCheck, 2], [PackageCheck, 3]] as const).map(([Icon, n]) => (
          <li key={n} className="flex gap-4 md:block">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-primary"><Icon size={22} strokeWidth={1.8} aria-hidden /></span>
            <div className="md:mt-4">
              <h3 className="text-lg font-bold">{t(`home.how.${n}.t`)}</h3>
              <p className="mt-1 leading-relaxed text-muted">{t(`home.how.${n}.d`)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Kits({ city, initialData }: { city?: string; initialData?: { items: Kit[] } }) {
  const { t, locale } = useI18n();
  const kits = useQuery({
    retry: false,
    initialData,
    queryKey: ["kits", city ?? ""],
    queryFn: ({ signal }) => api<{ items: Kit[] }>(`/packages?limit=6${city ? `&city=${city}` : ""}`, { signal: catalogSignal(signal) }),
  });

  if (kits.isSuccess && !kits.data.items.length) return null;
  return (
    <section aria-labelledby="kits" aria-busy={kits.isFetching}>
      <SectionHeading id="kits" title={t("pkg.kits")} />
      <p className="-mt-3 mb-5 text-muted">{t("home.kitsIntro")}</p>
      {(kits.isError || kits.fetchStatus === "paused") && <Alert tone="error">{t(kits.fetchStatus === "paused" ? "search.offline" : "search.error")} <Button variant="ghost" onClick={() => kits.refetch()}>{t("common.retry")}</Button></Alert>}
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {kits.isPending && kits.fetchStatus !== "paused" && Array.from({ length: 3 }, (_, index) => <li key={index}><CardSkeleton /></li>)}
        {kits.data?.items.map((kit) => (
          <li key={kit.id}>
            <Link href={`/packages/${kit.slug}`} className="group flex h-full flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-card transition-shadow hover:shadow-lift">
              <KitPhotos photos={kit.photos} />
              <div className="flex flex-1 flex-col gap-1.5 p-5">
                <h3 dir="auto" className="text-start text-lg font-bold group-hover:text-primary">{titleOf(kit, locale)}</h3>
                <p className="text-sm text-muted"><bdi>{kit.area}</bdi> · {cityLabel(kit.city, locale)} · {fmt(t("pkg.items"), { n: kit.itemCount })}</p>
                <p className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 font-semibold">
                  {fmt(t("pkg.fromDay"), { price: money(kit.fromPrice) })}
                  {kit.discountBps > 0 && <Pill className="bg-highlight text-highlight-fg">{fmt(t("pkg.off"), { p: kit.discountBps / 100 })}</Pill>}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Up to three of the kit's items side by side: the first large, the others stacked. */
function KitPhotos({ photos }: { photos: Kit["photos"] }) {
  return (
    <div className={`grid h-52 gap-1 ${photos.length > 1 ? "grid-cols-[1.6fr_1fr]" : ""}`}>
      {(photos.length ? photos : [null]).map((photo, index) => (
        <span key={index} className={`relative overflow-hidden bg-accent ${index === 0 && photos.length > 2 ? "row-span-2" : ""}`}>
          {photo ? <EquipmentImage src={mediaUrl(photo.path, photo.slug)} sizes="(min-width: 1024px) 20rem, 60vw" />
            : <Grid2X2 size={40} strokeWidth={1.2} className="absolute inset-0 m-auto text-primary" aria-hidden />}
        </span>
      ))}
    </div>
  );
}

function RecentlyViewed() {
  const { t } = useI18n();
  const slugs = useRecentListings();
  const results = useQueries({
    queries: slugs.map((slug) => ({
      queryKey: ["listing", slug],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<ListingDetail>(`/listings/${encodeURIComponent(slug)}`, { signal }),
      retry: false,
    })),
  });
  const available = results.flatMap(({ data }) => data?.photo ? [data] : []);
  if (!available.length) return null;

  return <Shelf id="recent" title={t("home.recent")} items={available} />;
}
