"use client";
// Dashboard building blocks shared by the admin console and the owner dashboard:
// page header, stat cards, panels, a sortable/searchable data table, status badges and a side sheet for details.
import { useMemo, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Inbox, Search, TrendingDown, TrendingUp, X, type LucideIcon } from "lucide-react";
import { useI18n } from "../i18n-provider";
import { fmt } from "@/lib/owner";

/* ---------- Page header ---------- */

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-sm font-medium text-muted">{eyebrow}</p>}
        <h1 className="font-heading text-2xl font-extrabold tracking-tight sm:text-[1.75rem]">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/* ---------- Stat card ---------- */

export const TONE = {
  primary: "bg-accent text-primary",
  amber: "bg-pending-bg text-pending",
  blue: "bg-info-bg text-info",
  red: "bg-danger-bg text-danger",
  green: "bg-success-bg text-success",
} as const;
export type Tone = keyof typeof TONE;

/** A KPI tile. `delta` is a fraction (0.12 = +12%) against the previous period. */
export function StatCard({ label, value, icon: Icon, tone = "primary", hint, delta, onClick, active }: {
  label: string; value: ReactNode; icon: LucideIcon; tone?: Tone; hint?: ReactNode; delta?: number | null; onClick?: () => void; active?: boolean;
}) {
  const { t } = useI18n();
  const up = (delta ?? 0) >= 0;
  const body = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="text-sm font-medium text-muted">{label}</span>
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl sm:size-10 ${TONE[tone]}`}><Icon size={18} aria-hidden /></span>
      </span>
      <span className="mt-1 block truncate font-heading text-xl leading-tight font-extrabold tracking-tight tabular-nums sm:text-[1.75rem]">{value}</span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
        {delta != null && Number.isFinite(delta) && (
          <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold ${up ? "bg-success-bg text-success" : "bg-danger-bg text-danger"}`}>
            {up ? <TrendingUp size={12} aria-hidden /> : <TrendingDown size={12} aria-hidden />}{up ? "+" : ""}{Math.round(delta * 100)}%
          </span>
        )}
        {delta != null && Number.isFinite(delta) && <span>{t("dash.vsPrev")}</span>}
        {hint && <span>{hint}</span>}
      </span>
    </>
  );
  const cls = `block w-full min-w-0 rounded-2xl border bg-surface p-4 text-start sm:p-5 shadow-card transition ${active ? "border-primary/40 ring-2 ring-primary/15" : "border-line"}`;
  return onClick
    ? <button type="button" onClick={onClick} aria-pressed={active} className={`${cls} hover:-translate-y-0.5 hover:shadow-lift`}>{body}</button>
    : <div className={cls}>{body}</div>;
}

/** Change against the previous period, or null when there is nothing to compare with. */
export const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);

/* ---------- Panel ---------- */

export function Panel({ title, description, actions, children, className = "", bodyClassName = "p-5", id }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; id?: string;
}) {
  return (
    <section aria-labelledby={id} className={`min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-card ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            {title && <h2 id={id} className="font-heading text-base font-bold">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/* ---------- Badges ---------- */

const BADGE = {
  neutral: "bg-canvas text-muted ring-line",
  green: "bg-success-bg text-success ring-success/20",
  amber: "bg-pending-bg text-pending ring-pending/20",
  red: "bg-danger-bg text-danger ring-danger/20",
  blue: "bg-info-bg text-info ring-info/20",
  primary: "bg-accent text-primary ring-primary/20",
} as const;
export type BadgeTone = keyof typeof BADGE;

export function Badge({ tone = "neutral", children, dot }: { tone?: BadgeTone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${BADGE[tone]}`}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}{children}
    </span>
  );
}

/** Colour for any status word used across bookings, reviews, refunds and payouts. */
export function statusTone(s: string): BadgeTone {
  if (/^(APPROVED|PUBLISHED|COMPLETED|SUCCEEDED|PAID|RESOLVED|CONFIRMED|ACTIVE|READY|OK)$/.test(s)) return "green";
  if (/^(SUBMITTED|IN_REVIEW|PENDING|HELD|INSPECTION|SETTLING|OPEN|PROCESSING)$/.test(s)) return "amber";
  if (/^(REJECTED|FAILED|DISPUTED|CANCELLED|EXPIRED|DEAD)$/.test(s)) return "red";
  return "neutral";
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const s = size === "lg" ? "size-14 rounded-2xl text-xl" : size === "sm" ? "size-8 rounded-lg text-xs" : "size-10 rounded-xl text-sm";
  return <span aria-hidden className={`grid shrink-0 place-items-center bg-gradient-to-br from-primary to-[#0b3d2e] font-heading font-bold text-primary-fg ${s}`}>{Array.from(name.trim())[0]?.toUpperCase() ?? "?"}</span>;
}

/* ---------- Empty state ---------- */

export function EmptyState({ icon: Icon = Inbox, title, hint, action }: { icon?: LucideIcon; title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
      <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-accent text-primary"><Icon size={22} aria-hidden /></span>
      <p className="font-heading font-bold">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/* ---------- Segmented tabs ---------- */

export function Segmented<K extends string>({ value, onChange, items, label }: { value: K; onChange: (k: K) => void; items: { key: K; label: ReactNode; count?: number }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-canvas p-1 ring-1 ring-line">
      {items.map((i) => {
        const on = i.key === value;
        return (
          <button key={i.key} type="button" aria-pressed={on} onClick={() => onChange(i.key)}
            className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${on ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}>
            {i.label}
            {i.count != null && <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${on ? "bg-primary text-primary-fg" : "bg-line/70 text-muted"}`}>{i.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Data table ---------- */

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Makes the column sortable. */
  sort?: (row: T) => string | number;
  className?: string;
  /** Hidden below this breakpoint. */
  hideBelow?: "sm" | "md" | "lg" | "xl";
  align?: "end";
};

const HIDE = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden", xl: "max-xl:hidden" } as const;

export function DataTable<T extends { id: string }>({ rows, columns, onRowClick, search, searchPlaceholder, toolbar, empty, pageSize = 10, loading, label, selectedId, defaultSearch = "" }: {
  rows: T[]; columns: Column<T>[]; onRowClick?: (row: T) => void; search?: (row: T) => string; searchPlaceholder?: string;
  toolbar?: ReactNode; empty?: ReactNode; pageSize?: number; loading?: boolean; label: string; selectedId?: string; defaultSearch?: string;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState(defaultSearch);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);

  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = needle && search ? rows.filter((r) => search(r).toLowerCase().includes(needle)) : rows;
    const col = sort && columns.find((c) => c.key === sort.key);
    if (col?.sort) {
      const f = col.sort;
      out = [...out].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * sort!.dir; });
    }
    return out;
  }, [rows, q, sort, columns, search]);

  const pages = Math.max(1, Math.ceil(view.length / pageSize));
  const p = Math.min(page, pages - 1);
  const slice = view.slice(p * pageSize, p * pageSize + pageSize);

  return (
    <div className="min-w-0">
      {(search || toolbar) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          {search ? (
            <label className="relative flex min-w-0 flex-1 basis-56 items-center sm:max-w-xs">
              <Search size={16} className="pointer-events-none absolute start-3 text-muted" aria-hidden />
              <span className="sr-only">{searchPlaceholder ?? t("dash.search")}</span>
              <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={searchPlaceholder ?? t("dash.search")}
                className="h-10 w-full rounded-xl border border-line bg-canvas ps-9 pe-3 text-sm outline-none placeholder:text-muted focus:border-primary focus:bg-surface focus:ring-4 focus:ring-primary/10" />
            </label>
          ) : <span />}
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-sm" aria-label={label}>
          <thead>
            <tr className="border-b border-line bg-canvas/70 text-start text-xs font-semibold tracking-wide text-muted uppercase">
              {columns.map((c) => {
                const on = sort?.key === c.key;
                return (
                  <th key={c.key} scope="col" aria-sort={on ? (sort!.dir === 1 ? "ascending" : "descending") : undefined}
                    className={`px-4 py-3 font-semibold first:ps-5 last:pe-5 ${c.align === "end" ? "text-end" : "text-start"} ${c.hideBelow ? HIDE[c.hideBelow] : ""} ${c.className ?? ""}`}>
                    {c.sort ? (
                      <button type="button" onClick={() => setSort(on && sort!.dir === -1 ? null : { key: c.key, dir: on ? -1 : 1 })} className="inline-flex items-center gap-1 uppercase hover:text-ink">
                        {c.header}{on ? (sort!.dir === 1 ? <ArrowUp size={13} aria-hidden /> : <ArrowDown size={13} aria-hidden />) : <ChevronsUpDown size={13} className="opacity-50" aria-hidden />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 4 }, (_, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                {columns.map((c) => <td key={c.key} className={`px-4 py-4 first:ps-5 last:pe-5 ${c.hideBelow ? HIDE[c.hideBelow] : ""}`}><span className="block h-3.5 w-3/4 animate-pulse rounded bg-line" /></td>)}
              </tr>
            ))}
            {!loading && slice.map((r) => (
              <tr key={r.id} onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={`border-b border-line transition-colors last:border-0 ${onRowClick ? "cursor-pointer hover:bg-canvas" : ""} ${selectedId === r.id ? "bg-accent/60" : ""}`}>
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-3.5 align-middle whitespace-nowrap first:ps-5 last:pe-5 ${c.align === "end" ? "text-end" : ""} ${c.hideBelow ? HIDE[c.hideBelow] : ""} ${c.className ?? ""}`}>{c.cell(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!loading && !view.length && (empty ?? <EmptyState title={t("dash.noResults")} />)}
      {!loading && view.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-muted">
          <span>{fmt(t("dash.showing"), { from: p * pageSize + 1, to: p * pageSize + slice.length, total: view.length })}</span>
          <span className="flex items-center gap-1">
            <button type="button" aria-label={t("dash.prev")} disabled={p === 0} onClick={() => setPage(p - 1)} className="grid size-9 place-items-center rounded-lg border border-line bg-surface disabled:opacity-40 hover:enabled:bg-canvas"><ChevronLeft size={16} className="rtl:-scale-x-100" aria-hidden /></button>
            <span className="px-2 tabular-nums">{p + 1} / {pages}</span>
            <button type="button" aria-label={t("dash.next")} disabled={p >= pages - 1} onClick={() => setPage(p + 1)} className="grid size-9 place-items-center rounded-lg border border-line bg-surface disabled:opacity-40 hover:enabled:bg-canvas"><ChevronRight size={16} className="rtl:-scale-x-100" aria-hidden /></button>
          </span>
        </div>
      )}
    </div>
  );
}

/* ---------- Side sheet (details modal) ---------- */

export function Sheet({ open, onOpenChange, title, description, header, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; header?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="rs-sheet-overlay fixed inset-0 z-50 bg-ink/40 backdrop-blur-[2px]" />
        <Dialog.Content className={`rs-sheet fixed inset-y-0 end-0 z-50 flex w-full flex-col bg-surface shadow-lift outline-none sm:inset-y-2 sm:end-2 sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-xl"}`}>
          <div className="flex items-start gap-3 border-b border-line px-5 py-4 sm:px-6">
            <div className="min-w-0 flex-1">
              {header}
              <Dialog.Title className="font-heading text-lg font-bold">{title}</Dialog.Title>
              {description ? <Dialog.Description className="mt-0.5 text-sm text-muted">{description}</Dialog.Description> : <Dialog.Description className="sr-only">{title}</Dialog.Description>}
            </div>
            <Dialog.Close aria-label={t("common.close")} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink"><X size={18} aria-hidden /></Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
          {footer && <div className="border-t border-line bg-canvas/60 px-5 py-4 sm:px-6 sm:rounded-b-2xl">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Label/value rows inside a sheet. */
export function DetailList({ items }: { items: { icon?: LucideIcon; label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-line overflow-hidden rounded-xl border border-line">
      {items.map((i, n) => (
        <div key={n} className="flex items-center gap-3 px-4 py-3 text-sm">
          {i.icon && <i.icon size={16} className="shrink-0 text-muted" aria-hidden />}
          <dt className="w-36 shrink-0 text-muted">{i.label}</dt>
          <dd className="min-w-0 flex-1 text-end font-semibold wrap-anywhere">{i.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <h3 className="mt-6 mb-2.5 flex items-center justify-between gap-2 text-xs font-semibold tracking-wider text-muted uppercase first:mt-0">{children}{aside}</h3>;
}

/** "3 hours ago". */
export function ago(iso: string) {
  const mins = Math.max(1, Math.round((Date.now() - +new Date(iso)) / 60_000));
  const rel = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (mins < 60) return rel.format(-mins, "minute");
  if (mins < 1440) return rel.format(-Math.round(mins / 60), "hour");
  return rel.format(-Math.round(mins / 1440), "day");
}
