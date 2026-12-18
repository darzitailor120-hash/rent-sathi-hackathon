"use client";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Check, Clock3, Heart, MapPin, Truck, type LucideIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ListingDetail } from "@rentsathi/shared";
import { api, ApiRequestError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { checkoutHref } from "@/lib/booking";
import { cityLabel, duration, mediaUrl, money, titleOf } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Card } from "@/components/ui";
import { AvailabilityCheck, CompareButton, useAvailability } from "@/components/availability";
import { useRecordListing } from "@/lib/recent";
import { useCompare } from "@/lib/compare";
import { selectedWindow } from "@/components/search-dates";
import { BackLink } from "@/components/page-head";
import { EquipmentGallery } from "@/components/equipment-gallery";
import { CardSkeleton } from "@/components/listing-card";
import { defaultWin, winRange, type Win } from "@/components/window-picker";
import { fmt } from "@/lib/format";

export default function EquipmentPage() {
  return <Suspense fallback={<CardSkeleton />}><Equipment /></Suspense>;
}

function Equipment() {
  const { slug } = useParams<{ slug: string }>();
  const { t, locale } = useI18n();
  const me = useMe();
  const router = useRouter();
  const path = usePathname();
  const qc = useQueryClient();
  const params = useSearchParams();
  const initialWindow = selectedWindow(params.get("start"), params.get("end"));
  const selectionKey = `${slug}?${params}`;
  const [selection, setSelection] = useState<{ key: string; window: Win } | null>(null);
  const [fallback] = useState(defaultWin);
  const win = selection?.key === selectionKey ? selection.window : initialWindow ?? fallback;
  const live = useAvailability(slug, win);

  const q = useQuery({
    queryKey: ["listing", slug],
    queryFn: () => api<ListingDetail>(`/listings/${encodeURIComponent(slug)}`),
    retry: (n, e) => !(e instanceof ApiRequestError && e.status === 404) && n < 2,
  });

  useRecordListing(q.data?.slug);

  const save = useMutation({
    mutationFn: (on: boolean) => api(`/me/favorites/${q.data!.id}`, { method: on ? "PUT" : "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["listing", slug] });
      qc.invalidateQueries({ queryKey: ["favorites"] });
    },
  });

  if (q.isPending) return <div className="grid gap-8 md:grid-cols-2" aria-busy="true"><CardSkeleton /><CardSkeleton /></div>;
  if (q.isError) {
    const gone = q.error instanceof ApiRequestError && q.error.status === 404;
    return (
      <Card className="space-y-3">
        <p>{gone ? (q.error.message || t("detail.notFound")) : t("search.error")}</p>
        {!gone && <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button>}
        <Link href="/search" className="block text-primary underline">{t("detail.back")}</Link>
      </Card>
    );
  }

  const l = q.data;
  const photos = l.photos.map((p) => mediaUrl(p, l.slug)!);
  const toggleSave = () => {
    if (!me.data) return router.push(`/auth?next=${encodeURIComponent(params.size ? `${path}?${params}` : path)}`);
    save.mutate(!l.saved);
  };
  const specs = Object.entries(l.specs);

  const price = live.data?.freeUnits ? live.data.quote : null;
  const soldOut = live.data?.freeUnits === 0 && !live.updating;
  const reserve = soldOut
    ? <Button size="large" className="w-full" disabled>{t("detail.reserve")}</Button>
    : <Button asChild size="large" className="w-full"><Link href={checkoutHref({ listing: l.slug, ...winRange(win) })}>{t("detail.reserve")}</Link></Button>;

  return (
    <div className="space-y-4 pb-20 md:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <BackLink href={params.size ? `/search?${params}` : "/search"}>{t("detail.back")}</BackLink>
        <div className="flex flex-wrap items-center gap-2">
          <CompareLink />
          <CompareButton id={l.id} />
          <Button variant="ghost" onClick={toggleSave} disabled={save.isPending} aria-pressed={l.saved}><Heart size={17} aria-hidden className={l.saved ? "fill-primary text-primary" : ""} />{t(l.saved ? "detail.saved" : "detail.save")}</Button>
        </div>
      </div>
      {save.isError && <Alert tone="error">{t("card.saveError")}</Alert>}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-7 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <EquipmentGallery photos={photos} title={titleOf(l, locale)} />

        <header className="space-y-4">
          <div className="space-y-2">
            {l.category && <Link href={`/search?category=${l.category.slug}`} className="text-sm font-semibold text-primary hover:underline">{locale === "ur" ? l.category.nameUr : l.category.nameEn}</Link>}
            <h1 dir="auto" className="text-start text-3xl leading-tight font-extrabold tracking-tight sm:text-4xl">{titleOf(l, locale)}</h1>
            <p className="text-lg"><strong className="font-bold"><bdi>{money((l.dailyRate ?? l.hourlyRate)!)}</bdi></strong> <span className="text-muted">{t(l.dailyRate ? "card.perDay" : "card.perHour")}</span>
              {l.dailyRate && l.hourlyRate && <span className="text-muted"> · <bdi>{money(l.hourlyRate)}</bdi> {t("card.perHour")}</span>}</p>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <Fact icon={MapPin}><bdi>{l.area}</bdi>, {cityLabel(l.city, locale)}</Fact>
            <Fact icon={Truck}>{l.delivery ? fmt(t("detail.delivers"), { fee: money(l.deliveryFee) }) : t("detail.pickupOnly")}</Fact>
            <Fact icon={Clock3}>{!l.hourlyRate && l.minDurationMinutes < 1440 ? t("detail.byDay") : fmt(t("detail.from"), { time: duration(l.minDurationMinutes, t) })}</Fact>
          </ul>
        </header>

        <section aria-label={t("detail.reserve")} className="rs-panel min-w-0 space-y-5 shadow-lift lg:sticky lg:top-24 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <AvailabilityCheck value={win} live={live} byDay={!l.hourlyRate} onChange={(window) => setSelection({ key: selectionKey, window })} />
          <div className="hidden space-y-2 md:block">{reserve}<p className="text-center text-xs text-muted">{t("detail.reserveHint")}</p></div>
        </section>

        <div className="min-w-0 divide-y divide-line border-t border-line [&>section]:py-7">
          {l.description && <section><h2 className="rs-section-title">{t("detail.about")}</h2><p className="max-w-[68ch] leading-relaxed whitespace-pre-line">{l.description}</p></section>}
          {l.accessories.length > 0 && (
            <section>
              <h2 className="rs-section-title">{t("detail.included")}</h2>
              <ul className="grid gap-3 sm:grid-cols-2">{l.accessories.map((a) => <li key={a} className="flex items-start gap-2.5"><Check size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden />{a}</li>)}</ul>
            </section>
          )}
          {specs.length > 0 && (
            <section>
              <h2 className="rs-section-title">{t("detail.specs")}</h2>
              <dl className="rs-facts grid gap-x-10 sm:grid-cols-2">
                {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
            </section>
          )}
          <section className="flex items-center gap-4">
            <span className="grid size-13 shrink-0 place-items-center rounded-full bg-secondary font-heading text-lg font-bold text-secondary-fg" aria-hidden>{l.ownerName.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0">
              <h2 className="text-sm font-medium text-muted">{t("detail.owner")}</h2>
              <p className="font-semibold">{l.ownerName} · {l.ownerType === "BUSINESS" ? t("detail.business") : t("detail.individual")}</p>
              <p className="text-sm text-muted">{t("detail.location")}</p>
            </div>
          </section>
        </div>
      </div>

      {/* Price and the one action stay in reach on phones. */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] z-10 flex items-center gap-4 border-t border-line bg-surface px-4 py-3 md:hidden">
        <p className="min-w-0 flex-1 text-xs text-muted">
          {price ? <><strong className="block text-lg leading-tight font-bold text-ink"><bdi>{money(price.rent + price.deposit)}</bdi></strong>{t("when.total")}</>
            : soldOut ? t("when.none") : t("common.loading")}
        </p>
        <div className="w-36 shrink-0">{reserve}</div>
      </div>
    </div>
  );
}

const Fact = ({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) => <li className="flex items-center gap-2"><Icon size={17} className="shrink-0 text-primary" aria-hidden /><span>{children}</span></li>;

function CompareLink() {
  const { t } = useI18n();
  const c = useCompare();
  if (!c.ids.length) return null;
  return <Button asChild variant="link" className="px-2"><Link href={`/compare?ids=${c.ids.join(",")}`}>{fmt(t("compare.open"), { n: c.ids.length })}</Link></Button>;
}
