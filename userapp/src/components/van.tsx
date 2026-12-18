"use client";
// The renter's view of van deliveries and collections, and picking a new time after a missed visit.
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { newKey, postIdem, type BookingView, type Slot } from "@/lib/booking";
import { pkDateTime } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "./i18n-provider";
import { Alert, Button, Card, inputStyles, Pill } from "./ui";

type VanTask = { id: string; direction: "OUTBOUND" | "RETURN"; status: string; failureReason: string | null; window: { startsAt: string; endsAt: string } | null };
const errText = (e: unknown) => (e instanceof ApiRequestError ? Object.values(e.body?.fieldErrors ?? {}).flat()[0] ?? e.body?.message ?? e.message : String(e));
const pkToday = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

export function Van({ b }: { b: BookingView }) {
  const { t } = useI18n();
  const usesVan = b.outbound === "DELIVERY" || b.returnMethod === "COLLECTION";
  const q = useQuery({ queryKey: ["van", b.id, b.status], enabled: usesVan, queryFn: () => api<{ items: VanTask[] }>(`/bookings/${b.id}/van`) });
  if (!usesVan || !q.data?.items.length) return null;
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">{t("van.title")}</h2>
      {q.data.items.map((task) => <VanRow key={`${task.id}-${task.status}`} b={b} task={task} onDone={() => q.refetch()} />)}
    </Card>
  );
}

function VanRow({ b, task, onDone }: { b: BookingView; task: VanTask; onDone: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(pkToday());
  const [err, setErr] = useState<string | null>(null);
  const key = useRef(newKey());
  const canMove = ["SCHEDULED", "FAILED"].includes(task.status)
    && (task.direction === "OUTBOUND" ? ["CONFIRMED", "READY"] : ["CONFIRMED", "READY", "ACTIVE"]).includes(b.status);
  const slots = useQuery({
    queryKey: ["van-slots", b.id, task.direction, date],
    enabled: open && !!date,
    queryFn: () => api<{ slots: Slot[] }>(`/bookings/${b.id}/reschedule-options?direction=${task.direction}&date=${date}`),
  });
  const pick = async (slotId: string) => {
    setErr(null);
    try {
      await postIdem(`/bookings/${b.id}/reschedule`, key.current, { direction: task.direction, slotId });
      setOpen(false);
      key.current = newKey();
      onDone();
      qc.invalidateQueries({ queryKey: ["booking", b.id] });
    } catch (e) {
      key.current = newKey();
      setErr(errText(e));
      slots.refetch();
    }
  };

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p><span className="font-semibold">{t(`van.${task.direction}` as MessageKey)}</span>{task.window && ` · ${pkDateTime(task.window.startsAt)}`}</p>
        <Pill className={task.status === "FAILED" ? "bg-danger-bg text-danger" : "bg-accent text-primary"}>{t(`van.st.${task.status}` as MessageKey)}</Pill>
      </div>
      {task.status === "FAILED" && <Alert tone="error">{t("van.failed")}{task.failureReason && ` ${task.failureReason}`}</Alert>}
      {canMove && !open && <Button variant="ghost" onClick={() => setOpen(true)}>{t("van.change")}</Button>}
      {open && (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="font-semibold">{t("van.date")}</span>
            <input type="date" min={pkToday()} className={inputStyles} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {slots.data?.slots.length === 0 && <p className="text-muted">{t("van.noSlots")}</p>}
          <div className="flex flex-wrap gap-2">
            {slots.data?.slots.map((s) => <Button key={s.id} variant="ghost" onClick={() => pick(s.id)}>{pkDateTime(s.startsAt)}</Button>)}
            <Button variant="ghost" onClick={() => setOpen(false)}>{t("van.keep")}</Button>
          </div>
        </div>
      )}
      {err && <Alert tone="error">{err}</Alert>}
    </div>
  );
}
