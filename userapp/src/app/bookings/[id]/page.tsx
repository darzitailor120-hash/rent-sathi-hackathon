"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarCheck, CalendarClock, CalendarPlus, ChevronDown, ChevronRight, CircleCheck, CircleX, Download, HandCoins, Hash, History, MapPin, PackageCheck, Phone, ReceiptText, Store, Truck, Undo2, Wallet, type LucideIcon } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { countdown, invoiceUrl, newKey, postIdem, statusKey, STATUS_TONE, type BookingView } from "@/lib/booking";
import { fmt, money, pkDateTime } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/components/i18n-provider";
import { BackLink } from "@/components/page-head";
import { Alert, Button, buttonStyles, Field, PageLoading, Pill } from "@/components/ui";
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
  const cashKey = useRef(newKey());

  const q = useQuery({
    queryKey: ["booking", id],
    refetchInterval: (query) => ["CONFIRMED", "READY"].includes(query.state.data?.status ?? "") ? 30000 : false,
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

  const actionClass = "flex w-full items-center gap-3 px-4 py-3.5 text-start font-semibold transition-colors hover:bg-canvas";
  const actionIcon = "grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-primary";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <BackLink href="/bookings">{t("bk.title")}</BackLink>

      {/* Booking header */}
      <header className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card sm:gap-6 sm:p-5">
        <Thumb photos={photos} className="size-20 shrink-0 self-start rounded-2xl sm:size-24" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Pill className={STATUS_TONE[b.status]}>{t(statusKey(b.status))}</Pill>
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-xs text-muted"><Hash size={12} aria-hidden /><bdi>{b.reference}</bdi></span>
          </p>
          <h1 className="line-clamp-2 font-heading text-2xl leading-tight font-extrabold tracking-tight sm:text-3xl">{title}</h1>
          <p className="flex items-center gap-1.5 text-sm text-muted"><Store size={15} className="shrink-0" aria-hidden />{s.name} · {s.area}, {s.city}</p>
        </div>
      </header>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {justConfirmed && b.invoiceNumber && canCancel && (
        <section role="status" className="flex flex-wrap items-center gap-4 rounded-3xl border border-success/20 bg-gradient-to-r from-success-bg to-success-bg/40 p-5 text-success">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-success text-white"><CircleCheck size={26} aria-hidden /></span>
          <div className="min-w-0 flex-1 basis-52"><h2 className="font-heading text-lg font-bold">{t("bk.confirmed.t")}</h2><p className="text-sm">{t("bk.confirmed.d")}</p></div>
          <a href={invoiceUrl(b.id)} target="_blank" rel="noreferrer" className={`${buttonStyles({ variant: "ghost" })} max-sm:w-full`}><Download size={16} aria-hidden />{t("bk.invoice")}</a>
        </section>
      )}

      <RentalTrack status={b.status} label={t("bk.progress")} name={(x) => t(`bk.step.${x}`)} />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
          {headline && (
            <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
              <div className="flex items-start gap-4 bg-gradient-to-br from-accent to-accent/30 px-5 py-5 sm:px-6">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-fg shadow-card">
                  {b.status === "ACTIVE" ? <Undo2 size={21} aria-hidden /> : ended ? <CircleCheck size={21} aria-hidden /> : b.outbound === "DELIVERY" ? <Truck size={21} aria-hidden /> : <PackageCheck size={21} aria-hidden />}
                </span>
                <div className="min-w-0 space-y-1">
                  <h2 className={`font-heading text-xl leading-tight font-extrabold tracking-tight sm:text-2xl ${late ? "text-danger" : ""}`}>{headline}</h2>
                  {late && <p className="text-sm">{t("bk.next.late.d")}</p>}
                  {before && b.outbound === "DELIVERY" && <p className="text-sm text-muted">{t("bk.next.DELIVERY.d")}</p>}
                  {b.status === "INSPECTION" && b.money.deposit > 0 && <p className="text-sm text-muted">{t("bk.next.INSPECTION.d")}</p>}
                  {b.status === "HELD" && left && <p className="text-sm font-semibold tabular-nums text-pending">{left.ms > 0 ? fmt(t("pay.holdLeft"), { time: left.label }) : t("pay.holdGone")}</p>}
                </div>
              </div>

              <div className="space-y-4 p-5 sm:p-6">
                {b.status === "HELD" && left && left.ms > 0 && <Button size="large" onClick={payOnPickup} loading={busy}>{t("bk.payOnPickup")}</Button>}
                {b.custody.handoverCode && <PickupCode code={b.custody.handoverCode} />}
                {b.cash && b.cash.dueAtPickup > 0 && (
                  <CashNote title={fmt(t("bk.cash.t"), { amount: money(b.cash.dueAtPickup) })}
                    text={fmt(t("bk.cash.d"), { rent: money(b.money.total), deposit: money(b.money.deposit) })} />
                )}
                {b.cash && b.cash.depositToReturn > 0 && <CashNote title={fmt(t("bk.cash.back"), { amount: money(b.cash.depositToReturn) })} />}

                {!ended && (
                  <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-canvas p-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-primary shadow-card"><MapPin size={19} aria-hidden /></span>
                    <p className="min-w-0 flex-1 basis-56 text-sm">
                      {before && b.outbound === "DELIVERY" && b.deliveryAddress
                        ? <><span className="block text-xs text-muted">{t("bk.deliverTo")}</span><span className="font-semibold">{b.deliveryAddress.line}, {b.deliveryAddress.area}, {b.deliveryAddress.city}</span><span className="block text-muted">{b.deliveryAddress.contactName} · <bdi>{b.deliveryAddress.contactPhone}</bdi></span></>
                        : s.addressLine ? <><span className="block text-xs text-muted">{t("bk.pickupAt")}</span><span className="font-semibold">{s.branchName}, {s.addressLine}, {s.area}, {s.city}</span></>
                          : <>{s.area}, {s.city}. <span className="text-muted">{t("bk.pickupHidden")}</span></>}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {s.latitude !== undefined && <a className={buttonStyles({ variant: "ghost" })} target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${s.latitude}&mlon=${s.longitude}#map=17/${s.latitude}/${s.longitude}`}><MapPin size={16} aria-hidden />{t("bk.map")}</a>}
                      {s.phone && <a className={buttonStyles()} href={`tel:${s.phone}`}><Phone size={16} aria-hidden /><bdi>{s.phone}</bdi></a>}
                    </div>
                  </div>
                )}
                {ended && <Button asChild className="w-fit"><Link href={b.status === "COMPLETED" && b.lines.length === 1 ? `/equipment/${b.lines[0]!.slug}` : "/search"}>{t(b.status === "COMPLETED" && b.lines.length === 1 ? "bk.next.COMPLETED.cta" : "bk.next.again")}</Link></Button>}
              </div>
            </section>
          )}

          <Disputes b={b} />

          {/* When: start and return */}
          <dl className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center">
            <TimeTile icon={CalendarClock} label={t("bk.start")} value={when(b.startAt, t)} sub={b.outboundSlot ? `${t("co.outSlot")}: ${when(b.outboundSlot.startsAt, t)}` : undefined} />
            <ArrowRight size={18} className="hidden justify-self-center text-muted sm:block rtl:-scale-x-100" aria-hidden />
            <TimeTile icon={CalendarCheck} label={t("bk.end")} value={when(b.endAt, t)} sub={b.returnSlot ? `${t("co.retSlot")}: ${when(b.returnSlot.startsAt, t)}` : undefined} />
          </dl>

          {b.lines.length > 1 && (
            <section className="rounded-3xl border border-line bg-surface p-5 shadow-card sm:p-6">
              <h2 className="mb-3 font-heading text-lg font-bold">{t("bk.items")}</h2>
              <ul className="divide-y divide-line">{b.lines.map((l) => (
                <li key={l.listingId} className="flex items-center gap-4 py-3"><Thumb photos={[l.photo]} className="size-14 rounded-xl" />
                  <Link href={`/equipment/${l.slug}`} className="min-w-0 flex-1 font-semibold hover:text-primary">{l.quantity} × {l.title}</Link></li>
              ))}</ul>
            </section>
          )}
          <Van b={b} />
          <Checklists b={b} />
        </div>

        <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:sticky lg:top-28">
          <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-lift">
            <h2 className="flex items-center gap-2 border-b border-line bg-canvas/60 px-5 py-4 font-heading text-lg font-bold"><Wallet size={18} className="text-primary" aria-hidden />{t("bk.pricing")}</h2>
            <div className="space-y-4 p-5">
              <dl className="space-y-2.5 text-sm">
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
            </div>
          </section>

          <nav aria-label={t("bk.manage")} className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
            {["CONFIRMED", "READY", "ACTIVE"].includes(b.status) && (
              <Sheet title={t("ext.title")} closeLabel={t("common.close")} trigger={<button type="button" className={actionClass}><span className={actionIcon}><CalendarPlus size={18} aria-hidden /></span>{t("bk.extendCta")}<ChevronRight size={17} className="ms-auto text-muted rtl:-scale-x-100" aria-hidden /></button>}>
                <Extend b={b} />
              </Sheet>
            )}
            {b.invoiceNumber && <a className={actionClass} href={invoiceUrl(b.id)} target="_blank" rel="noreferrer"><span className={actionIcon}><Download size={18} aria-hidden /></span>{t("bk.invoice")}<ChevronRight size={17} className="ms-auto text-muted rtl:-scale-x-100" aria-hidden /></a>}
            {paid && <Link className={actionClass} href={`/bookings/${b.id}/receipt`}><span className={actionIcon}><ReceiptText size={18} aria-hidden /></span>{t("bk.receipt")}<ChevronRight size={17} className="ms-auto text-muted rtl:-scale-x-100" aria-hidden /></Link>}
            {canCancel && (
              <Sheet title={t("bk.cancelTitle")} closeLabel={t("common.close")} open={cancelOpen} onOpenChange={setCancelOpen}
                trigger={<button type="button" className={`${actionClass} text-danger hover:bg-danger-bg/50`}><span className={`${actionIcon} bg-danger-bg text-danger`}><CircleX size={18} aria-hidden /></span>{t("bk.cancel")}<ChevronRight size={17} className="ms-auto text-danger/60 rtl:-scale-x-100" aria-hidden /></button>}>
                <div className="space-y-5">
                  {preview.data ? (
                    preview.data.allowed ? <p>{paid ? fmt(t("bk.cancelRefund"), { amount: money(preview.data.refundTotal) }) : t("bk.cancelNothing")}</p> : <Alert tone="error">{preview.data.reason}</Alert>
                  ) : <p className="text-muted">{t("common.loading")}</p>}
                  <Field name="cancel-reason" label={t("bk.cancelReason")} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                  <div className="grid gap-2">
                    <Button size="large" variant="danger" onClick={cancel} loading={busy} disabled={!preview.data?.allowed}>{t("bk.cancelConfirm")}</Button>
                    <Button size="large" variant="ghost" onClick={() => setCancelOpen(false)}>{t("bk.keep")}</Button>
                  </div>
                </div>
              </Sheet>
            )}
          </nav>

          <details className="group overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 font-semibold transition-colors hover:bg-canvas [&::-webkit-details-marker]:hidden">
              <span className={actionIcon}><History size={18} aria-hidden /></span>{t("bk.timeline")}
              <ChevronDown size={17} className="ms-auto text-muted transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <ol className="rs-timeline border-t border-line px-5 pt-4 pb-4 text-sm">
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

function TimeTile({ icon: Icon, label, value, sub }: { icon: LucideIcon; label: string; value: string; sub?: string }) {
  return (
    <div className="flex items-center gap-3.5 rounded-3xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary"><Icon size={20} aria-hidden /></span>
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted">{label}</dt>
        <dd className="font-heading text-lg leading-snug font-bold">{value}</dd>
        {sub && <dd className="text-xs text-muted">{sub}</dd>}
      </div>
    </div>
  );
}

function CashNote({ title, text }: { title: string; text?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-pending/25 bg-pending-bg p-4 text-pending">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface/70"><HandCoins size={22} aria-hidden /></span>
      <div className="min-w-0"><h3 className="font-bold">{title}</h3>{text && <p className="mt-0.5 text-sm">{text}</p>}</div>
    </div>
  );
}

function MoneyList({ title, note, rows }: { title: string; note?: string; rows: { label: string; amount: number; state: string }[] }) {
  return (
    <div className="border-t border-line pt-4 text-sm">
      <h3 className="mb-2.5 flex items-center justify-between gap-3 font-bold">{title}{note && <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-primary">{note}</span>}</h3>
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-3 py-2.5">
            <span className="min-w-0"><span className="block font-medium">{r.label}</span><span className="block text-xs text-muted">{r.state}</span></span>
            <bdi className="shrink-0 font-semibold">{money(r.amount)}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}
