"use client";
import { ApprovalSwitch } from "@/components/workspace/approval-switch";
import { ListingPhoto } from "@/components/workspace/thumb";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Boxes, Building2, CalendarDays, Check, CircleCheckBig, Clock3, ExternalLink, FileText, Mail, MapPin, PackageSearch, Phone, ShieldCheck,
  Store, Tag, UserRound, X,
} from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, inputStyles } from "@/components/ui";
import {
  ago, Avatar, Badge, DataTable, DetailList, EmptyState, PageHeader, Panel, SectionTitle, Segmented, Sheet, StatCard, statusTone, type Column,
} from "@/components/workspace/kit";
import { api, API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmt, money } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type OrgStatus = "SUBMITTED" | "APPROVED" | "REJECTED";
type ListingStatus = "IN_REVIEW" | "PUBLISHED" | "REJECTED";
type Supplier = {
  id: string; name: string; ownerType: string; contactEmail: string; contactPhone: string; updatedAt: string; createdAt: string; approvalStatus: OrgStatus;
  branches: { id: string; name: string; city: string; area: string }[];
  verificationFiles: { id: string; kind: string; mimeType: string; sizeBytes: number }[];
  memberships: { user: { name: string; email: string } }[];
};
type Review = {
  slug: string;
  id: string; titleEn: string; description: string; dailyRate: number | null; hourlyRate: number | null; deposit: number; status: ListingStatus;
  updatedAt: string; rejectionReason: string | null;
  organization: { name: string; approvalStatus: string }; branch: { city: string; area: string }; category: { nameEn: string } | null; photos: string[];
  _count: { units: number };
};

const ORG_STATUSES: OrgStatus[] = ["SUBMITTED", "APPROVED", "REJECTED"];
const LISTING_STATUSES: ListingStatus[] = ["IN_REVIEW", "PUBLISHED", "REJECTED"];

export default function ReviewPage() {
  const { t } = useI18n();
  const u = useMe().data!;
  const [tab, setTab] = useState<"suppliers" | "listings">("suppliers");
  const ok = u.platformRoles.includes("ADMIN");
  const sup = useQuery({ queryKey: ["adm-suppliers", "SUBMITTED"], enabled: ok, queryFn: () => api<{ items: Supplier[] }>("/admin/verifications?status=SUBMITTED") });
  const lst = useQuery({ queryKey: ["adm-listings", "IN_REVIEW"], enabled: ok, queryFn: () => api<{ items: Review[] }>("/admin/listings?status=IN_REVIEW") });
  // UI gate only; every admin API route checks the ADMIN role on the server.
  if (!ok) return <Alert tone="error">{t("admin.denied")}</Alert>;
  const nO = sup.data?.items.length;
  const nL = lst.data?.items.length;
  const oldest = [...(sup.data?.items ?? []), ...(lst.data?.items ?? [])].map((x) => x.updatedAt).sort()[0];

  return (
    <div>
      <PageHeader title={t("adm.queueTitle")} description={t("adm.queueLead")} actions={<ApprovalSwitch />} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon={ShieldCheck} label={t("adm.stat.total")} value={nO == null || nL == null ? "—" : nO + nL} hint={t((nO ?? 0) + (nL ?? 0) ? "adm.stat.totalHint" : "adm.stat.clear")} />
        <StatCard icon={Store} tone="amber" label={t("adm.suppliers")} value={nO ?? "—"} hint={t("adm.stat.ownersHint")} onClick={() => setTab("suppliers")} active={tab === "suppliers"} />
        <StatCard icon={PackageSearch} tone="blue" label={t("adm.listings")} value={nL ?? "—"} hint={t("adm.stat.listingsHint")} onClick={() => setTab("listings")} active={tab === "listings"} />
        <StatCard icon={Clock3} tone="red" label={t("adm.stat.oldest")} value={oldest ? ago(oldest) : "—"} hint={t("adm.stat.oldestHint")} />
      </div>
      <Panel bodyClassName="" title={
        <Segmented label={t("admin.title")} value={tab} onChange={setTab} items={[
          { key: "suppliers", label: t("adm.suppliers"), count: nO },
          { key: "listings", label: t("adm.listings"), count: nL },
        ]} />
      }>
        {tab === "suppliers" ? <Suppliers /> : <Listings />}
      </Panel>
    </div>
  );
}

function StatusFilter<S extends string>({ value, onChange, options }: { value: S; onChange: (s: S) => void; options: S[] }) {
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      {t("dash.status")}
      <select value={value} onChange={(e) => onChange(e.target.value as S)} className="h-10 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-primary">
        {options.map((s) => <option key={s} value={s}>{t(`adm.st.${s}` as MessageKey)}</option>)}
      </select>
    </label>
  );
}

/* ---------- Owner approvals ---------- */

function Suppliers() {
  const { t } = useI18n();
  const [status, setStatus] = useState<OrgStatus>("SUBMITTED");
  const [open, setOpen] = useState<Supplier | null>(null);
  const q = useQuery({ queryKey: ["adm-suppliers", status], queryFn: () => api<{ items: Supplier[] }>(`/admin/verifications?status=${status}`) });
  const cols: Column<Supplier>[] = [
    {
      key: "name", header: t("adm.col.business"), sort: (s) => s.name.toLowerCase(), cell: (s) => (
        <span className="flex items-center gap-3">
          <Avatar name={s.name} />
          <span className="min-w-0"><span className="block truncate font-semibold">{s.name}</span><span className="block text-xs text-muted">{t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")}</span></span>
        </span>
      ),
    },
    { key: "owner", header: t("adm.owner"), hideBelow: "md", cell: (s) => <span className="block min-w-0"><span className="block truncate font-medium">{s.memberships[0]?.user.name ?? "—"}</span><span className="block truncate text-xs text-muted">{s.memberships[0]?.user.email ?? s.contactEmail}</span></span> },
    { key: "city", header: t("adm.col.location"), hideBelow: "lg", sort: (s) => s.branches[0]?.city ?? "", cell: (s) => <span className="text-muted">{s.branches[0] ? `${s.branches[0].area}, ${s.branches[0].city}` : "—"}{s.branches.length > 1 && ` +${s.branches.length - 1}`}</span> },
    { key: "docs", header: t("adm.documents"), hideBelow: "xl", sort: (s) => s.verificationFiles.length, cell: (s) => <span className="inline-flex items-center gap-1.5 text-muted"><FileText size={15} aria-hidden />{s.verificationFiles.length}</span> },
    { key: "when", header: t("adm.col.updated"), sort: (s) => s.updatedAt, cell: (s) => <span className="whitespace-nowrap text-muted">{ago(s.updatedAt)}</span> },
    { key: "status", header: t("dash.status"), cell: (s) => <Badge dot tone={statusTone(s.approvalStatus)}>{t(`adm.st.${s.approvalStatus}` as MessageKey)}</Badge> },
    { key: "go", header: <span className="sr-only">{t("adm.open")}</span>, align: "end", cell: () => <span className="text-sm font-semibold text-primary">{t("adm.view")}</span> },
  ];
  if (q.isError) return <div className="p-5"><Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert></div>;
  return (
    <>
      <DataTable label={t("adm.suppliers")} rows={q.data?.items ?? []} loading={q.isPending} columns={cols} onRowClick={setOpen} selectedId={open?.id}
        search={(s) => `${s.name} ${s.memberships[0]?.user.name} ${s.memberships[0]?.user.email} ${s.contactPhone} ${s.branches.map((b) => b.city).join(" ")}`}
        searchPlaceholder={t("adm.searchOwners")} toolbar={<StatusFilter value={status} onChange={setStatus} options={ORG_STATUSES} />}
        empty={<EmptyState icon={CircleCheckBig} title={t(status === "SUBMITTED" ? "adm.none" : "dash.noResults")} hint={status === "SUBMITTED" ? t("adm.noneHint") : undefined} />} />
      {open && <SupplierSheet s={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SupplierSheet({ s, onClose }: { s: Supplier; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const owner = s.memberships[0]?.user;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} wide
      header={<div className="mb-3 flex items-center gap-3"><Avatar name={s.name} size="lg" /><Badge dot tone={statusTone(s.approvalStatus)}>{t(`adm.st.${s.approvalStatus}` as MessageKey)}</Badge></div>}
      title={s.name}
      description={`${t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")} · ${fmt(t("adm.submitted"), { when: ago(s.updatedAt) })}`}
      footer={s.approvalStatus === "SUBMITTED" ? <Decision path={`/admin/verifications/${s.id}/decision`} onDone={() => { qc.invalidateQueries({ queryKey: ["adm-suppliers"] }); onClose(); }} /> : undefined}>
      <SectionTitle>{t("adm.sec.owner")}</SectionTitle>
      <DetailList items={[
        { icon: UserRound, label: t("adm.owner"), value: owner?.name },
        { icon: Mail, label: t("adm.accountEmail"), value: owner && <bdi>{owner.email}</bdi> },
        { icon: Mail, label: t("onb.contactEmail"), value: <bdi>{s.contactEmail}</bdi> },
        { icon: Phone, label: t("onb.contactPhone"), value: <a href={`tel:${s.contactPhone}`} className="text-primary hover:underline"><bdi>{s.contactPhone}</bdi></a> },
        { icon: Building2, label: t("adm.type"), value: t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual") },
        { icon: CalendarDays, label: t("adm.applied"), value: new Date(s.createdAt).toLocaleDateString("en-PK", { dateStyle: "medium" }) },
      ]} />

      <SectionTitle aside={<Badge>{s.branches.length}</Badge>}>{t("adm.sec.branches")}</SectionTitle>
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {s.branches.map((b) => (
          <li key={b.id} className="flex items-start gap-3 rounded-xl border border-line p-3.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary"><MapPin size={16} aria-hidden /></span>
            <span className="min-w-0 text-sm"><span className="block font-semibold">{b.name}</span><span className="block text-muted">{b.area}, {b.city}</span></span>
          </li>
        ))}
      </ul>

      <SectionTitle aside={<Badge>{s.verificationFiles.length}</Badge>}>{t("adm.documents")}</SectionTitle>
      {s.verificationFiles.length === 0 ? <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">{t("adm.noDocs")}</p> : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {s.verificationFiles.map((f) => {
            const url = `${API_URL}/admin/verification-files/${f.id}`;
            const pdf = f.mimeType === "application/pdf";
            return (
              <li key={f.id} className="overflow-hidden rounded-xl border border-line">
                <a href={url} target="_blank" rel="noreferrer" className="group block">
                  <span className="grid h-40 place-items-center overflow-hidden bg-canvas">
                    {pdf ? <FileText size={36} className="text-info" aria-hidden />
                      // eslint-disable-next-line @next/next/no-img-element -- private, cookie-authenticated file
                      : <img src={url} alt="" className="size-full object-cover transition group-hover:scale-[1.02]" />}
                  </span>
                  <span className="flex items-center gap-2 border-t border-line px-3.5 py-2.5 text-sm">
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t(`onb.kind.${f.kind}` as MessageKey)}</span><span className="block text-xs text-muted">{pdf ? "PDF" : t("adm.image")} · {(f.sizeBytes / 1024).toFixed(0)} KB</span></span>
                    <ExternalLink size={15} className="shrink-0 text-primary" aria-hidden />
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

/* ---------- Listing reviews ---------- */

function Listings() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ListingStatus>("IN_REVIEW");
  const [open, setOpen] = useState<Review | null>(null);
  const q = useQuery({ queryKey: ["adm-listings", status], queryFn: () => api<{ items: Review[] }>(`/admin/listings?status=${status}`) });
  const cols: Column<Review>[] = [
    {
      key: "title", header: t("adm.col.listing"), sort: (l) => l.titleEn.toLowerCase(), cell: (l) => (
        <span className="flex items-center gap-3">
          <ListingPhoto slug={l.slug} path={l.photos[0]} className="size-11 rounded-lg" />
          <span className="min-w-0"><span className="block max-w-64 truncate font-semibold">{l.titleEn}</span><span className="block text-xs text-muted">{l.category?.nameEn ?? "—"}</span></span>
        </span>
      ),
    },
    { key: "org", header: t("adm.col.supplier"), hideBelow: "md", sort: (l) => l.organization.name, cell: (l) => <span className="font-medium">{l.organization.name}</span> },
    { key: "where", header: t("adm.col.location"), hideBelow: "xl", cell: (l) => <span className="text-muted">{l.branch.area}, {l.branch.city}</span> },
    { key: "rate", header: t("adm.col.rate"), hideBelow: "lg", sort: (l) => l.dailyRate ?? 0, cell: (l) => <span className="font-semibold tabular-nums"><bdi>{money(l.dailyRate)}</bdi><span className="font-normal text-muted"> / {t("adm.day")}</span></span> },
    { key: "units", header: t("ed.units"), hideBelow: "xl", sort: (l) => l._count.units, cell: (l) => <span className="tabular-nums">{l._count.units}</span> },
    { key: "when", header: t("adm.col.updated"), sort: (l) => l.updatedAt, cell: (l) => <span className="whitespace-nowrap text-muted">{ago(l.updatedAt)}</span> },
    { key: "status", header: t("dash.status"), cell: (l) => <Badge dot tone={statusTone(l.status)}>{t(`adm.st.${l.status}` as MessageKey)}</Badge> },
  ];
  if (q.isError) return <div className="p-5"><Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert></div>;
  return (
    <>
      <DataTable label={t("adm.listings")} rows={q.data?.items ?? []} loading={q.isPending} columns={cols} onRowClick={setOpen} selectedId={open?.id}
        search={(l) => `${l.titleEn} ${l.organization.name} ${l.branch.city} ${l.category?.nameEn}`} searchPlaceholder={t("adm.searchListings")}
        toolbar={<StatusFilter value={status} onChange={setStatus} options={LISTING_STATUSES} />}
        empty={<EmptyState icon={CircleCheckBig} title={t(status === "IN_REVIEW" ? "adm.none" : "dash.noResults")} hint={status === "IN_REVIEW" ? t("adm.noneHint") : undefined} />} />
      {open && <ListingSheet l={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ListingSheet({ l, onClose }: { l: Review; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [main, setMain] = useState(0);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} wide
      header={<div className="mb-2"><Badge dot tone={statusTone(l.status)}>{t(`adm.st.${l.status}` as MessageKey)}</Badge></div>}
      title={l.titleEn} description={`${l.organization.name} · ${l.branch.area}, ${l.branch.city}`}
      footer={l.status === "IN_REVIEW" ? <Decision path={`/admin/listings/${l.id}/decision`} onDone={() => { qc.invalidateQueries({ queryKey: ["adm-listings"] }); onClose(); }} /> : undefined}>
      {l.photos.length > 0 && (
        <div className="space-y-2">
          <ListingPhoto slug={l.slug} path={l.photos[main]} className="aspect-[16/9] w-full rounded-xl" />
          {l.photos.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {l.photos.map((p, i) => (
                <button key={p} type="button" onClick={() => setMain(i)} aria-label={`Photo ${i + 1}`} aria-pressed={main === i}
                  className={`shrink-0 overflow-hidden rounded-lg ring-2 ${main === i ? "ring-primary" : "ring-transparent opacity-70 hover:opacity-100"}`}>
                  <ListingPhoto slug={l.slug} path={p} className="size-16" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {l.organization.approvalStatus !== "APPROVED" && <div className="mt-4"><Alert tone="error">{t("adm.ownerNotApproved")}</Alert></div>}
      {l.rejectionReason && <div className="mt-4"><Alert tone="error">{t("adm.rejectedFor")}: {l.rejectionReason}</Alert></div>}

      <SectionTitle>{t("adm.sec.pricing")}</SectionTitle>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {([[t("ed.hourly"), money(l.hourlyRate)], [t("ed.daily"), money(l.dailyRate)], [t("card.deposit"), money(l.deposit)], [t("ed.units"), String(l._count.units)]] as const).map(([k, v]) => (
          <div key={k} className="rounded-xl border border-line p-3.5"><p className="text-xs text-muted">{k}</p><p className="mt-1 font-heading text-lg font-bold tabular-nums"><bdi>{v}</bdi></p></div>
        ))}
      </div>

      <SectionTitle>{t("adm.sec.details")}</SectionTitle>
      <DetailList items={[
        { icon: Store, label: t("adm.col.supplier"), value: l.organization.name },
        { icon: Tag, label: t("adm.category"), value: l.category?.nameEn },
        { icon: MapPin, label: t("adm.col.location"), value: `${l.branch.area}, ${l.branch.city}` },
        { icon: Boxes, label: t("ed.units"), value: l._count.units },
      ]} />

      <SectionTitle>{t("adm.sec.description")}</SectionTitle>
      <p className="rounded-xl bg-canvas p-4 text-sm leading-relaxed whitespace-pre-line">{l.description}</p>
    </Sheet>
  );
}

/* ---------- Approve / reject ---------- */

/** Approve, or reject with a required reason. */
function Decision({ path, onDone }: { path: string; onDone: () => void }) {
  const { t } = useI18n();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: (body: { decision: "APPROVE" | "REJECT"; reason?: string }) => api(path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: onDone,
  });
  return (
    <div className="space-y-3">
      {m.isError && <Alert tone="error">{m.error.message}</Alert>}
      {!rejecting ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{t("adm.decideHint")}</p>
          <div className="flex gap-2">
            <Button variant="ghost" className="text-danger" onClick={() => setRejecting(true)}><X size={16} aria-hidden />{t("adm.reject")}</Button>
            <Button onClick={() => m.mutate({ decision: "APPROVE" })} loading={m.isPending}><Check size={16} aria-hidden />{t("adm.approve")}</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate({ decision: "REJECT", reason: reason.trim() }); }}>
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("adm.reason")} <span className="text-danger">*</span></span>
            <textarea required minLength={5} maxLength={1000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder={t("adm.reasonPh")} className={`${inputStyles} py-2.5`} />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>{t("common.cancel")}</Button>
            <Button type="submit" variant="danger" disabled={reason.trim().length < 5} loading={m.isPending}>{t("adm.confirmReject")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
