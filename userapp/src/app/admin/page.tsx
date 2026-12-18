"use client";
import { FileText, ShieldCheck as HeadingIcon } from "lucide-react";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox } from "@/components/workspace/inbox";
import { OpsStatus } from "@/components/workspace/ops-status";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Card, inputStyles, PageLoading } from "@/components/ui";
import { api, API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { mediaUrl, money } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type Supplier = {
  id: string; name: string; ownerType: string; contactEmail: string; contactPhone: string; updatedAt: string;
  branches: { id: string; name: string; city: string; area: string }[];
  verificationFiles: { id: string; kind: string; mimeType: string; sizeBytes: number }[];
  memberships: { user: { name: string; email: string } }[];
};
type Review = {
  id: string; titleEn: string; titleUr: string | null; description: string; dailyRate: number | null; hourlyRate: number | null; deposit: number;
  organization: { name: string }; branch: { city: string; area: string }; category: { nameEn: string } | null; photos: string[];
  _count: { units: number };
};

export default function AdminPage() {
  return <AdminInner />;
}

function AdminInner() {
  const { t } = useI18n();
  const u = useMe().data!;
  const [tab, setTab] = useState<"suppliers" | "listings">("suppliers");
  // UI gate only; every admin API route checks the ADMIN role on the server.
  if (!u.platformRoles.includes("ADMIN")) return <Alert tone="error">{t("admin.denied")}</Alert>;
  return (
    <div className="rs-page space-y-5">
      <header className="rs-page-head"><h1 className="rs-workspace-title">{t("admin.title")}</h1><OpsStatus /></header>
      <div role="group" aria-label={t("admin.title")} className="rs-linetabs">
        {(["suppliers", "listings"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {t(k === "suppliers" ? "adm.suppliers" : "adm.listings")}
          </button>
        ))}
      </div>
      {tab === "suppliers" ? <Suppliers /> : <Listings />}
    </div>
  );
}

/** Approve / reject with a required reason for rejections. */
function Decision({ path, onDone }: { path: string; onDone: () => void }) {
  const { t } = useI18n();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: (body: { decision: "APPROVE" | "REJECT"; reason?: string }) => api(path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: onDone,
  });
  return (
    <div className="space-y-2 border-t border-line pt-5">
      {m.isError && <Alert tone="error">{m.error.message}</Alert>}
      {!rejecting ? (
        <div className="flex gap-2">
          <Button onClick={() => m.mutate({ decision: "APPROVE" })} disabled={m.isPending}>{t("adm.approve")}</Button>
          <Button variant="ghost" onClick={() => setRejecting(true)}>{t("adm.reject")}</Button>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate({ decision: "REJECT", reason: reason.trim() }); }}>
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("adm.reason")}</span>
            <textarea required minLength={5} maxLength={1000} rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
              className={`${inputStyles} py-2.5`} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" disabled={m.isPending || reason.trim().length < 5}>{t("adm.confirmReject")}</Button>
            <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>{t("common.cancel")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Suppliers() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["adm-suppliers"], queryFn: () => api<{ items: Supplier[] }>("/admin/verifications?status=SUBMITTED") });
  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>;
  if (!q.data.items.length) return <Card className="rs-empty"><HeadingIcon size={24} aria-hidden /><p>{t("adm.none")}</p></Card>;
  return (
    <Inbox items={q.data.items} label={t("adm.suppliers")} row={(s) => (
      <><span className="block font-semibold">{s.name}</span><span className="block text-sm text-muted">{s.memberships[0]?.user.name} · {s.branches[0]?.city}</span></>
    )}>
      {(s) => (
        <article className="space-y-6">
          <div>
            <h2 className="text-2xl font-bold">{s.name}</h2>
            <p className="text-muted">{t(s.ownerType === "BUSINESS" ? "onb.business" : "onb.individual")}</p>
          </div>
          <dl className="rs-facts">
            <div><dt>{t("adm.owner")}</dt><dd>{s.memberships[0]?.user.name}<br /><bdi className="font-normal">{s.memberships[0]?.user.email}</bdi></dd></div>
            <div><dt>{t("onb.contactPhone")}</dt><dd><bdi>{s.contactPhone}</bdi></dd></div>
            {s.branches.map((b) => <div key={b.id}><dt>{b.name}</dt><dd>{b.area}, {b.city}</dd></div>)}
          </dl>
          <div>
            <h3 className="mb-2 font-bold">{t("adm.documents")}</h3>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {s.verificationFiles.map((f) => (
                <li key={f.id}>
                  <a href={`${API_URL}/admin/verification-files/${f.id}`} target="_blank" rel="noreferrer" className="flex min-h-14 items-center gap-3 rounded-2xl border border-line px-4 font-semibold hover:border-primary hover:text-primary">
                    <FileText size={19} className="text-primary" aria-hidden />{t(`onb.kind.${f.kind}` as MessageKey)} ({f.mimeType === "application/pdf" ? "PDF" : "image"}, {(f.sizeBytes / 1024).toFixed(0)} KB)
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <Decision path={`/admin/verifications/${s.id}/decision`} onDone={() => qc.invalidateQueries({ queryKey: ["adm-suppliers"] })} />
        </article>
      )}
    </Inbox>
  );
}

function Listings() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["adm-listings"], queryFn: () => api<{ items: Review[] }>("/admin/listings?status=IN_REVIEW") });
  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>;
  if (!q.data.items.length) return <Card className="rs-empty"><HeadingIcon size={24} aria-hidden /><p>{t("adm.none")}</p></Card>;
  return (
    <Inbox items={q.data.items} label={t("adm.listings")} row={(l) => (
      <span className="flex items-center gap-3">
        <Photo path={l.photos[0]} className="size-14 rounded-xl" />
        <span className="min-w-0"><span className="block font-semibold">{l.titleEn}</span><span className="block text-sm text-muted">{l.organization.name}</span></span>
      </span>
    )}>
      {(l) => (
        <article className="space-y-6">
          <div className="flex gap-2 overflow-x-auto">{l.photos.map((p) => <Photo key={p} path={p} className="h-56 w-72 rounded-2xl" />)}</div>
          <div>
            <h2 className="text-2xl font-bold">{l.titleEn}</h2>
            <p className="text-muted">{l.organization.name} · {l.branch.area}, {l.branch.city} · {l.category?.nameEn}</p>
          </div>
          <p className="max-w-[68ch] leading-relaxed whitespace-pre-line">{l.description}</p>
          <dl className="rs-facts">
            <div><dt>{t("ed.hourly")}</dt><dd><bdi>{money(l.hourlyRate)}</bdi></dd></div>
            <div><dt>{t("ed.daily")}</dt><dd><bdi>{money(l.dailyRate)}</bdi></dd></div>
            <div><dt>{t("card.deposit")}</dt><dd><bdi>{money(l.deposit)}</bdi></dd></div>
            <div><dt>{t("ed.units")}</dt><dd>{l._count.units}</dd></div>
          </dl>
          <Decision path={`/admin/listings/${l.id}/decision`} onDone={() => qc.invalidateQueries({ queryKey: ["adm-listings"] })} />
        </article>
      )}
    </Inbox>
  );
}

function Photo({ path, className }: { path?: string; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- unpublished photos need the admin's cookie
  return path ? <img src={mediaUrl(path)} alt="" className={`shrink-0 bg-accent object-cover ${className}`} /> : <span className={`shrink-0 bg-accent ${className}`} />;
}
