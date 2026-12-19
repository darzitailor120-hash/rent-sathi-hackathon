"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDownWideNarrow, CalendarDays, MapPin, Search, SearchX, SlidersHorizontal, Sparkles } from "lucide-react";
import Link from "next/link";
import { CITIES, cityBySlug } from "@rentsathi/shared";
import { useI18n } from "@/components/i18n-provider";
import { placeParams, usePlace } from "@/components/place-provider";
import { LocationDropdown, type Place } from "@/components/location-picker";
import { CardSkeleton, ListingCard } from "@/components/listing-card";
import { PageHead } from "@/components/page-head";
import { SortMenu } from "@/components/sort-menu";
import { Alert, Button, inputStyles } from "@/components/ui";
import { Sheet } from "@/components/ui/sheet";
import { CategoryRail } from "@/components/category-rail";
import { SearchField } from "@/components/search-field";
import { SearchDates, selectedWindow } from "@/components/search-dates";
import { ResultReveal } from "@/components/result-reveal";
import { winQuery } from "@/components/window-picker";
import { apiParams, useCategories, useSearch } from "@/lib/catalog";
import { fmt, pkDateTime } from "@/lib/format";

export default function SearchPage() {
  return <Suspense fallback={<div className="rs-cardgrid"><CardSkeleton /><CardSkeleton /><CardSkeleton /></div>}><SearchInner /></Suspense>;
}

const toRupees = (paisa: string | null) => (paisa === null ? "" : String(Number(paisa) / 100));
const toPaisa = (rupees: FormDataEntryValue | null) => (rupees !== null && rupees !== "" ? String(Math.round(Number(rupees) * 100)) : undefined);

function SearchInner() {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const categories = useCategories();
  const [showFilters, setShowFilters] = useState(false);
  const { place: savedPlace, choosePlace } = usePlace();
  const [requested, setRequested] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestParams = useRef<URLSearchParams>(params);
  const textInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    latestParams.current = params;
    const input = textInput.current;
    if (input && document.activeElement !== input) input.value = params.get("q") ?? "";
  }, [params]);
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current); }, []);

  const query = apiParams(params);
  const cityParam = params.get("city");
  const lat = params.get("lat");
  const lng = params.get("lng");
  const place: Place = lat && lng ? { lat: Number(lat), lng: Number(lng) }
    : cityParam ? { city: cityParam } : savedPlace;
  placeParams(place).forEach((value, key) => query.set(key, value));
  useEffect(() => {
    if (lat && lng) choosePlace({ lat: Number(lat), lng: Number(lng) });
    else if (cityParam && cityBySlug(cityParam)) choosePlace({ city: cityParam });
  }, [cityParam, lat, lng, choosePlace]);
  const results = useSearch(query);
  const window = selectedWindow(params.get("start"), params.get("end"));
  const windowParam = window && !results.isPlaceholderData ? winQuery(window) : undefined;
  const items = results.data?.pages.flatMap((page) => page.items) ?? [];
  function locationChanges(next: Place) {
    choosePlace(next);
    return { city: next.city, lat: next.lat?.toString(), lng: next.lng?.toString(),
      radiusKm: next.lat === undefined ? undefined : params.get("radiusKm") ?? undefined };
  }
  const usingGps = place.lat !== undefined;
  const category = categories.data?.items.find((c) => c.slug === params.get("category"));
  const city = place.city ? cityBySlug(place.city) : undefined;
  const cityName = city && (locale === "ur" ? city.nameUr : city.nameEn);
  const where = cityName ?? t(usingGps ? "search.nearMe" : "home.everywhere");
  const what = category ? (locale === "ur" ? category.nameUr : category.nameEn) : null;
  const heading = cityName ? (what ? fmt(t("search.in"), { what, city: cityName }) : fmt(t("home.inCity"), { city: cityName })) : what ?? t("nav.explore");
  const radius = Number(params.get("radiusKm") ?? 25);

  function update(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(latestParams.current);
    if (pending.current && textInput.current) {
      clearTimeout(pending.current);
      pending.current = null;
      const typedQuery = textInput.current.value.trim();
      if (typedQuery) next.set("q", typedQuery);
      else next.delete("q");
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() === latestParams.current.toString()) return;
    latestParams.current = next;
    setRequested(true);
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  }

  const filters = () => (
    <form key={params.toString()} className="space-y-5" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      update({
        category: String(data.get("category") || "") || undefined,
        maxDailyRate: toPaisa(data.get("maxDaily")),
        maxDeposit: toPaisa(data.get("maxDeposit")),
        delivery: data.get("delivery") ? "true" : undefined,
        radiusKm: usingGps ? String(data.get("radiusKm") ?? "25") : undefined,
      });
      setShowFilters(false);
    }}>
      <label className="block space-y-2 text-sm">
        <span className="font-semibold">{t("search.categories")}</span>
        <select name="category" defaultValue={params.get("category") ?? ""} className={inputStyles}>
          <option value="">{t("search.allCategories")}</option>
          {categories.data?.items.map((category) => <option key={category.slug} value={category.slug}>{locale === "ur" ? category.nameUr : category.nameEn}</option>)}
        </select>
      </label>
      {categories.isError && <Button variant="ghost" onClick={() => categories.refetch()}>{t("common.retry")}</Button>}
      {usingGps && (
        <label className="block space-y-2 text-sm">
          <span className="font-semibold">{t("search.radius")}</span>
          <select name="radiusKm" defaultValue={String(radius)} className={inputStyles}>
            {[...new Set([5, 10, 25, 50, 100, radius])].sort((a, b) => a - b).map((km) => <option key={km} value={km}>{km} {t("search.km")}</option>)}
          </select>
        </label>
      )}
      <label className="block space-y-2 text-sm">
        <span className="font-semibold">{t("search.maxDaily")}</span>
        <input name="maxDaily" type="number" min={1} inputMode="numeric" dir="ltr" defaultValue={toRupees(params.get("maxDailyRate"))} className={inputStyles} />
      </label>
      <label className="block space-y-2 text-sm">
        <span className="font-semibold">{t("search.maxDeposit")}</span>
        <input name="maxDeposit" type="number" min={0} inputMode="numeric" dir="ltr" defaultValue={toRupees(params.get("maxDeposit"))} className={inputStyles} />
      </label>
      <label className="rs-choice text-sm font-semibold">
        <input name="delivery" type="checkbox" defaultChecked={params.get("delivery") === "true"} />
        {t("search.deliveryOnly")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{t("search.apply")}</Button>
        <Button variant="ghost" onClick={(event) => {
          event.currentTarget.form?.reset();
          update({ category: undefined, maxDailyRate: undefined, maxDeposit: undefined, delivery: undefined, radiusKm: undefined });
          setShowFilters(false);
        }}>{t("search.clear")}</Button>
      </div>
    </form>
  );

  const activeFilters = ["category", "maxDailyRate", "maxDeposit", "delivery"].filter((key) => params.has(key)).length;

  return (
    <div className="space-y-5">
      <form role="search" className="rs-searchbar" onSubmit={(event) => {
        event.preventDefault();
        update({ q: textInput.current?.value.trim() || undefined });
      }}>
        <label className="flex min-h-14 min-w-0 items-center gap-3 rounded-2xl px-3 md:rounded-full">
          <Search size={19} className="shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold">{t("home.what")}</span>
            <input name="q" ref={textInput} dir="auto" defaultValue={params.get("q") ?? ""} placeholder={t("home.example")} maxLength={120}
              onChange={(event) => {
                if (pending.current) clearTimeout(pending.current);
                const value = event.currentTarget.value.trim();
                pending.current = setTimeout(() => {
                  pending.current = null;
                  update({ q: value || undefined });
                }, 250);
              }} className="w-full min-w-0 bg-transparent py-0.5 text-start text-base sm:text-sm" />
          </span>
        </label>
        <SearchDates value={window} onChange={(next) => {
          const selected = next ? new URLSearchParams(winQuery(next)) : null;
          update({ start: selected?.get("start") ?? undefined, end: selected?.get("end") ?? undefined });
        }}>
          <SearchField icon={CalendarDays} label={t("home.date")} value={window ? pkDateTime(new Date(params.get("start")!), locale) : t("home.anyDate")} />
        </SearchDates>
        <LocationDropdown value={place} onChange={next => update(locationChanges(next))}>
          <SearchField icon={MapPin} label={t("home.where")} value={where} />
        </LocationDropdown>
        <Button type="submit" size="large" className="max-md:hidden"><Search size={18} aria-hidden />{t("search.button")}</Button>
      </form>

      {categories.data && <CategoryRail items={categories.data.items} active={params.get("category")} onPick={(category) => update({ category })} />}

      <PageHead title={heading}>
        <SortMenu label={t("search.sort")} value={params.get("sort") ?? "relevance"}
          onChange={(sort) => update({ sort: sort === "relevance" ? undefined : sort })}
          options={[
            { value: "relevance", label: t("search.sortRelevance"), Icon: Sparkles },
            { value: "distance", label: t("search.sortDistance"), Icon: MapPin },
            { value: "price", label: t("search.sortPrice"), Icon: ArrowDownWideNarrow },
          ]} />
        <Sheet title={t("search.filters")} closeLabel={t("common.close")} open={showFilters} onOpenChange={setShowFilters}
          trigger={<Button variant="ghost"><SlidersHorizontal size={16} aria-hidden />{t("search.filters")}{activeFilters > 0 && <bdi className="grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-fg">{activeFilters}</bdi>}</Button>}>
          {filters()}
        </Sheet>
      </PageHead>
      <section className="min-w-0" aria-busy={results.isFetching} aria-label={t("search.results")}>
          {results.isPlaceholderData && <p role="status" className="mb-3 text-sm text-muted">{t("search.refreshing")}</p>}
          {(results.isError || results.fetchStatus === "paused") && (
            <Alert tone="error">{t(results.fetchStatus === "paused" ? "search.offline" : "search.error")} <Button variant="ghost" onClick={() => results.refetch()}>{t("common.retry")}</Button></Alert>
          )}
          <div>
            <div className="rs-cardgrid">
              {results.isPending && results.fetchStatus !== "paused" && Array.from({ length: 6 }, (_, index) => <CardSkeleton key={index} />)}
              {items.map((item, index) => (
                <ResultReveal key={`${results.isPlaceholderData ? "stale" : query.toString()}/${item.id}`} index={index} requested={requested && !results.isPlaceholderData}>
                  <ListingCard item={item} window={windowParam} />
                </ResultReveal>
              ))}
            </div>
          </div>
          {results.isSuccess && !results.isPlaceholderData && items.length === 0 && (
            <div className="rs-panel flex flex-col items-center gap-4 py-12 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-accent text-primary"><SearchX size={26} aria-hidden /></span>
              <h2 className="text-xl font-bold">{t("search.empty")}</h2>
              {window && <Button variant="ghost" onClick={() => update({ start: undefined, end: undefined })}>{t("home.clearDates")}</Button>}
              {usingGps && radius < 500 && <Button variant="ghost" onClick={() => update({ radiusKm: String(Math.min(500, radius * 2)) })}>{fmt(t("search.widen"), { km: Math.min(500, radius * 2) })}</Button>}
              <p className="text-sm text-muted">{t("search.tryCities")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {CITIES.filter((city) => city.slug !== place.city).slice(0, 7).map((city) => (
                  <Button key={city.slug} variant="ghost" onClick={() => update(locationChanges({ city: city.slug }))}>
                    {locale === "ur" ? city.nameUr : city.nameEn}
                  </Button>
                ))}
              </div>
              <Button asChild><Link href="/assistant"><Sparkles size={16} aria-hidden />{t("home.help")}</Link></Button>
            </div>
          )}
          {results.hasNextPage && !results.isPlaceholderData && <div className="mt-10 text-center">
            <Button variant="ghost" size="large" onClick={() => results.fetchNextPage()} disabled={results.isFetchingNextPage}>{t(results.isFetchingNextPage ? "common.loading" : "search.loadMore")}</Button>
          </div>}
      </section>
    </div>
  );
}
