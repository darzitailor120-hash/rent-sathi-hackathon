"use client";
import { Download } from "lucide-react";
import { useState } from "react";
import { dailyEarnings, EarningsChart } from "@/components/workspace/earnings";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Card, Field, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, pkTime, useOrg } from "@/lib/owner";
import { addDays, downloadCsv, pkEndExclusive, pkStart, pkToday, scopeQuery, type Payouts, type Statement } from "@/lib/ops";
import type { MessageKey } from "@/i18n/messages";

export default function FinancePage() {
  return <Finance />;
}

const TOTALS = ["rental", "fees", "extensions", "damageAwards", "refunds", "adjustments", "cash", "payouts"] as const;

const PRESETS: [MessageKey, (today: string) => string][] = [["ov.pMonth", (d) => `${d.slice(0, 8)}01`], ["ov.p7", (d) => addDays(d, -6)], ["ov.p30", (d) => addDays(d, -29)], ["fin.p90", (d) => addDays(d, -89)]];

/** U18: itemized statement, the same figures as the CSV, plus payouts. */
function Finance() {
  const { t } = useI18n();
  const { org, isPending } = useOrg();
  const today = pkToday();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const valid = !!from && !!to && from <= to && to <= addDays(from, 365);
  const query = org && valid ? scopeQuery(org.id, pkStart(from), pkEndExclusive(to), branchId || undefined) : "";
  const s = useQuery({ queryKey: ["statement", query], enabled: !!query, queryFn: () => api<Statement>(`/owner/statements?${query}`) });
  const isOwner = org?.role === "OWNER";
  const payouts = useQuery({ queryKey: ["payouts", org?.id], enabled: !!org && isOwner, queryFn: () => api<Payouts>(`/owner/organizations/${org!.id}/payouts`) });
  const acct = useQuery({ queryKey: ["payout-account", org?.id], enabled: !!org && isOwner, queryFn: () => api<{ last4: string } | null>(`/owner/organizations/${org!.id}/payout-account`) });

  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return <Alert>{t("home.noOrgs")}</Alert>;

  const csv = async () => {
    setErr(null);
    try {
      await downloadCsv(query);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="rs-page space-y-6">
      <WorkspaceHead title={t("nav.money")}>
        {org.branches.length > 1 && (
          <select aria-label={t("ov.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("ov.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <Button disabled={!query} onClick={csv}><Download size={16} aria-hidden />{t("fin.csv")}</Button>
      </WorkspaceHead>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div role="group" aria-label={t("ov.period")} className="rs-strip">
          {PRESETS.map(([k, start]) => <button key={k} type="button" className="rs-chip" aria-pressed={from === start(today) && to === today} onClick={() => { setFrom(start(today)); setTo(today); }}>{t(k)}</button>)}
        </div>
        <div className="grid w-full grid-cols-2 gap-3 sm:w-auto">
          <Field type="date" name="from" label={t("fin.from")} value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
          <Field type="date" name="to" label={t("fin.to")} value={to} max={today} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {!valid && <Alert tone="error">{from > to ? t("fin.badRange") : t("fin.tooLong")}</Alert>}
      {err && <Alert tone="error">{err}</Alert>}
      {s.isError && <Alert tone="error">{s.error.message}</Alert>}
      {s.isPending && !!query && <PageLoading label={t("common.loading")} />}

      {s.data && (
        <>
          <section aria-label={t("fin.totals")} className="grid gap-x-12 gap-y-8 border-t border-line pt-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0">
              <p className="text-muted">{t("fin.t.earnings")}</p>
              <p className="mt-1 mb-8 font-heading text-5xl font-extrabold tracking-tight tabular-nums"><bdi>{money(s.data.totals.earnings)}</bdi></p>
              <EarningsChart days={dailyEarnings(s.data.lines, from, to)} height={200} />
            </div>
            <dl className="rs-facts">
              {TOTALS.filter((k) => s.data.totals[k] !== 0 || k === "rental").map((k) => (
                <div key={k}><dt>{t(`fin.t.${k}` as MessageKey)}</dt><dd className="tabular-nums"><bdi>{money(s.data.totals[k])}</bdi></dd></div>
              ))}
              {isOwner && payouts.data && <div><dt>{t("ov.pending")}</dt><dd className="tabular-nums"><bdi>{money(payouts.data.pending)}</bdi></dd></div>}
            </dl>
          </section>

          <section className="rs-finance-ledger pt-4" aria-label={t("fin.desc")}>
            <h2 className="rs-section-title">{t("fin.desc")} <span className="font-medium text-muted">({s.data.lines.length})</span></h2>
            {s.data.lines.length === 0 ? <p className="mt-3 text-sm text-muted">{t("fin.none")}</p> : (
              <ul className="divide-y divide-line border-y border-line">{s.data.lines.map((l, i) => (
                <li key={i} className="flex items-start justify-between gap-4 py-3.5">
                  <div className="min-w-0">
                    <p className="font-semibold wrap-anywhere">{l.description}</p>
                    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                      <span>{t(`fin.line.${l.type}` as MessageKey)}</span><span aria-hidden>·</span><span>{pkTime(l.at)}</span>
                      {l.bookingId && <Link href={`/owner/orders/${l.bookingId}`} className="inline-flex min-h-6 items-center font-semibold text-primary underline"><bdi>{l.reference}</bdi></Link>}
                    </p>
                  </div>
                  <bdi className={`shrink-0 font-bold tabular-nums ${l.amount < 0 ? "text-danger" : ""}`}>{money(l.amount)}</bdi>
                </li>
              ))}</ul>
            )}
          </section>

        </>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
      {isOwner && (
        <Card className="space-y-3">
          <h2 className="font-bold">{t("fin.payouts")}</h2>
          {acct.data === null && <Alert tone="pending">{t("fin.noAccount")} <Link href="/owner/settings" className="underline">{t("nav.settings")}</Link></Alert>}
          {payouts.data?.items.length === 0 && <p className="text-sm text-muted">{t("fin.noPayouts")}</p>}
          <ul className="divide-y divide-line text-sm">
            {payouts.data?.items.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{pkTime(p.createdAt)} · {fmt(t("fin.payoutLine"), { amount: money(p.amount), last4: p.accountLast4, n: p.bookings })}</span>
                <span className="text-muted">{t(`pst.${p.status}` as MessageKey)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
          {!!s.data?.deposits.length && (
            <Card>
              <h2 className="mb-2 font-bold">{t("fin.deposits")}</h2>
              <ul className="divide-y divide-line text-sm">
                {s.data.deposits.map((d, i) => (
                  <li key={i} className="flex justify-between gap-3 py-2">
                    <span>{pkTime(d.at)} · <span dir="ltr">{d.reference}</span> · {t(`fin.dep.${d.type}` as MessageKey)}</span>
                    <span dir="ltr">{money(d.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
      </div>
    </div>
  );
}
