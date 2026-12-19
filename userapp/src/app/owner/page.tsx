"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Boxes, CalendarClock, CircleCheckBig, Flame, Hourglass, PackageOpen, Truck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { dailyEarnings, EarningsArea } from "@/components/workspace/earnings";
import { EmptyState, Panel, Segmented } from "@/components/workspace/kit";
import { TaskCard } from "@/components/workspace/order-row";
import { Thumb } from "@/components/workspace/thumb";
import { Alert, Button, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, useOrg } from "@/lib/owner";
import { addDays, periodRange, pkToday, scopeQuery, type Metrics, type Period, type Statement, type Task } from "@/lib/ops";
import { bucketOf, byUrgency, dayLabel, isLate, pkClock, pkDayOf, useOpenOrders, type Bucket, type Order } from "@/lib/tasks";

const TABS = ["now", "upcoming", "out", "waiting"] as const satisfies readonly Bucket[];

const KPI = {
  now: { Icon: Flame, tone: "bg-danger/10 text-danger" },
  upcoming: { Icon: CalendarClock, tone: "bg-info/10 text-info" },
  out: { Icon: PackageOpen, tone: "bg-accent text-primary" },
  waiting: { Icon: Hourglass, tone: "bg-pending-bg text-pending" },
};

/** The owner's home: what needs doing, the week ahead, then how the business is going. */
export default function TodayPage() {
  const { t, locale } = useI18n();
  const { org, isPending } = useOrg();
  const [branchId, setBranchId] = useState("");
  const [picked, setPicked] = useState<(typeof TABS)[number] | null>(null);
  const open = useOpenOrders(org?.id, branchId);

  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return <Alert>{t("home.noOrgs")} <Link href="/owner/start" className="font-semibold text-primary underline">{t("nav.becomeSupplier")}</Link></Alert>;

  const orders = open.data?.items ?? [];
  const groups = Object.fromEntries(TABS.map((k) => [k, orders.filter((o) => bucketOf(o) === k).sort(byUrgency)])) as Record<(typeof TABS)[number], Order[]>;
  const tab = picked ?? "now";
  const late = groups.now.filter((o) => isLate(o)).length;
  const list = groups[tab];

  return (
    <div className="rs-page rs-owner-today space-y-5">
      <header className="flex flex-wrap items-center justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="font-heading text-3xl font-extrabold tracking-tight">{t("td.today")}</h1>
            <time dateTime={pkToday()} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-primary">
              {new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", {
                weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Karachi",
              }).format(new Date())}
            </time>
          </div>
          <p className="mt-2 text-sm text-muted wrap-anywhere">
            <bdi className="font-semibold">{org.name}</bdi>
            {open.isSuccess && <> · {groups.now.length ? fmt(t(groups.now.length === 1 ? "td.todo1" : "td.todo"), { n: groups.now.length }) : t("td.clear")}</>}
            {!!late && <span className="ms-2 font-semibold text-danger">{fmt(t("td.lateCount"), { n: late })}</span>}
          </p>
        </div>
        {org.branches.length > 1 && (
          <select aria-label={t("ov.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("ov.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </header>

      <div role="group" aria-label={t("td.jobs")} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {TABS.map((k) => {
          const { Icon, tone } = KPI[k];
          return (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setPicked(k)}
              className="rs-today-filter grid min-w-0 grid-cols-[1fr_auto] items-center gap-1 rounded-2xl border border-line bg-surface p-4 text-start shadow-card transition-colors sm:p-5">
              <span className="text-sm font-semibold">{t(`td.tab.${k}`)}</span>
              <span className={`grid size-8 place-items-center rounded-xl sm:size-10 ${tab === k ? "bg-white/15 text-white" : tone}`}><Icon size={18} aria-hidden /></span>
              <strong className="col-span-2 font-heading text-3xl font-extrabold tabular-nums">{open.isSuccess ? groups[k].length : "—"}</strong>
              <span className={`col-span-2 text-xs ${tab === k ? "text-white/85" : "text-muted"}`}>
                {k === "now" && late ? fmt(t("td.kpi.late"), { n: late }) : t(`td.kpi.${k}`)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.8fr)_minmax(22rem,1fr)]">
        <div className="min-w-0 space-y-5">
          <Panel id="jobs" bodyClassName={list.length ? "" : "p-5"}
            title={<>{t(`td.tab.${tab}`)} {open.isSuccess && <span className="ms-1 rounded-full bg-accent px-2 py-0.5 text-xs text-primary">{list.length}</span>}</>}
            actions={<Link href={`/owner/orders?tab=${tab}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">{t("ov.seeOrders")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>}>
            {open.isError && <Alert tone="error">{open.error.message} <Button variant="ghost" onClick={() => open.refetch()}>{t("common.retry")}</Button></Alert>}
            {open.isPending && <PageLoading label={t("common.loading")} />}
            {open.isSuccess && !list.length && <EmptyState icon={CircleCheckBig} title={t(tab === "now" ? "td.clear" : "td.noneHere")} hint={tab === "now" ? t("td.clearLong") : undefined} />}
            <ul className="divide-y divide-line">{list.map((o) => <li key={o.id}><TaskCard order={o} /></li>)}</ul>
          </Panel>
          <VanRuns organizationId={org.id} />
          {open.isSuccess && <Week orders={orders} />}
        </div>
        <Business organizationId={org.id} branchId={branchId} owner={org.role === "OWNER"} />
      </div>

    </div>
  );
}

/** Seven-day agenda: what leaves and what comes back. */
function Week({ orders }: { orders: Order[] }) {
  const { t, locale } = useI18n();
  const today = pkToday();
  const moves = orders.flatMap((o) => [
    ...(["CONFIRMED", "READY"].includes(o.status) ? [{ o, at: o.startAt, out: true }] : []),
    ...(["CONFIRMED", "READY", "ACTIVE"].includes(o.status) ? [{ o, at: o.endAt, out: false }] : []),
  ]).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <Panel id="week" bodyClassName="px-5 py-1" title={t("td.week")}
      actions={<Link href="/owner/calendar" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">{t("td.openCalendar")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>}>
      <ol className="divide-y divide-line">
        {Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((day, i) => {
          const list = moves.filter((m) => pkDayOf(m.at) === day);
          return (
            <li key={day} className="grid grid-cols-[minmax(5rem,0.4fr)_1fr] items-center gap-3 py-3">
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span className={`grid size-8 place-items-center rounded-lg tabular-nums ${i === 0 ? "bg-primary text-primary-fg" : "bg-canvas text-muted"}`}>{Number(day.slice(-2))}</span>
                {i < 2 ? dayLabel(day, t) : new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { weekday: "short", month: "short", timeZone: "UTC" }).format(new Date(day))}
              </h3>
              {!list.length && <p className="text-sm text-muted">{t("td.free")}</p>}
              <ul className="grid min-w-0 gap-1.5 empty:hidden sm:grid-cols-2">
                {list.slice(0, 4).map((m) => (
                  <li key={`${m.o.id}-${m.out}`}>
                    <Link href={`/owner/orders/${m.o.id}`} className="rs-move px-2" title={m.o.title}>
                      <Thumb photos={m.o.photos.slice(0, 1)} className="size-9 rounded-lg" />
                      <span className="min-w-0 flex-1 text-xs">
                        <span className="flex items-center gap-1 font-bold">{m.out ? <ArrowUpRight size={14} className="shrink-0 text-primary" aria-hidden /> : <ArrowDownLeft size={14} className="shrink-0 text-info" aria-hidden />}{t(m.out ? "td.out" : "td.back")}</span>
                        <span className="block truncate text-muted">{pkClock(m.at)} · <span dir="auto">{m.o.renter.split(" ")[0]}</span></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {list.length > 4 && <p className="col-start-2 text-xs font-semibold text-muted">{fmt(t("td.more"), { n: list.length - 4 })}</p>}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/** Deliveries and collections today. Hidden on days without any. */
function VanRuns({ organizationId }: { organizationId: string }) {
  const { t } = useI18n();
  const van = useQuery({ queryKey: ["tasks", organizationId, pkToday()], queryFn: () => api<{ items: Task[] }>(`/owner/tasks?organizationId=${organizationId}&date=${pkToday()}`) });
  if (van.isError) return <Alert tone="error">{van.error.message} <Button variant="ghost" onClick={() => van.refetch()}>{t("common.retry")}</Button></Alert>;
  if (!van.data?.items.length) return null;
  return (
    <Panel id="van" title={t("ov.van")} bodyClassName="px-5">
      <ul className="divide-y divide-line">
        {van.data.items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
            <Truck size={18} className="text-muted" aria-hidden />
            <span className="font-bold tabular-nums">{x.window && pkClock(x.window.startsAt)}</span>
            <span>{t(`task.${x.direction}`)} {x.booking && <Link href={`/owner/orders/${x.booking.id}`} className="inline-flex min-h-6 items-center font-semibold underline"><bdi>{x.booking.reference}</bdi></Link>}</span>
            <span className="ms-auto text-muted">{t(`task.st.${x.status}` as "task.st.SCHEDULED")}{x.assigneeId ? "" : ` · ${t("task.unassigned")}`}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const PERIODS: Period[] = ["p7", "p30", "pMonth"];

/** Earnings and stock, kept to the side: good to know, not urgent. */
function Business({ organizationId, branchId, owner }: { organizationId: string; branchId: string; owner: boolean }) {
  const { t } = useI18n();
  const [period, setPeriod] = useState<Period>("p30");
  const range = periodRange(period);
  const query = scopeQuery(organizationId, range.from, range.to, branchId || undefined);
  const m = useQuery({ queryKey: ["metrics", organizationId, branchId, period], queryFn: () => api<Metrics>(`/owner/metrics?${query}`) });
  const s = useQuery({ queryKey: ["statement", query], queryFn: () => api<Statement>(`/owner/statements?${query}`) });
  const days = s.data ? dailyEarnings(s.data.lines, pkDayOf(range.from), pkToday()) : [];
  const units = m.data?.units;
  const busy = units ? Math.max(0, units.total - units.availableNow - units.inRepair) : 0;
  return (
    <aside className="min-w-0 space-y-5">
      <Panel id="earned" title={t("td.earned")}
        actions={<Segmented label={t("ov.period")} value={period} onChange={setPeriod} items={PERIODS.map((p) => ({ key: p, label: t(`ov.${p}` as "ov.p7") }))} />}>
        {(m.isError || s.isError) && <Alert tone="error">{(m.error ?? s.error)!.message}</Alert>}
        <p className="font-heading text-3xl font-extrabold tracking-tight tabular-nums"><bdi>{m.data ? money(m.data.netEarnings) : "—"}</bdi></p>
        <p className="mt-1 text-xs leading-5 text-muted">{t("ov.earningsHint")}</p>
        {s.isPending && <span className="mt-4 block h-24 animate-pulse rounded-xl bg-canvas" />}
        {s.data && (days.some((day) => day.amount !== 0)
          ? <div className="mt-4"><EarningsArea days={days} height={150} /></div>
          : <p className="mt-4 rounded-xl bg-canvas px-4 py-3 text-sm text-muted">{t("td.noEarnings")}</p>)}
        {owner && m.data?.pendingPayouts != null && (
          <p className="mt-4 flex justify-between gap-3 border-t border-line pt-4 text-sm"><span className="text-muted">{t("ov.pending")}</span><strong className="tabular-nums"><bdi>{money(m.data.pendingPayouts)}</bdi></strong></p>
        )}
        <Link href="/owner/finance" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">{t("td.seeMoney")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>
      </Panel>

      {units && (
        <Panel id="stock" title={t("td.stock")} actions={<Boxes size={18} className="text-muted" aria-hidden />}>
          <p className="font-heading text-2xl font-extrabold tracking-tight">{fmt(t("td.stockFree"), { n: units.availableNow, of: units.total })}</p>
          <div aria-hidden className="my-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-canvas">
            {([["bg-primary", units.availableNow], ["bg-info", busy], ["bg-highlight", units.inRepair]] as const).map(([c, n]) => n > 0 && <span key={c} className={c} style={{ flexGrow: n }} />)}
          </div>
          <dl className="grid gap-2.5 text-sm">
            {([["bg-primary", "td.st.free", units.availableNow], ["bg-info", "td.st.busy", busy], ["bg-highlight", "td.st.repair", units.inRepair]] as const).map(([c, k, n]) => (
              <div key={k} className="flex items-center gap-2"><span aria-hidden className={`size-2.5 rounded-full ${c}`} /><dt className="text-muted">{t(k)}</dt><dd className="ms-auto font-bold tabular-nums">{n}</dd></div>
            ))}
          </dl>
          {m.data?.utilization != null && <p className="mt-4 border-t border-line pt-4 text-sm text-muted">{fmt(t("td.util"), { n: Math.round(m.data.utilization * 100) })}</p>}
        </Panel>
      )}
    </aside>
  );
}
