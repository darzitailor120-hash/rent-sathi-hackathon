"use client";
import { LISTING_LIMITS, PROFILE_AND_LISTING_PHOTO_MAX_BYTES, publicationIssues } from "@rentsathi/shared";
import { ListingPhoto } from "@/components/workspace/thumb";
import { ArrowUpRight, Circle, CircleCheck, ImagePlus, Trash2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { StatusBadge } from "@/components/workspace/status-badge";
import { BackLink } from "@/components/page-head";
import { Alert, Button, Card, FileButton, inputStyles, PageLoading, Pill, RequiredMark } from "@/components/ui";
import { api, ApiRequestError } from "@/lib/api";
import { fmt, money, paisa, rupees, uploadFile, useCategories, useOrg } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";


type Unit = { id: string; assetTag: string; serial: string | null; condition: string; status: string; version: number };
type Listing = {
  id: string; slug: string; status: string; version: number; branchId: string; categoryId: string | null;
  titleEn: string; titleUr: string | null; description: string; specs: Record<string, string>; accessories: string[];
  hourlyRate: number | null; dailyRate: number | null; deposit: number; minDurationMinutes: number;
  prepBufferMinutes: number; turnaroundMinutes: number; selfPickup: boolean; delivery: boolean; deliveryFee: number;
  rejectionReason: string | null; publishedAt: string | null;
  media: { id: string; url: string; width: number; height: number }[];
  units: Unit[];
  approvalRequired: boolean;
  publicationIssues: { field: string; message: string }[];
};

export default function EditListingPage() {
  return <Editor />;
}

function Editor() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const qc = useQueryClient();
  const router = useRouter();
  const cats = useCategories();
  const { org } = useOrg();
  const key = ["owner-listing", id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Listing>(`/owner/listings/${id}`) });

  const [form, setForm] = useState<Record<string, string | boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string; conflict?: boolean } | null>(null);

  // Load the server copy into the form (also after save, so the form shows what was stored).
  const [dirty, setDirty] = useState(false);
  const fill = (l: Listing) => {
    setForm({
      titleEn: l.titleEn, categoryId: l.categoryId ?? "", branchId: l.branchId, description: l.description,
      hourlyRate: rupees(l.hourlyRate), dailyRate: rupees(l.dailyRate), deposit: rupees(l.deposit), deliveryFee: rupees(l.deliveryFee),
      minDurationMinutes: String(l.minDurationMinutes), prepBufferMinutes: String(l.prepBufferMinutes), turnaroundMinutes: String(l.turnaroundMinutes),
      selfPickup: l.selfPickup, delivery: l.delivery,
      specs: Object.entries(l.specs).map(([k, v]) => `${k}: ${v}`).join("\n"),
      accessories: l.accessories.join("\n"),
    });
  };
  // Photos, units and status changes also refresh the listing: they must not wipe text being typed.
  useEffect(() => {
    if (q.data && !dirty) fill(q.data);
  }, [q.data, dirty]);

  const apply = (l: Listing) => qc.setQueryData(key, l);
  const onError = (e: unknown) => {
    if (e instanceof ApiRequestError) {
      setFieldErrors(e.body?.fieldErrors ?? {});
      setMessage({ tone: "error", text: e.status === 409 && e.body?.message?.includes("changed") ? t("common.conflict") : (e.body?.message ?? e.message), conflict: e.status === 409 });
    } else setMessage({ tone: "error", text: (e as Error).message });
  };
  const ok = (l: Listing, text = t("common.saved")) => {
    apply(l);
    setFieldErrors({});
    setMessage({ tone: "success", text });
    qc.invalidateQueries({ queryKey: ["owner-listings"] });
  };

  // The form as the API expects it; sent on save, and with "submit" so unsaved edits are not lost.
  const draftBody = () => {
      const s = (k: string) => String(form[k] ?? "");
      const specs = Object.fromEntries(
        s("specs").split("\n").map((line) => line.split(/:([\s\S]*)/)).filter(([k, v]) => k?.trim() && v?.trim()).map(([k, v]) => [k!.trim(), v!.trim()]),
      );
      return {
          version: q.data!.version,
          titleEn: s("titleEn"), categoryId: s("categoryId") || null, branchId: s("branchId"),
          description: s("description"),
          hourlyRate: paisa(s("hourlyRate")), dailyRate: paisa(s("dailyRate")), deposit: paisa(s("deposit")) ?? 0, deliveryFee: paisa(s("deliveryFee")) ?? 0,
          minDurationMinutes: Number(s("minDurationMinutes")), prepBufferMinutes: Number(s("prepBufferMinutes")), turnaroundMinutes: Number(s("turnaroundMinutes")),
          selfPickup: !!form.selfPickup, delivery: !!form.delivery,
          specs, accessories: s("accessories").split("\n").map((a) => a.trim()).filter(Boolean),
      };
  };
  const save = useMutation({
    mutationFn: () => api<Listing>(`/owner/listings/${id}`, { method: "PATCH", body: JSON.stringify(draftBody()) }),
    onSuccess: (l) => { ok(l); setDirty(false); },
    onError,
  });

  const action = useMutation({
    mutationFn: (a: "submit" | "pause" | "resume" | "archive" | "duplicate") =>
      api<Listing>(`/owner/listings/${id}/${a}`, { method: "POST", ...(a === "submit" && dirty ? { body: JSON.stringify(draftBody()) } : {}) }),
    onSuccess: (l, a) => {
      if (a === "duplicate") return router.push(`/owner/inventory/${l.id}`);
      if (a === "submit") setDirty(false);
      ok(l, t(`st.${l.status}` as MessageKey));
    },
    onError: async (e, a) => {
      onError(e);
      // A refused submit may still have saved the edits it carried: pick up the new version so the next save doesn't conflict.
      if (a === "submit" && dirty) {
        const before = q.data?.version;
        const fresh = await q.refetch();
        if (fresh.data && fresh.data.version !== before) setDirty(false);
      }
    },
  });

  const photo = useMutation({
    mutationFn: async (files: File[]) => {
      if (files.some((file) => file.size > PROFILE_AND_LISTING_PHOTO_MAX_BYTES)) throw new Error(t("ed.photoTooLarge"));
      let last: Listing | null = null;
      for (const f of files) last = await uploadFile<Listing>(`/owner/listings/${id}/media`, f);
      return last!;
    },
    onSuccess: (l) => ok(l),
    onError,
  });
  const photoOp = useMutation({
    mutationFn: ({ mediaId, op }: { mediaId: string; op: "delete" | "cover" }) =>
      op === "delete"
        ? api<Listing>(`/owner/listings/${id}/media/${mediaId}`, { method: "DELETE" })
        : api<Listing>(`/owner/listings/${id}/media/${mediaId}/cover`, { method: "POST" }),
    onSuccess: (l) => ok(l),
    onError,
  });

  const [unit, setUnit] = useState({ assetTag: "", serial: "", condition: "GOOD" });
  const addUnit = useMutation({
    mutationFn: () => api<Listing>(`/owner/listings/${id}/units`, {
      method: "POST", body: JSON.stringify({ assetTag: unit.assetTag.trim(), serial: unit.serial.trim() || null, condition: unit.condition }),
    }),
    onSuccess: (l) => { ok(l); setUnit({ assetTag: "", serial: "", condition: "GOOD" }); },
    onError,
  });
  const editUnit = useMutation({
    mutationFn: (u: { id: string; version: number; status?: string; condition?: string }) =>
      api<Listing>(`/owner/units/${u.id}`, { method: "PATCH", body: JSON.stringify({ version: u.version, status: u.status, condition: u.condition }) }),
    onSuccess: (l) => ok(l),
    onError,
  });

  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message} <Button variant="ghost" onClick={() => q.refetch()}>{t("common.retry")}</Button></Alert>;

  const l = q.data;
  const archived = l.status === "ARCHIVED";
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const fe = (k: string) => fieldErrors[k]?.[0];
  const descText = String(form.description ?? "");
  const descLen = descText.trim().length;
  // Judged live from what is typed, so a stale server error never lingers once the text is long enough.
  const descBad = descLen > LISTING_LIMITS.descMax || (descLen < LISTING_LIMITS.descMin && (descLen > 0 || !!fe("description")));
  const draft = draftBody();
  const issues = publicationIssues({
    ...draft,
    photoCount: l.media.length,
    readyUnitCount: l.units.filter((u) => u.status === "READY").length,
  });
  const checks = [
    ["photos", "ed.photos", "photos"],
    ["titleEn", "ed.titleEn", "details"],
    ["categoryId", "ed.category", "details"],
    ["branchId", "inv.branch", "details"],
    ["description", "ed.description", "details"],
    ["rates", "ed.rateChoice", "pricing"],
    ["minDurationMinutes", "ed.minDuration", "rules"],
    ["fulfillment", "ed.fulfillment", "fulfillment"],
    ["units", "ed.readyUnit", "units"],
  ] as const;
  const missing = new Set(issues.map((issue) => issue.field));
  if (!draft.branchId) missing.add("branchId");
  if (draft.minDurationMinutes < 30 || draft.minDurationMinutes > 43200 || draft.minDurationMinutes % 30) missing.add("minDurationMinutes");
  if (missing.has("deposit")) missing.add("rates");
  const complete = checks.filter(([field]) => !missing.has(field)).length;
  const rate = draft.dailyRate ?? draft.hourlyRate;
  const text = (k: string, label: MessageKey, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block space-y-1.5 text-sm">
      <span className="block font-semibold">{t(label)}{props.required && <RequiredMark />}</span>
      <input className={`${inputStyles} ${fe(k) ? "border-danger" : ""}`} value={String(form[k] ?? "")} onChange={set(k)} disabled={archived} aria-invalid={!!fe(k)} {...props} />
      {fe(k) && <span className="text-danger">{fe(k)}</span>}
    </label>
  );

  return (
    <div className="rs-page rs-listing-editor space-y-5">
      <BackLink href="/owner/inventory">{t("inv.title")}</BackLink>
      <header className="rs-page-head">
        <div>
          <h1 className="font-heading text-2xl font-extrabold tracking-tight sm:text-3xl">{l.titleEn}</h1>
          <p className="mt-1 text-sm text-muted"><RequiredMark /> {t("ed.requiredHint")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={l.status} />
          {l.status === "PUBLISHED" && <Button asChild variant="ghost"><a href={`/equipment/${l.slug}`} target="_blank" rel="noreferrer">{t("ed.view")}<ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden /></a></Button>}
        </div>
      </header>

      {message && (
        <Alert tone={message.tone}>
          {message.text}
          {message.conflict && <Button variant="ghost" className="ms-2" onClick={() => { setMessage(null); q.refetch(); }}>{t("common.reload")}</Button>}
        </Alert>
      )}
      {l.status === "REJECTED" && l.rejectionReason && <Alert tone="error"><strong>{t("ed.rejected")}</strong> {l.rejectionReason}</Alert>}

      <div className="rs-split rs-split-work">
      <div>
      <SectionNav />
      {/* Photos */}
      <Card className="space-y-4">
        <h2 id="inventory-photos" className="font-bold">{t("ed.photos")}<RequiredMark /> <span className="text-sm font-normal text-muted" dir="ltr">({l.media.length}/10)</span></h2>
        <ul className="grid grid-cols-2 gap-3 empty:hidden sm:grid-cols-4">
          {l.media.map((m, i) => (
            <li key={m.id} className="space-y-1">
              <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-accent">
                <ListingPhoto path={m.url} slug={l.slug} className="size-full" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                {i === 0 ? <Pill className="bg-primary text-primary-fg">{t("ed.cover")}</Pill>
                  : <Button variant="link" className="px-0" onClick={() => photoOp.mutate({ mediaId: m.id, op: "cover" })}>{t("ed.makeCover")}</Button>}
                {!archived && <Button variant="subtle" size="icon" aria-label={`${t("common.remove")} ${i + 1}`} onClick={() => photoOp.mutate({ mediaId: m.id, op: "delete" })}><Trash2 size={17} className="text-danger" aria-hidden /></Button>}
              </div>
            </li>
          ))}
        </ul>
        {!archived && l.media.length < 10 && (
          <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-primary/40 bg-accent/40 px-4 py-6 text-center">
          <FileButton disabled={photo.isPending} accept="image/jpeg,image/png,image/webp" multiple
            onChange={(e) => { const files = Array.from(e.target.files ?? []).slice(0, 10 - l.media.length); if (files.length) photo.mutate(files); e.target.value = ""; }}>
            <ImagePlus size={17} aria-hidden />{photo.isPending ? t("common.loading") : t("ed.addPhoto")}
          </FileButton>
          <p className="max-w-md text-xs leading-5 text-muted">{t("ed.photosHint")}</p>
          </div>
        )}
      </Card>

      <form onSubmit={(e) => { e.preventDefault(); setMessage(null); save.mutate(); }} onChange={() => setDirty(true)} className="space-y-5">
        <Card className="space-y-4">
          <h2 id="inventory-details" className="font-bold">{t("ed.details")}</h2>
          {text("titleEn", "ed.titleEn", { required: true, maxLength: LISTING_LIMITS.titleMax })}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm">
              <span className="block font-semibold">{t("ed.category")}<RequiredMark /></span>
              <select aria-required="true" className={inputStyles} value={String(form.categoryId ?? "")} onChange={set("categoryId")} disabled={archived}>
                <option value="">{t("ed.chooseCategory")}</option>
                {cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}
              </select>
              {fe("categoryId") && <span className="text-danger">{fe("categoryId")}</span>}
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="block font-semibold">{t("inv.branch")}<RequiredMark /></span>
              <select aria-required="true" className={inputStyles} value={String(form.branchId ?? "")} onChange={set("branchId")} disabled={archived}>
                {org?.branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.city})</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("ed.description")}<RequiredMark /></span>
            <textarea aria-required="true" rows={5} maxLength={LISTING_LIMITS.descMax} className={`${inputStyles} py-2.5 ${descBad ? "border-danger" : ""}`} value={descText} onChange={set("description")} disabled={archived} aria-invalid={descBad} />
            <span className={`flex justify-between gap-3 text-xs ${descBad ? "text-danger" : "text-muted"}`}>
              <span>{descLen < LISTING_LIMITS.descMin ? fmt(t("ed.descMin"), { n: LISTING_LIMITS.descMin - descLen }) : t("ed.descOk")}</span>
              <span dir="ltr" className="tabular-nums">{fmt(t("ed.charCount"), { n: descLen, max: LISTING_LIMITS.descMax })}</span>
            </span>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("ed.specs")}</span>
            <textarea rows={4} className={`${inputStyles} py-2.5`} dir="ltr" value={String(form.specs ?? "")} onChange={set("specs")} disabled={archived} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="block font-semibold">{t("ed.accessories")}</span>
            <textarea rows={3} className={`${inputStyles} py-2.5`} value={String(form.accessories ?? "")} onChange={set("accessories")} disabled={archived} />
          </label>
        </Card>

        <Card className="space-y-5">
          <h2 id="inventory-pricing" className="font-bold">{t("ed.pricing")}<RequiredMark /></h2>
          <p className="text-sm text-muted">{t("ed.rateHint")}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {text("hourlyRate", "ed.hourly", { type: "number", min: 1, dir: "ltr", inputMode: "numeric" })}
            {text("dailyRate", "ed.daily", { type: "number", min: 1, dir: "ltr", inputMode: "numeric" })}
            {text("deposit", "ed.deposit", { type: "number", min: 0, dir: "ltr", inputMode: "numeric" })}
          </div>
          <h2 id="inventory-rules" className="border-t border-line pt-5 font-bold">{t("ed.rules")}</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {text("minDurationMinutes", "ed.minDuration", { required: true, type: "number", min: 30, max: 43200, step: 30, dir: "ltr" })}
            {text("prepBufferMinutes", "ed.prep", { type: "number", min: 0, dir: "ltr" })}
            {text("turnaroundMinutes", "ed.turnaround", { type: "number", min: 0, dir: "ltr" })}
          </div>
          <h2 id="inventory-fulfillment" className="border-t border-line pt-5 font-bold">{t("ed.fulfillment")}<RequiredMark /></h2>
          <p className="text-sm text-muted">{t("ed.methodHint")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
          <label className="rs-choice text-sm font-semibold"><input type="checkbox" checked={!!form.selfPickup} onChange={set("selfPickup")} disabled={archived} /> {t("ed.selfPickup")}</label>
          <label className="rs-choice text-sm font-semibold"><input type="checkbox" checked={!!form.delivery} onChange={set("delivery")} disabled={archived} /> {t("ed.delivery")}</label>
          </div>
          {form.delivery && <div className="max-w-xs">{text("deliveryFee", "ed.deliveryFee", { type: "number", min: 0, dir: "ltr" })}</div>}
        </Card>

        {!archived && dirty && (
          <div className="rs-savebar">
            <p className="text-sm font-semibold">{t("ed.unsaved")}</p>
            <div className="flex gap-2">
              <Button variant="subtle" onClick={() => { fill(l); setDirty(false); }}>{t("ed.undo")}</Button>
              <Button type="submit" loading={save.isPending}>{t("common.save")}</Button>
            </div>
          </div>
        )}
      </form>

      {/* Units */}
      <Card className="space-y-4">
        <h2 id="inventory-units" className="font-bold">{t("ed.units")}<RequiredMark /></h2>
        <p className="text-sm text-muted">{t("ed.unitsHint")}</p>
        {l.units.length > 0 && (
          <ul className="rs-unit-grid">
            {l.units.map((u) => (
              <li key={u.id} className="rs-unit">
                <p className="font-semibold" dir="ltr">{u.assetTag}{u.serial && <span className="font-normal text-muted"> · {u.serial}</span>}</p>
                <label className="space-y-1">
                  <span className="block text-muted">{t("ed.condition")}</span>
                  <select className={inputStyles} value={u.condition} disabled={archived}
                    onChange={(e) => editUnit.mutate({ id: u.id, version: u.version, condition: e.target.value })}>
                    {["NEW", "GOOD", "FAIR", "NEEDS_REPAIR"].map((c) => <option key={c} value={c}>{t(`ed.cond.${c}` as MessageKey)}</option>)}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-muted">{t("common.status")}</span>
                  <select className={inputStyles} value={u.status} disabled={archived}
                    onChange={(e) => editUnit.mutate({ id: u.id, version: u.version, status: e.target.value })}>
                    {["READY", "MAINTENANCE", "RETIRED"].map((s) => <option key={s} value={s}>{t(`ed.ustat.${s}` as MessageKey)}</option>)}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        )}
        {!archived && (
          <form className="grid items-end gap-3 border-t border-line pt-5 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]" onSubmit={(e) => { e.preventDefault(); addUnit.mutate(); }}>
            <label className="block min-w-0 space-y-1.5 text-sm">
              <span className="block font-semibold">{t("ed.assetTag")}<RequiredMark /></span>
              <input required maxLength={40} pattern="[A-Za-z0-9._\-]+" dir="ltr" className={inputStyles} value={unit.assetTag} onChange={(e) => setUnit({ ...unit, assetTag: e.target.value })} />
              {fe("assetTag") && <span className="text-danger">{fe("assetTag")}</span>}
            </label>
            <label className="block min-w-0 space-y-1.5 text-sm">
              <span className="block font-semibold">{t("ed.serial")}</span>
              <input maxLength={80} dir="ltr" className={inputStyles} value={unit.serial} onChange={(e) => setUnit({ ...unit, serial: e.target.value })} />
            </label>
            <label className="block min-w-0 space-y-1.5 text-sm">
              <span className="block font-semibold">{t("ed.condition")}</span>
              <select className={inputStyles} value={unit.condition} onChange={(e) => setUnit({ ...unit, condition: e.target.value })}>
                {["NEW", "GOOD", "FAIR"].map((c) => <option key={c} value={c}>{t(`ed.cond.${c}` as MessageKey)}</option>)}
              </select>
            </label>
            <Button type="submit" className="min-h-12" disabled={addUnit.isPending || !unit.assetTag.trim()}>{t("common.add")}</Button>
          </form>
        )}
      </Card>
      </div>
      <aside>
      {/* What renters see, updating while the owner types */}
      <section className="rounded-2xl border border-line bg-surface p-4 shadow-card" aria-label={t("ed.preview")}>
        <p className="mb-2 text-sm font-semibold text-muted">{t("ed.preview")}</p>
        <div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-accent">
          {l.media[0] ? <ListingPhoto path={l.media[0].url} slug={l.slug} className="size-full" /> :
            <a href="#inventory-photos" className="grid justify-items-center gap-2 text-sm font-semibold text-primary"><ImagePlus size={30} aria-hidden />{t("ed.addPhoto")}</a>}
        </div>
        <p className="mt-3 font-bold" dir="auto">{String(form.titleEn ?? l.titleEn)}</p>
        {rate != null && <p className="mt-1 text-primary"><strong><bdi>{money(rate)}</bdi></strong> <span className="text-sm text-muted">/ {t(draft.dailyRate ? "common.day" : "common.hour")}</span></p>}
      </section>
      {/* Lifecycle actions */}
      <Card className="grid grid-cols-2 items-center gap-2">
        {(["DRAFT", "REJECTED"].includes(l.status) || (!l.approvalRequired && l.status === "IN_REVIEW")) && (
          <Button className="col-span-2" onClick={() => action.mutate("submit")} disabled={action.isPending || org?.approvalStatus !== "APPROVED"} loading={action.isPending && action.variables === "submit"}>{t(l.approvalRequired ? "ed.submit" : "ed.publish")}</Button>
        )}
        {["PUBLISHED", "IN_REVIEW"].includes(l.status) && <Button className="col-span-2" variant="ghost" onClick={() => action.mutate("pause")} disabled={action.isPending} loading={action.isPending && action.variables === "pause"}>{t("ed.pause")}</Button>}
        {l.status === "PAUSED" && <Button className="col-span-2" onClick={() => action.mutate("resume")} disabled={action.isPending} loading={action.isPending && action.variables === "resume"}>{t("ed.resume")}</Button>}
        <Button variant="ghost" onClick={() => action.mutate("duplicate")} disabled={action.isPending} loading={action.isPending && action.variables === "duplicate"}>{t("ed.duplicate")}</Button>
        {!archived && (
          <Button variant="ghost" className="text-danger" onClick={() => confirm(t("ed.archiveConfirm")) && action.mutate("archive")} disabled={action.isPending} loading={action.isPending && action.variables === "archive"}>{t("ed.archive")}</Button>
        )}
        {org?.approvalStatus !== "APPROVED" && <p className="col-span-2 text-sm text-pending">{t("inv.notApproved")}</p>}
      </Card>

      {/* Publication checklist */}
      <Card>
        <div className="flex items-center justify-between gap-2">
          <h2 id="inventory-checklist" className="font-bold">{t("ed.checklist")}</h2>
          <span className="text-sm font-semibold tabular-nums text-primary" dir="ltr">{complete}/{checks.length}</span>
        </div>
        <progress aria-labelledby="inventory-checklist" className="my-3 block h-2 w-full overflow-hidden rounded-full accent-primary" value={complete} max={checks.length} />
        <ul className="grid gap-1 text-sm">
          {checks.map(([field, label, section]) => (
            <li key={field}>
              <a href={`#inventory-${section}`} className="flex items-center gap-2 rounded-lg py-1 hover:underline">
                {missing.has(field) ? <Circle size={16} className="shrink-0 text-muted" aria-hidden /> : <CircleCheck size={16} className="shrink-0 text-primary" aria-hidden />}
                <span className={missing.has(field) ? "font-medium" : "text-muted"}>{t(label)}</span>
                {missing.has(field) && <RequiredMark />}
              </a>
            </li>
          ))}
        </ul>
        {l.approvalRequired && l.status === "PUBLISHED" && <p className="mt-2 text-xs text-muted">{t("ed.reviewNote")}</p>}
      </Card>

      </aside>
      </div>
    </div>
  );
}

const sections = ["photos", "details", "pricing", "rules", "fulfillment", "units"] as const;

function SectionNav() {
  const { t } = useI18n();
  const nav = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const bar = nav.current!;
    const headings = sections.map((section) => document.getElementById(`inventory-${section}`)!);
    const update = () => {
      const cutoff = bar.getBoundingClientRect().bottom + 36;
      let current = 0;
      headings.forEach((heading, index) => {
        if (heading.getBoundingClientRect().top <= cutoff) current = index;
      });
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
        current = sections.length - 1;
      }
      setActive(current);
    };
    const observer = new ResizeObserver(update);
    observer.observe(bar.parentElement!);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const bar = nav.current!;
    const tab = bar.children[active]!.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    if (tab.left < bounds.left || tab.right > bounds.right) {
      bar.scrollBy({ left: tab.left - bounds.left + (tab.width - bounds.width) / 2 });
    }
  }, [active]);

  return (
    <nav ref={nav} aria-label={t("ed.details")} className="rs-linetabs rs-jump">
      {sections.map((section, index) => (
        <a key={section} href={`#inventory-${section}`} aria-current={active === index ? "location" : undefined}>
          {t(`ed.${section}`)}
        </a>
      ))}
    </nav>
  );
}
