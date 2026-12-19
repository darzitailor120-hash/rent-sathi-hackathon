"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Banknote, Boxes, CalendarCheck, ClipboardCheck, Store, UserPlus, Users } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { Avatar, Badge, change, DataTable, EmptyState, PageHeader, Panel, Segmented, StatCard, statusTone, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmt, money, pkTime } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Overview = {
  days: number;
  totals: { users: number; owners: number; renters: number; organizations: number; pendingOrganizations: number; listings: number; listingsInReview: number; bookings: number };
  period: { gmv: number; prevGmv: number; bookings: number; prevBookings: number; newUsers: number; prevUsers: number };
  series: { day: string; bookings: number; revenue: number }[];
  byStatus: { status: string; count: number }[];
  topSuppliers: { id: string; name: string; revenue: number; bookings: number }[];
  recent: { id: string; reference: string; status: string; total: number; paymentMethod: string; createdAt: string; startAt: string; renter: { name: string; email: string }; organization: { name: string } }[];
};
type Recent = Overview["recent"][number];

const RANGES = [7, 30, 90] as const;
const nf = new Intl.NumberFormat("en-PK");
const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-PK", { day: "numeric", month: "short" });

/** Admin home: how the marketplace is doing, what needs attention, and the latest bookings. */
export default function AdminOverview() {
  const { t } = useI18n();
  const u = useMe().data!;
  const router = useRouter();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [metric, setMetric] = useState<"revenue" | "bookings">("revenue");
  const q = useQuery({ queryKey: ["adm-overview", days], queryFn: () => api<Overview>(`/admin/overview?days=${days}`), enabled: u.platformRoles.includes("ADMIN") });
  if (!u.platformRoles.includes("ADMIN")) return <Alert tone="error">{t("admin.denied")}</Alert>;
  const d = q.data;
  const queue = d ? d.totals.pendingOrganizations + d.totals.listingsInReview : null;

  const cols: Column<Recent>[] = [
    { key: "ref", header: t("ov.col.booking"), sort: (r) => r.reference, cell: (r) => <span className="block"><span className="block font-semibold text-primary"><bdi>{r.reference}</bdi></span><span className="block max-w-44 truncate text-xs text-muted">{r.organization.name}</span></span> },
    { key: "renter", header: t("ov.col.renter"), cell: (r) => <span className="flex items-center gap-2.5"><Avatar name={r.renter.name} size="sm" /><span className="min-w-0"><span className="block max-w-40 truncate font-medium">{r.renter.name}</span><span className="block max-w-40 truncate text-xs text-muted max-xl:hidden">{r.renter.email}</span></span></span> },
    { key: "when", header: t("ov.col.created"), hideBelow: "md", sort: (r) => r.createdAt, cell: (r) => <span className="whitespace-nowrap text-muted">{pkTime(r.createdAt)}</span> },
    { key: "status", header: t("dash.status"), cell: (r) => <Badge dot tone={statusTone(r.status)}>{t(`ov.bst.${r.status}` as MessageKey)}</Badge> },
    { key: "total", header: t("ov.col.total"), align: "end", sort: (r) => r.total, cell: (r) => <span className="font-semibold tabular-nums"><bdi>{money(r.total)}</bdi></span> },
  ];

  const statusMax = Math.max(1, ...(d?.byStatus.map((s) => s.count) ?? [1]));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={fmt(t("adm.hello"), { name: u.name.split(" ")[0] ?? u.name })} title={t("ov.title")} description={t("ov.lead")}
        actions={<Segmented label={t("ov.range")} value={String(days)} onChange={(v) => setDays(Number(v) as 30)} items={RANGES.map((r) => ({ key: String(r), label: fmt(t("ov.lastDays"), { n: r }) }))} />} />

      {q.isError && <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Banknote} label={t("ov.gmv")} value={d ? money(d.period.gmv) : "—"} delta={d ? change(d.period.gmv, d.period.prevGmv) : null} hint={!d || d.period.prevGmv ? undefined : t("ov.noPrev")} />
        <StatCard icon={CalendarCheck} tone="blue" label={t("ov.bookings")} value={d ? nf.format(d.period.bookings) : "—"} delta={d ? change(d.period.bookings, d.period.prevBookings) : null} hint={!d || d.period.prevBookings ? undefined : t("ov.noPrev")} />
        <StatCard icon={UserPlus} tone="green" label={t("ov.newUsers")} value={d ? nf.format(d.period.newUsers) : "—"} delta={d ? change(d.period.newUsers, d.period.prevUsers) : null} hint={!d || d.period.prevUsers ? undefined : t("ov.noPrev")} />
        <Link href="/admin/review" className="block rounded-2xl outline-offset-4">
          <StatCard icon={ClipboardCheck} tone="amber" label={t("ov.queue")} value={queue ?? "—"} hint={d ? fmt(t("ov.queueHint"), { o: d.totals.pendingOrganizations, l: d.totals.listingsInReview }) : undefined} />
        </Link>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t(metric === "revenue" ? "ov.chart.revenue" : "ov.chart.bookings")} description={fmt(t("ov.chart.lead"), { n: days })}
          actions={<Segmented label={t("ov.metric")} value={metric} onChange={setMetric} items={[{ key: "revenue", label: t("ov.m.revenue") }, { key: "bookings", label: t("ov.m.bookings") }]} />}>
          <div className="h-72" role="img" aria-label={t(metric === "revenue" ? "ov.chart.revenue" : "ov.chart.bookings")}>
            {d ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={d.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="ovFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--rs-primary)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--rs-primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--rs-line)" strokeDasharray="3 3" />
                  <XAxis dataKey="day" tickFormatter={dayLabel} tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "var(--rs-muted)", fontSize: 12 }} />
                  <YAxis tickFormatter={(v: number) => metric === "revenue" ? short(v / 100) : String(v)} tickLine={false} axisLine={false} width={44} allowDecimals={false} tick={{ fill: "var(--rs-muted)", fontSize: 12 }} />
                  <Tooltip cursor={{ stroke: "var(--rs-muted)", strokeDasharray: "4 4" }}
                    content={({ active, payload, label }) => active && payload?.length ? (
                      <div className="rounded-xl border border-line bg-surface px-3 py-2 text-sm shadow-lift">
                        <p className="text-xs text-muted">{dayLabel(String(label))}</p>
                        <p className="font-semibold tabular-nums">{metric === "revenue" ? money(Number(payload[0].value)) : fmt(t("ov.nBookings"), { n: Number(payload[0].value) })}</p>
                      </div>
                    ) : null} />
                  <Area type="monotone" dataKey={metric} stroke="var(--rs-primary)" strokeWidth={2} fill="url(#ovFill)" activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--rs-surface)" }} />
                </AreaChart>
              </ResponsiveContainer>
            ) : <span className="block size-full animate-pulse rounded-xl bg-canvas" />}
          </div>
        </Panel>

        <Panel title={t("ov.byStatus")} description={fmt(t("ov.allTime"), { n: d ? nf.format(d.totals.bookings) : "—" })}>
          {d && !d.byStatus.length && <EmptyState title={t("ov.noBookings")} />}
          <ul className="space-y-3.5">
            {d?.byStatus.sort((a, b) => b.count - a.count).map((s) => (
              <li key={s.status} className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.5rem] items-center gap-3 text-sm">
                <Badge dot tone={statusTone(s.status)}>{t(`ov.bst.${s.status}` as MessageKey)}</Badge>
                <span className="h-2 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full bg-primary" style={{ width: `${(s.count / statusMax) * 100}%` }} /></span>
                <span className="text-end font-semibold tabular-nums">{s.count}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("ov.recent")} description={t("ov.recentLead")} bodyClassName=""
          actions={<Link href="/admin/bookings" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">{t("mg.viewAll")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>}>
          <DataTable label={t("ov.recent")} rows={d?.recent ?? []} loading={q.isPending} columns={cols} onRowClick={(r) => router.push(`/admin/bookings/${r.id}`)} empty={<EmptyState title={t("ov.noBookings")} />} />
        </Panel>

        <div className="space-y-6">
          <Panel title={t("ov.top")} description={fmt(t("ov.lastDays"), { n: days })} actions={<Link href="/admin/suppliers" className="text-sm font-semibold text-primary hover:underline">{t("mg.viewAll")}</Link>}>
            {d && !d.topSuppliers.length && <p className="text-sm text-muted">{t("ov.noBookings")}</p>}
            <ol className="space-y-3">
              {d?.topSuppliers.map((s, i) => (
                <li key={s.id}><Link href={`/admin/suppliers/${s.id}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-canvas">
                  <span className="w-4 text-sm font-semibold text-muted tabular-nums">{i + 1}</span>
                  <Avatar name={s.name} size="sm" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{s.name}</span><span className="block text-xs text-muted">{fmt(t("ov.nBookings"), { n: s.bookings })}</span></span>
                  <span className="text-sm font-semibold tabular-nums"><bdi>{money(s.revenue)}</bdi></span>
                </Link></li>
              ))}
            </ol>
          </Panel>

          <Panel title={t("ov.platform")}>
            <div className="grid grid-cols-2 gap-3">
              {([
                ["/admin/users", Users, t("ov.t.users"), d?.totals.users, `${d?.totals.renters ?? "—"} ${t("ov.t.renters")} · ${d?.totals.owners ?? "—"} ${t("ov.t.owners")}`],
                ["/admin/suppliers", Store, t("ov.t.suppliers"), d?.totals.organizations, t("ov.t.approved")],
                ["/admin/suppliers", Boxes, t("ov.t.listings"), d?.totals.listings, t("ov.t.live")],
                ["/admin/bookings", CalendarCheck, t("ov.t.bookings"), d?.totals.bookings, t("ov.t.allTime")],
              ] as const).map(([href, Icon, label, n, hint]) => (
                <Link key={label} href={href} className="block rounded-xl border border-line p-3.5 transition hover:border-primary/40 hover:bg-canvas">
                  <span className="flex items-center gap-1.5 text-xs text-muted"><Icon size={14} aria-hidden />{label}</span>
                  <span className="mt-1 block font-heading text-xl font-bold tabular-nums">{n == null ? "—" : nf.format(n)}</span>
                  <span className="block truncate text-[11px] text-muted">{hint}</span>
                </Link>
              ))}
            </div>
            <Link href="/admin/review" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">{t("ov.openQueue")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>
          </Panel>
        </div>
      </div>
    </div>
  );
}
