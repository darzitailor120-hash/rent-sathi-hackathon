"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CalendarClock, CalendarDays, CircleX, History, Package, PackageCheck, Search, Store, Truck, Undo2, Zap, type LucideIcon } from "lucide-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { statusKey, STATUS_TONE, type BookingRow } from "@/lib/booking";
import { fmt, money } from "@/lib/format";
import { dayLabel, pkDayOf, whenIn } from "@/lib/tasks";
import { useI18n } from "@/components/i18n-provider";
import { EmptyState, SignInPrompt } from "@/components/page-head";
import { Thumb } from "@/components/workspace/thumb";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";

const TABS = ["current", "past", "cancelled"] as const;
type List = "active" | "upcoming" | "past" | "cancelled";

function useBookings(list: List, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["bookings", list],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ items: BookingRow[]; nextCursor: string | null }>(`/bookings?tab=${list}${pageParam ? `&cursor=${pageParam}` : ""}`),
    getNextPageParam: (p) => p.nextCursor,
  });
}

export default function BookingsPage() {
  const { t } = useI18n();
  const me = useMe();
  const [tab, setTab] = useState<(typeof TABS)[number]>("current");
  const on = (x: string) => !!me.data && tab === x;
  const active = useBookings("active", on("current"));
  const upcoming = useBookings("upcoming", on("current"));
  const past = useBookings("past", on("past"));
  const cancelled = useBookings("cancelled", on("cancelled"));

  if (me.data === null) return <SignInPrompt icon={Package} title={t("bk.title")} text={t("account.signedOut")} next="/bookings" />;
  const shown = tab === "current" ? [active, upcoming] : [tab === "past" ? past : cancelled];
  const rows = (q: (typeof shown)[number]) => q.data?.pages.flatMap((p) => p.items) ?? [];
  const failed = shown.find((q) => q.isError);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-heading text-3xl font-extrabold tracking-tight sm:text-4xl">{t("bk.title")}</h1>
          <p className="text-muted">{t("bk.lead")}</p>
        </div>
        <Button asChild variant="ghost"><Link href="/search"><Search size={16} aria-hidden />{t("bk.browse")}</Link></Button>
      </header>

      <div role="group" aria-label={t("bk.title")} className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-surface p-1 shadow-card">
        {TABS.map((x) => {
          const Icon = TAB_ICON[x];
          return (
            <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors ${tab === x ? "bg-primary text-primary-fg shadow-card" : "text-muted hover:bg-canvas hover:text-ink"}`}>
              <Icon size={15} aria-hidden />{t(`bk.tab.${x}`)}
            </button>
          );
        })}
      </div>

      {failed && <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => shown.forEach((q) => q.refetch())}>{t("common.retry")}</Button></Alert>}
      {!failed && shown.some((q) => q.isPending) ? <PageLoading label={t("common.loading")} />
        : !failed && shown.every((q) => !rows(q).length) && <EmptyState icon={Package} text={t("bk.empty")} href="/search" action={t("bk.browse")} />}
      {shown.map((q, i) => rows(q).length > 0 && (
        <Group key={`${tab}${i}`} title={tab === "current" ? t(i ? "bk.soon" : "bk.now") : undefined} icon={i ? CalendarClock : Zap} count={rows(q).length}>
          <ul className="grid grid-cols-1 gap-3">{rows(q).map((b) => <Trip key={b.id} b={b} />)}</ul>
          {q.hasNextPage && <div className="text-center"><Button variant="ghost" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>{t("bk.more")}</Button></div>}
        </Group>
      ))}
    </div>
  );
}

const TAB_ICON = { current: Zap, past: History, cancelled: CircleX } satisfies Record<(typeof TABS)[number], LucideIcon>;

const Group = ({ title, icon: Icon, count, children }: { title?: string; icon: LucideIcon; count: number; children: ReactNode }) => (
  <section className="space-y-3">
    {title && (
      <h2 className="flex items-center gap-2.5 font-heading text-lg font-bold">
        <span className="grid size-8 place-items-center rounded-xl bg-accent text-primary"><Icon size={16} aria-hidden /></span>
        {title}
        <span className="rounded-full bg-canvas px-2 py-0.5 text-xs font-semibold text-muted ring-1 ring-line">{count}</span>
      </h2>
    )}
    {children}
  </section>
);

/** One rental: the photo, and the next thing that happens to it. */
function Trip({ b }: { b: BookingRow }) {
  const { t } = useI18n();
  const late = b.status === "ACTIVE" && Date.parse(b.endAt) < Date.now();
  const before = b.status === "CONFIRMED" || b.status === "READY";
  const next = b.status === "HELD" ? t("bk.row.pay")
    : before ? fmt(t(b.outbound === "DELIVERY" ? "bk.row.deliver" : "bk.row.pickup"), { when: whenIn(b.startAt, t) })
      : b.status === "ACTIVE" ? fmt(t(late ? "bk.row.late" : b.returnMethod === "COLLECTION" ? "bk.row.fetch" : "bk.row.return"), { when: whenIn(b.endAt, t) })
        : fmt(t("bk.row.dates"), { from: dayLabel(pkDayOf(b.startAt), t), to: dayLabel(pkDayOf(b.endAt), t) });
  const NextIcon = b.status === "ACTIVE" ? Undo2 : before ? (b.outbound === "DELIVERY" ? Truck : PackageCheck) : CalendarDays;
  return (
    <li className="group relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-3xl border border-line bg-surface p-3.5 shadow-card transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-lift sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-5 sm:p-4">
      <Thumb photos={b.photos} className="size-20 self-start rounded-2xl sm:size-28 sm:self-center" />
      <div className="min-w-0 space-y-2">
        <p className="flex flex-wrap items-center gap-2">
          <Pill className={STATUS_TONE[b.status]}>{t(statusKey(b.status))}</Pill>
          <bdi className="font-mono text-xs text-muted">{b.reference}</bdi>
        </p>
        <Link href={`/bookings/${b.id}`} className="block font-heading text-lg leading-snug font-bold after:absolute after:inset-0 after:rounded-3xl group-hover:text-primary">{b.title.replace(/^1 × /, "")}</Link>
        <p className={`inline-flex max-w-full items-start gap-2 rounded-2xl px-3 py-1 text-sm font-semibold ${late ? "bg-danger-bg text-danger" : "bg-accent text-primary"}`}>
          <NextIcon size={15} className="mt-0.5 shrink-0" aria-hidden /><span>{next}</span>
        </p>
        <p className="flex items-center gap-1.5 text-sm text-muted"><Store size={14} className="shrink-0" aria-hidden /><span className="truncate">{b.supplier} · {b.area}, {b.city}</span></p>
      </div>
      <div className="col-span-2 flex items-center justify-between gap-3 border-t border-line pt-3 sm:col-span-1 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
        <p className="sm:text-end">
          <strong className="block font-heading text-xl font-extrabold"><bdi>{money(b.totalDue)}</bdi></strong>
          <span className="text-xs font-medium text-muted">{t(`pm.${b.paymentMethod}`)}</span>
        </p>
        <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">{t("bk.view")}<ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden /></span>
      </div>
    </li>
  );
}
