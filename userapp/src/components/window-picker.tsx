"use client";
import { useI18n } from "./i18n-provider";
import { inputStyles } from "./ui";
import { pkToday, pkToUtc, span } from "@/lib/format";

export type Win = { date: string; hour: number; minutes: number };
export const defaultWin = (): Win => ({ date: pkToday(1), hour: 10, minutes: 240 });
export const winRange = (w: Win) => {
  const start = pkToUtc(w.date, Math.floor(w.hour), (w.hour % 1) * 60);
  return { start, end: new Date(start.getTime() + w.minutes * 60_000) };
};
export const winQuery = (w: Win) => {
  const { start, end } = winRange(w);
  return `start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;
};

const DURATIONS = [60, 120, 240, 480, 1440, 2880, 4320, 10080];
const HOURS = Array.from({ length: 36 }, (_, i) => 6 + i / 2);

/** Date, start time (Pakistan time) and duration. `step` gives the title a checkout step number.
 *  `byDay`: the item has no hourly price, so anything under a day is charged as one day; say so instead of letting it surprise. */
export function WindowPicker({ value, onChange, step, byDay }: { value: Win; onChange: (w: Win) => void; step?: boolean; byDay?: boolean }) {
  const { t, locale } = useI18n();
  const hourLabel = (h: number) =>
    new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2000, 0, 1, Math.floor(h), (h % 1) * 60)));

  return (
    <fieldset className="grid min-w-0 grid-cols-2 gap-3">
      <legend className={step ? "rs-step-title" : "mb-2 font-heading font-bold"}>{t("when.title")}</legend>
      <label className="col-span-2 min-w-0 text-xs font-medium text-muted">
        {t("when.date")}
        <input type="date" className={`${inputStyles} mt-1.5 font-normal text-ink`} min={pkToday()} value={value.date} onChange={(e) => e.target.value && onChange({ ...value, date: e.target.value })} />
      </label>
      <label className="min-w-0 text-xs font-medium text-muted">
        {t("when.time")}
        <select className={`${inputStyles} mt-1.5 font-normal text-ink`} value={value.hour} onChange={(e) => onChange({ ...value, hour: Number(e.target.value) })}>
          {(HOURS.includes(value.hour) ? HOURS : [...HOURS, value.hour].sort((a, b) => a - b)).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
        </select>
      </label>
      <label className="min-w-0 text-xs font-medium text-muted">
        {t("when.duration")}
        <select className={`${inputStyles} mt-1.5 font-normal text-ink`} value={value.minutes} onChange={(e) => onChange({ ...value, minutes: Number(e.target.value) })}>
          {(DURATIONS.includes(value.minutes) ? DURATIONS : [...DURATIONS, value.minutes].sort((a, b) => a - b)).map((m) => <option key={m} value={m}>{span(m, t)}</option>)}
        </select>
      </label>
      {byDay && value.minutes < 1440 && <p className="col-span-2 rounded-xl border border-pending/30 bg-pending-bg px-3 py-2 text-sm text-pending">{t("when.byDayNote")}</p>}
    </fieldset>
  );
}
