"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, CircleCheckBig, Truck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { dailyEarnings, EarningsChart } from "@/components/workspace/earnings";
import { TaskCard } from "@/components/workspace/order-row";
import { Thumb } from "@/components/workspace/thumb";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import { Alert, Button, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, useOrg } from "@/lib/owner";
import { addDays, periodRange, pkToday, scopeQuery, type Metrics, type Period, type Statement, type Task } from "@/lib/ops";
import { bucketOf, byUrgency, dayLabel, isLate, pkClock, pkDayOf, useOpenOrders, type Bucket, type Order } from "@/lib/tasks";

const TABS = ["now", "upcoming", "out", "waiting"] as const satisfies readonly Bucket[];

/** The owner's home: what needs doing, the week ahead, then how the business is going. */
export default function TodayPage() {
  const { t } = useI18n();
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
    <div className="rs-page">
      <WorkspaceHead title={t("td.today")}
        intro={open.isSuccess && (groups.now.length ? `${fmt(t(groups.now.length === 1 ? "td.todo1" : "td.todo"), { n: groups.now.length })}${late ? ` ${fmt(t("td.lateCount"), { n: late })}` : ""}` : t("td.clear"))}>
        {org.branches.length > 1 && (
          <select aria-label={t("ov.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("ov.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </WorkspaceHead>

      <div className="rs-today">
        <div className="min-w-0 space-y-12">
          <section aria-label={t("td.jobs")}>
            <div role="group" aria-label={t("td.jobs")} className="rs-strip mb-4">
              {TABS.map((k) => (
                <button key={k} type="button" className="rs-chip" aria-pressed={tab === k} onClick={() => setPicked(k)}>
                  {t(`td.tab.${k}`)} <span className="tabular-nums opacity-80">{groups[k].length}</span>
                </button>
              ))}
            </div>
            {open.isError && <Alert tone="error">{open.error.message} <Button variant="ghost" onClick={() => open.refetch()}>{t("common.retry")}</Button></Alert>}
            {open.isPending && <PageLoading label={t("common.loading")} />}
            {open.isSuccess && !list.length && (
              <div className="rs-quiet"><CircleCheckBig size={26} strokeWidth={1.7} aria-hidden /><p>{t(tab === "now" ? "td.clearLong" : "td.noneHere")}</p></div>
            )}
            <ul className="grid gap-3">{list.map((o) => <li key={o.id}><TaskCard order={o} /></li>)}</ul>
          </section>
          {open.isSuccess && <Week orders={orders} />}
          <VanRuns organizationId={org.id} />
        </div>
        <Business organizationId={org.id} branchId={branchId} owner={org.role === "OWNER"} />
      </div>
    </div>
  );
}

/** Seven days side by side: what leaves and what comes back. */
function Week({ orders }: { orders: Order[] }) {
  const { t } = useI18n();
  const today = pkToday();
  const moves = orders.flatMap((o) => [
    ...(["CONFIRMED", "READY"].includes(o.status) ? [{ o, at: o.startAt, out: true }] : []),
    ...(["CONFIRMED", "READY", "ACTIVE"].includes(o.status) ? [{ o, at: o.endAt, out: false }] : []),
  ]).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <section aria-labelledby="week">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="week" className="rs-section-title mb-0!">{t("td.week")}</h2>
        <Link href="/owner/calendar" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">{t("td.openCalendar")}</Link>
      </div>
      <ol className="rs-week">
        {Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((day, i) => {
          const list = moves.filter((m) => pkDayOf(m.at) === day);
          return (
            <li key={day} className={i === 0 ? "rs-week-today" : ""}>
              <h3 className="text-sm font-bold">{dayLabel(day, t)}</h3>
              {!list.length && <p className="text-sm text-muted">{t("td.free")}</p>}
              <ul className="grid gap-1.5">
                {list.slice(0, 4).map((m) => (
                  <li key={`${m.o.id}-${m.out}`}>
                    <Link href={`/owner/orders/${m.o.id}`} className="rs-move" title={m.o.title}>
                      <Thumb photos={m.o.photos.slice(0, 1)} className="size-9 rounded-lg" />
                      <span className="min-w-0 flex-1 text-xs">
                        <span className="flex items-center gap-1 font-bold">{m.out ? <ArrowUpRight size={14} className="shrink-0 text-primary" aria-hidden /> : <ArrowDownLeft size={14} className="shrink-0 text-info" aria-hidden />}{t(m.out ? "td.out" : "td.back")}</span>
                        <span className="block truncate text-muted">{pkClock(m.at)} · <span dir="auto">{m.o.renter.split(" ")[0]}</span></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {list.length > 4 && <p className="text-xs font-semibold text-muted">{fmt(t("td.more"), { n: list.length - 4 })}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Deliveries and collections today. Hidden on days without any. */
function VanRuns({ organizationId }: { organizationId: string }) {
  const { t } = useI18n();
  const van = useQuery({ queryKey: ["tasks", organizationId, pkToday()], queryFn: () => api<{ items: Task[] }>(`/owner/tasks?organizationId=${organizationId}&date=${pkToday()}`) });
  if (van.isError) return <Alert tone="error">{van.error.message} <Button variant="ghost" onClick={() => van.refetch()}>{t("common.retry")}</Button></Alert>;
  if (!van.data?.items.length) return null;
  return (
    <section aria-labelledby="van">
      <h2 id="van" className="rs-section-title">{t("ov.van")}</h2>
      <ul className="divide-y divide-line border-y border-line">
        {van.data.items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
            <Truck size={18} className="text-muted" aria-hidden />
            <span className="font-bold tabular-nums">{x.window && pkClock(x.window.startsAt)}</span>
            <span>{t(`task.${x.direction}`)} {x.booking && <Link href={`/owner/orders/${x.booking.id}`} className="inline-flex min-h-6 items-center font-semibold underline"><bdi>{x.booking.reference}</bdi></Link>}</span>
            <span className="ms-auto text-muted">{t(`task.st.${x.status}` as "task.st.SCHEDULED")}{x.assigneeId ? "" : ` · ${t("task.unassigned")}`}</span>
          </li>
        ))}
      </ul>
    </section>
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
  const units = m.data?.units;
  const busy = units ? Math.max(0, units.total - units.availableNow - units.inRepair) : 0;
  return (
    <aside className="min-w-0 space-y-5">
      <section className="rs-side" aria-labelledby="earned">
        <div className="flex items-center justify-between gap-2">
          <h2 id="earned" className="font-bold">{t("td.earned")}</h2>
          <select aria-label={t("ov.period")} className="rs-select rs-select-quiet" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            {PERIODS.map((p) => <option key={p} value={p}>{t(`ov.${p}` as "ov.p7")}</option>)}
          </select>
        </div>
        {(m.isError || s.isError) && <Alert tone="error">{(m.error ?? s.error)!.message}</Alert>}
        <p className="mt-1 mb-6 font-heading text-4xl font-extrabold tracking-tight tabular-nums"><bdi>{m.data ? money(m.data.netEarnings) : "—"}</bdi></p>
        {s.data && <EarningsChart days={dailyEarnings(s.data.lines, pkDayOf(range.from), pkToday())} />}
        {owner && m.data?.pendingPayouts != null && (
          <p className="mt-5 flex justify-between gap-3 border-t border-line pt-4 text-sm"><span className="text-muted">{t("ov.pending")}</span><strong><bdi>{money(m.data.pendingPayouts)}</bdi></strong></p>
        )}
        <Link href="/owner/finance" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">{t("td.seeMoney")}</Link>
      </section>

      {units && (
        <section className="rs-side" aria-labelledby="stock">
          <h2 id="stock" className="font-bold">{t("td.stock")}</h2>
          <p className="mt-1 font-heading text-2xl font-extrabold tracking-tight">{fmt(t("td.stockFree"), { n: units.availableNow, of: units.total })}</p>
          <div aria-hidden className="my-4 flex h-3 gap-0.5">
            {([["bg-primary", units.availableNow], ["bg-info", busy], ["bg-highlight", units.inRepair]] as const).map(([c, n]) => n > 0 && <span key={c} className={`rounded-sm first:rounded-s-full last:rounded-e-full ${c}`} style={{ flexGrow: n }} />)}
          </div>
          <dl className="grid gap-2 text-sm">
            {([["bg-primary", "td.st.free", units.availableNow], ["bg-info", "td.st.busy", busy], ["bg-highlight", "td.st.repair", units.inRepair]] as const).map(([c, k, n]) => (
              <div key={k} className="flex items-center gap-2"><span aria-hidden className={`size-2.5 rounded-full ${c}`} /><dt className="text-muted">{t(k)}</dt><dd className="ms-auto font-bold tabular-nums">{n}</dd></div>
            ))}
          </dl>
          {m.data?.utilization != null && <p className="mt-4 border-t border-line pt-4 text-sm text-muted">{fmt(t("td.util"), { n: Math.round(m.data.utilization * 100) })}</p>}
        </section>
      )}
    </aside>
  );
}
