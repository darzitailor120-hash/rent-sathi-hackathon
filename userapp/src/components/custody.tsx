"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { evidenceUrl, newKey, postIdem, uploadEvidence, type BookingView, type Dispute } from "@/lib/booking";
import { fmt, money, pkDateTime, pkToUtc } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "./i18n-provider";
import { Alert, Button, Card, FileButton, inputStyles, Pill } from "./ui";

const errText = (e: unknown) => (e instanceof ApiRequestError ? e.body?.message ?? e.message : String(e));

/** Thumbnails of private evidence; the browser sends the session cookie, the API checks access. */
export function Photos({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id, i) => (
        <a key={id} href={evidenceUrl(id)} target="_blank" rel="noreferrer" aria-label={`Photo ${i + 1} of ${ids.length} (opens in a new tab)`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private, cookie-authenticated image */}
          <img src={evidenceUrl(id)} alt="" className="size-20 rounded-xl border border-line object-cover" />
        </a>
      ))}
    </div>
  );
}

export function PickupCode({ code }: { code: string }) {
  const { t } = useI18n();
  return (
    <section className="space-y-2 rounded-2xl bg-primary p-6 text-center text-primary-fg">
      <h3 className="font-bold">{t("cu.code")}</h3>
      <p className="font-mono text-5xl font-bold tracking-[0.25em] ps-[0.25em]" dir="ltr" aria-label={code.split("").join(" ")}>{code}</p>
      <p className="mx-auto max-w-[52ch] text-sm">{t("cu.codeHint")}</p>
    </section>
  );
}

/** Units on the booking and the pickup/return checklists, with the renter's right to disagree. */
export function Checklists({ b }: { b: BookingView }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const c = b.custody;
  if (!c.units.length && !c.inspections.length) return null;
  const tag = (unitId: string) => c.units.find((u) => u.unitId === unitId)?.assetTag ?? "";

  const save = async (unitId: string, stage: string) => {
    try {
      const next = await api<BookingView>(`/bookings/${b.id}/inspections/${unitId}/${stage.toLowerCase()}/note`, { method: "POST", body: JSON.stringify({ note }) });
      qc.setQueryData(["booking", b.id], next);
      setNoteFor(null);
      setNote("");
    } catch (e) {
      setErr(errText(e));
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-bold">{t("cu.units")}</h2>
        {c.outstanding > 0 && b.status === "ACTIVE" && <span className="text-sm text-pending">{fmt(t("cu.outstanding"), { n: c.outstanding })}</span>}
      </div>
      <ul className="divide-y divide-line text-sm">
        {c.units.map((u) => (
          <li key={u.unitId} className="flex items-center justify-between gap-2 py-2.5">
            <bdi className="font-semibold">{u.assetTag}</bdi>
            <Pill className="bg-accent text-primary">{t(`cu.unit.${u.state}` as MessageKey)}</Pill>
          </li>
        ))}
      </ul>
      {c.claimDeadline && b.status === "INSPECTION" && <p className="text-sm text-muted">{fmt(t("cu.claimWindow"), { when: pkDateTime(c.claimDeadline) })}</p>}
      {c.inspections.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-bold">{t("cu.checklists")}</h3>
          {err && <Alert tone="error">{err}</Alert>}
          {c.inspections.map((i) => (
            <div key={i.id} className="space-y-2 rounded-xl bg-canvas p-4 text-sm">
              <p className="font-medium">
                {t(`cu.stage.${i.stage}` as MessageKey)} · <span dir="ltr">{tag(i.unitId)}</span> · {t(`cu.cond.${i.condition}` as MessageKey)}
                <span className="ms-2 font-normal text-muted">{pkDateTime(i.at)}</span>
              </p>
              <p>{fmt(t("cu.accessories"), { n: i.accessoriesCounted, of: i.accessoriesExpected })}{i.meterReading && ` · ${i.meterReading}`}</p>
              {i.notes && <p className="text-muted">{i.notes}</p>}
              <Photos ids={i.evidenceIds} />
              {i.renterNote ? <p><span className="font-medium">{t("cu.yourNote")}:</span> {i.renterNote}</p> : noteFor === i.id ? (
                <div className="space-y-2">
                  <textarea className={`${inputStyles} py-2.5`} rows={2} maxLength={500} placeholder={t("cu.notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
                  <Button disabled={note.trim().length < 3} onClick={() => save(i.unitId, i.stage)}>{t("cu.save")}</Button>
                </div>
              ) : <Button variant="link" className="px-0" onClick={() => setNoteFor(i.id)}>{t("cu.addNote")}</Button>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Pick a later return time (Pakistan time), see the extra price, then pay for it. */
export function Extend({ b }: { b: BookingView }) {
  const { t } = useI18n();
  const router = useRouter();
  const key = useRef(newKey());
  const end = new Date(b.endAt);
  const local = new Date(end.getTime() + 5 * 3_600_000);
  const [date, setDate] = useState(local.toISOString().slice(0, 10));
  const [hour, setHour] = useState((local.getUTCHours() + 2) % 24);
  const [preview, setPreview] = useState<{ amount: number; newEnd: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!["CONFIRMED", "READY", "ACTIVE"].includes(b.status)) return null;
  if (b.returnMethod === "COLLECTION") return <p className="text-muted">{t("ext.collection")}</p>;
  const pending = b.custody.extensions.find((e) => e.status === "HELD");
  const newEnd = pkToUtc(date, hour).toISOString();

  const check = async () => {
    setErr(null);
    setPreview(null);
    try {
      setPreview(await api(`/bookings/${b.id}/extend-preview?newEnd=${encodeURIComponent(newEnd)}`));
    } catch (e) {
      setErr(errText(e));
    }
  };
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await postIdem<{ checkoutUrl: string | null }>(`/bookings/${b.id}/extend`, key.current, { newEnd });
      if (r.checkoutUrl) {
        const u = new URL(r.checkoutUrl);
        router.push(`${u.pathname}${u.search}`);
      } else router.refresh();
    } catch (e) {
      setErr(errText(e));
      key.current = newKey();
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {pending ? <Alert tone="pending">{t("ext.st.HELD")} · {pkDateTime(pending.newEnd)}</Alert> : (
        <>
          <fieldset className="flex flex-wrap items-end gap-2">
            <legend className="mb-1.5 text-sm font-semibold">{t("ext.newEnd")}</legend>
            <input type="date" aria-label={t("ext.date")} className={`${inputStyles} w-auto flex-1`} min={local.toISOString().slice(0, 10)} value={date}
              onChange={(e) => { if (e.target.value) { setDate(e.target.value); setPreview(null); } }} />
            <select aria-label={t("ext.time")} className={`${inputStyles} w-auto flex-1`} value={hour} onChange={(e) => { setHour(Number(e.target.value)); setPreview(null); }}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
            </select>
            <Button variant="ghost" className="min-h-12" onClick={check}>{t("ext.check")}</Button>
          </fieldset>
          {preview && (
            <div className="space-y-2" aria-live="polite">
              <p>{preview.amount ? fmt(t("ext.extra"), { amount: money(preview.amount) }) : t("ext.free")}</p>
              <Button onClick={go} disabled={busy}>{t("ext.confirm")}</Button>
            </div>
          )}
        </>
      )}
      {err && <Alert tone="error">{err}</Alert>}
      {b.custody.extensions.length > 0 && (
        <ul className="text-sm text-muted">
          {b.custody.extensions.map((e) => <li key={e.id}>{pkDateTime(e.oldEnd)} → {pkDateTime(e.newEnd)} · <span dir="ltr">{money(e.amount)}</span> · {t(`ext.st.${e.status}` as MessageKey)}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Claims raised by the supplier: amounts, evidence, replies, accept, and the final decision. */
export function Disputes({ b }: { b: BookingView }) {
  if (!b.custody.disputes.length) return null;
  return <>{b.custody.disputes.map((d) => <DisputeCard key={d.id} b={b} d={d} />)}</>;
}

function DisputeCard({ b, d }: { b: BookingView; d: Dispute }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());

  const send = async (accept: boolean) => {
    if (accept && !window.confirm(fmt(t("dp.acceptConfirm"), { amount: money(d.heldAmount) }))) return;
    setBusy(true);
    setErr(null);
    try {
      const next = await postIdem<BookingView>(`/disputes/${d.id}/responses`, key.current, { message: msg.trim() || (accept ? "I accept the claim." : ""), accept });
      qc.setQueryData(["booking", b.id], next);
      setMsg("");
    } catch (e) {
      setErr(errText(e));
    } finally {
      key.current = newKey();
      setBusy(false);
    }
  };
  const addPhoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      await uploadEvidence(`/bookings/${b.id}/evidence?disputeId=${d.id}`, f);
      qc.invalidateQueries({ queryKey: ["booking", b.id] });
    } catch (e) {
      setErr(errText(e));
    }
  };

  return (
    <Card className="space-y-4">
      <h2 className="font-bold">{t("dp.title")}</h2>
      <p>{d.reason}</p>
      <ul className="text-sm">
        <li>{fmt(t("dp.requested"), { amount: money(d.requestedAmount) })}</li>
        <li>{fmt(t("dp.held"), { amount: money(d.heldAmount) })}</li>
        {d.excessAmount > 0 && <li className="text-muted">{fmt(t("dp.excess"), { amount: money(d.excessAmount) })}</li>}
      </ul>
      <Photos ids={d.evidenceIds} />
      {d.responses.length > 0 && (
        <ol className="space-y-1 border-s-2 border-line ps-3 text-sm">
          {d.responses.map((r, i) => <li key={i}><span className="font-medium">{t(`dp.from.${r.role}` as MessageKey)}:</span> {r.message} <span className="text-muted">{pkDateTime(r.at)}</span></li>)}
        </ol>
      )}
      {d.status === "RESOLVED" ? (
        <Alert tone="success">
          <p>{fmt(t("dp.decided"), { award: money(d.awardedAmount ?? 0), back: money(d.heldAmount - (d.awardedAmount ?? 0)) })}</p>
          <p>{t(`dp.by.${d.resolution}` as MessageKey)} {d.decisionReason}</p>
        </Alert>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted">{fmt(t("dp.deadline"), { when: pkDateTime(d.responseDeadline) })}</p>
          <label className="block space-y-1.5 text-sm">
            <span className="font-semibold">{t("dp.reply")}</span>
            <textarea className={`${inputStyles} py-2.5`} rows={3} maxLength={1000} value={msg} onChange={(e) => setMsg(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => send(false)} disabled={busy || !msg.trim()}>{t("dp.send")}</Button>
            <Button variant="ghost" onClick={() => send(true)} disabled={busy}>{t("dp.accept")}</Button>
            <FileButton accept="image/jpeg,image/png,image/webp" onChange={(e) => addPhoto(e.target.files?.[0])}>{t("dp.photo")}</FileButton>
          </div>
        </div>
      )}
      {err && <Alert tone="error">{err}</Alert>}
    </Card>
  );
}
