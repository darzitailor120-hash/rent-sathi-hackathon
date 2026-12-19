"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, CircleAlert, LayoutGrid, Rows3 } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { CreateSheet, ListingsHead } from "@/components/workspace/listings-head";
import { StatusBadge } from "@/components/workspace/status-badge";
import { DataTable, EmptyState, Panel, Segmented, type Column } from "@/components/workspace/kit";
import { Thumb } from "@/components/workspace/thumb";
import { Alert, Button, PageLoading } from "@/components/ui";
import { SwitchControl } from "@/components/ui/controls";
import { api } from "@/lib/api";
import { fmt, money, useOrg } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Row = {
  id: string; slug: string; titleEn: string; cover: string | null; status: string; dailyRate: number | null; hourlyRate: number | null;
  branch: { name: string; city: string }; category: { nameEn: string } | null; _count: { units: number; media: number };
};
const STATUSES = ["PUBLISHED", "IN_REVIEW", "DRAFT", "REJECTED", "PAUSED"];

/** What stops this item from earning, in the order to fix it. */
const gaps = (l: Row): MessageKey[] => [...(l._count.media ? [] : ["inv.gap.photos" as const]), ...(l.dailyRate || l.hourlyRate ? [] : ["inv.gap.price" as const]), ...(l._count.units ? [] : ["inv.gap.units" as const])];
const photo = (l: Row) => [l.cover ? { path: l.cover, slug: l.slug } : null];

export default function InventoryPage() {
  return <Suspense><Inventory /></Suspense>;
}

function Inventory() {
  const { t } = useI18n();
  const router = useRouter();
  const wantsNew = useSearchParams().get("new") === "1";
  const qc = useQueryClient();
  const { org, isPending } = useOrg();
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const [grid, setGrid] = useState(false);
  const key = ["owner-listings", org?.id, ""];
  const list = useQuery({ queryKey: key, enabled: !!org, queryFn: () => api<{ items: Row[] }>(`/owner/listings?organizationId=${org!.id}`) });
  // Renters see a live item; pausing hides it. One switch, no need to open the editor.
  const toggle = useMutation({
    mutationFn: (l: Row) => api(`/owner/listings/${l.id}/${l.status === "PUBLISHED" ? "pause" : "resume"}`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["owner-listings"] }),
  });

  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return <Alert>{t("home.noOrgs")} <Link href="/owner/start" className="font-semibold underline">{t("nav.becomeSupplier")}</Link></Alert>;

  const all = list.data?.items ?? [];
  const needle = text.trim().toLowerCase();
  const rows = all.filter((l) => (!status || l.status === status) && (!needle || [l.titleEn, l.category?.nameEn ?? "", l.branch.name].some((v) => v.toLowerCase().includes(needle))));
  const price = (l: Row) => (l.dailyRate ? <><bdi>{money(l.dailyRate)}</bdi> <span className="font-normal text-muted">/ {t("common.day")}</span></> : l.hourlyRate ? <><bdi>{money(l.hourlyRate)}</bdi> <span className="font-normal text-muted">/ {t("common.hour")}</span></> : "—");
  const gap = (l: Row) => gaps(l)[0] && <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-pending"><CircleAlert size={15} aria-hidden />{t(gaps(l)[0]!)}</span>;
  const live = (l: Row) => ["PUBLISHED", "PAUSED"].includes(l.status) && (
    <SwitchControl className="relative z-10" checked={l.status === "PUBLISHED"} disabled={toggle.isPending} aria-label={fmt(t("inv.toggle"), { item: l.titleEn })} onCheckedChange={() => toggle.mutate(l)} />
  );

  const cols: Column<Row>[] = [
    { key: "item", header: t("inv.tab"), sort: (l) => l.titleEn, cell: (l) => (
      <span className="flex items-center gap-3">
        <Thumb photos={photo(l)} className="size-12 rounded-xl" />
        <span className="min-w-0"><span className="block max-w-72 truncate font-semibold">{l.titleEn}</span><span className="block max-w-72 truncate text-xs text-muted">{l.category && `${l.category.nameEn} · `}{l.branch.name}</span></span>
      </span>
    ) },
    { key: "price", header: t("fin.amount"), sort: (l) => l.dailyRate ?? l.hourlyRate ?? 0, cell: (l) => <span className="font-semibold">{price(l)}</span> },
    { key: "units", header: t("inv.units"), hideBelow: "md", sort: (l) => l._count.units, cell: (l) => <span className="tabular-nums text-muted">{l._count.units}</span> },
    { key: "status", header: t("common.status"), cell: (l) => <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge status={l.status} />{gap(l)}</span> },
    { key: "live", header: "", align: "end", cell: (l) => <span onClick={(e) => e.stopPropagation()}>{live(l)}</span> },
  ];

  return (
    <div className="rs-page">
      <ListingsHead text={text} onText={setText} create={
        <CreateSheet org={org} title={t("inv.new")} label={t("inv.newTitle")} hint={t("inv.newHint")} minLength={3} openAtStart={wantsNew} onCreate={async (titleEn, branchId) => {
          const l = await api<{ id: string }>("/owner/listings", { method: "POST", body: JSON.stringify({ branchId, titleEn }) });
          router.push(`/owner/inventory/${l.id}`);
        }} />
      } />
      {org.approvalStatus !== "APPROVED" && <div className="mb-5"><Alert tone="pending">{t("inv.notApproved")} <Link href="/owner/start" className="underline">{t("nav.profile")}</Link></Alert></div>}

      {(list.isError || toggle.isError) && <div className="mb-5"><Alert tone="error">{(list.error ?? toggle.error)!.message} <Button variant="ghost" onClick={() => list.refetch()}>{t("common.retry")}</Button></Alert></div>}

      <Panel bodyClassName="">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <Segmented label={t("common.status")} value={status} onChange={setStatus}
            items={["", ...STATUSES].filter((s) => !s || all.some((l) => l.status === s)).map((s) => ({ key: s, label: t(s ? (`st.${s}` as MessageKey) : "ord.all"), count: s ? all.filter((l) => l.status === s).length : all.length }))} />
          <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={t(grid ? "inv.asTable" : "inv.asGrid")} title={t(grid ? "inv.asTable" : "inv.asGrid")} onClick={() => setGrid(!grid)}>{grid ? <Rows3 size={18} aria-hidden /> : <LayoutGrid size={18} aria-hidden />}</Button>
        </div>

        {grid && !!rows.length ? (
          <ul className="rs-cards gap-y-8! p-5">
            {rows.map((l) => (
              <li key={l.id} className="group relative">
                <Thumb photos={photo(l)} className="aspect-[4/3] w-full rounded-2xl" />
                <div className="mt-3 flex items-start justify-between gap-3">
                  <Link href={`/owner/inventory/${l.id}`} className="font-bold after:absolute after:inset-0 group-hover:underline">{l.titleEn}</Link>{live(l)}
                </div>
                <p className="text-sm text-muted">{l.branch.name} · {fmt(t("inv.unitsN"), { n: l._count.units })}</p>
                <p className="mt-1 font-bold">{price(l)}</p>
                <div className="mt-1.5 flex flex-wrap gap-x-4"><StatusBadge status={l.status} />{gap(l)}</div>
              </li>
            ))}
          </ul>
        ) : (
          <DataTable label={t("nav.listings")} rows={rows} loading={list.isPending} columns={cols} pageSize={15}
            onRowClick={(l) => router.push(`/owner/inventory/${l.id}`)}
            empty={<EmptyState icon={Boxes} title={t(all.length ? "inv.noMatch" : "inv.empty")} />} />
        )}
        {grid && list.isSuccess && !rows.length && <EmptyState icon={Boxes} title={t(all.length ? "inv.noMatch" : "inv.empty")} />}
      </Panel>
    </div>
  );
}
