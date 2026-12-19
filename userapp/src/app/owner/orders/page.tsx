"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search, SearchX } from "lucide-react";
import { Badge, DataTable, EmptyState, Panel, Segmented, statusTone, type Column } from "@/components/workspace/kit";
import { Thumb } from "@/components/workspace/thumb";
import { useI18n } from "@/components/i18n-provider";
import type { Order } from "@/components/workspace/order-row";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import { Alert, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { money, useOrg } from "@/lib/owner";
import { bucketOf, byUrgency, dueOf, isLate, useOpenOrders, when, type Bucket } from "@/lib/tasks";
import type { MessageKey } from "@/i18n/messages";

const TABS: Bucket[] = ["now", "upcoming", "out", "waiting", "past"];

export default function OrdersPage() {
  return <Suspense><Orders /></Suspense>;
}

/** Every booking, sorted into "what is it waiting for" tabs, grouped by day, with one search box. */
function Orders() {
  const { t } = useI18n();
  const router = useRouter();
  const asked = useSearchParams().get("tab") as Bucket | null;
  const { org, isPending } = useOrg();
  const [branchId, setBranchId] = useState("");
  const [text, setText] = useState("");
  const open = useOpenOrders(org?.id, branchId);
  const past = useQuery({
    queryKey: ["orders", org?.id, "past", branchId],
    enabled: !!org,
    queryFn: () => api<{ items: Order[] }>(`/owner/orders?${new URLSearchParams({ organizationId: org!.id, view: "past", ...(branchId ? { branchId } : {}) })}`),
  });
  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return <Alert>{t("nav.becomeSupplier")}</Alert>;

  const all = [...(open.data?.items ?? []), ...(past.data?.items ?? [])];
  const needle = text.trim().toLowerCase();
  const found = all.filter((o) => !needle || [o.title, o.renter, o.reference].some((v) => v.toLowerCase().includes(needle)));
  const groups = Object.fromEntries(TABS.map((k) => [k, found.filter((o) => bucketOf(o) === k)])) as Record<Bucket, Order[]>;
  // Opens on the first tab that has something in it, so the page never starts empty.
  const tab = asked && TABS.includes(asked) && !needle ? asked : TABS.find((k) => groups[k].length) ?? "now";
  const list = needle ? found : tab === "past" ? groups.past : [...groups[tab]].sort(byUrgency);
  const loading = open.isPending || past.isPending;

  const cols: Column<Order>[] = [
    { key: "item", header: t("ord.items"), sort: (o) => o.title, cell: (o) => (
      <span className="flex items-center gap-3">
        <Thumb photos={o.photos.slice(0, 1)} className="size-11 rounded-xl" />
        <span className="min-w-0"><span className="block max-w-64 truncate font-semibold" dir="auto">{o.title}</span><span className="block text-xs text-muted"><bdi>{o.reference}</bdi></span></span>
      </span>
    ) },
    { key: "renter", header: t("ord.renter"), sort: (o) => o.renter, cell: (o) => <span className="block max-w-40 truncate font-medium" dir="auto">{o.renter}</span> },
    { key: "when", header: t("ord.when"), hideBelow: "md", sort: (o) => dueOf(o), cell: (o) => <span className={isLate(o) ? "font-semibold text-danger" : "text-muted"}>{when(dueOf(o), t)}</span> },
    { key: "status", header: t("ord.status"), cell: (o) => (
      <span className="flex items-center gap-1.5"><Badge dot tone={statusTone(o.status)}>{t(`ov.bst.${o.status}` as MessageKey)}</Badge>{isLate(o) && <Badge tone="red">{t("td.late")}</Badge>}</span>
    ) },
    { key: "total", header: t("ord.total"), align: "end", sort: (o) => o.total, cell: (o) => <span className="font-semibold tabular-nums"><bdi>{money(o.total)}</bdi></span> },
  ];

  return (
    <div className="rs-page space-y-6">
      <WorkspaceHead title={t("ord.title")} intro={t("ord.subtitle")}>
        {org.branches.length > 1 && (
          <select aria-label={t("ord.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("cal.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </WorkspaceHead>

      {(open.isError || past.isError) && <Alert tone="error">{(open.error ?? past.error)!.message}</Alert>}

      <Panel bodyClassName="">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          {needle ? <p className="text-sm font-semibold text-muted">{list.length} · {t("ord.all")}</p> : (
            <Segmented label={t("ord.status")} value={tab} onChange={(k) => router.replace(`/owner/orders?tab=${k}`, { scroll: false })}
              items={TABS.map((k) => ({ key: k, label: t(`td.tab.${k}`), count: groups[k].length }))} />
          )}
          <label className="relative flex min-w-0 flex-1 basis-56 items-center sm:max-w-xs">
            <Search size={16} className="pointer-events-none absolute start-3 text-muted" aria-hidden />
            <span className="sr-only">{t("ord.search")}</span>
            <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("ord.search")}
              className="h-10 w-full rounded-xl border border-line bg-canvas ps-9 pe-3 text-sm outline-none placeholder:text-muted focus:border-primary focus:bg-surface focus:ring-4 focus:ring-primary/10" />
          </label>
        </div>
        <DataTable label={t("ord.title")} rows={list} loading={loading} columns={cols} pageSize={15}
          onRowClick={(o) => router.push(`/owner/orders/${o.id}`)}
          empty={<EmptyState icon={SearchX} title={t(needle ? "ord.none" : "td.noneHere")} />} />
      </Panel>
    </div>
  );
}
