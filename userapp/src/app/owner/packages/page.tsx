"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { CreateSheet, ListingsHead } from "@/components/workspace/listings-head";
import { StatusBadge } from "@/components/workspace/status-badge";
import { Thumb } from "@/components/workspace/thumb";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, useOrg } from "@/lib/owner";
import type { Photo } from "@/lib/tasks";

type Pkg = {
  id: string; titleEn: string; status: string; discountBps: number; branchId: string; photos: Photo[]; dailyRent: number | null; dailyPrice: number | null;
  items: { quantity: number; optional: boolean; listing: { titleEn: string } }[];
};

export default function PackagesPage() {
  return <Suspense><Packages /></Suspense>;
}

function Packages() {
  const { t } = useI18n();
  const router = useRouter();
  const wantsNew = useSearchParams().get("new") === "1";
  const { org, isPending } = useOrg();
  const [text, setText] = useState("");
  const list = useQuery({ queryKey: ["owner-packages", org?.id], enabled: !!org, queryFn: () => api<{ items: Pkg[] }>(`/owner/packages?organizationId=${org!.id}`) });

  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return <Alert>{t("home.noOrgs")} <Link href="/owner/start" className="font-semibold underline">{t("nav.becomeSupplier")}</Link></Alert>;
  const needle = text.trim().toLowerCase();
  const rows = (list.data?.items ?? []).filter((p) => !needle || [p.titleEn, ...p.items.map((i) => i.listing.titleEn)].some((v) => v.toLowerCase().includes(needle)));

  return (
    <div className="rs-page">
      <ListingsHead text={text} onText={setText} create={
        <CreateSheet org={org} title={t("pk.new")} label={t("pk.titleEn")} hint={t("pk.newHint")} minLength={5} openAtStart={wantsNew} onCreate={async (titleEn, branchId) => {
          const p = await api<{ id: string }>("/owner/packages", { method: "POST", body: JSON.stringify({ branchId, titleEn, items: [] }) });
          router.push(`/owner/packages/${p.id}`);
        }} />
      } />
      {list.isError && <Alert tone="error">{list.error.message} <Button variant="ghost" onClick={() => list.refetch()}>{t("common.retry")}</Button></Alert>}
      {list.isPending && <PageLoading label={t("common.loading")} />}
      {list.isSuccess && !rows.length && <div className="rs-quiet"><Layers size={26} strokeWidth={1.7} aria-hidden /><p>{t(list.data.items.length ? "inv.noMatch" : "pk.empty")}</p></div>}
      <ul className="rs-cards-wide gap-y-10!">
        {rows.map((p) => (
          <li key={p.id}>
            <Link href={`/owner/packages/${p.id}`} className="rs-package group">
              <span className="relative block">
                <Thumb photos={p.photos} className="aspect-[16/10] w-full rounded-2xl" />
                {p.discountBps > 0 && <Pill className="absolute start-3 top-3 bg-highlight text-highlight-fg">{fmt(t("pk.off"), { n: p.discountBps / 100 })}</Pill>}
              </span>
              <span className="mt-3.5 flex items-start justify-between gap-4">
                <span className="text-lg leading-snug font-bold group-hover:underline">{p.titleEn}</span>
                {p.dailyPrice !== null && (
                  <span className="shrink-0 text-end"><strong className="block text-lg leading-snug"><bdi>{money(p.dailyPrice)}</bdi></strong>
                    <span className="text-sm text-muted">{p.dailyRent !== p.dailyPrice && <><s><bdi>{money(p.dailyRent)}</bdi></s> </>}/ {t("common.day")}</span></span>
                )}
              </span>
              <span className="mt-1.5 block text-sm text-muted">{p.items.length ? p.items.filter((i) => !i.optional).map((i) => `${i.quantity} × ${i.listing.titleEn}`).join(", ") : t("pk.noItems")}</span>
              <span className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted"><span className="text-ink"><StatusBadge status={p.status} /></span>{org.branches.find((b) => b.id === p.branchId)?.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
