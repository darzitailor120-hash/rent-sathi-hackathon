"use client";
import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { money } from "@/lib/owner";
import { addDays, type Statement } from "@/lib/ops";
import { pkDayOf } from "@/lib/tasks";
import { useI18n } from "../i18n-provider";

const NOT_EARNED = ["PAYOUT", "CASH", "COMMISSION_PAID"];
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Net earnings per Pakistan day, with empty days filled in. */
export function dailyEarnings(lines: Statement["lines"], from: string, to: string) {
  const sums = new Map<string, number>();
  for (const l of lines) if (!NOT_EARNED.includes(l.type)) sums.set(pkDayOf(l.at), (sums.get(pkDayOf(l.at)) ?? 0) + l.amount);
  const days: { day: string; amount: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ day: d, amount: sums.get(d) ?? 0 });
  return days;
}

const label = (day: string) => new Intl.DateTimeFormat("en-PK", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${day}T00:00:00Z`));

/** One bar per day. Point at a bar for its amount; the ledger on the Money page lists the same numbers. */
export function EarningsChart({ days, height = 120 }: { days: { day: string; amount: number }[]; height?: number }) {
  const { t } = useI18n();
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(0, ...days.map((d) => d.amount));
  const low = Math.min(0, ...days.map((d) => d.amount));
  const span = top - low || 1;
  const best = days.reduce((a, b) => (b.amount > a.amount ? b : a), days[0] ?? { day: "", amount: 0 });
  const shown = at === null ? null : days[at];
  if (!days.length) return null;
  return (
    <figure className="min-w-0">
      <div role="img" aria-label={`${t("td.chart")}. ${best.amount > 0 ? `${t("td.bestDay")}: ${label(best.day)}, ${money(best.amount)}` : t("fin.none")}`}
        className="relative flex gap-px sm:gap-0.5" style={{ height }} onPointerLeave={() => setAt(null)}>
        {days.map((d, i) => (
          <div key={d.day} className="relative h-full min-w-0 flex-1" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
            <span className={`absolute inset-x-0 mx-auto max-w-6 ${d.amount < 0 ? "rounded-b bg-danger" : "rounded-t bg-primary"} ${at !== null && at !== i ? "opacity-40" : ""}`}
              style={d.amount < 0 ? { top: `${(top / span) * 100}%`, height: `${(-d.amount / span) * 100}%` } : { bottom: `${(-low / span) * 100}%`, height: d.amount ? `max(3px, ${(d.amount / span) * 100}%)` : 0 }} />
          </div>
        ))}
        <span className="pointer-events-none absolute inset-x-0 h-px bg-line" style={{ bottom: `${(-low / span) * 100}%` }} />
        {shown && (
          <span className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-lg bg-secondary px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-secondary-fg"
            style={{ left: `clamp(0px, calc(${((at! + 0.5) / days.length) * 100}% - 3.5rem), calc(100% - 8rem))` }}>
            {label(shown.day)} · <bdi>{money(shown.amount)}</bdi>
          </span>
        )}
      </div>
      <figcaption className="mt-2 flex justify-between text-xs text-muted"><span>{label(days[0]!.day)}</span><span>{label(days.at(-1)!.day)}</span></figcaption>
    </figure>
  );
}

/** Area chart of daily earnings, styled like the admin overview chart. */
export function EarningsArea({ days, height = 260 }: { days: { day: string; amount: number }[]; height?: number }) {
  const { t } = useI18n();
  if (!days.length) return null;
  return (
    <div style={{ height }} className="text-primary" role="img" aria-label={t("td.chart")}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="ownerEarnFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.28} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} className="text-line" stroke="#e5e7eb" strokeDasharray="3 3" />
          <XAxis dataKey="day" tickFormatter={label} tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "#6b7280", fontSize: 12 }} />
          <YAxis tickFormatter={(v: number) => compact(v / 100)} tickLine={false} axisLine={false} width={44} tick={{ fill: "#6b7280", fontSize: 12 }} />
          <Tooltip cursor={{ stroke: "#9ca3af", strokeDasharray: "4 4" }}
            content={({ active, payload, label: l }) => active && payload?.length ? (
              <div className="rounded-xl border border-line bg-surface px-3 py-2 text-sm shadow-lift">
                <p className="text-xs text-muted">{label(String(l))}</p>
                <p className="font-semibold tabular-nums"><bdi>{money(Number(payload[0]!.value))}</bdi></p>
              </div>
            ) : null} />
          <Area type="monotone" dataKey="amount" stroke="currentColor" strokeWidth={2} fill="url(#ownerEarnFill)" activeDot={{ r: 5, strokeWidth: 2, stroke: "#fff", fill: "currentColor" }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
