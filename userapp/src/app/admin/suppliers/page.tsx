"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Ban, Banknote, CircleCheckBig, Store } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { Avatar, Badge, DataTable, EmptyState, PageHeader, Panel, Segmented, StatCard, type Column } from "@/components/workspace/kit";
import { supplierState } from "@/components/workspace/supplier-state";
import { api } from "@/lib/api";
import { money } from "@/lib/owner";

type Supplier = {
  id: string; name: string; ownerType: string; contactEmail: string; contactPhone: string; approvalStatus: string; suspendedAt: string | null; createdAt: string;
  cities: string[]; owner: { id: string; name: string; email: string; status: string } | null; liveListings: number; bookings: number; revenue: number;
};
type Filter = "all" | "active" | "pending" | "suspended" | "rejected";

const match = (s: Supplier, f: Filter) =>
  f === "all" || (f === "suspended" ? !!s.suspendedAt : !s.suspendedAt && (f === "active" ? s.approvalStatus === "APPROVED" : f === "pending" ? s.approvalStatus === "SUBMITTED" : s.approvalStatus === "REJECTED"));

export default function AdminSuppliers() {
  const { t } = useI18n();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const q = useQuery({ queryKey: ["adm-supplier-list"], queryFn: () => api<{ items: Supplier[] }>("/admin/suppliers") });
  const all = useMemo(() => q.data?.items ?? [], [q.data]);
  const rows = useMemo(() => all.filter((s) => match(s, filter)), [all, filter]);
  const n = (f: Filter) => all.filter((s) => match(s, f)).length;

  const cols: Column<Supplier>[] = [
    { key: "name", header: t("adm.col.business"), sort: (s) => s.name.toLowerCase(), cell: (s) => <span className="flex items-center gap-3"><Avatar name={s.name} /><span className="min-w-0"><span className="block max-w-56 truncate font-semibold">{s.name}</span><span className="block text-xs text-muted">{t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")} · {s.cities.join(", ") || "—"}</span></span></span> },
    { key: "owner", header: t("adm.owner"), hideBelow: "md", cell: (s) => s.owner ? <span className="block"><span className="flex items-center gap-1.5 font-medium">{s.owner.name}{s.owner.status !== "ACTIVE" && <Badge tone="red">{t("mg.blocked")}</Badge>}</span><span className="block max-w-48 truncate text-xs text-muted">{s.owner.email}</span></span> : "—" },
    { key: "listings", header: t("ov.t.listings"), hideBelow: "lg", sort: (s) => s.liveListings, cell: (s) => <span className="tabular-nums">{s.liveListings}</span> },
    { key: "bookings", header: t("ov.t.bookings"), hideBelow: "lg", sort: (s) => s.bookings, cell: (s) => <span className="tabular-nums">{s.bookings}</span> },
    { key: "revenue", header: t("mg.col.revenue"), align: "end", hideBelow: "md", sort: (s) => s.revenue, cell: (s) => <span className="font-semibold tabular-nums"><bdi>{money(s.revenue)}</bdi></span> },
    { key: "status", header: t("dash.status"), cell: (s) => { const st = supplierState(s); return <Badge dot tone={st.tone}>{t(st.key as "mg.st.active")}</Badge>; } },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("mg.suppliers")} description={t("mg.suppliersLead")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Store} label={t("mg.suppliers")} value={q.data ? all.length : "—"} hint={t("mg.allSuppliers")} onClick={() => setFilter("all")} active={filter === "all"} />
        <StatCard icon={CircleCheckBig} tone="green" label={t("mg.st.active")} value={q.data ? n("active") : "—"} hint={t("mg.activeHint")} onClick={() => setFilter("active")} active={filter === "active"} />
        <StatCard icon={Ban} tone="red" label={t("mg.st.suspended")} value={q.data ? n("suspended") : "—"} hint={t("mg.suspendedHint")} onClick={() => setFilter("suspended")} active={filter === "suspended"} />
        <StatCard icon={Banknote} tone="blue" label={t("mg.col.revenue")} value={q.data ? money(all.reduce((s, x) => s + x.revenue, 0)) : "—"} hint={t("ov.t.allTime")} />
      </div>
      {q.isError && <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>}
      <Panel bodyClassName="" title={<Segmented label={t("mg.suppliers")} value={filter} onChange={setFilter} items={(["all", "active", "pending", "suspended", "rejected"] as const).map((f) => ({ key: f, label: t(f === "all" ? "mg.all" : `mg.st.${f}` as "mg.all"), count: q.data ? n(f) : undefined }))} />}>
        <DataTable label={t("mg.suppliers")} rows={rows} loading={q.isPending} columns={cols} pageSize={15} onRowClick={(s) => router.push(`/admin/suppliers/${s.id}`)}
          search={(s) => `${s.name} ${s.owner?.name} ${s.owner?.email} ${s.contactPhone} ${s.cities.join(" ")}`} searchPlaceholder={t("adm.searchOwners")}
          empty={<EmptyState icon={Store} title={t("dash.noResults")} />} />
      </Panel>
    </div>
  );
}
