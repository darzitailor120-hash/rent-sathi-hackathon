"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search, SearchX } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { OrderRow, type Order } from "@/components/workspace/order-row";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import { Alert, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { useOrg } from "@/lib/owner";
import { bucketOf, byUrgency, dayLabel, dueOf, pkDayOf, useOpenOrders, type Bucket } from "@/lib/tasks";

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
  const days: [string, Order[]][] = [];
  for (const o of list) {
    const day = pkDayOf(dueOf(o));
    if (days.at(-1)?.[0] === day) days.at(-1)![1].push(o);
    else days.push([day, [o]]);
  }

  return (
    <div className="rs-page">
      <WorkspaceHead title={t("ord.title")}>
        <label className="rs-search">
          <Search size={18} aria-hidden /><span className="sr-only">{t("ord.search")}</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("ord.search")} />
        </label>
        {org.branches.length > 1 && (
          <select aria-label={t("ord.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("cal.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </WorkspaceHead>

      {!needle && (
        <div role="group" aria-label={t("ord.status")} className="rs-linetabs">
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => router.replace(`/owner/orders?tab=${k}`, { scroll: false })}>
              {t(`td.tab.${k}`)}<span className="rs-count">{groups[k].length}</span>
            </button>
          ))}
        </div>
      )}
      {(open.isError || past.isError) && <Alert tone="error">{(open.error ?? past.error)!.message}</Alert>}
      {loading && <PageLoading label={t("common.loading")} />}
      {!loading && !list.length && <div className="rs-quiet mt-6"><SearchX size={26} strokeWidth={1.7} aria-hidden /><p>{t(needle ? "ord.none" : "td.noneHere")}</p></div>}
      {!loading && days.map(([day, rows], i) => (
        <section key={`${day}-${i}`} className="mt-7">
          <h2 className="mb-1 text-sm font-bold text-muted">{dayLabel(day, t)}</h2>
          <ul className="rs-order-list">{rows.map((o) => <OrderRow key={o.id} order={o} />)}</ul>
        </section>
      ))}
    </div>
  );
}
