"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, ShieldCheck, Store, UserPlus, Users } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { ago, Avatar, Badge, DataTable, EmptyState, PageHeader, Panel, Segmented, StatCard, type Column } from "@/components/workspace/kit";
import { UserBlockButton } from "@/components/workspace/user-block";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { MessageKey } from "@/i18n/messages";

type User = {
  id: string; name: string; email: string; accountType: "USER" | "OWNER"; status: "ACTIVE" | "SUSPENDED"; platformRoles: string[]; createdAt: string;
  memberships: { role: string; organization: { id: string; name: string } }[]; bookings: number; lastSeenAt: string | null;
};
type Filter = "all" | "renters" | "owners" | "staff" | "blocked";
const match = (u: User, f: Filter) =>
  f === "all" || (f === "blocked" ? u.status === "SUSPENDED" : f === "staff" ? u.platformRoles.length > 0 : f === "owners" ? u.accountType === "OWNER" : u.accountType === "USER" && !u.platformRoles.length);

export default function AdminUsersPage() {
  return <Suspense><AdminUsers /></Suspense>;
}

/** Every account: renters, owners and staff. Block stops sign-in and ends every session. */
function AdminUsers() {
  const { t } = useI18n();
  const me = useMe().data;
  const qc = useQueryClient();
  const initial = useSearchParams().get("q") ?? "";
  const [filter, setFilter] = useState<Filter>("all");
  const q = useQuery({ queryKey: ["adm-users"], queryFn: () => api<{ items: User[] }>("/admin/users") });
  const all = useMemo(() => q.data?.items ?? [], [q.data]);
  const rows = useMemo(() => all.filter((u) => match(u, filter)), [all, filter]);
  const n = (f: Filter) => all.filter((u) => match(u, f)).length;
  const week = all.filter((u) => +new Date(u.createdAt) > Date.now() - 7 * 86_400_000).length;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["adm-users"] }); qc.invalidateQueries({ queryKey: ["adm-supplier-list"] }); };

  const cols: Column<User>[] = [
    { key: "name", header: t("mg.col.user"), sort: (u) => u.name.toLowerCase(), cell: (u) => <span className="flex items-center gap-3"><Avatar name={u.name} /><span className="min-w-0"><span className="block max-w-52 truncate font-semibold">{u.name}{u.id === me?.id && <span className="ms-1.5 text-xs font-normal text-muted">({t("mg.you")})</span>}</span><span className="block max-w-52 truncate text-xs text-muted">{u.email}</span></span></span> },
    { key: "type", header: t("prof.fact.type"), cell: (u) => (
      <span className="flex flex-wrap gap-1">
        {u.platformRoles.map((r) => <Badge key={r} tone="primary">{t(`prof.roleName.${r}` as MessageKey)}</Badge>)}
        {!u.platformRoles.length && <Badge tone={u.accountType === "OWNER" ? "blue" : "neutral"}>{t(u.accountType === "OWNER" ? "mg.owner" : "mg.renter")}</Badge>}
      </span>
    ) },
    { key: "org", header: t("adm.col.supplier"), hideBelow: "lg", cell: (u) => u.memberships[0] ? <Link href={`/admin/suppliers/${u.memberships[0].organization.id}`} className="font-medium text-primary hover:underline">{u.memberships[0].organization.name}</Link> : <span className="text-muted">—</span> },
    { key: "bookings", header: t("ov.t.bookings"), hideBelow: "xl", sort: (u) => u.bookings, cell: (u) => <span className="tabular-nums">{u.bookings}</span> },
    { key: "joined", header: t("mg.joined"), hideBelow: "md", sort: (u) => u.createdAt, cell: (u) => <span className="text-muted">{ago(u.createdAt)}</span> },
    { key: "seen", header: t("account.lastActive"), hideBelow: "xl", sort: (u) => u.lastSeenAt ?? "", cell: (u) => <span className="text-muted">{u.lastSeenAt ? ago(u.lastSeenAt) : "—"}</span> },
    { key: "status", header: t("dash.status"), cell: (u) => <Badge dot tone={u.status === "ACTIVE" ? "green" : "red"}>{t(u.status === "ACTIVE" ? "prof.status.ACTIVE" : "mg.blocked")}</Badge> },
    { key: "act", header: <span className="sr-only">{t("mg.block")}</span>, align: "end", cell: (u) => u.id === me?.id || u.platformRoles.includes("ADMIN") ? null : <UserBlockButton user={u} onDone={refresh} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("mg.users")} description={t("mg.usersLead")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Users} label={t("mg.users")} value={q.data ? all.length : "—"} hint={`${n("renters")} ${t("ov.t.renters")} · ${n("owners")} ${t("ov.t.owners")}`} onClick={() => setFilter("all")} active={filter === "all"} />
        <StatCard icon={UserPlus} tone="green" label={t("mg.newThisWeek")} value={q.data ? week : "—"} hint={t("mg.last7")} />
        <StatCard icon={Store} tone="blue" label={t("mg.owners")} value={q.data ? n("owners") : "—"} hint={t("mg.ownersHint")} onClick={() => setFilter("owners")} active={filter === "owners"} />
        <StatCard icon={Ban} tone="red" label={t("mg.blocked")} value={q.data ? n("blocked") : "—"} hint={t("mg.blockedHint")} onClick={() => setFilter("blocked")} active={filter === "blocked"} />
      </div>
      {q.isError && <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>}
      <Panel bodyClassName="" title={<Segmented label={t("mg.users")} value={filter} onChange={setFilter} items={(["all", "renters", "owners", "staff", "blocked"] as const).map((f) => ({ key: f, label: t(`mg.f.${f}` as MessageKey), count: q.data ? n(f) : undefined }))} />}>
        <DataTable label={t("mg.users")} rows={rows} loading={q.isPending} columns={cols} pageSize={15} defaultSearch={initial}
          search={(u) => `${u.name} ${u.email} ${u.memberships.map((m) => m.organization.name).join(" ")}`} searchPlaceholder={t("mg.searchUsers")}
          empty={<EmptyState icon={ShieldCheck} title={t("dash.noResults")} />} />
      </Panel>
    </div>
  );
}
