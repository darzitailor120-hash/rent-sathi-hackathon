"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote, CircleCheckBig, HandCoins, Percent, Plus, Trash2, Wallet } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Field } from "@/components/ui";
import { Avatar, Badge, DataTable, EmptyState, PageHeader, Panel, StatCard, type Column } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { fmt, money } from "@/lib/owner";

type Tier = { minRate: number; percentBps: number };
type Owner = { organizationId: string; name: string; charged: number; paid: number; owed: number; bookings: number; suspendedForDues: boolean };
type Row = Owner & { id: string };
/** Editable row: rupees and percent as typed. */
type Draft = { from: string; pct: string };

const toDraft = (t: Tier): Draft => ({ from: String(t.minRate / 100), pct: String(t.percentBps / 100) });

/** Admin: commission rates by item price, and what each owner owes. */
export default function CommissionPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["admin-commission"], queryFn: () => api<{ tiers: Tier[]; owners: Owner[]; dueLimit: number }>("/admin/commission") });
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<Owner | null>(null);
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState<string | null>(null);

  useEffect(() => {
    if (data.data && drafts === null) setDrafts(data.data.tiers.map(toDraft));
    if (data.data && limit === null) setLimit(String(data.data.dueLimit / 100));
  }, [data.data, drafts, limit]);

  const saveLimit = async () => {
    setErr(null);
    const paisa = Math.round(Number(limit) * 100);
    if (!Number.isFinite(paisa) || paisa < 0) {
      setErr("Enter a limit of Rs 0 or more.");
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ dueLimit: number; suspended: number; reactivated: number }>("/admin/settings/commission-limit", { method: "PATCH", body: JSON.stringify({ dueLimit: paisa }) });
      qc.invalidateQueries({ queryKey: ["admin-commission"] });
      toast.success(r.suspended || r.reactivated ? fmt(t("cm.limitApplied"), { s: r.suspended, r: r.reactivated }) : t("cm.limitSaved"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const rows: Row[] = (data.data?.owners ?? []).map((o) => ({ ...o, id: o.organizationId }));
  const sum = (k: "charged" | "paid" | "owed") => rows.reduce((s, o) => s + o[k], 0);
  const list = drafts ?? [];
  const edit = (i: number, patch: Partial<Draft>) => setDrafts(list.map((d, n) => (n === i ? { ...d, ...patch } : d)));

  const save = async () => {
    setErr(null);
    const tiers = list.map((d) => ({ minRate: Math.round(Number(d.from) * 100), percentBps: Math.round(Number(d.pct) * 100) }));
    if (tiers.some((x) => !Number.isFinite(x.minRate) || !Number.isFinite(x.percentBps) || x.minRate < 0 || x.percentBps < 0 || x.percentBps > 5000)) {
      setErr("Enter a price of Rs 0 or more and a commission between 0% and 50% on every row.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ tiers: Tier[] }>("/admin/settings/commission", { method: "PUT", body: JSON.stringify({ tiers }) });
      setDrafts(res.tiers.map(toDraft));
      qc.invalidateQueries({ queryKey: ["admin-commission"] });
      toast.success(t("cm.saved"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const record = async () => {
    if (!paying) return;
    setErr(null);
    const paisa = Math.round(Number(amount) * 100);
    if (!Number.isFinite(paisa) || paisa < 1) {
      setErr("Enter the amount received.");
      return;
    }
    setBusy(true);
    try {
      await api(`/admin/commission/${paying.organizationId}/payments`, { method: "POST", body: JSON.stringify({ amount: paisa, paymentId: crypto.randomUUID() }) });
      setPaying(null);
      qc.invalidateQueries({ queryKey: ["admin-commission"] });
      toast.success(t("cm.recorded"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cols: Column<Row>[] = [
    { key: "name", header: t("adm.col.supplier"), sort: (o) => o.name, cell: (o) => <span className="flex items-center gap-3"><Avatar name={o.name} size="sm" /><span className="font-semibold">{o.name}</span>{o.suspendedForDues && <Badge tone="red">{t("cm.suspendedBadge")}</Badge>}</span> },
    { key: "n", header: t("ov.t.bookings"), hideBelow: "lg", sort: (o) => o.bookings, cell: (o) => <span className="tabular-nums">{o.bookings}</span> },
    { key: "charged", header: t("cm.col.charged"), align: "end", hideBelow: "md", sort: (o) => o.charged, cell: (o) => <bdi className="tabular-nums">{money(o.charged)}</bdi> },
    { key: "paid", header: t("cm.col.paid"), align: "end", hideBelow: "md", sort: (o) => o.paid, cell: (o) => <bdi className="tabular-nums">{money(o.paid)}</bdi> },
    { key: "owed", header: t("cm.col.owed"), align: "end", sort: (o) => o.owed, cell: (o) => <bdi className={`font-semibold tabular-nums ${o.owed > 0 ? "text-danger" : ""}`}>{money(o.owed)}</bdi> },
    {
      key: "act", header: <span className="sr-only">{t("cm.record")}</span>, align: "end", cell: (o) => o.owed > 0 ? (
        <Button variant="ghost" onClick={() => { setPaying(o); setAmount(String(o.owed / 100)); setErr(null); }}>
          <HandCoins size={15} aria-hidden />{t("cm.record")}
        </Button>
      ) : null,
    },
  ];

  // A worked example from the middle tier, so the admin can sanity-check the numbers.
  const sample = data.data?.tiers[Math.min(1, (data.data?.tiers.length ?? 1) - 1)];

  return (
    <div className="space-y-6">
      <PageHeader title={t("cm.title")} description={t("cm.subtitle")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
        <StatCard icon={Wallet} tone="red" label={t("cm.stat.owed")} value={data.data ? <bdi>{money(sum("owed"))}</bdi> : "—"} />
        <StatCard icon={Percent} label={t("cm.stat.charged")} value={data.data ? <bdi>{money(sum("charged"))}</bdi> : "—"} />
        <StatCard icon={Banknote} tone="green" label={t("cm.stat.paid")} value={data.data ? <bdi>{money(sum("paid"))}</bdi> : "—"} />
      </div>
      {err && <Alert tone="error">{err}</Alert>}
      {data.isError && <Alert tone="error">{data.error.message}</Alert>}

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <Panel className="xl:col-span-2" title={t("cm.tiers")} description={t("cm.tiersLead")}>
          <div className="grid gap-3">
            {list.map((d, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                <Field name={`from-${i}`} type="number" min={0} inputMode="decimal" label={t("cm.minRate")} value={d.from} disabled={i === 0} onChange={(e) => edit(i, { from: e.target.value })} />
                <Field name={`pct-${i}`} type="number" min={0} max={50} step="0.1" inputMode="decimal" label={t("cm.percent")} value={d.pct} onChange={(e) => edit(i, { pct: e.target.value })} />
                <Button variant="ghost" aria-label={t("cm.removeTier")} disabled={i === 0 || busy} onClick={() => setDrafts(list.filter((_, n) => n !== i))}><Trash2 size={16} aria-hidden /></Button>
              </div>
            ))}
            {sample && <p className="text-xs text-muted">{fmt(t("cm.example"), { rate: money(sample.minRate), pct: sample.percentBps / 100 })}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="ghost" disabled={busy || list.length >= 10} onClick={() => setDrafts([...list, { from: "", pct: "" }])}><Plus size={16} aria-hidden />{t("cm.addTier")}</Button>
              <Button loading={busy} disabled={!drafts} onClick={save}>{t("cm.save")}</Button>
            </div>
          </div>
        </Panel>

        <div className="space-y-6 xl:col-span-3">
          <Panel title={t("cm.limit")} description={t("cm.limitLead")}>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-48"><Field name="dueLimit" type="number" min={0} inputMode="decimal" label={t("cm.limitField")} value={limit ?? ""} onChange={(e) => setLimit(e.target.value)} /></div>
              <Button loading={busy} disabled={limit === null} onClick={saveLimit}>{t("cm.limitSave")}</Button>
            </div>
          </Panel>
          {paying && (
            <Panel title={fmt(t("cm.recordFor"), { name: paying.name })} description={`${t("cm.col.owed")}: ${money(paying.owed)}`}>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-48"><Field name="amount" type="number" min={1} inputMode="decimal" label={t("cm.amount")} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
                <Button loading={busy} onClick={record}>{t("cm.record")}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setPaying(null)}>{t("common.cancel")}</Button>
              </div>
            </Panel>
          )}
          <Panel title={t("cm.owners")} description={t("cm.ownersLead")} bodyClassName="">
            <DataTable label={t("cm.owners")} rows={rows} loading={data.isPending} columns={cols} search={(o) => o.name}
              empty={<EmptyState icon={CircleCheckBig} title={t("cm.none")} />} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
