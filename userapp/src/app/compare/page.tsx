"use client";
import Link from "next/link";
import { Scale, X } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { CompareItem } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { mediaUrl, money, span, titleOf } from "@/lib/format";
import { useCompare } from "@/lib/compare";
import { useI18n } from "@/components/i18n-provider";
import { methodKey } from "@/components/availability";
import { EmptyState, PageHead } from "@/components/page-head";
import { EquipmentImage } from "@/components/equipment-image";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";

const HOURS = [4, 8, 24, 48, 72, 168];

export default function ComparePage() {
  return <Suspense><Compare /></Suspense>;
}

function Compare() {
  const { t, locale } = useI18n();
  const sp = useSearchParams();
  const router = useRouter();
  const tray = useCompare();
  const [hours, setHours] = useState(24);
  // The URL wins (shareable); otherwise use this browser's compare tray.
  const urlIds = (sp.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 3);
  const ids = urlIds.length ? urlIds : tray.ids;
  useEffect(() => {
    if (!urlIds.length && tray.ids.length) router.replace(`/compare?ids=${tray.ids.join(",")}`);
  }, [urlIds.length, tray.ids, router]);

  const q = useQuery({
    queryKey: ["compare", ids.join(","), hours],
    enabled: ids.length > 0,
    queryFn: () => api<{ items: CompareItem[] }>(`/compare?ids=${ids.join(",")}&hours=${hours}`),
  });

  const best = Math.min(...(q.data?.items ?? []).flatMap((it) => (it.total === null ? [] : [it.total])));
  const remove = (id: string) => {
    tray.remove(id);
    const left = ids.filter((x) => x !== id);
    router.replace(left.length ? `/compare?ids=${left.join(",")}` : "/compare");
  };

  return (
    <div className="space-y-6">
      <PageHead title={t("compare.title")}>
        {ids.length > 0 && (
          <label className="flex items-center gap-2.5 text-sm text-muted">
            {t("compare.for")}
            <select className="min-h-11 rounded-full border border-line bg-surface px-4 font-semibold text-ink" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {HOURS.map((h) => <option key={h} value={h}>{span(h * 60, t)}</option>)}
            </select>
          </label>
        )}
      </PageHead>
      {!ids.length && <EmptyState icon={Scale} text={t("compare.empty")} href="/search" action={t("saved.browse")} />}
      {q.isError && <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>}
      {q.isPending && ids.length > 0 && <PageLoading label={t("common.loading")} />}
      {q.data && <>
        <div className="rs-compare">
          {q.data.items.map((it) => (
            <article key={it.id} className="rs-compare-card flex min-w-0 flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
              <div className="relative aspect-[16/10] bg-accent"><EquipmentImage src={mediaUrl(it.photo, it.slug)} sizes="(min-width: 1024px) 26rem, 92vw" /></div>
              <div className="flex flex-1 flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg leading-snug font-bold">{it.available ? <Link href={`/equipment/${it.slug}`} className="hover:text-primary">{titleOf(it, locale)}</Link> : <span className="text-muted line-through">{titleOf(it, locale)}</span>}</h2>
                    <p className="text-sm text-muted">{it.area}, {it.city}</p>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => remove(it.id)} aria-label={`${t("compare.remove")}: ${titleOf(it, locale)}`}><X size={17} aria-hidden /></Button>
                </div>
                {it.total !== null && it.total === best && q.data.items.length > 1 && <Pill className="bg-success-bg text-success">{t("compare.best")}</Pill>}
                {!it.available && <Pill className="bg-pending-bg text-pending">{t("compare.gone")}</Pill>}
                <div className="rounded-2xl bg-accent p-4">
                  <p className="text-sm text-muted">{t("compare.total")}</p>
                  <p className="font-heading text-2xl font-extrabold tracking-tight"><bdi>{it.total === null ? "—" : money(it.total)}</bdi></p>
                </div>
                <dl className="rs-facts">
                  <Fact label={t("price.rent")} value={it.rent === null ? "—" : <><bdi>{money(it.rent)}</bdi> · {t(methodKey(it.method!))}</>} />
                  <Fact label={t("price.deposit")} value={<bdi>{money(it.deposit)}</bdi>} />
                  <Fact label={t("card.delivery")} value={it.deliveryFee === null ? t("detail.pickupOnly") : <bdi>+ {money(it.deliveryFee)}</bdi>} />
                  <Fact label={t("compare.distance")} value={it.distanceKm === null ? "—" : <bdi>{it.distanceKm} km</bdi>} />
                  <Fact label={t("compare.units")} value={<bdi>{it.readyUnits}</bdi>} />
                  <Fact label={t("compare.inclusions")} value={it.inclusions.length ? it.inclusions.join(", ") : "—"} />
                </dl>
                {it.available && <Button asChild className="mt-auto"><Link href={`/equipment/${it.slug}`}>{t("compare.view")}</Link></Button>}
              </div>
            </article>
          ))}
        </div>
        <p className="text-sm text-muted">{t("price.note")}</p>
      </>}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}
