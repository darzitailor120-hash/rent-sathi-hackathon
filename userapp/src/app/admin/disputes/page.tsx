"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, Banknote, Camera, CircleCheckBig, Gavel, ImageOff, MessageSquareText, PackageCheck, PackageX, Scale, ShieldAlert, Store, UserRound } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, inputStyles } from "@/components/ui";
import { ago, Avatar, Badge, DataTable, DetailList, EmptyState, PageHeader, Panel, SectionTitle, Segmented, Sheet, StatCard, type Column } from "@/components/workspace/kit";
import { evidenceUrl } from "@/components/workspace/custody";
import { api, ApiRequestError } from "@/lib/api";
import { fmt, money, pkTime, postIdem } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Item = {
  id: string; status: "OPEN" | "RESOLVED"; reason: string; requestedAmount: number; heldAmount: number; excessAmount: number;
  awardedAmount: number | null; resolution: string | null; decisionReason: string | null; responseDeadline: string; createdAt: string;
  booking: { id: string; reference: string; deposit: number; supplier: string; renter: string };
  responses: { role: string; message: string; at: string }[];
  evidenceIds: string[];
  inspections: { unitId: string; stage: string; condition: string; accessoriesExpected: number; accessoriesCounted: number; notes: string | null; renterNote: string | null; evidenceIds: string[] }[];
};

/** Disputed returns: a sortable case list, and a case file with before/after evidence and an audited decision. */
export default function DisputesPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"OPEN" | "RESOLVED">("OPEN");
  const [open, setOpen] = useState<Item | null>(null);
  const q = useQuery({ queryKey: ["admin-disputes", tab], queryFn: () => api<{ items: Item[] }>(`/admin/disputes?status=${tab}`) });
  const openQ = useQuery({ queryKey: ["admin-disputes", "OPEN"], queryFn: () => api<{ items: Item[] }>("/admin/disputes?status=OPEN") });
  const items = openQ.data?.items ?? [];
  const overdue = items.filter((d) => +new Date(d.responseDeadline) < Date.now()).length;
  const atStake = items.reduce((s, d) => s + d.requestedAmount, 0);

  const cols: Column<Item>[] = [
    { key: "ref", header: t("ov.col.booking"), sort: (d) => d.booking.reference, cell: (d) => <span className="font-semibold text-primary"><bdi>{d.booking.reference}</bdi></span> },
    {
      key: "parties", header: t("dsp.col.parties"), cell: (d) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-1.5 font-medium"><Store size={14} className="text-muted" aria-hidden /><span className="truncate">{d.booking.supplier}</span></span>
          <span className="flex items-center gap-1.5 text-xs text-muted"><UserRound size={13} aria-hidden /><span className="truncate">{d.booking.renter}</span></span>
        </span>
      ),
    },
    { key: "reason", header: t("dsp.col.claim"), hideBelow: "xl", cell: (d) => <span className="line-clamp-2 block max-w-72 whitespace-normal text-muted">{d.reason}</span> },
    { key: "amount", header: t("dsp.col.requested"), align: "end", sort: (d) => d.requestedAmount, cell: (d) => <span className="font-semibold tabular-nums"><bdi>{money(d.requestedAmount)}</bdi></span> },
    { key: "held", header: t("dsp.col.held"), align: "end", hideBelow: "md", sort: (d) => d.heldAmount, cell: (d) => <span className="text-muted tabular-nums"><bdi>{money(d.heldAmount)}</bdi></span> },
    {
      key: "due", header: t(tab === "OPEN" ? "dsp.col.due" : "dsp.col.award"), sort: (d) => tab === "OPEN" ? d.responseDeadline : d.awardedAmount ?? 0, cell: (d) => tab === "OPEN"
        ? <Deadline at={d.responseDeadline} />
        : <span className="font-semibold tabular-nums"><bdi>{money(d.awardedAmount ?? 0)}</bdi></span>,
    },
    { key: "status", header: t("dash.status"), cell: (d) => <Badge dot tone={d.status === "OPEN" ? "amber" : "green"}>{t(`dsp.${d.status}` as MessageKey)}</Badge> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t("dsp.title")} description={t("dsp.subtitle")} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatCard icon={Scale} tone="amber" label={t("dsp.stat.open")} value={openQ.data ? items.length : "—"} hint={t("dsp.stat.openHint")} />
        <StatCard icon={AlarmClock} tone="red" label={t("dsp.stat.overdue")} value={openQ.data ? overdue : "—"} hint={t("dsp.stat.overdueHint")} />
        <StatCard icon={Banknote} tone="blue" label={t("dsp.stat.stake")} value={openQ.data ? money(atStake) : "—"} hint={t("dsp.stat.stakeHint")} />
      </div>
      {q.isError && <Alert tone="error">{q.error.message}</Alert>}
      <Panel bodyClassName="" title={<Segmented label={t("dsp.title")} value={tab} onChange={(v) => { setTab(v); setOpen(null); }} items={[
        { key: "OPEN", label: t("dsp.OPEN"), count: openQ.data?.items.length },
        { key: "RESOLVED", label: t("dsp.RESOLVED") },
      ]} />}>
        <DataTable label={t("dsp.title")} rows={q.data?.items ?? []} loading={q.isPending} columns={cols} onRowClick={setOpen} selectedId={open?.id}
          search={(d) => `${d.booking.reference} ${d.booking.supplier} ${d.booking.renter} ${d.reason}`} searchPlaceholder={t("dsp.search")}
          empty={<EmptyState icon={CircleCheckBig} title={t("dsp.none")} hint={tab === "OPEN" ? t("dsp.noneHint") : undefined} />} />
      </Panel>
      {open && <DisputeSheet d={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Deadline({ at }: { at: string }) {
  const { t } = useI18n();
  const late = +new Date(at) < Date.now();
  return late
    ? <Badge tone="red">{t("dsp.overdue")}</Badge>
    : <span className="text-sm whitespace-nowrap text-muted" title={pkTime(at)}>{fmt(t("dsp.dueIn"), { when: ago(at).replace(/^in /, "") })}</span>;
}

function DisputeSheet({ d, onClose }: { d: Item; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [award, setAward] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paisa = Math.round(Number(award) * 100);
  const max = d.heldAmount / 100;

  const decide = async () => {
    setBusy(true);
    setErr(null);
    try {
      await postIdem(`/admin/disputes/${d.id}/resolve`, crypto.randomUUID(), { awardedAmount: paisa, reason: reason.trim() });
      qc.invalidateQueries({ queryKey: ["admin-disputes"] });
      onClose();
    } catch (e) {
      setErr(e instanceof ApiRequestError ? Object.values(e.body?.fieldErrors ?? {})[0]?.[0] ?? e.body?.message ?? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickup = d.inspections.filter((i) => i.stage !== "RETURN");
  const ret = d.inspections.filter((i) => i.stage === "RETURN");

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} wide
      header={<div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone="primary"><bdi>{d.booking.reference}</bdi></Badge><Badge dot tone={d.status === "OPEN" ? "amber" : "green"}>{t(`dsp.${d.status}` as MessageKey)}</Badge>{d.status === "OPEN" && <Deadline at={d.responseDeadline} />}</div>}
      title={`${d.booking.supplier} → ${d.booking.renter}`}
      description={fmt(t("dsp.opened"), { when: ago(d.createdAt) })}
      footer={d.status === "OPEN" ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void decide(); }}>
          {err && <Alert tone="error">{err}</Alert>}
          <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <label className="block space-y-1.5 text-sm">
              <span className="block font-semibold">{t("dsp.award")} <span className="text-danger">*</span></span>
              <input type="number" min={0} max={max} step="1" required className={inputStyles} value={award} onChange={(e) => setAward(e.target.value)} placeholder={`0 – ${max}`} />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="block font-semibold">{t("dsp.reason")} <span className="text-danger">*</span></span>
              <input className={inputStyles} required minLength={10} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("dsp.reasonPh")} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setAward("0")}>{t("dsp.q.none")}</Button>
              <Button type="button" variant="ghost" onClick={() => setAward(String(Math.min(max, d.requestedAmount / 100)))}>{t("dsp.q.full")}</Button>
            </div>
            <Button type="submit" loading={busy} disabled={award === "" || paisa < 0 || paisa > d.heldAmount || reason.trim().length < 10}><Gavel size={16} aria-hidden />{t("dsp.decide")}</Button>
          </div>
        </form>
      ) : undefined}>
      {/* Money */}
      <div className="grid grid-cols-3 gap-2.5">
        {([[t("dsp.col.requested"), d.requestedAmount, "text-ink"], [t("dsp.col.held"), d.heldAmount, "text-ink"], [t("dsp.deposit"), d.booking.deposit, "text-muted"]] as const).map(([k, v, c]) => (
          <div key={k} className="rounded-xl border border-line p-3.5"><p className="text-xs text-muted">{k}</p><p className={`mt-1 font-heading text-lg font-bold tabular-nums ${c}`}><bdi>{money(v)}</bdi></p></div>
        ))}
      </div>
      {d.excessAmount > 0 && <div className="mt-3"><Alert>{fmt(t("cu.claimExcessRecorded"), { amount: money(d.excessAmount) })}</Alert></div>}
      {d.status === "RESOLVED" && (
        <div className="mt-3 rounded-xl border border-success/30 bg-success-bg p-4 text-sm">
          <p className="font-semibold text-success">{fmt(t("cu.claimDecided"), { award: money(d.awardedAmount ?? 0) })}{d.resolution && ` · ${d.resolution}`}</p>
          {d.decisionReason && <p className="mt-1 text-ink">{d.decisionReason}</p>}
        </div>
      )}

      <SectionTitle>{t("dsp.sec.claim")}</SectionTitle>
      <div className="rounded-xl bg-canvas p-4 text-sm leading-relaxed"><ShieldAlert size={16} className="me-1.5 inline text-pending" aria-hidden />{d.reason}</div>
      {d.evidenceIds.length > 0 && <div className="mt-3"><Evidence ids={d.evidenceIds} /></div>}

      <SectionTitle>{t("dsp.sec.compare")}</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-2">
        {([[t("dsp.pickup"), pickup, PackageCheck, "bg-success-bg text-success"], [t("dsp.return"), ret, PackageX, "bg-danger-bg text-danger"]] as const).map(([title, list, Icon, tone]) => (
          <div key={title} className="min-w-0 rounded-xl border border-line">
            <p className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold"><span className={`grid size-7 place-items-center rounded-lg ${tone}`}><Icon size={15} aria-hidden /></span>{title}</p>
            <div className="space-y-3 p-4">
              {!list.length && <p className="text-sm text-muted">{t("dsp.noInspection")}</p>}
              {list.map((i) => (
                <div key={`${i.unitId}-${i.stage}`} className="space-y-2 text-sm">
                  <DetailList items={[
                    { label: t("dsp.condition"), value: <Badge tone={i.condition === "OK" ? "green" : "red"}>{t(`cu.cond.${i.condition}` as MessageKey)}</Badge> },
                    { label: t("dsp.accessories"), value: fmt(t("dsp.ofN"), { n: i.accessoriesCounted, of: i.accessoriesExpected }) },
                  ]} />
                  {i.notes && <p className="text-muted">{i.notes}</p>}
                  {i.renterNote && <p className="rounded-lg bg-pending-bg px-3 py-2 text-pending">{t("cu.renterNote")}: {i.renterNote}</p>}
                  <Evidence ids={i.evidenceIds} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <SectionTitle aside={<Badge>{d.responses.length}</Badge>}>{t("dsp.sec.thread")}</SectionTitle>
      {!d.responses.length && <p className="text-sm text-muted">{t("dsp.noReplies")}</p>}
      <ol className="space-y-3">
        {d.responses.map((r, i) => (
          <li key={i} className="flex gap-3">
            <Avatar name={r.role} size="sm" />
            <div className="min-w-0 flex-1 rounded-xl border border-line px-4 py-3 text-sm">
              <p className="mb-1 flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-1.5 font-semibold"><MessageSquareText size={14} className="text-muted" aria-hidden />{r.role}</span><span className="text-xs text-muted">{pkTime(r.at)}</span></p>
              <p>{r.message}</p>
            </div>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}

/** Evidence photos; a broken or missing file shows a placeholder instead of a grey box. */
function Evidence({ ids }: { ids: string[] }) {
  const { t } = useI18n();
  if (!ids.length) return <p className="flex items-center gap-1.5 text-xs text-muted"><Camera size={13} aria-hidden />{t("dsp.noPhotos")}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id, i) => <Shot key={id} id={id} n={i + 1} of={ids.length} />)}
    </div>
  );
}

function Shot({ id, n, of }: { id: string; n: number; of: number }) {
  const [broken, setBroken] = useState(false);
  return (
    <a href={evidenceUrl(id)} target="_blank" rel="noreferrer" aria-label={`Photo ${n} of ${of} (opens in a new tab)`} className="block size-20 overflow-hidden rounded-lg border border-line bg-canvas">
      {broken ? <span className="grid size-full place-items-center text-muted"><ImageOff size={20} aria-hidden /></span>
        // eslint-disable-next-line @next/next/no-img-element -- private, cookie-authenticated image
        : <img src={evidenceUrl(id)} alt="" onError={() => setBroken(true)} className="size-full object-cover" />}
    </a>
  );
}
