"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { Clock3, ImageOff, Maximize2, MessageSquareText, Package, X } from "lucide-react";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { evidenceUrl, newKey, postIdem, uploadEvidence, type BookingView, type Dispute, type Inspection } from "@/lib/booking";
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

function InspectionPhoto({ id, label }: { id: string; label: string }) {
  const { t } = useI18n();
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="inline-flex items-center gap-2 text-xs text-muted"><ImageOff size={16} />{t("cu.photoUnavailable")}</span>;
  return (
    <Dialog.Root>
      <Dialog.Trigger type="button" aria-label={label} className="relative size-24 overflow-hidden rounded-xl border border-line bg-surface">
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated evidence */}
        <img src={evidenceUrl(id)} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
        <span className="absolute end-1 bottom-1 rounded-md bg-black/65 p-1 text-white"><Maximize2 size={14} aria-hidden /></span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75" />
        <Dialog.Content aria-describedby={undefined} className="fixed top-1/2 left-1/2 z-50 w-[94vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface p-4 text-ink">
          <div className="mb-3 flex items-center justify-between gap-3">
            <Dialog.Title className="font-bold wrap-anywhere">{label}</Dialog.Title>
            <Dialog.Close aria-label={t("common.close")} className="grid size-10 shrink-0 place-items-center rounded-full bg-canvas"><X size={18} /></Dialog.Close>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- authenticated evidence */}
          <img src={evidenceUrl(id)} alt={label} className="max-h-[70dvh] w-full rounded-xl object-contain" />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function InspectionCard({ bookingId, inspection: i, tag }: { bookingId: string; inspection: Inspection; tag: string }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const stage = t(`cu.stage.${i.stage}`);
  const save = async () => {
    setSaving(true);
    setErr("");
    try {
      const next = await api<BookingView>(`/bookings/${bookingId}/inspections/${i.unitId}/${i.stage.toLowerCase()}/note`, {
        method: "POST", body: JSON.stringify({ note: note.trim() }),
      });
      qc.setQueryData(["booking", bookingId], next);
      setEditing(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 text-sm">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base font-bold">{stage}</h4>
          <Pill className={i.condition === "OK" ? "bg-accent text-primary" : "bg-danger/10 text-danger"}>{t(`cu.cond.${i.condition}`)}</Pill>
        </div>
        <time className="mt-1 block text-xs text-muted" dateTime={i.at}>{pkDateTime(i.at, locale)}</time>
      </div>
      {(i.accessoriesExpected > 0 || i.accessoriesCounted > 0) && <p>{fmt(t("cu.accessories"), { n: i.accessoriesCounted, of: i.accessoriesExpected })}</p>}
      {i.meterReading && <p className="wrap-anywhere">{t("cu.meterLabel")} · {i.meterReading}</p>}
      {!!i.evidenceIds.length && <div className="flex flex-wrap gap-2">
        {i.evidenceIds.map((id, n) => <InspectionPhoto key={id} id={id} label={`${tag} · ${stage} · ${n + 1}/${i.evidenceIds.length}`} />)}
      </div>}
      {i.notes && <div><p className="mb-1 text-xs font-semibold text-muted">{t("cu.ownerNotes")}</p><p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{i.notes}</p></div>}
      <div className="mt-auto border-t border-line pt-3">
        {i.renterNote ? <div><p className="mb-1 text-xs font-semibold text-primary">{t("cu.yourNote")}</p><p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{i.renterNote}</p></div> : editing ? (
          <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (!saving && note.trim().length >= 3) void save(); }}>
            <label className="grid gap-2 text-sm font-semibold">{t("cu.yourNote")}
              <textarea autoFocus required disabled={saving} className={`${inputStyles} py-2.5 font-normal`} rows={3} maxLength={500} placeholder={t("cu.notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <span className="text-xs text-muted">{t("cu.noteOnce")} ({note.length}/500)</span>
            {err && <Alert tone="error">{err}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={saving} disabled={note.trim().length < 3 || saving}>{t("cu.save")}</Button>
              <Button type="button" variant="ghost" disabled={saving} onClick={() => { setEditing(false); setNote(""); setErr(""); }}>{t("common.cancel")}</Button>
            </div>
          </form>
        ) : <button type="button" className="flex min-h-9 items-center gap-2 text-start font-semibold text-primary hover:underline" onClick={() => setEditing(true)}>
          <MessageSquareText size={16} aria-hidden />{t("cu.addNote")}
        </button>}
      </div>
    </article>
  );
}

export function Checklists({ b }: { b: BookingView }) {
  const { t, locale } = useI18n();
  const c = b.custody;
  const units = new Map(c.units.map(u => [u.unitId, u]));
  const ids = [...new Set([...units.keys(), ...c.inspections.map(i => i.unitId)])];
  if (!ids.length) return null;
  return (
    <Card className="min-w-0 space-y-4 rounded-3xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-bold">{t("cu.units")} <span className="ms-1 rounded-full bg-accent px-2 py-1 text-xs text-primary">{ids.length}</span></h2>
        {c.outstanding > 0 && b.status === "ACTIVE" && <span className="text-sm text-pending">{fmt(t("cu.outstanding"), { n: c.outstanding })}</span>}
      </div>
      {c.claimDeadline && b.status === "INSPECTION" && (
        <p className="flex items-start gap-2 rounded-xl bg-canvas p-3 text-sm leading-5">
          <Clock3 size={17} className="mt-0.5 shrink-0 text-primary" aria-hidden />
          {fmt(t(b.money.deposit > 0 ? "cu.claimWindow" : "cu.claimOnly"), { when: pkDateTime(c.claimDeadline, locale) })}
        </p>
      )}
      {ids.map((id) => {
        const unit = units.get(id);
        const tag = unit?.assetTag ?? id;
        const records = c.inspections.filter(i => i.unitId === id).sort((a, b) => a.stage.localeCompare(b.stage));
        return (
          <section key={id} className="space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex min-w-0 items-center gap-2 font-bold"><Package size={18} className="shrink-0 text-primary" aria-hidden /><bdi className="wrap-anywhere">{tag}</bdi></h3>
              {unit && <Pill className="bg-accent text-primary">{t(`cu.unit.${unit.state}` as MessageKey)}</Pill>}
            </div>
            {!!records.length && <div className={`grid gap-3 ${records.length > 1 ? "sm:grid-cols-2" : ""}`}>
              {records.map(i => <InspectionCard key={i.id} bookingId={b.id} inspection={i} tag={tag} />)}
            </div>}
          </section>
        );
      })}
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
