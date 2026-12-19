"use client";
import { ListingPhoto } from "@/components/workspace/thumb";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft, Banknote, Boxes, CalendarCheck, ExternalLink, FileText, History, Mail, MapPin, Phone, ShieldCheck, ShieldOff, Store,
} from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, PageLoading } from "@/components/ui";
import { ConfirmAction } from "@/components/workspace/confirm";
import { UserBlockButton } from "@/components/workspace/user-block";
import { ago, Avatar, Badge, DataTable, DetailList, EmptyState, Panel, Segmented, StatCard, statusTone, type Column } from "@/components/workspace/kit";
import { supplierState } from "@/components/workspace/supplier-state";
import { api, API_URL } from "@/lib/api";
import { fmt, money, pkTime } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Detail = {
  id: string; name: string; ownerType: string; contactEmail: string; contactPhone: string; approvalStatus: string; rejectionReason: string | null; suspendedAt: string | null; suspendedForDues?: boolean; createdAt: string;
  branches: { id: string; name: string; city: string; area: string; addressLine: string; serviceRadiusM: number }[];
  memberships: { role: string; user: { id: string; name: string; email: string; status: string; createdAt: string } }[];
  verificationFiles: { id: string; kind: string; mimeType: string; sizeBytes: number }[];
  listings: { id: string; slug: string; titleEn: string; status: string; dailyRate: number | null; updatedAt: string; category: { nameEn: string } | null; photo: string | null; _count: { units: number } }[];
  bookings: { id: string; reference: string; status: string; total: number; createdAt: string; startAt: string; renter: { name: string; email: string } }[];
  stats: { revenue: number; liveBookings: number; byStatus: { status: string; count: number }[] };
  history: { id: string; action: string; reason: string | null; actor: string | null; createdAt: string }[];
};
type Listing = Detail["listings"][number];
type Booking = Detail["bookings"][number];

export default function SupplierDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"listings" | "bookings" | "team" | "history">("listings");
  const q = useQuery({ queryKey: ["adm-supplier", id], queryFn: () => api<Detail>(`/admin/suppliers/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["adm-supplier", id] }); qc.invalidateQueries({ queryKey: ["adm-supplier-list"] }); qc.invalidateQueries({ queryKey: ["adm-users"] }); };

  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>;
  const s = q.data;
  const st = supplierState(s);
  const owner = s.memberships.find((m) => m.role === "OWNER")?.user;

  const listingCols: Column<Listing>[] = [
    { key: "t", header: t("adm.col.listing"), sort: (l) => l.titleEn, cell: (l) => (
      <span className="flex items-center gap-3">
        <ListingPhoto path={l.photo} slug={l.slug} className="size-10 rounded-lg" />
        <span className="min-w-0"><span className="block max-w-64 truncate font-semibold">{l.titleEn}</span><span className="block text-xs text-muted">{l.category?.nameEn ?? "—"}</span></span>
      </span>
    ) },
    { key: "rate", header: t("adm.col.rate"), hideBelow: "md", sort: (l) => l.dailyRate ?? 0, cell: (l) => <span className="tabular-nums"><bdi>{money(l.dailyRate)}</bdi></span> },
    { key: "units", header: t("ed.units"), hideBelow: "lg", sort: (l) => l._count.units, cell: (l) => <span className="tabular-nums">{l._count.units}</span> },
    { key: "upd", header: t("adm.col.updated"), hideBelow: "lg", sort: (l) => l.updatedAt, cell: (l) => <span className="text-muted">{ago(l.updatedAt)}</span> },
    { key: "st", header: t("dash.status"), cell: (l) => <Badge dot tone={statusTone(l.status)}>{t(`mg.ls.${l.status}` as MessageKey)}</Badge> },
    { key: "go", header: <span className="sr-only">{t("adm.open")}</span>, align: "end", cell: (l) => l.status === "PUBLISHED" ? <Link href={`/equipment/${l.slug}`} target="_blank" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">{t("mg.viewLive")}<ExternalLink size={13} aria-hidden /></Link> : null },
  ];
  const bookingCols: Column<Booking>[] = [
    { key: "ref", header: t("ov.col.booking"), sort: (b) => b.reference, cell: (b) => <span className="font-semibold text-primary"><bdi>{b.reference}</bdi></span> },
    { key: "renter", header: t("ov.col.renter"), cell: (b) => <span className="block"><span className="block font-medium">{b.renter.name}</span><span className="block max-w-48 truncate text-xs text-muted max-lg:hidden">{b.renter.email}</span></span> },
    { key: "start", header: t("mg.start"), hideBelow: "md", sort: (b) => b.startAt, cell: (b) => <span className="text-muted">{pkTime(b.startAt)}</span> },
    { key: "st", header: t("dash.status"), cell: (b) => <Badge dot tone={statusTone(b.status)}>{t(`ov.bst.${b.status}` as MessageKey)}</Badge> },
    { key: "total", header: t("ov.col.total"), align: "end", sort: (b) => b.total, cell: (b) => <span className="font-semibold tabular-nums"><bdi>{money(b.total)}</bdi></span> },
  ];

  return (
    <div className="space-y-6">
      <Link href="/admin/suppliers" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={16} className="rtl:-scale-x-100" aria-hidden />{t("mg.backSuppliers")}</Link>

      {s.suspendedAt && <Alert tone="error"><strong>{t("mg.suspendedBanner")}</strong> {fmt(t("mg.suspendedSince"), { when: pkTime(s.suspendedAt) })}{s.suspendedForDues && <> {t("mg.suspendedDues")}</>}</Alert>}

      {/* Header */}
      <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
        <Avatar name={s.name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h1 className="truncate font-heading text-2xl font-extrabold tracking-tight">{s.name}</h1><Badge dot tone={st.tone}>{t(st.key as "mg.st.active")}</Badge></div>
          <p className="mt-1 text-sm text-muted">{t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")} · {t("mg.joined")} {new Date(s.createdAt).toLocaleDateString("en-PK", { dateStyle: "medium" })} · {s.branches.map((b) => b.city).join(", ")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {s.suspendedAt ? (
            <ConfirmAction tone="primary" icon={ShieldCheck} path={`/admin/suppliers/${s.id}/reactivate`} onDone={refresh}
              title={fmt(t("mg.reactivateTitle"), { name: s.name })} body={t("mg.reactivateBody")} confirmLabel={t("mg.reactivate")}
              trigger={<Button><ShieldCheck size={16} aria-hidden />{t("mg.reactivate")}</Button>} />
          ) : (
            <ConfirmAction needReason icon={ShieldOff} path={`/admin/suppliers/${s.id}/suspend`} onDone={refresh}
              title={fmt(t("mg.suspendTitle"), { name: s.name })} body={t("mg.suspendBody")} confirmLabel={t("mg.suspend")}
              trigger={<Button variant="ghost" className="text-danger"><ShieldOff size={16} aria-hidden />{t("mg.suspend")}</Button>} />
          )}
          {s.approvalStatus === "SUBMITTED" && <Button variant="ghost" onClick={() => router.push("/admin/review")}>{t("mg.openReview")}</Button>}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={Banknote} label={t("mg.col.revenue")} value={money(s.stats.revenue)} hint={t("ov.t.allTime")} />
        <StatCard icon={CalendarCheck} tone="blue" label={t("ov.t.bookings")} value={s.bookings.length} hint={fmt(t("mg.liveCount"), { n: s.stats.liveBookings })} />
        <StatCard icon={Boxes} tone="green" label={t("ov.t.listings")} value={s.listings.length} hint={fmt(t("mg.publishedCount"), { n: s.listings.filter((l) => l.status === "PUBLISHED").length })} />
        <StatCard icon={MapPin} tone="amber" label={t("adm.sec.branches")} value={s.branches.length} hint={s.branches.map((b) => b.area).join(", ")} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <Panel bodyClassName="" title={<Segmented label={s.name} value={tab} onChange={setTab} items={[
            { key: "listings", label: t("ov.t.listings"), count: s.listings.length },
            { key: "bookings", label: t("ov.t.bookings"), count: s.bookings.length },
            { key: "team", label: t("mg.team"), count: s.memberships.length },
            { key: "history", label: t("mg.history"), count: s.history.length },
          ]} />}>
            {tab === "listings" && <DataTable label={t("ov.t.listings")} rows={s.listings} columns={listingCols} search={(l) => `${l.titleEn} ${l.category?.nameEn}`} empty={<EmptyState icon={Boxes} title={t("mg.noListings")} />} />}
            {tab === "bookings" && <DataTable label={t("ov.t.bookings")} rows={s.bookings} columns={bookingCols} onRowClick={(b) => router.push(`/admin/bookings/${b.id}`)} search={(b) => `${b.reference} ${b.renter.name} ${b.renter.email}`} empty={<EmptyState icon={CalendarCheck} title={t("ov.noBookings")} />} />}
            {tab === "team" && (
              <ul className="divide-y divide-line">
                {s.memberships.map((m) => (
                  <li key={m.user.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                    <Avatar name={m.user.name} />
                    <div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-semibold">{m.user.name}{m.user.status !== "ACTIVE" && <Badge tone="red">{t("mg.blocked")}</Badge>}</p><p className="truncate text-xs text-muted">{m.user.email} · {t(`role.${m.role}` as MessageKey)}</p></div>
                    <UserBlockButton user={m.user} onDone={refresh} />
                  </li>
                ))}
              </ul>
            )}
            {tab === "history" && (
              s.history.length === 0 ? <EmptyState icon={History} title={t("mg.noHistory")} /> : (
                <ol className="relative m-5 space-y-4 border-s border-line ps-5">
                  {s.history.map((h) => (
                    <li key={h.id} className="relative text-sm">
                      <span aria-hidden className={`absolute -start-[1.6rem] top-1 size-3 rounded-full ring-4 ring-surface ${/suspend|reject|block/.test(h.action) ? "bg-danger" : "bg-primary"}`} />
                      <p className="font-medium">{t(`mg.audit.${h.action}` as MessageKey) === `mg.audit.${h.action}` ? h.action : t(`mg.audit.${h.action}` as MessageKey)}</p>
                      <p className="text-xs text-muted">{pkTime(h.createdAt)}{h.actor ? ` · ${h.actor}` : ""}</p>
                      {h.reason && <p className="mt-1 rounded-lg bg-canvas px-3 py-2 text-xs">{h.reason}</p>}
                    </li>
                  ))}
                </ol>
              )
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-6">
          <Panel title={t("adm.sec.owner")}>
            {owner && (
              <div className="mb-4 flex items-center gap-3"><Avatar name={owner.name} /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{owner.name}</p><p className="text-xs text-muted">{t("role.OWNER")}</p></div>
                {owner.status !== "ACTIVE" && <Badge tone="red">{t("mg.blocked")}</Badge>}</div>
            )}
            <DetailList items={[
              { icon: Mail, label: t("adm.accountEmail"), value: owner && <a href={`mailto:${owner.email}`} className="text-primary hover:underline"><bdi>{owner.email}</bdi></a> },
              { icon: Mail, label: t("onb.contactEmail"), value: <bdi>{s.contactEmail}</bdi> },
              { icon: Phone, label: t("onb.contactPhone"), value: <a href={`tel:${s.contactPhone}`} className="text-primary hover:underline"><bdi>{s.contactPhone}</bdi></a> },
            ]} />
            {owner && <div className="mt-4"><UserBlockButton user={owner} onDone={refresh} full /></div>}
          </Panel>

          <Panel title={t("adm.sec.branches")} bodyClassName="divide-y divide-line">
            {s.branches.map((b) => (
              <div key={b.id} className="flex items-start gap-3 px-5 py-3.5 text-sm">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-primary"><Store size={16} aria-hidden /></span>
                <span className="min-w-0"><span className="block font-semibold">{b.name}</span><span className="block text-muted">{b.addressLine}, {b.area}, {b.city}</span><span className="block text-xs text-muted">{fmt(t("mg.radius"), { n: Math.round(b.serviceRadiusM / 1000) })}</span></span>
              </div>
            ))}
          </Panel>

          <Panel title={t("adm.documents")} bodyClassName="divide-y divide-line">
            {!s.verificationFiles.length && <p className="px-5 py-4 text-sm text-muted">{t("adm.noDocs")}</p>}
            {s.verificationFiles.map((f) => (
              <a key={f.id} href={`${API_URL}/admin/verification-files/${f.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 px-5 py-3.5 text-sm hover:bg-canvas">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-info-bg text-info"><FileText size={16} aria-hidden /></span>
                <span className="min-w-0 flex-1"><span className="block font-semibold">{t(`onb.kind.${f.kind}` as MessageKey)}</span><span className="block text-xs text-muted">{f.mimeType === "application/pdf" ? "PDF" : t("adm.image")} · {(f.sizeBytes / 1024).toFixed(0)} KB</span></span>
                <ExternalLink size={15} className="text-primary" aria-hidden />
              </a>
            ))}
          </Panel>
        </div>
      </div>
    </div>
  );
}
