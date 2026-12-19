"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Scale } from "lucide-react";
import { useDebounced } from "@/lib/use-debounced";
import { api } from "@/lib/api";
import { fmt, money, pkDateTime } from "@/lib/format";
import { useCompare } from "@/lib/compare";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "./i18n-provider";
import { Alert, Button } from "./ui";
import { WindowPicker, winQuery, winRange, type Win } from "./window-picker";

type ListingAvailability = {
  freeUnits: number;
  quote: { method: string; rent: number; deposit: number; deliveryFee: number | null } | null;
};

export const methodKey = (m: string) => `price.method.${m}` as MessageKey;

/** Free units and the server's price for a time. Follows the picker; nothing is reserved. */
export function useAvailability(slug: string, win: Win) {
  const query = winQuery(win);
  const asked = useDebounced(query);
  const q = useQuery({
    queryKey: ["availability", slug, asked],
    placeholderData: keepPreviousData,
    queryFn: () => api<ListingAvailability>(`/listings/${encodeURIComponent(slug)}/availability?${asked}`),
  });
  return { ...q, updating: asked !== query || q.isFetching };
}

export function AvailabilityCheck({ value, onChange, live, byDay }: { value: Win; onChange: (w: Win) => void; live: ReturnType<typeof useAvailability>; byDay?: boolean }) {
  const { t, locale } = useI18n();
  const { end } = winRange(value);
  const d = live.data;
  return (
    <div className="space-y-4">
      <WindowPicker value={value} onChange={onChange} byDay={byDay} />
      <p className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-3.5 py-2.5 text-sm text-muted">{t("when.returns")} <strong className="font-semibold text-ink">{pkDateTime(end, locale)}</strong></p>
      {live.isError && <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => live.refetch()}>{t("common.retry")}</Button></Alert>}
      {!d && live.isPending && <p role="status" className="h-32 rounded-2xl bg-canvas p-4 text-sm text-muted motion-safe:animate-pulse">{t("common.loading")}</p>}
      {d && !live.isError && (
        <div aria-live="polite" aria-busy={live.updating} className={`space-y-3 text-sm ${live.updating ? "[&_bdi]:text-muted" : ""}`}>
          {d.freeUnits === 0 ? <Alert tone="pending">{t("when.none")}</Alert> : (
            <>
              {/* Free units show as a badge beside the price in the card header. */}
              <p className="sr-only">{fmt(t("when.freeShort"), { n: d.freeUnits })}</p>
              {d.quote && (
                <dl className="space-y-2.5 rounded-2xl border border-line bg-canvas p-4">
                  <Row label={`${t("price.rent")} (${t(methodKey(d.quote.method))})`} value={money(d.quote.rent)} />
                  <Row label={t("price.deposit")} value={money(d.quote.deposit)} />
                  <Row strong label={t("price.totalDue")} value={money(d.quote.rent + d.quote.deposit)} />
                </dl>
              )}
              <p className="text-xs text-muted">{d.quote?.deliveryFee != null && `${t("price.delivery")}: + ${money(d.quote.deliveryFee)}. `}{t("price.note")}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "mt-1 border-t border-line pt-3 text-base font-bold" : ""}`}>
      <dt className={`min-w-0 ${strong ? "" : "text-muted"}`}>{label}</dt>
      <dd className="shrink-0"><bdi>{value}</bdi></dd>
    </div>
  );
}

export function CompareButton({ id }: { id: string }) {
  const { t } = useI18n();
  const c = useCompare();
  const on = c.has(id);
  return (
    <div>
      <Button variant="ghost" aria-pressed={on} disabled={!on && c.full} onClick={() => (on ? c.remove(id) : c.add(id))}>
        <Scale size={16} aria-hidden />{on ? t("compare.added") : t("compare.add")}
      </Button>
      {!on && c.full && <p className="mt-1 text-xs text-muted">{t("compare.full")}</p>}
    </div>
  );
}
