"use client";
import { useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { CircleCheckBig, Clock3, Receipt, RotateCcw, TriangleAlert } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { Badge, DataTable, EmptyState, PageHeader, Panel, Segmented, StatCard, statusTone, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { money, pkTime, postIdem } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type RefundRow = { id: string; reference: string; purpose: string; amount: number; status: string; attempts: number; lastError: string | null; createdAt: string };
const TABS = ["FAILED", "PENDING", "SUCCEEDED"] as const;
type Tab = (typeof TABS)[number];

/** Finance queue: refunds that kept failing. A retry reuses the same provider key, so it can't pay twice. */
export default function RefundsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("FAILED");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const results = useQueries({ queries: TABS.map((s) => ({ queryKey: ["refunds", s], queryFn: () => api<{ items: RefundRow[] }>(`/finance/refunds?status=${s}`) })) });
  const all = Object.fromEntries(TABS.map((s, i) => [s, results[i]])) as Record<Tab, (typeof results)[number]>;
  const q = all[tab];
  const sum = (s: Tab) => (all[s].data?.items ?? []).reduce((n, r) => n + r.amount, 0);

  const retry = async (id: string) => {
    setBusy(id);
    setErr(null);
    try {
      await postIdem(`/finance/refunds/${id}/retry`, crypto.randomUUID());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      qc.invalidateQueries({ queryKey: ["refunds"] });
    }
  };

  const cols: Column<RefundRow>[] = [
    { key: "ref", header: t("ov.col.booking"), sort: (r) => r.reference, cell: (r) => <span className="font-semibold text-primary"><bdi>{r.reference}</bdi></span> },
    { key: "purpose", header: t("rf.col.purpose"), cell: (r) => t(`bk.purpose.${r.purpose}` as MessageKey) },
    { key: "when", header: t("ov.col.created"), hideBelow: "md", sort: (r) => r.createdAt, cell: (r) => <span className="whitespace-nowrap text-muted">{pkTime(r.createdAt)}</span> },
    { key: "attempts", header: t("rf.attempts"), hideBelow: "md", sort: (r) => r.attempts, cell: (r) => <span className="tabular-nums">{r.attempts}</span> },
    { key: "error", header: t("rf.error"), hideBelow: "lg", cell: (r) => r.lastError ? <span className="line-clamp-2 block max-w-72 whitespace-normal text-xs text-danger" dir="ltr">{r.lastError}</span> : <span className="text-muted">—</span> },
    { key: "status", header: t("dash.status"), cell: (r) => <Badge dot tone={statusTone(r.status)}>{t(`rf.${r.status}` as MessageKey)}</Badge> },
    { key: "amount", header: t("rf.col.amount"), align: "end", sort: (r) => r.amount, cell: (r) => <span className="font-semibold tabular-nums"><bdi>{money(r.amount)}</bdi></span> },
    { key: "act", header: <span className="sr-only">{t("rf.retry")}</span>, align: "end", cell: (r) => r.status === "FAILED" ? <Button variant="ghost" loading={busy === r.id} onClick={() => retry(r.id)}><RotateCcw size={15} aria-hidden />{t("rf.retry")}</Button> : null },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("rf.title")} description={t("rf.subtitle")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatCard icon={TriangleAlert} tone="red" label={t("rf.FAILED")} value={all.FAILED.data?.items.length ?? "—"} hint={money(sum("FAILED"))} onClick={() => setTab("FAILED")} active={tab === "FAILED"} />
        <StatCard icon={Clock3} tone="amber" label={t("rf.PENDING")} value={all.PENDING.data?.items.length ?? "—"} hint={money(sum("PENDING"))} onClick={() => setTab("PENDING")} active={tab === "PENDING"} />
        <StatCard icon={CircleCheckBig} tone="green" label={t("rf.SUCCEEDED")} value={all.SUCCEEDED.data?.items.length ?? "—"} hint={money(sum("SUCCEEDED"))} onClick={() => setTab("SUCCEEDED")} active={tab === "SUCCEEDED"} />
      </div>
      {err && <Alert tone="error">{err}</Alert>}
      {q.isError && <Alert tone="error">{q.error.message}</Alert>}
      <Panel bodyClassName="" title={<Segmented label={t("rf.title")} value={tab} onChange={setTab} items={TABS.map((s) => ({ key: s, label: t(`rf.${s}` as MessageKey), count: all[s].data?.items.length }))} />}>
        <DataTable label={t("rf.title")} rows={q.data?.items ?? []} loading={q.isPending} columns={cols} search={(r) => `${r.reference} ${r.purpose}`} searchPlaceholder={t("rf.search")}
          empty={<EmptyState icon={Receipt} title={t("rf.none")} />} />
      </Panel>
    </div>
  );
}
