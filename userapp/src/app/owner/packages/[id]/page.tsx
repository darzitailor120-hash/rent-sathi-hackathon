"use client";
import { ArrowUpRight, Plus, Trash2 } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PACKAGE_LIMITS, quotePackage } from "@rentsathi/shared";
import { useI18n } from "@/components/i18n-provider";
import { StatusBadge } from "@/components/workspace/status-badge";
import { Thumb } from "@/components/workspace/thumb";
import { Stepper } from "@/components/stepper";
import { Sheet } from "@/components/ui/sheet";
import { BackLink } from "@/components/page-head";
import { Alert, Button, Card, Field, inputStyles, PageLoading } from "@/components/ui";
import { api, ApiRequestError } from "@/lib/api";
import { fmt, money, useOrg, type ListingRow } from "@/lib/owner";

type Stock = ListingRow & { slug: string; cover?: string | null };

type Item = { listingId: string; quantity: number; optional: boolean };
type Pkg = {
  id: string; slug: string; status: string; version: number; branchId: string; organizationId: string;
  titleEn: string; titleUr: string | null; description: string; discountBps: number;
  items: (Item & { listing: Stock })[];
  issues: { field: string; message: string }[];
};

const PREVIEW = [240, 480, 1440, 2880, 4320];

export default function EditPackagePage() {
  return <Editor />;
}

function Editor() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const qc = useQueryClient();
  const { org } = useOrg();
  const q = useQuery({ queryKey: ["owner-package", id], queryFn: () => api<Pkg>(`/owner/packages/${id}`) });
  const listings = useQuery({
    queryKey: ["owner-listings", org?.id, ""],
    enabled: !!org,
    queryFn: () => api<{ items: Stock[] }>(`/owner/listings?organizationId=${org!.id}`),
  });

  const [form, setForm] = useState({ titleEn: "", description: "", discountPct: "0" });
  const [items, setItems] = useState<Item[]>([]);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [minutes, setMinutes] = useState(1440);

  const fill = (p: Pkg) => {
    setForm({ titleEn: p.titleEn, description: p.description, discountPct: String(p.discountBps / 100) });
    setItems(p.items.map(({ listingId, quantity, optional }) => ({ listingId, quantity, optional })));
  };
  useEffect(() => {
    if (q.data && !dirty) fill(q.data);
  }, [q.data, dirty]);

  const onError = (e: unknown) => {
    if (e instanceof ApiRequestError) {
      setErrors(e.body?.fieldErrors ?? {});
      setMessage({ tone: "error", text: e.message });
    } else setMessage({ tone: "error", text: (e as Error).message });
  };
  const save = useMutation({
    mutationFn: () => api<Pkg>(`/owner/packages/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        version: q.data!.version,
        titleEn: form.titleEn.trim(),
        description: form.description.trim(),
        discountBps: Math.round(Number(form.discountPct || 0) * 100),
        items,
      }),
    }),
    onSuccess: (p) => {
      qc.setQueryData(["owner-package", id], p);
      setDirty(false); setErrors({}); setMessage({ tone: "success", text: t("common.saved") });
      qc.invalidateQueries({ queryKey: ["owner-packages"] });
    },
    onError,
  });
  const act = useMutation({
    mutationFn: (action: "publish" | "pause" | "archive") => api<Pkg>(`/owner/packages/${id}/${action}`, { method: "POST" }),
    onSuccess: (p) => {
      qc.setQueryData(["owner-package", id], p);
      setErrors({}); setMessage(null);
      qc.invalidateQueries({ queryKey: ["owner-packages"] });
    },
    onError,
  });

  // Same pricing code as the server, so the preview matches what renters see.
  const branchListings = useMemo(
    () => (listings.data?.items ?? []).filter((l) => l.branchId === q.data?.branchId && l.status !== "ARCHIVED"),
    [listings.data, q.data?.branchId],
  );
  const preview = useMemo(() => {
    const lines = items.flatMap((i) => {
      const l = branchListings.find((x) => x.id === i.listingId);
      return l ? [{ ...i, deposit: l.deposit, hourlyRate: l.hourlyRate, dailyRate: l.dailyRate, minDurationMinutes: l.minDurationMinutes }] : [];
    });
    const bps = Math.round(Number(form.discountPct || 0) * 100);
    if (!lines.length || bps < 0 || bps > PACKAGE_LIMITS.maxDiscountBps) return null;
    return quotePackage(lines, bps, minutes);
  }, [items, branchListings, form.discountPct, minutes]);

  if (q.isPending) return <PageLoading label={t("common.loading")} />;
  if (q.isError) return <Alert tone="error">{q.error.message}</Alert>;
  const p = q.data;
  const editable = p.status !== "ARCHIVED";
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setDirty(true); };
  const setItem = (i: number, patch: Partial<Item>) => { setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDirty(true); };
  const unused = branchListings.filter((l) => !items.some((i) => i.listingId === l.id));
  const photoOf = (l?: Stock) => [l?.cover ? { path: l.cover, slug: l.slug } : null];
  const perDay = (l: Stock) => (l.dailyRate ? `${money(l.dailyRate)} / ${t("common.day")}` : l.hourlyRate ? `${money(l.hourlyRate)} / ${t("common.hour")}` : t("inv.gap.price"));
  const err = (k: string) => errors[k]?.[0];

  return (
    <div className="rs-page space-y-5">
      <BackLink href="/owner/packages">{t("pk.back")}</BackLink>
      <header className="rs-page-head">
        <h1 className="rs-workspace-title">{p.titleEn}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={p.status} />
          {p.status === "PUBLISHED" && <Button asChild variant="ghost"><a href={`/packages/${p.slug}`} target="_blank" rel="noreferrer">{t("pk.view")}<ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden /></a></Button>}
        </div>
      </header>

      {message && <Alert tone={message.tone}>{message.text}{Object.values(errors).flat().length > 0 && <ul className="mt-1 list-inside list-disc">{Object.values(errors).flat().map((m) => <li key={m}>{m}</li>)}</ul>}</Alert>}
      {p.issues.length > 0 && p.status !== "PUBLISHED" && (
        <Alert tone="pending">
          <p className="font-medium">{t("pk.issues")}</p>
          <ul className="list-inside list-disc">{p.issues.map((i) => <li key={i.message}>{i.message}</li>)}</ul>
        </Alert>
      )}

      <form className="rs-split rs-split-work" onSubmit={(e) => { e.preventDefault(); setMessage(null); save.mutate(); }}>
        <div>
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0"><h2 className="rs-section-title mb-1">{t("pk.items")}</h2><p className="text-sm text-muted">{t("pk.sameBranch")}</p></div>
            {editable && unused.length > 0 && items.length < PACKAGE_LIMITS.itemsMax && (
              <Sheet title={t("pk.addItem")} closeLabel={t("common.close")} open={adding} onOpenChange={setAdding} trigger={<Button variant="ghost"><Plus size={17} aria-hidden />{t("pk.addItem")}</Button>}>
                <p className="mb-3 text-sm text-muted">{t("pk.pick")}</p>
                <ul className="grid grid-cols-1 gap-1">
                  {unused.map((l) => (
                    <li key={l.id}>
                      <button type="button" className="flex w-full items-center gap-4 rounded-2xl p-2 text-start hover:bg-canvas" onClick={() => { setItems([...items, { listingId: l.id, quantity: 1, optional: false }]); setDirty(true); setAdding(false); }}>
                        <Thumb photos={photoOf(l)} className="size-16" />
                        <span className="min-w-0 flex-1"><span className="block font-semibold">{l.titleEn}</span><span className="block text-sm text-muted">{perDay(l)}{l.status !== "PUBLISHED" && ` · ${t(`st.${l.status}` as never)}`}</span></span>
                        <Plus size={18} className="me-2 shrink-0 text-primary" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              </Sheet>
            )}
          </div>
          {err("items") && <p className="text-sm text-danger">{err("items")}</p>}
          <ul className="rs-kit">
            {items.map((it, i) => {
              const l = branchListings.find((x) => x.id === it.listingId) ?? p.items.find((x) => x.listingId === it.listingId)?.listing;
              const name = l?.titleEn ?? it.listingId;
              return (
                <li key={it.listingId}>
                  <Thumb photos={photoOf(l)} className="size-16 sm:size-20" />
                  <div className="min-w-0">
                    <p className="font-semibold">{name}</p>
                    {l && <p className="text-sm text-muted">{perDay(l)}</p>}
                    {l && l.status !== "PUBLISHED" && <StatusBadge status={l.status} />}
                  </div>
                  <div className="rs-kit-controls">
                    <Stepper label={`${t("pk.qty")}: ${name}`} value={it.quantity} disabled={!editable} onChange={(quantity) => setItem(i, { quantity })} />
                    <select aria-label={`${t("pk.optional")}: ${name}`} className="rs-select" value={it.optional ? "1" : ""} disabled={!editable} onChange={(e) => setItem(i, { optional: !!e.target.value })}>
                      <option value="">{t("pk.required")}</option><option value="1">{t("pk.optional")}</option>
                    </select>
                    {editable && <Button type="button" variant="subtle" size="icon" aria-label={`${t("pk.remove")}: ${name}`} onClick={() => { setItems(items.filter((_, j) => j !== i)); setDirty(true); }}><Trash2 size={18} aria-hidden /></Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-4 border-t border-line pt-6">
          <Field name="titleEn" label={t("pk.titleEn")} value={form.titleEn} onChange={(e) => set({ titleEn: e.target.value })} maxLength={100} disabled={!editable} error={err("titleEn")} />
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("pk.description")}</span>
            <textarea className={`${inputStyles} min-h-28 py-2.5`} value={form.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} disabled={!editable} />
          </label>
          <div className="max-w-xs"><Field name="discount" label={t("pk.discount")} hint={t("pk.discountHint")} type="number" min={0} max={PACKAGE_LIMITS.maxDiscountBps / 100} step="0.5" value={form.discountPct} onChange={(e) => set({ discountPct: e.target.value })} disabled={!editable} /></div>
        </section>

        {editable && dirty && (
          <div className="rs-savebar">
            <p className="text-sm font-semibold">{t("ed.unsaved")}</p>
            <div className="flex gap-2">
              <Button variant="subtle" onClick={() => { fill(p); setDirty(false); }}>{t("ed.undo")}</Button>
              <Button type="submit" loading={save.isPending}>{t("common.save")}</Button>
            </div>
          </div>
        )}
        </div>
        <aside>
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">{t("pk.preview")}</h2>
            <label className="flex items-center gap-2 text-sm">{t("pk.previewFor")}
              <select className="min-h-11 rounded-xl border border-line bg-surface px-3" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {PREVIEW.map((m) => <option key={m} value={m}>{m % 1440 ? fmt(t("pk.hours"), { n: m / 60 }) : m === 1440 ? t("pk.day1") : fmt(t("pk.days"), { n: m / 1440 })}</option>)}
              </select>
            </label>
          </div>
          {preview && (
            <dl className="space-y-2 text-sm [&_dd]:shrink-0">
              {preview.lines.map((l) => (
                <div key={l.listingId} className="flex justify-between gap-3">
                  <dt>{l.quantity} × {branchListings.find((x) => x.id === l.listingId)?.titleEn}</dt><dd dir="ltr">{money(l.rent)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-line pt-3"><dt>{t("pk.rent")}</dt><dd dir="ltr">{money(preview.rent)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t("pk.discountLine")}</dt><dd dir="ltr">− {money(preview.discount)}</dd></div>
              <div className="flex justify-between gap-3 text-base font-bold"><dt>{t("pk.afterDiscount")}</dt><dd dir="ltr">{money(preview.rentAfterDiscount)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t("pk.deposit")}</dt><dd dir="ltr">{money(preview.deposit)}</dd></div>
            </dl>
          )}
          {!!preview?.missingRate.length && <p className="text-sm text-pending">{t("pk.noRate")}</p>}
          {preview && <p className="text-xs text-muted">{t("pk.requiredOnly")}</p>}
        </Card>

        {editable && (
          <div className="flex flex-wrap gap-2">
            {(p.status === "DRAFT" || p.status === "PAUSED") && (
              <Button type="button" disabled={act.isPending || dirty} loading={act.isPending && act.variables === "publish"} title={dirty ? t("pk.unsaved") : undefined} onClick={() => act.mutate("publish")}>{t("pk.publish")}</Button>
            )}
            {p.status === "PUBLISHED" && <Button type="button" variant="ghost" disabled={act.isPending} loading={act.isPending && act.variables === "pause"} onClick={() => act.mutate("pause")}>{t("pk.pause")}</Button>}
            <Button type="button" variant="ghost" disabled={act.isPending} loading={act.isPending && act.variables === "archive"} onClick={() => act.mutate("archive")}>{t("pk.archive")}</Button>
          </div>
        )}
        </aside>
      </form>
    </div>
  );
}
