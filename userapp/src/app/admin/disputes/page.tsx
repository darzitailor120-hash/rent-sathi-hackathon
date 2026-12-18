"use client";
import { MessagesSquare as HeadingIcon } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Card, inputStyles } from "@/components/ui";
import { Inbox } from "@/components/workspace/inbox";
import { Photos } from "@/components/workspace/custody";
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

export default function DisputesPage() {
  return <Disputes />;
}

/** Disputed returns: before/after checklists and photos side by side, then an itemized, audited decision. */
function Disputes() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"OPEN" | "RESOLVED">("OPEN");
  const q = useQuery({ queryKey: ["admin-disputes", tab], queryFn: () => api<{ items: Item[] }>(`/admin/disputes?status=${tab}`) });
  return (
    <div className="rs-page space-y-5">
      <header className="rs-page-head">
        <div><h1 className="rs-workspace-title">{t("dsp.title")}</h1><p>{t("dsp.subtitle")}</p></div>
      </header>
      <div role="group" aria-label={t("dsp.title")} className="rs-linetabs">
        {(["OPEN", "RESOLVED"] as const).map((x) => (
          <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)}>{t(`dsp.${x}` as MessageKey)}</button>
        ))}
      </div>
      {q.isError && <Alert tone="error">{q.error.message}</Alert>}
      {q.data?.items.length === 0 && <Card className="rs-empty"><HeadingIcon size={24} aria-hidden /><p>{t("dsp.none")}</p></Card>}
      {q.data && <Inbox items={q.data.items} label={t("dsp.title")} row={(d) => (
        <>
          <span className="flex items-baseline justify-between gap-3"><span className="font-semibold">{d.booking.renter}</span><bdi className="font-semibold">{money(d.requestedAmount)}</bdi></span>
          <span className="block text-sm text-muted">{d.booking.supplier} · <bdi>{d.booking.reference}</bdi></span>
          <span className="mt-1 line-clamp-2 block text-sm">{d.reason}</span>
        </>
      )}>{(d) => <DisputeItem d={d} />}</Inbox>}
    </div>
  );
}

function DisputeItem({ d }: { d: Item }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [award, setAward] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paisa = Math.round(Number(award) * 100);

  const decide = async () => {
    setBusy(true);
    setErr(null);
    try {
      await postIdem(`/admin/disputes/${d.id}/resolve`, crypto.randomUUID(), { awardedAmount: paisa, reason: reason.trim() });
      qc.invalidateQueries({ queryKey: ["admin-disputes"] });
    } catch (e) {
      setErr(e instanceof ApiRequestError ? Object.values(e.body?.fieldErrors ?? {})[0]?.[0] ?? e.body?.message ?? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-primary" dir="ltr">{d.booking.reference}</p>
          <h2 className="mt-1 text-2xl font-bold">{d.booking.supplier} → {d.booking.renter}</h2>
        </div>
        <p className="text-sm text-muted">{fmt(t("dsp.deadline"), { when: pkTime(d.responseDeadline) })}</p>
      </header>
      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
      <p>{d.reason}</p>
      <Photos ids={d.evidenceIds} />
      <div className="grid gap-3 sm:grid-cols-2">
        {d.inspections.map((i) => (
          <div key={`${i.unitId}-${i.stage}`} className="min-w-0 space-y-2 rounded-2xl bg-canvas p-4 text-sm">
            <p className="font-semibold">{t(`cu.stage.${i.stage}` as MessageKey)} · {t(`cu.cond.${i.condition}` as MessageKey)} · {fmt(t("cu.accessoriesCount"), { n: i.accessoriesCounted, of: i.accessoriesExpected })}</p>
            {i.notes && <p className="text-muted">{i.notes}</p>}
            {i.renterNote && <p className="text-pending">{t("cu.renterNote")}: {i.renterNote}</p>}
            <Photos ids={i.evidenceIds} />
          </div>
        ))}
      </div>
      {d.responses.map((r, i) => <p key={i} className="rounded-2xl border border-line p-4 text-sm"><span className="font-semibold">{r.role}:</span> {r.message} <span className="text-muted">{pkTime(r.at)}</span></p>)}
      </div>
      <div className="min-w-0 space-y-4 self-start rounded-2xl bg-canvas p-5">
      <p className="font-semibold">{fmt(t("cu.claimAmounts"), { req: money(d.requestedAmount), held: money(d.heldAmount) })}{d.excessAmount > 0 && ` · ${fmt(t("cu.claimExcessRecorded"), { amount: money(d.excessAmount) })}`}</p>
      {d.status === "RESOLVED" ? (
        <Alert tone="success">{fmt(t("cu.claimDecided"), { award: money(d.awardedAmount ?? 0) })} ({d.resolution}) {d.decisionReason}</Alert>
      ) : (
        <div className="grid gap-3">
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("dsp.award")}</span>
            <input type="number" min={0} max={d.heldAmount / 100} className={inputStyles} value={award} onChange={(e) => setAward(e.target.value)} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("dsp.reason")}</span>
            <input className={inputStyles} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button disabled={busy || award === "" || paisa < 0 || paisa > d.heldAmount || reason.trim().length < 10} onClick={decide}>{t("dsp.decide")}</Button>
        </div>
      )}
      {err && <Alert tone="error">{err}</Alert>}
      </div>
      </div>
    </article>
  );
}
