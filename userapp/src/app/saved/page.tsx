"use client";
import Link from "next/link";
import { Heart } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useFavorites } from "@/lib/favorites";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { mediaUrl, money, titleOf } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { EmptyState, PageHead, SignInPrompt } from "@/components/page-head";
import { EquipmentImage } from "@/components/equipment-image";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";

export default function SavedPage() {
  const { t, locale } = useI18n();
  const me = useMe();
  const qc = useQueryClient();
  const favs = useFavorites(!!me.data);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/me/favorites/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["favorites"] }),
  });

  if (me.isPending) return <PageLoading label={t("common.loading")} />;
  if (!me.data) return <SignInPrompt icon={Heart} title={t("saved.title")} text={t("account.signedOut")} next="/saved" />;

  return (
    <div className="space-y-6">
      <PageHead title={t("saved.title")} />
      {favs.isPending && <PageLoading label={t("common.loading")} />}
      {favs.isError && <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => favs.refetch()}>{t("common.retry")}</Button></Alert>}
      {favs.data?.items.length === 0 && <EmptyState icon={Heart} text={t("saved.empty")} href="/search" action={t("saved.browse")} />}
      <ul className="rs-cardgrid">
        {favs.data?.items.map((f) => (
          <li key={f.listingId} className="group relative min-w-0">
            <div className={`relative aspect-[4/3] overflow-hidden rounded-2xl bg-accent ${f.available ? "" : "grayscale"}`}>
              <EquipmentImage src={mediaUrl(f.photo, f.slug)} sizes="(min-width: 1024px) 20rem, 45vw" />
            </div>
            <div className="min-w-0 space-y-1 pt-3 text-sm">
              {f.available
                ? <Link href={`/equipment/${f.slug}`} className="font-heading text-base leading-snug font-bold after:absolute after:inset-0 group-hover:text-primary">{titleOf(f, locale)}</Link>
                : <p className="font-heading text-base leading-snug font-bold text-muted">{titleOf(f, locale)}</p>}
              <p className="text-muted">{f.area}, {f.city}</p>
              {f.dailyRate && <p><bdi className="text-base font-bold">{money(f.dailyRate)}</bdi> <span className="text-muted">{t("card.perDay")}</span></p>}
              {!f.available && <Pill className="mt-1 bg-pending-bg text-pending">{t("saved.unavailable")}</Pill>}
            </div>
            <button type="button" onClick={() => remove.mutate(f.listingId)} disabled={remove.isPending} aria-label={`${t("saved.remove")}: ${titleOf(f, locale)}`}
              className="absolute end-2 top-2 grid size-11 place-items-center rounded-full bg-surface/95 shadow-card sm:end-3 sm:top-3"><Heart size={18} aria-hidden className="fill-primary text-primary" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
