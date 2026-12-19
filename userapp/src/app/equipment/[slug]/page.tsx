"use client";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Building2, Check, ChevronRight, Clock3, Heart, Lock, MapPin, ShieldCheck, Truck, UserRound, type LucideIcon } from "lucide-react";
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
import { canStart, defaultWin, winRange, type Win } from "@/components/window-picker";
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
  const reserve = soldOut || !canStart(win.date, win.hour)
    ? <Button size="large" className="w-full" disabled>{t("detail.reserve")}</Button>
    : <Button asChild size="large" className="w-full"><Link href={checkoutHref({ listing: l.slug, ...winRange(win) })}>{t("detail.reserve")}</Link></Button>;

  const title = titleOf(l, locale);
  const categoryName = l.category ? (locale === "ur" ? l.category.nameUr : l.category.nameEn) : null;
  const rate = (l.dailyRate ?? l.hourlyRate)!;

  return (
    <div className="space-y-6 pb-24 md:pb-0">
      {/* Breadcrumb and page actions */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <nav aria-label={t("detail.back")} className="flex min-w-0 items-center gap-2 text-sm">
          <BackLink href={params.size ? `/search?${params}` : "/search"}>{t("detail.back")}</BackLink>
          {categoryName && <>
            <ChevronRight size={15} className="shrink-0 text-muted rtl:-scale-x-100" aria-hidden />
            <Link href={`/search?category=${l.category!.slug}`} className="truncate font-medium text-muted hover:text-primary">{categoryName}</Link>
          </>}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          <CompareLink />
          <CompareButton id={l.id} />
          <Button variant="ghost" onClick={toggleSave} loading={save.isPending} aria-pressed={l.saved}
            className={l.saved ? "border-primary/30 bg-accent text-primary" : ""}>
            <Heart size={17} aria-hidden className={l.saved ? "fill-primary text-primary" : ""} />{t(l.saved ? "detail.saved" : "detail.save")}
          </Button>
        </div>
      </div>
      {save.isError && <Alert tone="error">{t("card.saveError")}</Alert>}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <EquipmentGallery photos={photos} title={title} badge={categoryName} />

        {/* Title, price and the three facts people decide on */}
        <header className="min-w-0 space-y-6">
          <div className="space-y-3">
            <h1 dir="auto" className="text-start text-3xl leading-[1.1] font-extrabold tracking-tight text-balance sm:text-[2.6rem]">{title}</h1>
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong className="font-heading text-2xl font-extrabold tracking-tight"><bdi>{money(rate)}</bdi></strong>
              <span className="text-muted">{t(l.dailyRate ? "card.perDay" : "card.perHour")}</span>
              {l.dailyRate && l.hourlyRate && <span className="rounded-full bg-accent px-2.5 py-0.5 text-sm font-medium text-primary"><bdi>{money(l.hourlyRate)}</bdi> {t("card.perHour")}</span>}
            </p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-3">
            <Fact icon={MapPin} label={t("detail.where")}><bdi>{l.area}</bdi>, {cityLabel(l.city, locale)}</Fact>
            <Fact icon={Truck} label={t("detail.deliveryTitle")}>{l.delivery ? <bdi>{money(l.deliveryFee)}</bdi> : t("detail.pickupOnly")}</Fact>
            <Fact icon={Clock3} label={t("detail.policies")}>{!l.hourlyRate && l.minDurationMinutes < 1440 ? t("detail.byDay") : fmt(t("detail.from"), { time: duration(l.minDurationMinutes, t) })}</Fact>
          </ul>
        </header>

        {/* Booking card: price first, then time, availability and the one action */}
        <section aria-label={t("detail.reserve")} className="min-w-0 overflow-hidden rounded-[1.75rem] border border-line bg-surface shadow-lift lg:sticky lg:top-28 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line bg-canvas/60 px-5 py-5 sm:px-6">
            <p className="whitespace-nowrap">
              <strong className="font-heading text-2xl font-extrabold tracking-tight"><bdi>{money(rate)}</bdi></strong>
              <span className="text-muted"> {t(l.dailyRate ? "card.perDay" : "card.perHour")}</span>
            </p>
            {live.data && live.data.freeUnits > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success-bg px-3 py-1 text-xs font-semibold text-success">
                <span className="size-1.5 rounded-full bg-success" aria-hidden />{fmt(t("when.freeShort"), { n: live.data.freeUnits })}
              </span>
            )}
          </div>
          <div className="space-y-5 p-5 sm:p-6">
            <AvailabilityCheck value={win} live={live} byDay={!l.hourlyRate} onChange={(window) => setSelection({ key: selectionKey, window })} />
            <div className="hidden space-y-3 md:block">
              {reserve}
              <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted"><ShieldCheck size={14} className="shrink-0 text-primary" aria-hidden />{t("detail.reserveHint")}</p>
            </div>
          </div>
        </section>

        <div className="min-w-0 space-y-5">
          {l.description && (
            <Block title={t("detail.about")}>
              <p className="max-w-[68ch] leading-relaxed whitespace-pre-line text-ink/85">{l.description}</p>
            </Block>
          )}
          {l.accessories.length > 0 && (
            <Block title={t("detail.included")}>
              <ul className="flex flex-wrap gap-2">
                {l.accessories.map((a) => (
                  <li key={a} className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas py-1.5 ps-1.5 pe-3.5 text-sm font-medium">
                    <span className="grid size-6 place-items-center rounded-full bg-primary text-primary-fg"><Check size={14} strokeWidth={3} aria-hidden /></span>{a}
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {specs.length > 0 && (
            <Block title={t("detail.specs")}>
              <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {specs.map(([k, v]) => (
                  <div key={k} className="rounded-2xl border border-line bg-canvas px-4 py-3.5">
                    <dt className="text-xs font-medium tracking-wide text-muted uppercase">{k}</dt>
                    <dd className="mt-1 font-heading text-lg font-bold [overflow-wrap:anywhere]">{v}</dd>
                  </div>
                ))}
              </dl>
            </Block>
          )}

          {/* Owner */}
          <section aria-label={t("detail.owner")} className="flex flex-wrap items-center gap-4 rounded-3xl border border-line bg-surface p-5 sm:p-6">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary to-[#0b3d2e] font-heading text-xl font-bold text-primary-fg shadow-card" aria-hidden>{l.ownerName.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium tracking-wide text-muted uppercase">{t("detail.owner")}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-2 font-heading text-lg font-bold">
                {l.ownerName}
                <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 font-sans text-xs font-semibold text-primary">
                  {l.ownerType === "BUSINESS" ? <Building2 size={13} aria-hidden /> : <UserRound size={13} aria-hidden />}
                  {l.ownerType === "BUSINESS" ? t("detail.business") : t("detail.individual")}
                </span>
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted"><Lock size={14} className="shrink-0" aria-hidden />{t("detail.location")}</p>
            </div>
          </section>
        </div>
      </div>

      {/* Price and the one action stay in reach on phones. */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] z-10 flex items-center gap-4 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:hidden">
        <p className="min-w-0 flex-1 text-xs text-muted">
          {price ? <><strong className="block text-lg leading-tight font-bold text-ink"><bdi>{money(price.rent + price.deposit)}</bdi></strong>{t("when.total")}</>
            : soldOut ? t("when.none") : t("common.loading")}
        </p>
        <div className="w-36 shrink-0">{reserve}</div>
      </div>
    </div>
  );
}

const Fact = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) => (
  <li className="flex min-w-0 items-start gap-3 rounded-2xl border border-line bg-surface p-3.5">
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary"><Icon size={19} aria-hidden /></span>
    <span className="min-w-0">
      <span className="block text-xs font-medium text-muted">{label}</span>
      <span className="block text-sm font-semibold leading-snug">{children}</span>
    </span>
  </li>
);

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="rounded-3xl border border-line bg-surface p-5 sm:p-7">
    <h2 className="mb-4 font-heading text-xl font-bold tracking-tight">{title}</h2>
    {children}
  </section>
);

function CompareLink() {
  const { t } = useI18n();
  const c = useCompare();
  if (!c.ids.length) return null;
  return <Button asChild variant="link" className="px-2"><Link href={`/compare?ids=${c.ids.join(",")}`}>{fmt(t("compare.open"), { n: c.ids.length })}</Link></Button>;
}
