"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CircleCheckBig, Landmark, ListChecks, RefreshCw, RotateCcw, Send, TriangleAlert, Wallet } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";
import { Avatar, Badge, DataTable, EmptyState, PageHeader, Panel, StatCard, statusTone, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { fmt, money, pkTime, postIdem } from "@/lib/owner";
import { send } from "@/lib/ops";
import type { MessageKey } from "@/i18n/messages";

type Eligible = { id: string; organizationId: string; name: string; account: { bankName: string; last4: string } | null; total: number; items: { bookingId: string; reference: string; amount: number }[] };
type PayoutRow = { id: string; organization?: string; amount: number; status: string; accountLast4: string; bookings: number; createdAt: string };
type Run = { id: string; day: string; ok: boolean; issues: { kind: string; detail: string }[]; createdAt: string };

/** Finance: release supplier payouts and watch the daily reconciliation. */
export default function PayoutsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const eligible = useQuery({ queryKey: ["payouts-eligible"], queryFn: () => api<{ items: Omit<Eligible, "id">[] }>("/finance/payouts/eligible") });
  const history = useQuery({ queryKey: ["payouts-history"], queryFn: () => api<{ items: PayoutRow[] }>("/finance/payouts") });
  const recon = useQuery({ queryKey: ["reconciliation"], queryFn: () => api<{ items: Run[] }>("/finance/reconciliation") });

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      qc.invalidateQueries({ queryKey: ["payouts-eligible"] });
      qc.invalidateQueries({ queryKey: ["payouts-history"] });
      qc.invalidateQueries({ queryKey: ["reconciliation"] });
    }
  };

  const ready: Eligible[] = (eligible.data?.items ?? []).map((o) => ({ ...o, id: o.organizationId }));
  const readyTotal = ready.reduce((s, o) => s + o.total, 0);
  const paid = (history.data?.items ?? []).filter((p) => p.status === "PAID" || p.status === "SUCCEEDED");
  const lastRun = recon.data?.items[0];

  const eligibleCols: Column<Eligible>[] = [
    { key: "name", header: t("adm.col.supplier"), sort: (o) => o.name, cell: (o) => <span className="flex items-center gap-3"><Avatar name={o.name} size="sm" /><span className="font-semibold">{o.name}</span></span> },
    { key: "acct", header: t("po.col.account"), hideBelow: "md", cell: (o) => o.account ? <span className="inline-flex items-center gap-1.5"><Landmark size={14} className="text-muted" aria-hidden />{o.account.bankName} ••{o.account.last4}</span> : <Badge tone="red">{t("po.noAcct")}</Badge> },
    { key: "n", header: t("ov.t.bookings"), hideBelow: "lg", sort: (o) => o.items.length, cell: (o) => <span title={o.items.map((i) => i.reference).join(", ")} className="tabular-nums">{o.items.length}</span> },
    { key: "total", header: t("rf.col.amount"), align: "end", sort: (o) => o.total, cell: (o) => <span className="font-semibold tabular-nums"><bdi>{money(o.total)}</bdi></span> },
    {
      key: "act", header: <span className="sr-only">{t("po.releaseShort")}</span>, align: "end", cell: (o) => (
        <Button disabled={!o.account} loading={busy === o.organizationId} onClick={() => run(o.organizationId, () => postIdem("/finance/payouts", crypto.randomUUID(), { organizationId: o.organizationId }))}>
          <Send size={15} aria-hidden />{t("po.releaseShort")}
        </Button>
      ),
    },
  ];
  const historyCols: Column<PayoutRow>[] = [
    { key: "when", header: t("ov.col.created"), sort: (p) => p.createdAt, cell: (p) => <span className="whitespace-nowrap text-muted">{pkTime(p.createdAt)}</span> },
    { key: "org", header: t("adm.col.supplier"), sort: (p) => p.organization ?? "", cell: (p) => <span className="font-medium">{p.organization ?? "—"}</span> },
    { key: "acct", header: t("po.col.account"), hideBelow: "lg", cell: (p) => <span className="text-muted">••{p.accountLast4}</span> },
    { key: "n", header: t("ov.t.bookings"), hideBelow: "md", cell: (p) => <span className="tabular-nums">{p.bookings}</span> },
    { key: "status", header: t("dash.status"), cell: (p) => <Badge dot tone={statusTone(p.status)}>{t(`pst.${p.status}` as MessageKey)}</Badge> },
    { key: "amount", header: t("rf.col.amount"), align: "end", sort: (p) => p.amount, cell: (p) => <span className="font-semibold tabular-nums"><bdi>{money(p.amount)}</bdi></span> },
    { key: "act", header: <span className="sr-only">{t("rf.retry")}</span>, align: "end", cell: (p) => p.status === "PENDING" ? <Button variant="ghost" loading={busy === p.id} onClick={() => run(p.id, () => postIdem(`/finance/payouts/${p.id}/retry`, crypto.randomUUID()))}><RotateCcw size={15} aria-hidden />{t("rf.retry")}</Button> : null },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("po.title")} description={t("po.subtitle")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Wallet} label={t("po.stat.ready")} value={eligible.data ? money(readyTotal) : "—"} hint={fmt(t("po.stat.readyHint"), { n: ready.length })} />
        <StatCard icon={Banknote} tone="green" label={t("po.stat.paid")} value={history.data ? money(paid.reduce((s, p) => s + p.amount, 0)) : "—"} hint={fmt(t("po.stat.paidHint"), { n: paid.length })} />
        <StatCard icon={RotateCcw} tone="amber" label={t("po.stat.pending")} value={history.data ? (history.data.items.filter((p) => p.status === "PENDING").length) : "—"} hint={t("po.stat.pendingHint")} />
        <StatCard icon={lastRun?.ok === false ? TriangleAlert : ListChecks} tone={lastRun?.ok === false ? "red" : "blue"} label={t("po.recon")}
          value={lastRun ? (lastRun.ok ? t("po.ok") : fmt(t("po.issues"), { n: lastRun.issues.length })) : "—"} hint={lastRun ? <span dir="ltr">{lastRun.day}</span> : undefined} />
      </div>
      {err && <Alert tone="error">{err}</Alert>}
      {eligible.isError && <Alert tone="error">{eligible.error.message}</Alert>}

      <Panel title={t("po.eligible")} description={t("po.eligibleLead")} bodyClassName="">
        <DataTable label={t("po.eligible")} rows={ready} loading={eligible.isPending} columns={eligibleCols} search={(o) => `${o.name} ${o.items.map((i) => i.reference).join(" ")}`}
          empty={<EmptyState icon={CircleCheckBig} title={t("po.none")} />} />
      </Panel>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("po.history")} bodyClassName="">
          <DataTable label={t("po.history")} rows={history.data?.items ?? []} loading={history.isPending} columns={historyCols} search={(p) => `${p.organization} ${p.accountLast4}`}
            empty={<EmptyState icon={Banknote} title={t("fin.noPayouts")} />} />
        </Panel>
        <Panel title={t("po.recon")} description={t("po.reconHint")}
          actions={<Button variant="ghost" loading={busy === "recon"} onClick={() => run("recon", () => send("/finance/reconciliation/run", "POST"))}><RefreshCw size={15} aria-hidden />{t("po.runNow")}</Button>}>
          {recon.data?.items.length === 0 && <p className="text-sm text-muted">{t("po.noRuns")}</p>}
          <ol className="relative space-y-4 border-s border-line ps-5">
            {recon.data?.items.slice(0, 10).map((r) => (
              <li key={r.id} className="relative text-sm">
                <span aria-hidden className={`absolute -start-[1.65rem] top-1 size-3 rounded-full ring-4 ring-surface ${r.ok ? "bg-success" : "bg-danger"}`} />
                <p className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold" dir="ltr">{r.day}</span><Badge tone={r.ok ? "green" : "red"}>{r.ok ? t("po.ok") : fmt(t("po.issues"), { n: r.issues.length })}</Badge></p>
                {!r.ok && <ul className="mt-1.5 list-disc space-y-0.5 ps-4 text-xs text-muted">{r.issues.map((i, n) => <li key={n}>{i.detail}</li>)}</ul>}
              </li>
            ))}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
