"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, CircleCheckBig, RotateCcw, Server, TriangleAlert } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { ago, Badge, DataTable, EmptyState, PageHeader, Panel, StatCard, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { pkTime } from "@/lib/owner";
import { send } from "@/lib/ops";

type Job = { id: string; topic: string; state: string; attempts: number; lastError: string | null; updatedAt: string };
type Ops = { status: "ok" | "warning" | "critical"; release: string; worker: { status: string; lastTickAt: string | null }; alerts: { kind: string; severity: "warning" | "critical"; message: string }[] };

/** Admin: background jobs that failed after their retries, plus system health. Payloads stay on the server. */
export default function JobsPage() {
  const { t } = useI18n();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["jobs"], queryFn: () => api<{ items: Job[] }>("/admin/jobs?state=FAILED") });
  const ops = useQuery({ queryKey: ["ops"], queryFn: () => api<Ops>("/admin/ops"), refetchInterval: 30_000 });
  const replay = async (id: string) => {
    setErr(null);
    setBusy(id);
    try {
      await send(`/admin/jobs/${id}/replay`, "POST");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      q.refetch();
    }
  };
  const o = ops.data;
  const cols: Column<Job>[] = [
    { key: "topic", header: t("jobs.col.topic"), sort: (j) => j.topic, cell: (j) => <code className="rounded-md bg-canvas px-2 py-1 text-xs font-semibold" dir="ltr">{j.topic}</code> },
    { key: "error", header: t("rf.error"), cell: (j) => j.lastError ? <span className="line-clamp-2 block max-w-md whitespace-normal text-xs text-danger" dir="ltr">{j.lastError}</span> : <span className="text-muted">—</span> },
    { key: "attempts", header: t("jobs.attempts"), hideBelow: "md", sort: (j) => j.attempts, cell: (j) => <span className="tabular-nums">{j.attempts}</span> },
    { key: "when", header: t("adm.col.updated"), hideBelow: "md", sort: (j) => j.updatedAt, cell: (j) => <span className="whitespace-nowrap text-muted" title={pkTime(j.updatedAt)}>{ago(j.updatedAt)}</span> },
    { key: "act", header: <span className="sr-only">{t("jobs.replay")}</span>, align: "end", cell: (j) => <Button variant="ghost" loading={busy === j.id} onClick={() => replay(j.id)}><RotateCcw size={15} aria-hidden />{t("jobs.replay")}</Button> },
  ];
  const tone = o?.status === "ok" ? "green" : o?.status === "warning" ? "amber" : "red";
  return (
    <div className="space-y-6">
      <PageHeader title={t("jobs.title")} description={t("jobs.subtitle")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatCard icon={TriangleAlert} tone="red" label={t("jobs.stat.failed")} value={q.data?.items.length ?? "—"} hint={t("jobs.stat.failedHint")} />
        <StatCard icon={Activity} tone={o?.status === "ok" ? "green" : "amber"} label={t("ops.title")} value={o ? t(`ops.${o.status}`) : "—"} hint={o ? `${o.alerts.length} ${t("jobs.alerts")}` : undefined} />
        <StatCard icon={Server} tone="blue" label={t("ops.worker")} value={o ? (o.worker.status === "ok" ? t("ops.ok") : o.worker.status.replace(/_/g, " ")) : "—"} hint={o?.worker.lastTickAt ? `${t("jobs.lastTick")} ${ago(o.worker.lastTickAt)}` : undefined} />
      </div>
      {o && o.alerts.length > 0 && (
        <Panel title={t("jobs.alertsTitle")} actions={<Badge dot tone={tone}>{t(`ops.${o.status}`)}</Badge>}>
          <ul className="space-y-2">
            {o.alerts.map((a) => (
              <li key={a.kind} className={`flex items-start gap-3 rounded-xl px-4 py-3 text-sm ${a.severity === "critical" ? "bg-danger-bg text-danger" : "bg-pending-bg text-pending"}`}>
                <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden /><span className="font-medium">{a.message}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {err && <Alert tone="error">{err}</Alert>}
      {q.isError && <Alert tone="error">{q.error.message}</Alert>}
      <Panel title={t("jobs.tableTitle")} description={t("jobs.tableLead")} bodyClassName="">
        <DataTable label={t("jobs.title")} rows={q.data?.items ?? []} loading={q.isPending} columns={cols} search={(j) => `${j.topic} ${j.lastError}`} searchPlaceholder={t("jobs.search")}
          empty={<EmptyState icon={CircleCheckBig} title={t("jobs.none")} hint={t("jobs.noneHint")} />} />
      </Panel>
    </div>
  );
}
