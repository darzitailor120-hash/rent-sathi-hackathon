"use client";
import { ListingPhoto } from "@/components/workspace/thumb";
import Link from "next/link";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, Banknote, CalendarClock, CircleDot, ExternalLink, Mail, MapPin, Phone, Receipt, Scale, Store, Truck, UserRound,
} from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, PageLoading } from "@/components/ui";
import { ago, Avatar, Badge, DetailList, EmptyState, Panel, statusTone } from "@/components/workspace/kit";
import { api } from "@/lib/api";
import { money, pkTime } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Detail = {
  id: string; reference: string; status: string; paymentMethod: string; startAt: string; endAt: string; createdAt: string; confirmedAt: string | null;
  cancelledAt: string | null; cancelledByRole: string | null; cancelReason: string | null; handedOverAt: string | null; returnedAt: string | null; completedAt: string | null;
  outbound: string; returnMethod: string; rent: number; discount: number; deliveryFee: number; collectionFee: number; deposit: number; total: number; totalDue: number;
  policyVersion: string; hasAddress: boolean;
  renter: { id: string; name: string; email: string; status: string; createdAt: string };
  organization: { id: string; name: string; contactEmail: string; contactPhone: string; suspendedAt: string | null };
  branch: { name: string; city: string; area: string; addressLine: string };
  lines: { id: string; title: string; quantity: number; method: string; rent: number; deposit: number; slug: string; photo: string | null }[];
  events: { id: string; type: string; actor: string | null; createdAt: string }[];
  payments: { id: string; purpose: string; amount: number; provider: string; status: string; createdAt: string }[];
  refunds: { id: string; amount: number; reason: string; status: string; attempts: number; lastError: string | null; createdAt: string }[];
  disputes: { id: string; status: string; reason: string; requestedAmount: number; awardedAmount: number | null; createdAt: string }[];
};

const pretty = (s: string) => s.replace(/[_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export default function AdminBookingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useI18n();
  const q = useQuery({ queryKey: ["adm-booking", id], queryFn: () => api<Detail>(`/admin/bookings/${id}`) });
  const label = (key: string, fallback: string) => { const v = t(key as MessageKey); return v === key ? pretty(fallback) : v; };

  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>;
  const b = q.data;
  const days = Math.max(1, Math.round((+new Date(b.endAt) - +new Date(b.startAt)) / 3_600_000)) ;

  return (
    <div className="space-y-6">
      <Link href="/admin/bookings" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={16} className="rtl:-scale-x-100" aria-hidden />{t("mg.backBookings")}</Link>

      {/* Header */}
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><Badge tone="primary"><bdi>{b.reference}</bdi></Badge><Badge dot tone={statusTone(b.status)}>{t(`ov.bst.${b.status}` as MessageKey)}</Badge><Badge>{t(b.paymentMethod === "CASH" ? "mg.cash" : "mg.online")}</Badge></div>
          <h1 className="mt-3 font-heading text-2xl font-extrabold tracking-tight">{b.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")}</h1>
          <p className="mt-1 text-sm text-muted">{b.organization.name} → {b.renter.name} · {t("mg.created")} {pkTime(b.createdAt)}</p>
        </div>
        <div className="text-end">
          <p className="text-xs text-muted">{t("ov.col.total")}</p>
          <p className="font-heading text-3xl font-extrabold tabular-nums"><bdi>{money(b.total)}</bdi></p>
          {b.totalDue !== b.total && <p className="text-xs text-muted">{t("mg.dueNow")}: <bdi>{money(b.totalDue)}</bdi></p>}
        </div>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {/* Rental window */}
          <div className="grid gap-3 sm:grid-cols-3">
            {([[CalendarClock, t("mg.start"), pkTime(b.startAt)], [CalendarClock, t("mg.end"), pkTime(b.endAt)], [Truck, t("mg.handover"), `${pretty(b.outbound)} / ${pretty(b.returnMethod)}`]] as const).map(([Icon, k, v]) => (
              <div key={k} className="rounded-2xl border border-line bg-surface p-4 shadow-card"><p className="flex items-center gap-1.5 text-xs text-muted"><Icon size={14} aria-hidden />{k}</p><p className="mt-1 font-semibold">{v}</p></div>
            ))}
          </div>

          <Panel title={t("mg.items")} description={`${b.lines.length} · ${Math.round(days / 24) >= 1 ? `${Math.round(days / 24)} ${t("adm.day")}` : `${days} h`}`} bodyClassName="divide-y divide-line">
            {b.lines.map((l) => (
              <div key={l.id} className="flex items-center gap-4 px-5 py-4">
                <ListingPhoto path={l.photo} slug={l.slug} className="size-14 rounded-xl" />
                <div className="min-w-0 flex-1">
                  <Link href={`/equipment/${l.slug}`} target="_blank" className="inline-flex items-center gap-1 font-semibold hover:underline">{l.title}<ExternalLink size={13} className="text-muted" aria-hidden /></Link>
                  <p className="text-xs text-muted">{l.quantity} × · {pretty(l.method)} · {t("card.deposit")} <bdi>{money(l.deposit)}</bdi></p>
                </div>
                <span className="font-semibold tabular-nums"><bdi>{money(l.rent)}</bdi></span>
              </div>
            ))}
          </Panel>

          <Panel title={t("mg.payments")} bodyClassName="">
            {!b.payments.length && !b.refunds.length ? <EmptyState icon={Banknote} title={t("mg.noPayments")} /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead><tr className="border-b border-line bg-canvas/70 text-xs font-semibold tracking-wide text-muted uppercase">
                    <th className="px-5 py-3 text-start">{t("rf.col.purpose")}</th><th className="px-4 py-3 text-start">{t("ov.col.created")}</th><th className="px-4 py-3 text-start">{t("dash.status")}</th><th className="px-5 py-3 text-end">{t("rf.col.amount")}</th>
                  </tr></thead>
                  <tbody>
                    {b.payments.map((p) => (
                      <tr key={p.id} className="border-b border-line last:border-0">
                        <td className="px-5 py-3"><span className="flex items-center gap-2 font-medium"><Banknote size={15} className="text-success" aria-hidden />{label(`bk.purpose.${p.purpose}`, p.purpose)}</span><span className="text-xs text-muted">{p.provider}</span></td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted">{pkTime(p.createdAt)}</td>
                        <td className="px-4 py-3"><Badge dot tone={statusTone(p.status)}>{pretty(p.status.toLowerCase())}</Badge></td>
                        <td className="px-5 py-3 text-end font-semibold tabular-nums"><bdi>{money(p.amount)}</bdi></td>
                      </tr>
                    ))}
                    {b.refunds.map((r) => (
                      <tr key={r.id} className="border-b border-line last:border-0">
                        <td className="px-5 py-3"><span className="flex items-center gap-2 font-medium"><Receipt size={15} className="text-info" aria-hidden />{t("mg.refund")}</span><span className="text-xs text-muted">{pretty(r.reason)}{r.lastError ? ` · ${r.lastError}` : ""}</span></td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted">{pkTime(r.createdAt)}</td>
                        <td className="px-4 py-3"><Badge dot tone={statusTone(r.status)}>{pretty(r.status.toLowerCase())}</Badge></td>
                        <td className="px-5 py-3 text-end font-semibold text-info tabular-nums">−<bdi>{money(r.amount)}</bdi></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {b.disputes.length > 0 && (
            <Panel title={t("nav.disputes")} actions={<Link href="/admin/disputes" className="text-sm font-semibold text-primary hover:underline">{t("mg.openDisputes")}</Link>} bodyClassName="divide-y divide-line">
              {b.disputes.map((d) => (
                <div key={d.id} className="flex items-start gap-3 px-5 py-4 text-sm">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-pending-bg text-pending"><Scale size={16} aria-hidden /></span>
                  <div className="min-w-0 flex-1"><p className="font-medium">{d.reason}</p><p className="text-xs text-muted">{ago(d.createdAt)} · {t("dsp.col.requested")} <bdi>{money(d.requestedAmount)}</bdi>{d.awardedAmount != null && ` · ${t("dsp.col.award")} ${money(d.awardedAmount)}`}</p></div>
                  <Badge dot tone={d.status === "OPEN" ? "amber" : "green"}>{t(`dsp.${d.status}` as MessageKey)}</Badge>
                </div>
              ))}
            </Panel>
          )}

          <Panel title={t("mg.timeline")}>
            <ol className="relative space-y-4 border-s border-line ps-5">
              {b.events.map((e) => (
                <li key={e.id} className="relative text-sm">
                  <span aria-hidden className="absolute -start-[1.6rem] top-1 grid size-3 place-items-center rounded-full bg-primary ring-4 ring-surface" />
                  <p className="font-medium">{label(`bk.ev.${e.type}`, e.type)}</p>
                  <p className="text-xs text-muted">{pkTime(e.createdAt)}{e.actor ? ` · ${e.actor}` : ""}</p>
                </li>
              ))}
              {!b.events.length && <li className="text-sm text-muted"><CircleDot size={14} className="me-1 inline" aria-hidden />{t("mg.noEvents")}</li>}
            </ol>
          </Panel>
        </div>

        <div className="min-w-0 space-y-6">
          <Panel title={t("mg.money")}>
            <dl className="space-y-2.5 text-sm">
              {([[t("mg.rent"), b.rent], [t("mg.discount"), -b.discount], [t("mg.delivery"), b.deliveryFee], [t("mg.collection"), b.collectionFee], [t("card.deposit"), b.deposit]] as const)
                .filter(([, v]) => v !== 0).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="font-medium tabular-nums">{v < 0 ? "−" : ""}<bdi>{money(Math.abs(v))}</bdi></dd></div>
                ))}
              <div className="flex justify-between gap-3 border-t border-line pt-2.5 font-bold"><dt>{t("ov.col.total")}</dt><dd className="tabular-nums"><bdi>{money(b.total)}</bdi></dd></div>
            </dl>
          </Panel>

          <Panel title={t("ov.col.renter")}>
            <div className="mb-4 flex items-center gap-3"><Avatar name={b.renter.name} /><div className="min-w-0"><p className="truncate font-semibold">{b.renter.name}</p><p className="text-xs text-muted">{t("mg.joined")} {ago(b.renter.createdAt)}</p></div>
              {b.renter.status !== "ACTIVE" && <Badge tone="red">{t("mg.blocked")}</Badge>}</div>
            <DetailList items={[{ icon: Mail, label: t("prof.email"), value: <a href={`mailto:${b.renter.email}`} className="text-primary hover:underline"><bdi>{b.renter.email}</bdi></a> }]} />
            <Link href={`/admin/users?q=${encodeURIComponent(b.renter.email)}`} className="mt-3 inline-flex text-sm font-semibold text-primary hover:underline">{t("mg.manageUser")}</Link>
          </Panel>

          <Panel title={t("adm.col.supplier")}>
            <div className="mb-4 flex items-center gap-3"><Avatar name={b.organization.name} /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{b.organization.name}</p><p className="text-xs text-muted">{b.branch.name}</p></div>
              {b.organization.suspendedAt && <Badge tone="red">{t("mg.suspended")}</Badge>}</div>
            <DetailList items={[
              { icon: Phone, label: t("onb.contactPhone"), value: <a href={`tel:${b.organization.contactPhone}`} className="text-primary hover:underline"><bdi>{b.organization.contactPhone}</bdi></a> },
              { icon: Mail, label: t("onb.contactEmail"), value: <bdi>{b.organization.contactEmail}</bdi> },
              { icon: MapPin, label: t("mg.pickupAt"), value: `${b.branch.area}, ${b.branch.city}` },
              { icon: Store, label: t("mg.address"), value: b.branch.addressLine },
            ]} />
            <Link href={`/admin/suppliers/${b.organization.id}`} className="mt-3 inline-flex text-sm font-semibold text-primary hover:underline">{t("mg.viewSupplier")}</Link>
          </Panel>

          {b.cancelledAt && (
            <Alert tone="error">{t("ov.bst.CANCELLED")} {pkTime(b.cancelledAt)}{b.cancelledByRole && ` · ${pretty(b.cancelledByRole.toLowerCase())}`}{b.cancelReason && ` · ${b.cancelReason}`}</Alert>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted"><UserRound size={13} aria-hidden />{t("mg.privacyNote")}</p>
        </div>
      </div>
    </div>
  );
}
