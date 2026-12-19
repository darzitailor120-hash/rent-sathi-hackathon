"use client";
import { ArrowDownLeft, Banknote, Download, Landmark, Receipt, Wallet } from "lucide-react";
import { useState } from "react";
import { dailyEarnings, EarningsArea } from "@/components/workspace/earnings";
import { Badge, DataTable, EmptyState, Panel, statusTone, StatCard, type Column } from "@/components/workspace/kit";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Field, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, pkTime, useOrg } from "@/lib/owner";
import { addDays, downloadCsv, pkEndExclusive, pkStart, pkToday, scopeQuery, type Commission, type Payouts, type Statement } from "@/lib/ops";
import type { MessageKey } from "@/i18n/messages";

export default function FinancePage() {
  return <Finance />;
}

const TOTALS = ["rental", "fees", "extensions", "damageAwards", "refunds", "adjustments", "commission", "cash", "commissionPaid", "payouts"] as const;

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
  const fee = useQuery({ queryKey: ["commission", org?.id], enabled: !!org && isOwner, queryFn: () => api<Commission>(`/owner/organizations/${org!.id}/commission`) });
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

  type Line = Statement["lines"][number] & { id: string };
  const lines: Line[] = (s.data?.lines ?? []).map((l, i) => ({ ...l, id: String(i) }));
  const cols: Column<Line>[] = [
    { key: "desc", header: t("fin.desc"), cell: (l) => <span className="block max-w-80 truncate font-semibold" title={l.description}>{l.description}</span> },
    { key: "type", header: t("fin.type"), hideBelow: "md", cell: (l) => <Badge tone={l.amount < 0 ? "red" : l.type === "PAYOUT" ? "blue" : "green"}>{t(`fin.line.${l.type}` as MessageKey)}</Badge> },
    { key: "ref", header: t("ord.ref"), hideBelow: "lg", cell: (l) => l.bookingId ? <Link href={`/owner/orders/${l.bookingId}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-primary hover:underline"><bdi>{l.reference}</bdi></Link> : <span className="text-muted">—</span> },
    { key: "at", header: t("fin.date"), sort: (l) => l.at, cell: (l) => <span className="text-muted">{pkTime(l.at)}</span> },
    { key: "amount", header: t("fin.amount"), align: "end", sort: (l) => l.amount, cell: (l) => <bdi className={`font-semibold tabular-nums ${l.amount < 0 ? "text-danger" : ""}`}>{money(l.amount)}</bdi> },
  ];
  const tot = s.data?.totals;

  return (
    <div className="rs-page space-y-6">
      <WorkspaceHead title={t("nav.money")} intro={t("fin.subtitle")}>
        {org.branches.length > 1 && (
          <select aria-label={t("ov.branch")} className="rs-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t("ov.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <Button disabled={!query} onClick={csv}><Download size={16} aria-hidden />{t("fin.csv")}</Button>
      </WorkspaceHead>

      <Panel bodyClassName="flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
        <div role="group" aria-label={t("ov.period")} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-canvas p-1 ring-1 ring-line">
          {PRESETS.map(([k, start]) => {
            const on = from === start(today) && to === today;
            return <button key={k} type="button" aria-pressed={on} onClick={() => { setFrom(start(today)); setTo(today); }}
              className={`inline-flex min-h-9 items-center rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${on ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}>{t(k)}</button>;
          })}
        </div>
        <div className="grid w-full grid-cols-2 gap-3 sm:w-auto">
          <Field type="date" name="from" label={t("fin.from")} value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
          <Field type="date" name="to" label={t("fin.to")} value={to} max={today} onChange={(e) => setTo(e.target.value)} />
        </div>
      </Panel>
      {!valid && <Alert tone="error">{from > to ? t("fin.badRange") : t("fin.tooLong")}</Alert>}
      {err && <Alert tone="error">{err}</Alert>}
      {s.isError && <Alert tone="error">{s.error.message}</Alert>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Wallet} label={t("fin.t.earnings")} value={tot ? <bdi>{money(tot.earnings)}</bdi> : "—"} hint={t("ov.earningsHint").split(".")[0]} />
        <StatCard icon={Receipt} tone="blue" label={t("fin.t.rental")} value={tot ? <bdi>{money(tot.rental)}</bdi> : "—"} hint={s.data ? `${s.data.lines.length} · ${t("fin.desc")}` : undefined} />
        <StatCard icon={ArrowDownLeft} tone="red" label={t("fin.t.refunds")} value={tot ? <bdi>{money(tot.refunds)}</bdi> : "—"} />
        <StatCard icon={Banknote} tone="amber" label={isOwner ? t("ov.pending") : t("fin.t.payouts")} value={isOwner ? (payouts.data ? <bdi>{money(payouts.data.pending)}</bdi> : "—") : tot ? <bdi>{money(tot.payouts)}</bdi> : "—"} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" id="chart" title={t("td.chart")} description={`${from} – ${to}`}>
          {s.data ? <EarningsArea days={dailyEarnings(s.data.lines, from, to)} height={280} /> : s.isPending && !!query ? <span className="block h-[280px] animate-pulse rounded-xl bg-canvas" /> : null}
        </Panel>
        <Panel id="totals" title={t("fin.totals")} bodyClassName="px-5 py-2">
          {s.data ? (
            <dl className="divide-y divide-line text-sm">
              {TOTALS.filter((k) => s.data.totals[k] !== 0 || k === "rental").map((k) => (
                <div key={k} className="flex items-center justify-between gap-3 py-3"><dt className="text-muted">{t(`fin.t.${k}` as MessageKey)}</dt><dd className={`font-semibold tabular-nums ${s.data.totals[k] < 0 ? "text-danger" : ""}`}><bdi>{money(s.data.totals[k])}</bdi></dd></div>
              ))}
              <div className="flex items-center justify-between gap-3 py-3"><dt className="font-semibold">{t("fin.t.earnings")}</dt><dd className="font-heading text-lg font-extrabold tabular-nums"><bdi>{money(s.data.totals.earnings)}</bdi></dd></div>
            </dl>
          ) : s.isPending && !!query ? <PageLoading label={t("common.loading")} /> : null}
        </Panel>
      </div>

      <Panel id="ledger" title={<>{t("fin.desc")} <span className="font-medium text-muted">({lines.length})</span></>} bodyClassName="">
        <DataTable label={t("fin.desc")} rows={lines} loading={s.isPending && !!query} columns={cols} pageSize={15}
          search={(l) => `${l.description} ${l.reference ?? ""}`} empty={<EmptyState icon={Receipt} title={t("fin.none")} />} />
      </Panel>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {isOwner && (
          <Panel id="payouts" title={t("fin.payouts")} actions={<Landmark size={18} className="text-muted" aria-hidden />}>
            {acct.data === null && <Alert tone="pending">{t("fin.noAccount")} <Link href="/owner/settings" className="underline">{t("nav.settings")}</Link></Alert>}
            {payouts.data?.items.length === 0 && <EmptyState icon={Landmark} title={t("fin.noPayouts")} />}
            <ul className="divide-y divide-line text-sm">
              {payouts.data?.items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span><span className="block font-semibold">{fmt(t("fin.payoutLine"), { amount: money(p.amount), last4: p.accountLast4, n: p.bookings })}</span><span className="text-xs text-muted">{pkTime(p.createdAt)}</span></span>
                  <Badge dot tone={statusTone(p.status)}>{t(`pst.${p.status}` as MessageKey)}</Badge>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {isOwner && fee.data && (
          <Panel id="commission" title={t("cm.rates")} description={t("cm.ratesLead")}>
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-canvas p-4 ring-1 ring-line">
              <span><span className="block text-sm font-semibold">{t("cm.owed")}</span><span className="text-xs text-muted">{t("cm.owedHint")}</span></span>
              <bdi className={`shrink-0 whitespace-nowrap font-heading text-lg font-extrabold tabular-nums ${fee.data.owed > 0 ? "text-danger" : ""}`}>{money(fee.data.owed)}</bdi>
            </div>
            {fee.data.dueLimit > 0 && <p className="mb-2 text-xs text-muted">{fmt(t("cm.limitNote"), { limit: money(fee.data.dueLimit) })}</p>}
            <ul className="divide-y divide-line text-sm">
              {fee.data.tiers.map((tier, i) => {
                const next = fee.data.tiers[i + 1];
                const range = next ? fmt(t("cm.rangeTo"), { from: money(tier.minRate), to: money(next.minRate - 100) }) : fmt(t("cm.rangeUp"), { from: money(tier.minRate) });
                return (
                  <li key={tier.minRate} className="flex items-center justify-between gap-3 py-3">
                    <span className="text-muted"><bdi>{range}</bdi></span>
                    <span className="font-semibold tabular-nums" dir="ltr">{tier.percentBps / 100}%</span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
        {!!s.data?.deposits.length && (
          <Panel id="deposits" title={t("fin.deposits")} bodyClassName="px-5 py-2">
            <ul className="divide-y divide-line text-sm">
              {s.data.deposits.map((d, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-3">
                  <span><span className="block font-semibold">{t(`fin.dep.${d.type}` as MessageKey)}</span><span className="text-xs text-muted">{pkTime(d.at)} · <span dir="ltr">{d.reference}</span></span></span>
                  <span className="font-semibold tabular-nums" dir="ltr">{money(d.amount)}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}
