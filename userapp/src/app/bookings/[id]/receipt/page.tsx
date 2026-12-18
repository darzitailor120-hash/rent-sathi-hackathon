"use client";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { invoiceUrl, type BookingView, type Money, type PaymentMethod } from "@/lib/booking";
import { money, pkDateTime } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/components/i18n-provider";
import { BackLink } from "@/components/page-head";
import { Alert, Button, buttonStyles, PageLoading } from "@/components/ui";
import { Row } from "@/components/availability";

type Receipt = {
  reference: string; issuedAt: string; status: string;
  supplier: { name: string; city: string; area: string };
  renter: { name: string };
  period: { start: string; end: string };
  lines: BookingView["lines"]; money: Money; payments: BookingView["payments"]; refunds: BookingView["refunds"]; policyVersion: string;
  paymentMethod: PaymentMethod; invoiceNumber: string | null;
};

/** Printable receipt; the browser's print dialog saves it as PDF. */
export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const q = useQuery({ queryKey: ["receipt", id], queryFn: () => api<Receipt>(`/bookings/${id}/receipt`) });
  if (q.isError) return <Alert tone="error">{q.error.message}</Alert>;
  if (!q.data) return <PageLoading label={t("common.loading")} />;
  const r = q.data;
  const refunded = r.refunds.filter((x) => x.status === "SUCCEEDED").reduce((s, x) => s + x.amount, 0);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <BackLink href={`/bookings/${id}`}><bdi>{r.reference}</bdi></BackLink>
        <div className="flex flex-wrap gap-2">
          {r.invoiceNumber && <a className={buttonStyles({ variant: "ghost" })} href={invoiceUrl(id)} target="_blank" rel="noreferrer">{t("bk.invoice")}</a>}
          <Button onClick={() => window.print()}>{t("rc.print")}</Button>
        </div>
      </div>
      <article className="space-y-6 rounded-3xl border border-line bg-surface p-5 shadow-card sm:p-10 print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
          <div>
            <p className="font-heading font-extrabold text-primary">RentSathi</p>
            <h1 className="rs-title mt-1">{t("rc.title")}</h1>
          </div>
          <div className="text-sm sm:text-end">
            <p className="font-bold"><bdi>{r.reference}</bdi></p>
            {r.invoiceNumber && <p><bdi>{r.invoiceNumber}</bdi></p>}
            <p className="text-muted">{t("rc.issued")}: {pkDateTime(r.issuedAt)}</p>
            <p className="text-muted">{t(`bk.status.${r.status}` as MessageKey)} · {t(`pm.${r.paymentMethod}`)}</p>
          </div>
        </header>
        <div className="grid gap-5 text-sm sm:grid-cols-3 [&_p:first-child]:mb-1 [&_p:nth-child(2)]:font-semibold">
          <div><p className="text-muted">{t("bk.supplier")}</p><p>{r.supplier.name}</p><p>{r.supplier.area}, {r.supplier.city}</p></div>
          <div><p className="text-muted">{t("rc.renter")}</p><p>{r.renter.name}</p></div>
          <div><p className="text-muted">{t("rc.period")}</p><p>{pkDateTime(r.period.start)}</p><p>→ {pkDateTime(r.period.end)}</p></div>
        </div>
        <dl className="space-y-2.5 rounded-2xl bg-canvas p-5 print:bg-transparent print:p-0">
          {r.lines.map((l) => <Row key={l.listingId} label={`${l.quantity} × ${l.title}`} value={money(l.rent)} />)}
          {r.money.discount > 0 && <Row label={t("price.discount")} value={`− ${money(r.money.discount)}`} />}
          {r.money.deliveryFee > 0 && <Row label={t("co.deliveryFee")} value={money(r.money.deliveryFee)} />}
          {r.money.collectionFee > 0 && <Row label={t("co.collectionFee")} value={money(r.money.collectionFee)} />}
          <Row label={t("co.total")} value={money(r.money.total)} />
          <Row label={t("price.deposit")} value={money(r.money.deposit)} />
          <Row strong label={t("bk.total")} value={money(r.money.totalDue)} />
          {refunded > 0 && <Row label={t("bk.refunds")} value={`− ${money(refunded)}`} />}
        </dl>
        <p className="text-xs text-muted">{t("rc.policy")}: {r.policyVersion}. {t("co.depositNote")}</p>
      </article>
    </div>
  );
}
