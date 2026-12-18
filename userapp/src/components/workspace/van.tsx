"use client";
// Order page pieces for phase 4b: the prep checklist before "ready", van tasks, rescheduling and no-shows.
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "../i18n-provider";
import { Alert, Button, Card, inputStyles } from "../ui";
import { api, ApiRequestError } from "@/lib/api";
import { pkTime, postIdem } from "@/lib/owner";
import { pkToday, send, type Task } from "@/lib/ops";
import type { MessageKey } from "@/i18n/messages";

const errText = (e: unknown) => (e instanceof ApiRequestError ? Object.values(e.body?.fieldErrors ?? {}).flat()[0] ?? e.message : e instanceof Error ? e.message : String(e));

/** Staff confirm the order was checked, packed and cleaned before it is marked ready. */
export function PrepChecklist({ orderId, onDone }: { orderId: string; onDone: (o: unknown) => void }) {
  const { t } = useI18n();
  const [c, setC] = useState({ unitsChecked: false, accessoriesPacked: false, cleaned: false });
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const all = c.unitsChecked && c.accessoriesPacked && c.cleaned;
  const box = (k: keyof typeof c, label: MessageKey) => (
    <label className="rs-choice text-sm font-semibold">
      <input type="checkbox" checked={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.checked })} />
      {t(label)}
    </label>
  );
  return (
    <Card className="w-full space-y-3 border-primary!">
      <h2 className="rs-section-title mb-1!">{t("prep.title")}</h2>
      {box("unitsChecked", "prep.units")}
      {box("accessoriesPacked", "prep.acc")}
      {box("cleaned", "prep.clean")}
      <label className="block space-y-1.5 text-sm">
        <span className="font-semibold">{t("prep.note")}</span>
        <input className={inputStyles} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <Alert tone="error">{err}</Alert>}
      <div>
        <Button size="large" disabled={!all || busy} onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            onDone(await api(`/owner/orders/${orderId}/ready`, { method: "POST", body: JSON.stringify({ ...c, ...(note.trim() ? { note: note.trim() } : {}) }) }));
          } catch (e) {
            setErr(errText(e));
          } finally {
            setBusy(false);
          }
        }}>{t("prep.confirm")}</Button>
      </div>
    </Card>
  );
}

type Staff = { userId: string; name: string };

/** Delivery and collection runs for an order, with the actions the van crew needs. */
export function VanTasks({ orderId, status, onChange }: { orderId: string; status: string; onChange: () => void }) {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ["order-tasks", orderId, status], queryFn: () => api<{ items: Task[]; staff: Staff[] }>(`/owner/orders/${orderId}/tasks`) });
  if (!q.data?.items.length) return null;
  return (
    <Card className="space-y-4">
      <h2 className="font-bold">{t("task.title")}</h2>
      {q.data.items.map((task) => <TaskRow key={`${task.id}-${task.status}`} orderId={orderId} task={task} staff={q.data.staff} bookingStatus={status} onChange={() => { q.refetch(); onChange(); }} />)}
    </Card>
  );
}

function TaskRow({ orderId, task, staff, bookingStatus, onChange }: { orderId: string; task: Task; staff: Staff[]; bookingStatus: string; onChange: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<null | "complete" | "fail" | "reschedule">(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (body: object) => {
    setBusy(true);
    setErr(null);
    try {
      await send(`/owner/tasks/${task.id}`, "POST", body);
      setMode(null);
      setText("");
      onChange();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const canMove = ["SCHEDULED", "FAILED"].includes(task.status) && (task.direction === "OUTBOUND" ? ["CONFIRMED", "READY"] : ["CONFIRMED", "READY", "ACTIVE"]).includes(bookingStatus);

  return (
    <div className="space-y-2 border-t border-line pt-3 text-sm first:border-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <span className="font-semibold">{t(`task.${task.direction}` as MessageKey)}</span>
          {task.window && ` · ${pkTime(task.window.startsAt)}`} · {t(`task.st.${task.status}` as MessageKey)}
          {task.failureReason && <span className="text-danger"> · {task.failureReason}</span>}
          {task.recipientName && <span className="text-muted"> · {t("task.recipient")}: {task.recipientName}</span>}
        </p>
        <label className="flex items-center gap-2">
          <span className="text-muted">{t("task.driver")}</span>
          <select className="min-h-11 min-w-0 rounded-xl border border-line bg-surface px-3" disabled={busy || task.status === "COMPLETED"} value={task.assigneeId ?? ""}
            onChange={(e) => e.target.value && act({ action: "assign", assigneeId: e.target.value })}>
            <option value="">{t("task.unassigned")}</option>
            {staff.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {task.status === "SCHEDULED" && <Button disabled={busy} onClick={() => act({ action: "dispatch" })}>{t("task.dispatch")}</Button>}
        {task.status === "DISPATCHED" && <Button disabled={busy} onClick={() => act({ action: "arrive" })}>{t("task.arrive")}</Button>}
        {task.status === "ARRIVED" && <Button disabled={busy} onClick={() => setMode("complete")}>{t("task.complete")}</Button>}
        {["DISPATCHED", "ARRIVED"].includes(task.status) && <Button variant="ghost" disabled={busy} onClick={() => setMode("fail")}>{t("task.fail")}</Button>}
        {canMove && <Button variant="ghost" disabled={busy} onClick={() => setMode("reschedule")}>{t("task.reschedule")}</Button>}
      </div>
      {task.status === "ARRIVED" && task.direction === "OUTBOUND" && <p className="text-muted">{t("task.handoverFirst")}</p>}
      {(mode === "complete" || mode === "fail") && (
        <div className="space-y-2">
          <label className="block space-y-1.5">
            <span className="font-semibold">{t(mode === "complete" ? "task.recipient" : "task.failReason")}</span>
            <input className={inputStyles} maxLength={mode === "complete" ? 80 : 300} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {mode === "fail" && <p className="text-muted">{t("task.failHint")}</p>}
          <div className="flex gap-2">
            <Button disabled={busy || text.trim().length < (mode === "complete" ? 2 : 5)}
              onClick={() => act(mode === "complete" ? { action: "complete", recipientName: text.trim() } : { action: "fail", reason: text.trim() })}>{t("task.save")}</Button>
            <Button variant="ghost" onClick={() => setMode(null)}>{t("task.cancel")}</Button>
          </div>
        </div>
      )}
      {mode === "reschedule" && <Reschedule orderId={orderId} direction={task.direction} onDone={() => { setMode(null); onChange(); }} onCancel={() => setMode(null)} />}
      {err && <Alert tone="error">{err}</Alert>}
    </div>
  );
}

function Reschedule({ orderId, direction, onDone, onCancel }: { orderId: string; direction: "OUTBOUND" | "RETURN"; onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [date, setDate] = useState(pkToday());
  const [err, setErr] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());
  const q = useQuery({
    queryKey: ["reschedule-options", orderId, direction, date],
    enabled: !!date,
    queryFn: () => api<{ slots: { id: string; startsAt: string; endsAt: string; remaining: number }[] }>(`/owner/orders/${orderId}/reschedule-options?direction=${direction}&date=${date}`),
  });
  const pick = async (slotId: string) => {
    setErr(null);
    try {
      await postIdem(`/owner/orders/${orderId}/reschedule`, key.current, { direction, slotId });
      onDone();
    } catch (e) {
      key.current = crypto.randomUUID();
      setErr(errText(e));
      q.refetch();
    }
  };
  return (
    <div className="space-y-2">
      <label className="block space-y-1.5">
        <span className="font-semibold">{t("task.date")}</span>
        <input type="date" min={pkToday()} className={inputStyles} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {q.data?.slots.length === 0 && <p className="text-muted">{t("task.noSlots")}</p>}
      <div className="flex flex-wrap gap-2">
        {q.data?.slots.map((s) => <Button key={s.id} variant="ghost" onClick={() => pick(s.id)}>{pkTime(s.startsAt)}</Button>)}
        <Button variant="ghost" onClick={onCancel}>{t("task.cancel")}</Button>
      </div>
      {err && <Alert tone="error">{err}</Alert>}
    </div>
  );
}

/** Records who didn't turn up. Kept on the history for review; no money moves. */
export function NoShow({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [party, setParty] = useState<"RENTER" | "OWNER">("RENTER");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  if (!open) return <Button variant="ghost" onClick={() => setOpen(true)}>{t("task.noShow")}</Button>;
  return (
    <Card className="w-full space-y-3 text-sm">
      <h2 className="font-bold">{t("task.noShow")}</h2>
      <p className="text-muted">{t("task.noShowHint")}</p>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">{t("task.party")}</legend>
        {(["RENTER", "OWNER"] as const).map((p) => (
          <label key={p} className="rs-choice font-semibold">
            <input type="radio" name="party" checked={party === p} onChange={() => setParty(p)} />
            {t(`task.party.${p}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <label className="block space-y-1.5">
        <span className="font-semibold">{t("task.note")}</span>
        <input className={inputStyles} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <Alert tone="error">{err}</Alert>}
      <div className="flex gap-2">
        <Button disabled={note.trim().length < 5} onClick={async () => {
          try {
            await send(`/owner/orders/${orderId}/no-show`, "POST", { party, note: note.trim() });
            setOpen(false);
            setNote("");
            onDone();
          } catch (e) {
            setErr(errText(e));
          }
        }}>{t("task.save")}</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>{t("task.cancel")}</Button>
      </div>
    </Card>
  );
}
