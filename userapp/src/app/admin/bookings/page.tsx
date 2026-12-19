"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Banknote, CalendarCheck, CircleX, Clock3 } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { Avatar, Badge, DataTable, EmptyState, PageHeader, Panel, StatCard, statusTone, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { money, pkTime } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

export type AdminBooking = {
  id: string; reference: string; status: string; total: number; paymentMethod: string; createdAt: string; startAt: string; endAt: string;
  renter: { id: string; name: string; email: string }; organization: { id: string; name: string }; branch: { city: string }; _count: { lines: number };
};

const STATUSES = ["ALL", "HELD", "CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED", "CANCELLED", "EXPIRED"] as const;
const LIVE = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED"];

/** Every booking on the platform; a row opens its full record. */
export default function AdminBookings() {
  const { t } = useI18n();
  const router = useRouter();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("ALL");
  const q = useQuery({ queryKey: ["adm-bookings"], queryFn: () => api<{ items: AdminBooking[] }>("/admin/bookings") });
  const all = useMemo(() => q.data?.items ?? [], [q.data]);
  const rows = useMemo(() => (status === "ALL" ? all : all.filter((b) => b.status === status)), [all, status]);
  const live = all.filter((b) => LIVE.includes(b.status));

  const cols: Column<AdminBooking>[] = [
    { key: "ref", header: t("ov.col.booking"), sort: (b) => b.reference, cell: (b) => <span className="block"><span className="block font-semibold text-primary"><bdi>{b.reference}</bdi></span><span className="block text-xs text-muted">{b._count.lines === 1 ? t("mg.oneItem") : `${b._count.lines} ${t("mg.items")}`}</span></span> },
    { key: "renter", header: t("ov.col.renter"), sort: (b) => b.renter.name, cell: (b) => <span className="flex items-center gap-2.5"><Avatar name={b.renter.name} size="sm" /><span className="min-w-0"><span className="block max-w-40 truncate font-medium">{b.renter.name}</span><span className="block max-w-40 truncate text-xs text-muted max-xl:hidden">{b.renter.email}</span></span></span> },
    { key: "org", header: t("adm.col.supplier"), hideBelow: "lg", sort: (b) => b.organization.name, cell: (b) => <span className="block"><span className="block font-medium">{b.organization.name}</span><span className="block text-xs text-muted">{b.branch.city}</span></span> },
    { key: "dates", header: t("mg.col.rental"), hideBelow: "md", sort: (b) => b.startAt, cell: (b) => <span className="block text-xs"><span className="block">{pkTime(b.startAt)}</span><span className="block text-muted">→ {pkTime(b.endAt)}</span></span> },
    { key: "status", header: t("dash.status"), cell: (b) => <Badge dot tone={statusTone(b.status)}>{t(`ov.bst.${b.status}` as MessageKey)}</Badge> },
    { key: "total", header: t("ov.col.total"), align: "end", sort: (b) => b.total, cell: (b) => <span className="block"><span className="block font-semibold tabular-nums"><bdi>{money(b.total)}</bdi></span><span className="block text-xs text-muted">{t(b.paymentMethod === "CASH" ? "mg.cash" : "mg.online")}</span></span> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("mg.bookings")} description={t("mg.bookingsLead")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={CalendarCheck} label={t("ov.t.bookings")} value={q.data ? all.length : "—"} hint={t("ov.t.allTime")} onClick={() => setStatus("ALL")} active={status === "ALL"} />
        <StatCard icon={Banknote} tone="green" label={t("ov.gmv")} value={q.data ? money(live.reduce((s, b) => s + b.total, 0)) : "—"} hint={`${live.length} ${t("mg.liveBookings")}`} />
        <StatCard icon={Clock3} tone="amber" label={t("ov.bst.ACTIVE")} value={q.data ? all.filter((b) => b.status === "ACTIVE").length : "—"} hint={t("mg.withRenters")} onClick={() => setStatus("ACTIVE")} active={status === "ACTIVE"} />
        <StatCard icon={CircleX} tone="red" label={t("ov.bst.DISPUTED")} value={q.data ? all.filter((b) => b.status === "DISPUTED").length : "—"} hint={t("mg.needsDecision")} onClick={() => setStatus("DISPUTED")} active={status === "DISPUTED"} />
      </div>
      {q.isError && <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>}
      <Panel bodyClassName="">
        <DataTable label={t("mg.bookings")} rows={rows} loading={q.isPending} columns={cols} pageSize={15}
          onRowClick={(b) => router.push(`/admin/bookings/${b.id}`)}
          search={(b) => `${b.reference} ${b.renter.name} ${b.renter.email} ${b.organization.name} ${b.branch.city}`} searchPlaceholder={t("mg.searchBookings")}
          toolbar={
            <label className="flex items-center gap-2 text-sm text-muted">{t("dash.status")}
              <select value={status} onChange={(e) => setStatus(e.target.value as "ALL")} className="h-10 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-primary">
                {STATUSES.map((s) => <option key={s} value={s}>{s === "ALL" ? t("mg.all") : t(`ov.bst.${s}` as MessageKey)}{s !== "ALL" ? ` (${all.filter((b) => b.status === s).length})` : ""}</option>)}
              </select>
            </label>
          }
          empty={<EmptyState icon={CalendarCheck} title={t("ov.noBookings")} />} />
      </Panel>
    </div>
  );
}
