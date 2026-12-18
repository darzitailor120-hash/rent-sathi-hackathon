"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { EquipmentImage } from "./equipment-image";
import { useI18n } from "./i18n-provider";
import { fmt } from "@/lib/format";

export function EquipmentGallery({ photos, title }: { photos: string[]; title: string }) {
  const { t, locale } = useI18n();
  const [index, setIndex] = useState(0);
  const firstX = useRef<number | null>(null);
  const active = Math.min(index, Math.max(photos.length - 1, 0));
  const step = (direction: number) => setIndex((active + direction + photos.length) % photos.length);
  const arrowClass = "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-surface/95 text-ink shadow-card hover:text-primary";

  return (
    <section aria-label={t("search.photos")} className="min-w-0 space-y-3">
      <div className="relative aspect-[4/3] touch-pan-y overflow-hidden rounded-3xl bg-accent sm:aspect-[3/2]" onTouchStart={(event) => {
        firstX.current = event.touches[0]?.clientX ?? null;
      }} onTouchEnd={(event) => {
        if (photos.length < 2 || firstX.current === null) return;
        const shift = (event.changedTouches[0]?.clientX ?? firstX.current) - firstX.current;
        firstX.current = null;
        if (Math.abs(shift) > 40) step((shift < 0 ? 1 : -1) * (locale === "ur" ? -1 : 1));
      }}>
        <EquipmentImage src={photos[active] ?? null} alt={title} sizes="(min-width: 768px) 60vw, 96vw" eager />
        {photos.length > 1 && <>
          <button type="button" onClick={() => step(-1)} aria-label={t("search.prevPhoto")} className={`${arrowClass} start-3`}><ChevronLeft size={20} className="rtl:-scale-x-100" aria-hidden /></button>
          <button type="button" onClick={() => step(1)} aria-label={t("search.nextPhoto")} className={`${arrowClass} end-3`}><ChevronRight size={20} className="rtl:-scale-x-100" aria-hidden /></button>
          <p className="absolute bottom-3 end-3 rounded-full bg-surface px-3 py-1.5 text-xs font-semibold" aria-live="polite"><bdi>{active + 1} / {photos.length}</bdi></p>
        </>}
      </div>
      {photos.length > 1 && <div className="flex gap-2 overflow-x-auto p-1">
        {photos.map((photo, index) => (
          <button type="button" key={photo} onClick={() => setIndex(index)} aria-label={fmt(t("search.photo"), { n: index + 1 })} aria-pressed={index === active}
            className={`relative size-18 shrink-0 overflow-hidden rounded-xl border-2 ${index === active ? "border-primary" : "border-transparent"}`}>
            <EquipmentImage src={photo} sizes="64px" />
          </button>
        ))}
      </div>}
    </section>
  );
}
