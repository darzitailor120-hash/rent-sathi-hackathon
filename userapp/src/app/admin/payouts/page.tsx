"use client";
import { Wallet as HeadingIcon } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { OpsStatus } from "@/components/workspace/ops-status";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Card } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, pkTime, postIdem } from "@/lib/owner";
import { send } from "@/lib/ops";
import type { MessageKey } from "@/i18n/messages";

type Eligible = { organizationId: string; name: string; account: { bankName: string; last4: string } | null; total: number; items: { bookingId: string; reference: string; amount: number }[] };
type PayoutRow = { id: string; organization?: string; amount: number; status: string; accountLast4: string; bookings: number; createdAt: string };
type Run = { id: string; day: string; ok: boolean; issues: { kind: string; detail: string }[]; createdAt: string };

export default function PayoutsPage() {
  return <Payouts />;
}

/** Finance: release supplier payouts and watch the daily reconciliation. */
function Payouts() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const eligible = useQuery({ queryKey: ["payouts-eligible"], queryFn: () => api<{ items: Eligible[] }>("/finance/payouts/eligible") });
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

  return (
    <div className="rs-page space-y-5">
      <header className="rs-page-head">
        <div><h1 className="rs-workspace-title">{t("po.title")}</h1><p>{t("po.subtitle")}</p></div>
        <OpsStatus />
      </header>
      {err && <Alert tone="error">{err}</Alert>}
      {eligible.isError && <Alert tone="error">{eligible.error.message}</Alert>}

      <section className="space-y-3 pb-4" aria-labelledby="payouts-eligible">
        <h2 id="payouts-eligible" className="rs-section-title">{t("po.eligible")}</h2>
        {eligible.data?.items.length === 0 && <Card className="rs-empty"><HeadingIcon size={24} aria-hidden /><p>{t("po.none")}</p></Card>}
        <ul className="rs-rows">
          {eligible.data?.items.map((o) => (
            <li key={o.organizationId}>
              <div className="min-w-0">
                <p className="font-semibold">{o.name}</p>
                <p className="text-sm text-muted">{fmt(t("po.bookings"), { n: o.items.length })} · {o.account ? `${o.account.bankName} ••${o.account.last4}` : t("po.noAcct")} · <bdi>{o.items.map((i) => i.reference).join(", ")}</bdi></p>
              </div>
              <Button disabled={!o.account || busy === o.organizationId}
                onClick={() => run(o.organizationId, () => postIdem("/finance/payouts", crypto.randomUUID(), { organizationId: o.organizationId }))}>
                {fmt(t("po.release"), { amount: money(o.total) })}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card className="space-y-3">
        <h2 className="font-bold">{t("po.history")}</h2>
        {history.data?.items.length === 0 && <p className="text-sm text-muted">{t("fin.noPayouts")}</p>}
        <ul className="divide-y divide-line text-sm">
          {history.data?.items.map((p) => (
            <li key={p.id} className="flex flex-wrap justify-between gap-2 py-3">
              <span>{pkTime(p.createdAt)} · {p.organization} · {fmt(t("fin.payoutLine"), { amount: money(p.amount), last4: p.accountLast4, n: p.bookings })}</span>
              <span className="flex items-center gap-2 text-muted">
                {t(`pst.${p.status}` as MessageKey)}
                {p.status === "PENDING" && <Button variant="ghost" disabled={busy === p.id} onClick={() => run(p.id, () => postIdem(`/finance/payouts/${p.id}/retry`, crypto.randomUUID()))}>{t("rf.retry")}</Button>}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold">{t("po.recon")}</h2>
            <p className="text-sm text-muted">{t("po.reconHint")}</p>
          </div>
          <Button variant="ghost" disabled={busy === "recon"} onClick={() => run("recon", () => send("/finance/reconciliation/run", "POST"))}>{t("po.runNow")}</Button>
        </div>
        <ul className="divide-y divide-line text-sm">
          {recon.data?.items.map((r) => (
            <li key={r.id} className="space-y-1 py-3">
              <p><span dir="ltr">{r.day}</span> · <span className={r.ok ? "text-success" : "text-danger"}>{r.ok ? t("po.ok") : fmt(t("po.issues"), { n: r.issues.length })}</span></p>
              {!r.ok && <ul className="list-disc ps-5 text-muted">{r.issues.map((i, n) => <li key={n}>{i.detail}</li>)}</ul>}
            </li>
          ))}
        </ul>
      </Card>
      </div>
    </div>
  );
}
