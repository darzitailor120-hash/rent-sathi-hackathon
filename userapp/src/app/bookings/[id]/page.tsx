"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarPlus, ChevronRight, CircleCheck, CircleX, Download, HandCoins, MapPin, Phone, ReceiptText } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { countdown, invoiceUrl, newKey, postIdem, statusKey, STATUS_TONE, type BookingView, type PaymentSession } from "@/lib/booking";
import { fmt, money, pkDateTime } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/components/i18n-provider";
import { BackLink } from "@/components/page-head";
import { Alert, Button, buttonStyles, Card, Field, PageLoading, Pill } from "@/components/ui";
import { Row } from "@/components/availability";
import { Checklists, Disputes, Extend, PickupCode } from "@/components/custody";
import { Van } from "@/components/van";
import { RentalTrack } from "@/components/track";
import { Thumb } from "@/components/workspace/thumb";
import { Sheet } from "@/components/ui/sheet";
import { when, whenIn } from "@/lib/tasks";

type Preview = { allowed: boolean; reason: string | null; refundTotal: number; refunds: { purpose: string; amount: number }[] };

export default function BookingPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const router = useRouter();
  const justConfirmed = useSearchParams().get("confirmed") === "1";
  const qc = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelKey = useRef(newKey());
  const payKey = useRef(newKey());
  const cashKey = useRef(newKey());

  const q = useQuery({
    queryKey: ["booking", id],
    queryFn: () => api<BookingView>(`/bookings/${id}`),
    retry: (n, e) => !(e instanceof ApiRequestError && e.status === 404) && n < 2,
  });
  const preview = useQuery({
    queryKey: ["cancel-preview", id],
    enabled: cancelOpen,
    queryFn: () => api<Preview>(`/bookings/${id}/cancel-preview`),
  });
  const b = q.data;
  useEffect(() => {
    if (b?.status !== "HELD") return;
    const x = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(x);
  }, [b?.status]);

  if (q.isError) return <Alert tone="error">{t("bk.notFound")}</Alert>;
  if (!b) return <PageLoading label={t("common.loading")} />;

  const left = countdown(b.holdExpiresAt, now);
  const canCancel = ["HELD", "CONFIRMED", "READY"].includes(b.status);
  const paid = b.payments.some((p) => p.status === "SUCCEEDED");

  const pay = async () => {
    setBusy(true);
    try {
      const s = await postIdem<PaymentSession>(`/bookings/${b.id}/payment`, payKey.current);
      const u = new URL(s.checkoutUrl);
      router.push(`${u.pathname}${u.search}`);
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("search.error") });
      payKey.current = newKey();
      setBusy(false);
      q.refetch();
    }
  };

  const payOnPickup = async () => {
    setBusy(true);
    setMsg(null);
    try {
      qc.setQueryData(["booking", id], await postIdem<BookingView>(`/bookings/${b.id}/pay-on-pickup`, cashKey.current));
      qc.invalidateQueries({ queryKey: ["bookings"] });
      router.replace(`/bookings/${b.id}?confirmed=1`);
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("search.error") });
      cashKey.current = newKey();
      q.refetch();
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      const next = await postIdem<BookingView>(`/bookings/${b.id}/cancel`, cancelKey.current, reason.trim() ? { reason: reason.trim() } : {});
      qc.setQueryData(["booking", id], next);
      qc.invalidateQueries({ queryKey: ["bookings"] });
      setCancelOpen(false);
      setMsg({ tone: "success", text: t("bk.cancelled") });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("search.error") });
      cancelKey.current = newKey();
      q.refetch();
    } finally {
      setBusy(false);
    }
  };

  const title = b.lines.map((l) => (l.quantity > 1 || b.lines.length > 1 ? `${l.quantity} × ${l.title}` : l.title)).join(", ");
  const photos = b.lines.map((l) => l.photo);
  const late = b.status === "ACTIVE" && Date.parse(b.endAt) < now;
  const before = b.status === "CONFIRMED" || b.status === "READY";
  const ended = ["COMPLETED", "CANCELLED", "EXPIRED"].includes(b.status);
  const headline = b.status === "HELD" ? t("bk.row.pay")
    : b.status === "CONFIRMED" || b.status === "READY" ? fmt(t(`bk.next.CONFIRMED.${b.outbound}`), { when: whenIn(b.startAt, t) })
      : b.status === "ACTIVE" ? fmt(t(late ? "bk.next.late" : `bk.next.ACTIVE.${b.returnMethod}`), { when: whenIn(b.endAt, t) })
        : b.status === "DISPUTED" ? null : t(`bk.next.${b.status}`);
  const s = b.supplier;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <BackLink href="/bookings">{t("bk.title")}</BackLink>
      <header className="flex items-center gap-4 sm:gap-6">
        <Thumb photos={photos} className="size-24 self-start rounded-2xl sm:size-32" />
        <div className="min-w-0 space-y-2">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><Pill className={STATUS_TONE[b.status]}>{t(statusKey(b.status))}</Pill><bdi className="text-muted">{b.reference}</bdi></p>
          <h1 className="rs-title line-clamp-3">{title}</h1>
          <p className="text-sm text-muted">{s.name} · {s.area}, {s.city}</p>
        </div>
      </header>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {justConfirmed && b.invoiceNumber && canCancel && (
        <section role="status" className="flex items-center gap-4 rounded-3xl bg-success-bg p-5 text-success">
          <CircleCheck size={30} className="shrink-0" aria-hidden />
          <div className="min-w-0"><h2 className="text-lg font-bold">{t("bk.confirmed.t")}</h2><p>{t("bk.confirmed.d")}</p></div>
        </section>
      )}

      <RentalTrack status={b.status} label={t("bk.progress")} name={(x) => t(`bk.step.${x}`)} />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">
          {headline && (
            <section className="rs-next">
              <div className="space-y-1">
                <h2 className={`text-2xl leading-tight font-extrabold tracking-tight ${late ? "text-danger" : ""}`}>{headline}</h2>
                {late && <p>{t("bk.next.late.d")}</p>}
                {before && b.outbound === "DELIVERY" && <p>{t("bk.next.DELIVERY.d")}</p>}
                {b.status === "INSPECTION" && <p>{t("bk.next.INSPECTION.d")}</p>}
                {b.status === "HELD" && left && <p className="font-semibold tabular-nums text-pending">{left.ms > 0 ? fmt(t("pay.holdLeft"), { time: left.label }) : t("pay.holdGone")}</p>}
              </div>

              {b.status === "HELD" && left && left.ms > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Button size="large" onClick={pay} disabled={busy}>{t("bk.payNow")}</Button>
                  {b.outbound === "PICKUP" && <Button size="large" variant="ghost" onClick={payOnPickup} disabled={busy}>{t("bk.payOnPickup")}</Button>}
                </div>
              )}
              {b.custody.handoverCode && <PickupCode code={b.custody.handoverCode} />}
              {b.cash && b.cash.dueAtPickup > 0 && (
                <CashNote title={fmt(t("bk.cash.t"), { amount: money(b.cash.dueAtPickup) })}
                  text={fmt(t("bk.cash.d"), { rent: money(b.money.total), deposit: money(b.money.deposit) })} />
              )}
              {b.cash && b.cash.depositToReturn > 0 && <CashNote title={fmt(t("bk.cash.back"), { amount: money(b.cash.depositToReturn) })} />}

              {!ended && (
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <p className="flex min-w-0 flex-1 basis-56 items-start gap-2.5">
                    <MapPin size={19} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                    {before && b.outbound === "DELIVERY" && b.deliveryAddress
                      ? <span><span className="block text-sm text-muted">{t("bk.deliverTo")}</span>{b.deliveryAddress.line}, {b.deliveryAddress.area}, {b.deliveryAddress.city}<span className="block text-sm text-muted">{b.deliveryAddress.contactName} · <bdi>{b.deliveryAddress.contactPhone}</bdi></span></span>
                      : s.addressLine ? <span><span className="block text-sm text-muted">{t("bk.pickupAt")}</span>{s.branchName}, {s.addressLine}, {s.area}, {s.city}</span>
                        : <span>{s.area}, {s.city}. <span className="text-muted">{t("bk.pickupHidden")}</span></span>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {s.latitude !== undefined && <a className={buttonStyles({ variant: "ghost" })} target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${s.latitude}&mlon=${s.longitude}#map=17/${s.latitude}/${s.longitude}`}><MapPin size={16} aria-hidden />{t("bk.map")}</a>}
                    {s.phone && <a className={buttonStyles({ variant: "ghost" })} href={`tel:${s.phone}`}><Phone size={16} aria-hidden /><bdi>{s.phone}</bdi></a>}
                  </div>
                </div>
              )}
              {ended && <Button asChild className="w-fit"><Link href={b.status === "COMPLETED" && b.lines.length === 1 ? `/equipment/${b.lines[0]!.slug}` : "/search"}>{t(b.status === "COMPLETED" && b.lines.length === 1 ? "bk.next.COMPLETED.cta" : "bk.next.again")}</Link></Button>}
            </section>
          )}

          <Disputes b={b} />

          <dl className="rs-trip bg-surface">
            <div><dt>{t("bk.start")}</dt><dd>{when(b.startAt, t)}</dd>{b.outboundSlot && <dd className="text-sm font-normal! text-muted">{t("co.outSlot")}: {when(b.outboundSlot.startsAt, t)}</dd>}</div>
            <div><dt>{t("bk.end")}</dt><dd>{when(b.endAt, t)}</dd>{b.returnSlot && <dd className="text-sm font-normal! text-muted">{t("co.retSlot")}: {when(b.returnSlot.startsAt, t)}</dd>}</div>
          </dl>

          {b.lines.length > 1 && (
            <section>
              <h2 className="mb-2 text-xl font-bold">{t("bk.items")}</h2>
              <ul className="divide-y divide-line">{b.lines.map((l) => (
                <li key={l.listingId} className="flex items-center gap-4 py-3"><Thumb photos={[l.photo]} className="size-14" />
                  <Link href={`/equipment/${l.slug}`} className="min-w-0 flex-1 font-semibold hover:text-primary">{l.quantity} × {l.title}</Link></li>
              ))}</ul>
            </section>
          )}
          <Van b={b} />
          <Checklists b={b} />
        </div>

        <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:sticky lg:top-24">
          <Card className="space-y-4">
            <h2 className="font-bold">{t("bk.pricing")}</h2>
            <dl className="space-y-2 text-sm">
              {b.lines.map((l) => <Row key={l.listingId} label={`${l.quantity} × ${l.title}`} value={money(l.rent)} />)}
              {b.money.discount > 0 && <Row label={t("price.discount")} value={`− ${money(b.money.discount)}`} />}
              {b.money.deliveryFee > 0 && <Row label={t("co.deliveryFee")} value={money(b.money.deliveryFee)} />}
              {b.money.collectionFee > 0 && <Row label={t("co.collectionFee")} value={money(b.money.collectionFee)} />}
              <Row label={t("price.deposit")} value={money(b.money.deposit)} />
              <Row strong label={t("bk.total")} value={money(b.money.totalDue)} />
            </dl>
            {b.payments.length > 0 && (
              <MoneyList title={t("bk.payments")} note={t(`pm.${b.paymentMethod}`)} rows={b.payments.map((p) => ({
                label: t(`bk.purpose.${p.purpose}`), amount: p.amount,
                state: p.method === "CASH" && p.status === "PENDING" ? t("bk.cash.due") : t(`bk.pstatus.${p.status}`),
              }))} />
            )}
            {b.refunds.length > 0 && (
              <MoneyList title={t("bk.refunds")} rows={b.refunds.map((r) => ({
                label: t(`bk.purpose.${r.purpose}`), amount: r.amount,
                state: b.cash && b.cash.depositToReturn > 0 && r.purpose === "DEPOSIT" && r.status === "PENDING" ? t("bk.cash.returning") : t(`bk.rstatus.${r.status}`),
              }))} />
            )}
          </Card>

          <nav aria-label={t("bk.manage")}>
            {["CONFIRMED", "READY", "ACTIVE"].includes(b.status) && (
              <Sheet title={t("ext.title")} closeLabel={t("common.close")} trigger={<button type="button" className="rs-action"><CalendarPlus size={19} aria-hidden />{t("bk.extendCta")}<ChevronRight size={17} className="rtl:-scale-x-100" aria-hidden /></button>}>
                <Extend b={b} />
              </Sheet>
            )}
            {b.invoiceNumber && <a className="rs-action" href={invoiceUrl(b.id)} target="_blank" rel="noreferrer"><Download size={19} aria-hidden />{t("bk.invoice")}<ChevronRight size={17} className="rtl:-scale-x-100" aria-hidden /></a>}
            {paid && <Link className="rs-action" href={`/bookings/${b.id}/receipt`}><ReceiptText size={19} aria-hidden />{t("bk.receipt")}<ChevronRight size={17} className="rtl:-scale-x-100" aria-hidden /></Link>}
            {canCancel && (
              <Sheet title={t("bk.cancelTitle")} closeLabel={t("common.close")} open={cancelOpen} onOpenChange={setCancelOpen}
                trigger={<button type="button" className="rs-action text-danger"><CircleX size={19} aria-hidden />{t("bk.cancel")}<ChevronRight size={17} className="rtl:-scale-x-100" aria-hidden /></button>}>
                <div className="space-y-5">
                  {preview.data ? (
                    preview.data.allowed ? <p>{paid ? fmt(t("bk.cancelRefund"), { amount: money(preview.data.refundTotal) }) : t("bk.cancelNothing")}</p> : <Alert tone="error">{preview.data.reason}</Alert>
                  ) : <p className="text-muted">{t("common.loading")}</p>}
                  <Field name="cancel-reason" label={t("bk.cancelReason")} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                  <div className="grid gap-2">
                    <Button size="large" variant="danger" onClick={cancel} disabled={busy || !preview.data?.allowed}>{t("bk.cancelConfirm")}</Button>
                    <Button size="large" variant="ghost" onClick={() => setCancelOpen(false)}>{t("bk.keep")}</Button>
                  </div>
                </div>
              </Sheet>
            )}
          </nav>

          <details>
            <summary className="min-h-11 py-2 font-semibold">{t("bk.timeline")}</summary>
            <ol className="rs-timeline pt-3 text-sm">
              {b.timeline.map((e, i) => (
                <li key={i}><span className="font-medium">{t(`bk.ev.${e.type}` as MessageKey) ?? e.type}</span><span className="text-muted">{pkDateTime(e.at)}</span></li>
              ))}
            </ol>
          </details>
        </aside>
      </div>
    </div>
  );
}

function CashNote({ title, text }: { title: string; text?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-pending-bg p-4 text-pending">
      <HandCoins size={26} className="shrink-0" aria-hidden />
      <div className="min-w-0"><h3 className="font-bold">{title}</h3>{text && <p className="mt-0.5 text-sm">{text}</p>}</div>
    </div>
  );
}

function MoneyList({ title, note, rows }: { title: string; note?: string; rows: { label: string; amount: number; state: string }[] }) {
  return (
    <div className="border-t border-line pt-4 text-sm">
      <h3 className="mb-2 flex justify-between gap-3 font-bold">{title}{note && <span className="font-medium text-muted">{note}</span>}</h3>
      <ul className="space-y-1.5">
        {rows.map((r, i) => <li key={i} className="flex justify-between gap-3"><span className="text-muted">{r.label} · {r.state}</span><bdi className="font-semibold">{money(r.amount)}</bdi></li>)}
      </ul>
    </div>
  );
}
