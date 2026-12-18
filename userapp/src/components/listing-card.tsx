"use client";

import Link from "next/link";
import { Heart, Star } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ListingCard as Listing } from "@rentsathi/shared";
import { useI18n } from "./i18n-provider";
import { cityLabel, fmt, mediaUrl, money, titleOf } from "@/lib/format";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { favoritesKey, useFavorites } from "@/lib/favorites";
import { EquipmentImage } from "./equipment-image";

export function ListingCard({ item, window, eager }: { item: Listing; window?: string; eager?: boolean }) {
  const { t, locale } = useI18n();
  const name = titleOf(item, locale);
  const href = `/equipment/${item.slug}${window ? `?${window}` : ""}`;
  const rate = item.dailyRate ?? item.hourlyRate;
  return (
    <article className="group relative h-full min-w-0">
      <Link href={href} className="block h-full rounded-2xl">
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-accent">
          <EquipmentImage src={mediaUrl(item.photo, item.slug)} sizes="(min-width: 1024px) 24vw, 46vw" eager={eager}
            className="motion-safe:transition-transform motion-safe:duration-300 motion-safe:[@media(hover:hover)]:group-hover:scale-[1.04]" />
          {window && <span className="absolute inset-x-2 bottom-2 w-fit rounded-xl bg-surface px-2.5 py-1 text-xs font-semibold text-primary">{t("card.available")}</span>}
        </div>
        <div className="space-y-0.5 px-0.5 pt-3">
          <div className="flex items-start gap-2">
            <h3 dir="auto" className="line-clamp-2 min-w-0 flex-1 text-start text-[.95rem] leading-snug font-bold sm:text-base group-hover:text-primary">{name}</h3>
            {item.rating && <span className="flex shrink-0 items-center gap-1 text-sm"><Star size={14} className="fill-highlight text-highlight" aria-hidden /><bdi>{item.rating.average} ({item.rating.count})</bdi></span>}
          </div>
          <p className="text-sm text-muted">
            <bdi>{item.area}</bdi>, {cityLabel(item.city, locale)}
            {item.distanceKm !== null && <span> · <bdi>{item.distanceKm}</bdi> {t("card.away")}</span>}
          </p>
          {rate !== null && <p className="pt-1"><strong className="font-bold"><bdi>{money(rate)}</bdi></strong> <span className="text-sm text-muted">{t(item.dailyRate !== null ? "card.perDay" : "card.perHour")}</span></p>}
          <p className="text-xs text-muted">{t("bk.purpose.DEPOSIT")}: <bdi className="whitespace-nowrap">{money(item.deposit)}</bdi></p>
        </div>
      </Link>
      <FavoriteAction item={item} name={name} href={href} />
    </article>
  );
}

function FavoriteAction({ item, name, href }: { item: Listing; name: string; href: string }) {
  const { t } = useI18n();
  const me = useMe();
  const favorites = useFavorites(!!me.data);
  const queryClient = useQueryClient();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [animate, setAnimate] = useState(false);
  const saved = optimistic ?? favorites.data?.items.some((favorite) => favorite.listingId === item.id) ?? false;

  const save = useMutation({
    mutationFn: (next: boolean) => api(`/me/favorites/${item.id}`, { method: next ? "PUT" : "DELETE" }),
    onMutate: (next) => { setOptimistic(next); setAnimate(true); },
    onSuccess: (_, next) => {
      queryClient.setQueryData(favoritesKey, (data: ReturnType<typeof useFavorites>["data"]) => {
        if (!data) return data;
        const items = data.items.filter((favorite) => favorite.listingId !== item.id);
        return { items: next ? [{ ...item, listingId: item.id, available: true }, ...items] : items };
      });
      queryClient.setQueryData(["listing", item.slug], (listing: (Listing & { saved?: boolean }) | undefined) =>
        listing && { ...listing, saved: next });
    },
    onSettled: () => {
      setOptimistic(null);
      void queryClient.invalidateQueries({ queryKey: favoritesKey });
      void queryClient.invalidateQueries({ queryKey: ["listing", item.slug] });
    },
  });

  useEffect(() => {
    if (!animate) return;
    const timer = setTimeout(() => setAnimate(false), 150);
    return () => clearTimeout(timer);
  }, [animate]);

  const label = fmt(t(saved ? "card.removeNamed" : "card.saveNamed"), { item: name });
  const style = "absolute end-2 top-2 grid size-11 place-items-center rounded-full bg-surface/95 text-ink shadow-card hover:text-primary";
  if (!me.data) {
    return <Link href={`/auth?next=${encodeURIComponent(href)}`} aria-label={label} className={style}><Heart size={18} aria-hidden /></Link>;
  }

  return (
    <>
      <button type="button" className={style} aria-label={label} aria-pressed={saved} disabled={save.isPending || favorites.isPending}
        onClick={() => save.mutate(!saved)}>
        <Heart size={18} aria-hidden className={`${saved ? "fill-primary text-primary" : ""} ${animate ? "motion-safe:animate-[heart-tap_140ms_ease-out]" : ""}`} />
      </button>
      {save.isError && <p role="alert" className="absolute inset-x-3 top-16 rounded-lg border border-danger/30 bg-danger-bg p-2 text-xs font-medium text-danger">{t("card.saveError")}</p>}
    </>
  );
}

export function CardSkeleton() {
  return (
    <div aria-hidden className="space-y-3 motion-safe:animate-pulse">
      <div className="aspect-[4/3] rounded-2xl bg-line/70" />
      <div className="h-4 w-3/4 rounded-full bg-line/70" />
      <div className="h-3 w-1/2 rounded-full bg-line/60" />
      <div className="h-4 w-1/3 rounded-full bg-line/60" />
    </div>
  );
}
