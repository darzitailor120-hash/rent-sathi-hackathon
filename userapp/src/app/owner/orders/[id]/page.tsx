"use client";
import { CalendarClock, Download, HandCoins } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BOOKING_RULES } from "@rentsathi/shared";
import { pkDateTime } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { Thumb } from "@/components/workspace/thumb";
import { stepOf, when, type Photo } from "@/lib/tasks";
import { BackLink } from "@/components/page-head";
import { Alert, Button, buttonStyles, Card, Field, inputStyles, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import type { BookingView } from "@/lib/booking";
import { fmt, money, orderInvoiceUrl, pkTime, postIdem } from "@/lib/owner";
import { ChecklistForm, DisputePanel, InspectionActions, Inspections, type Custody } from "@/components/workspace/custody";
import { RentalTrack } from "@/components/track";
import { StatusBadge } from "@/components/workspace/status-badge";
import { NoShow, PrepChecklist, VanTasks } from "@/components/workspace/van";
import type { MessageKey } from "@/i18n/messages";

type OrderDetail = {
  id: string; reference: string; status: string; startAt: string; endAt: string; version: number;
  outbound: string; returnMethod: string;
  outboundSlot: { startsAt: string; endsAt: string } | null; returnSlot: { startsAt: string; endsAt: string } | null;
  lines: { listingId: string; title: string; quantity: number; rent: number; deposit: number; photo: Photo | null }[];
  money: { rent: number; discount: number; deliveryFee: number; collectionFee: number; deposit: number; total: number; totalDue: number };
  renter: { name: string };
  deliveryAddress: { line: string; area: string; city: string; contactName: string; contactPhone: string; notes?: string } | null;
  timeline: { type: string; at: string }[];
  refunds: { id: string; purpose: string; amount: number; status: string }[];
  units: { assetTag: string; listingId: string; state: string }[];
  cancelReason: string | null; cancelledByRole: string | null;
  custody: Custody;
} & Pick<BookingView, "paymentMethod" | "cash" | "invoiceNumber" | "payments">;
type Preview = { allowed: boolean; reason: string | null; refundTotal: number };

export default function OrderPage() {
  return <Order />;
}

function Order() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());

  const q = useQuery({ queryKey: ["order", id], queryFn: () => api<OrderDetail>(`/owner/orders/${id}`) });
  const preview = useQuery({ queryKey: ["order-preview", id], enabled: cancelOpen, queryFn: () => api<Preview>(`/owner/orders/${id}/cancel-preview`) });
  if (q.isError) return <Alert tone="error">{q.error.message}</Alert>;
  const o = q.data;
  if (!o) return <PageLoading label={t("common.loading")} />;

  const cashDue = o.cash?.dueAtPickup ?? 0;
  const cashBack = o.cash?.depositToReturn ?? 0;
  const paid = o.payments.some((p) => p.status === "SUCCEEDED");

  const refresh = () => {
    q.refetch();
    qc.invalidateQueries({ queryKey: ["orders"] });
  };

  const act = async (fn: () => Promise<OrderDetail>) => {
    setBusy(true);
    setErr(null);
    try {
      qc.setQueryData(["order", id], { ...o, ...(await fn()) });
      qc.invalidateQueries({ queryKey: ["orders"] });
      setCancelOpen(false);
      key.current = crypto.randomUUID();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      key.current = crypto.randomUUID();
      q.refetch();
    } finally {
      setBusy(false);
    }
  };

  const step = stepOf(o);
  const title = o.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ");
  return (
    <div className="rs-page">
      <BackLink href="/owner/orders">{t("ord.back")}</BackLink>
      <header className="mt-2 mb-8 flex flex-wrap items-center gap-x-5 gap-y-4">
        <Thumb photos={o.lines.map((l) => l.photo)} className="size-20 rounded-2xl sm:size-28" />
        <div className="min-w-0 flex-1 basis-60">
          <p className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted"><StatusBadge status={o.status} prefix="bs" /><bdi>{o.reference}</bdi></p>
          <h1 className="rs-workspace-title text-2xl! sm:text-3xl!" dir="auto">{title}</h1>
          <p className="mt-1.5 text-muted"><span dir="auto">{o.renter.name}</span> · {t(`pm.${o.paymentMethod}`)}</p>
        </div>
        {o.invoiceNumber && <a className={buttonStyles({ variant: "ghost" })} href={orderInvoiceUrl(o.id)} target="_blank" rel="noreferrer"><Download size={16} aria-hidden />{t("bk.invoice")}</a>}
      </header>
      <RentalTrack status={o.status} label={t("bk.progress")} name={(s) => t(`ord.track.${s}`)} />
      {err && <div className="mb-5"><Alert tone="error">{err}</Alert></div>}
      {o.cancelReason && <div className="mb-5"><Alert>{o.cancelReason}</Alert></div>}

      <div className="rs-split rs-split-work">
        <div>
          {["CONFIRMED", "READY"].includes(o.status) && o.outbound === "PICKUP" && o.returnMethod === "SELF_RETURN" && (
            <PickupTime key={o.version} order={o} onSaved={(updated) => {
              qc.setQueryData(["order", id], { ...o, ...updated });
              for (const queryKey of [["orders"], ["calendar"], ["booking", id], ["bookings"], ["availability"], ["order-preview", id]]) {
                void qc.invalidateQueries({ queryKey });
              }
            }} />
          )}
          {cashDue > 0 && (
            <section className="flex items-center gap-4 rounded-2xl bg-pending-bg p-5 text-pending">
              <HandCoins size={28} className="shrink-0" aria-hidden />
              <div className="min-w-0"><h2 className="font-bold">{fmt(t("ord.cash.t"), { amount: money(cashDue) })}</h2>
                <p className="text-sm">{fmt(t("ord.cash.d"), { rent: money(o.money.total), deposit: money(o.money.deposit) })}</p></div>
            </section>
          )}
          {cashBack > 0 && (
            <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-pending-bg p-5 text-pending">
              <HandCoins size={28} className="shrink-0" aria-hidden />
              <div className="min-w-0 flex-1 basis-56"><h2 className="font-bold">{fmt(t("ord.cash.return"), { amount: money(cashBack) })}</h2>
                <p className="text-sm">{t("ord.cash.returnHint")}</p></div>
              <Button disabled={busy} onClick={() => act(() => postIdem<OrderDetail>(`/owner/orders/${id}/deposit-returned`, key.current))}>{t("ord.cash.returned")}</Button>
            </section>
          )}
          {step === "WAIT_PAY" && <Alert tone="pending">{t("ord.waitPay")}</Alert>}
          {step === "PREPARE" && <PrepChecklist orderId={o.id} onDone={(r) => act(async () => r as OrderDetail)} />}
          <VanTasks orderId={o.id} status={o.status} onChange={() => q.refetch()} />
          {o.custody.disputes.map((d) => <DisputePanel key={d.id} d={d} onDone={() => q.refetch()} />)}
          {o.status === "READY" && <ChecklistForm key="handover" orderId={o.id} mode="handover" cashDue={cashDue} units={o.custody.units} onDone={refresh} />}
          {o.status === "ACTIVE" && (
            <ChecklistForm key={`return-${o.custody.outstanding}`} orderId={o.id} mode="return" units={o.custody.units.filter((u) => u.state === "OUT")} onDone={refresh} />
          )}
          {o.status === "INSPECTION" && <InspectionActions orderId={o.id} c={o.custody} deposit={o.money.deposit} onDone={refresh} />}

          <section aria-labelledby="order-details">
            <h2 id="order-details" className="rs-section-title">{t("ord.details")}</h2>
            <dl className="rs-trip">
              <div><dt>{t("td.out")}</dt><dd>{when(o.startAt, t)}</dd><dd className="text-sm font-normal text-muted">{t(`fm.${o.outbound}` as MessageKey)}{o.outboundSlot && ` · ${pkTime(o.outboundSlot.startsAt)}`}</dd></div>
              <div><dt>{t("td.back")}</dt><dd>{when(o.endAt, t)}</dd><dd className="text-sm font-normal text-muted">{t(`fm.${o.returnMethod}` as MessageKey)}{o.returnSlot && ` · ${pkTime(o.returnSlot.startsAt)}`}</dd></div>
            </dl>
            <ul className="divide-y divide-line">{o.lines.map((l) => (
              <li key={l.listingId} className="flex items-center gap-4 py-3.5">
                <Thumb photos={[l.photo]} className="size-14" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{l.quantity} × {l.title}</p>
                  <p className="text-sm text-muted" dir="ltr">{o.custody.units.filter((u) => u.listingId === l.listingId).map((u) => `${u.assetTag} (${t(`cu.unitState.${u.state}` as MessageKey)})`).join(", ")}</p>
                </div>
                <bdi className="font-semibold tabular-nums">{money(l.rent)}</bdi>
              </li>
            ))}</ul>
            {(o.outbound === "DELIVERY" || o.returnMethod === "COLLECTION") && (
              <p className="border-t border-line pt-4 text-sm"><strong>{t("ord.deliverTo")}:</strong> {o.deliveryAddress
                ? <>{o.deliveryAddress.line}, {o.deliveryAddress.area}, {o.deliveryAddress.city} · {o.deliveryAddress.contactName} <bdi>{o.deliveryAddress.contactPhone}</bdi>{o.deliveryAddress.notes && ` · ${o.deliveryAddress.notes}`}</>
                : t("ord.addressHidden")}</p>
            )}
          </section>
          <Inspections c={o.custody} />

          {["CONFIRMED", "READY", "ACTIVE"].includes(o.status) && (
            <div className="flex flex-wrap gap-2.5 border-t border-line pt-5">
              <NoShow orderId={o.id} onDone={() => q.refetch()} />
              {o.status !== "ACTIVE" && !cancelOpen && <Button variant="subtle" className="text-danger hover:bg-danger-bg" onClick={() => setCancelOpen(true)}>{t("ord.cancel")}</Button>}
            </div>
          )}

          {cancelOpen && (
            <Card className="space-y-4">
              <h2 className="font-bold">{t("ord.cancelTitle")}</h2>
              {preview.data && (preview.data.allowed ? <p>{paid ? fmt(t("ord.cancelNote"), { amount: money(preview.data.refundTotal) }) : t("ord.cancelNothing")}</p> : <Alert tone="error">{preview.data.reason}</Alert>)}
              <Field name="cancel-reason" label={t("ord.cancelReason")} minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" disabled={busy || reason.trim().length < 5 || !preview.data?.allowed}
                  onClick={() => act(() => postIdem<OrderDetail>(`/owner/orders/${id}/cancel`, key.current, { reason: reason.trim() }))}>
                  {t(paid ? "ord.cancelConfirm" : "ord.cancel")}
                </Button>
                <Button variant="ghost" onClick={() => setCancelOpen(false)}>{t("ord.keep")}</Button>
              </div>
            </Card>
          )}
        </div>
        <aside>
          <Card>
            <h2 className="mb-1 font-bold">{t("ord.money")}</h2>
            <dl className="rs-facts">
              <div><dt>{t("bk.method")}</dt><dd>{t(`pm.${o.paymentMethod}`)}</dd></div>
              {o.money.discount > 0 && <div><dt>{t("price.discount")}</dt><dd><bdi>− {money(o.money.discount)}</bdi></dd></div>}
              <div><dt>{t("ord.total")}</dt><dd><bdi>{money(o.money.total)}</bdi></dd></div>
              <div><dt>{t("ord.deposit")}</dt><dd><bdi>{money(o.money.deposit)}</bdi></dd></div>
              {o.refunds.map((r) => <div key={r.id}><dt>{t("ord.refunds")} · {t(cashBack > 0 && r.purpose === "DEPOSIT" && r.status === "PENDING" ? "bk.cash.returning" : (`rf.${r.status}` as MessageKey))}</dt><dd><bdi>{money(r.amount)}</bdi></dd></div>)}
            </dl>
          </Card>
          <Card>
            <h2 className="mb-4 font-bold">{t("ord.history")}</h2>
            <ol className="rs-timeline text-sm">
              {o.timeline.map((e, i) => <li key={i}><span className="inline-block font-medium first-letter:uppercase">{e.type.replace(/_/g, " ")}</span><span className="text-muted">{pkTime(e.at)}</span></li>)}
            </ol>
          </Card>
        </aside>
      </div>
    </div>
  );
}


function PickupTime({ order, onSaved }: { order: OrderDetail; onSaved: (updated: OrderDetail) => void }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<string>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, [open]);

  const earliest = Date.now() + BOOKING_RULES.ownerPickupLeadMinutes * 60_000;
  const local = new Date(earliest + 5 * 3_600_000).toISOString();
  const firstDay = local.slice(0, 10);
  const date = day ?? firstDay;
  const minimum = date === firstDay ? local.slice(11, 16) : "00:00";
  const time = selected || (date === firstDay ? minimum : "10:00");
  const quick = date === firstDay && time === minimum;
  const candidate = quick ? new Date(earliest) : new Date(`${date}T${time}:00+05:00`);
  const start = +candidate >= earliest && +candidate !== Date.parse(order.startAt) ? candidate : null;
  const end = start && new Date(+start + Date.parse(order.endAt) - Date.parse(order.startAt));
  const changeDay = (value?: string) => { setDay(value); setSelected(""); setError(""); };

  return (
    <Card className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CalendarClock className="shrink-0 text-primary" size={22} aria-hidden />
          <div>
            <h2 className="text-sm text-muted">{t("ord.pickupTime")}</h2>
            <p className="font-bold">{pkDateTime(order.startAt, locale)}</p>
          </div>
        </div>
        <Button variant="ghost" aria-expanded={open} disabled={busy} onClick={() => { changeDay(); setOpen(!open); }}>
          {t(open ? "common.cancel" : "ord.changePickup")}
        </Button>
      </div>
      {open && (
        <form className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault();
          if (!start || busy) return;
          setBusy(true);
          setError("");
          try {
            const updated = await postIdem<OrderDetail>(`/owner/orders/${order.id}/change-pickup`, crypto.randomUUID(), {
              startAt: quick ? "earliest" : start.toISOString(), version: order.version,
            });
            onSaved(updated);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}>
          <p className="text-sm text-muted sm:col-span-2">{t("ord.pickupHint")}</p>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t("when.date")}
            <input type="date" className={inputStyles} min={firstDay} required disabled={busy} value={date} onChange={(e) => changeDay(e.target.value)} />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t("when.time")} (PKT)
            <input type="time" className={inputStyles} required disabled={busy} min={minimum} step={60} value={time}
              onChange={(e) => { setSelected(e.target.value); setError(""); }} />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
            <p className="text-sm">{end ? <>{t("when.returns")} <strong>{pkDateTime(end, locale)}</strong></> : t("ord.chooseLater")}</p>
            <Button type="submit" disabled={!start || busy} loading={busy}>{t("ord.savePickup")}</Button>
          </div>
          {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
        </form>
      )}
    </Card>
  );
}
