"use client";

import { ChevronLeft, ChevronRight, ZoomIn, Minus, Plus, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { EquipmentImage } from "./equipment-image";
import { useI18n } from "./i18n-provider";
import { fmt } from "@/lib/format";

export function EquipmentGallery({ photos, title, badge }: { photos: string[]; title: string; badge?: string | null }) {
  const { t, locale } = useI18n();
  const [index, setIndex] = useState(0);
  const firstX = useRef<number | null>(null);
  const active = Math.min(index, Math.max(photos.length - 1, 0));
  const step = (direction: number) => setIndex((active + direction + photos.length) % photos.length);
  const arrowClass = "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-surface/90 text-ink shadow-card backdrop-blur transition hover:scale-105 hover:text-primary sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100";

  return (
    <section aria-label={t("search.photos")} className="min-w-0 space-y-3">
      <div className="group relative aspect-[4/3] touch-pan-y overflow-hidden rounded-[1.75rem] bg-accent shadow-card sm:aspect-[16/10]" onTouchStart={(event) => {
        firstX.current = event.touches[0]?.clientX ?? null;
      }} onTouchEnd={(event) => {
        if (photos.length < 2 || firstX.current === null) return;
        const shift = (event.changedTouches[0]?.clientX ?? firstX.current) - firstX.current;
        firstX.current = null;
        if (Math.abs(shift) > 40) step((shift < 0 ? 1 : -1) * (locale === "ur" ? -1 : 1));
      }}>
        <EquipmentImage src={photos[active] ?? null} alt={title} sizes="(min-width: 768px) 60vw, 96vw" eager className="transition-transform duration-700 group-hover:scale-[1.02]" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/25 to-transparent" aria-hidden />
        {badge && <p className="absolute start-4 top-4 rounded-full bg-surface/90 px-3 py-1.5 text-xs font-semibold text-ink shadow-card backdrop-blur">{badge}</p>}
        {photos[active] && <Dialog.Root>
          <Dialog.Trigger aria-label={t("gallery.open")} className="absolute inset-0 cursor-zoom-in rounded-[inherit] focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary">
            <span className="absolute end-4 top-4 grid size-11 place-items-center rounded-full bg-surface/95 text-ink shadow-card transition hover:text-primary">
              <ZoomIn size={21} aria-hidden />
            </span>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/95" />
            <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-[101] flex flex-col text-white outline-none">
              <div className="flex items-center gap-3 px-4 py-2">
                <Dialog.Title className="flex-1 truncate text-sm font-semibold">{title}</Dialog.Title>
                {photos.length > 1 && <bdi className="text-sm">{active + 1} / {photos.length}</bdi>}
                <Dialog.Close aria-label={t("common.close")} className="grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><X size={20} /></Dialog.Close>
              </div>
              <ZoomPhoto key={photos[active]} src={photos[active]} title={title} />
              {photos.length > 1 && <>
                <button type="button" onClick={() => step(-1)} aria-label={t("search.prevPhoto")} className={`${arrowClass} start-2 sm:opacity-100!`}><ChevronLeft className="rtl:-scale-x-100" /></button>
                <button type="button" onClick={() => step(1)} aria-label={t("search.nextPhoto")} className={`${arrowClass} end-2 sm:opacity-100!`}><ChevronRight className="rtl:-scale-x-100" /></button>
              </>}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>}
        {photos.length > 1 && <>
          <button type="button" onClick={() => step(-1)} aria-label={t("search.prevPhoto")} className={`${arrowClass} start-4`}><ChevronLeft size={20} className="rtl:-scale-x-100" aria-hidden /></button>
          <button type="button" onClick={() => step(1)} aria-label={t("search.nextPhoto")} className={`${arrowClass} end-4`}><ChevronRight size={20} className="rtl:-scale-x-100" aria-hidden /></button>
          <p className="absolute bottom-4 end-4 rounded-full bg-black/55 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur" aria-live="polite"><bdi>{active + 1} / {photos.length}</bdi></p>
        </>}
      </div>
      {photos.length > 1 && <div className="flex gap-2 overflow-x-auto p-1">
        {photos.map((photo, index) => (
          <button type="button" key={photo} onClick={() => setIndex(index)} aria-label={fmt(t("search.photo"), { n: index + 1 })} aria-pressed={index === active}
            className={`relative size-20 shrink-0 overflow-hidden rounded-2xl ring-2 ring-offset-2 ring-offset-canvas transition ${index === active ? "ring-primary" : "opacity-65 ring-transparent hover:opacity-100"}`}>
            <EquipmentImage src={photo} sizes="64px" />
          </button>
        ))}
      </div>}
    </section>
  );
}

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function ZoomPhoto({ src, title }: { src: string; title: string }) {
  const { t } = useI18n();
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, Point>());
  const frame = useRef<HTMLDivElement>(null);
  const adjust = (factor: number, at?: Point, dx = 0, dy = 0) => {
    const rect = frame.current!.getBoundingClientRect();
    const image = frame.current!.querySelector("img");
    const aspect = image?.naturalHeight ? image.naturalWidth / image.naturalHeight : rect.width / rect.height;
    setView(old => {
      const scale = Math.min(5, Math.max(1, old.scale * factor));
      const ratio = scale / old.scale;
      const offset = (size: number, fitted: number, position: number, anchor: number, delta: number) => {
        const limit = Math.max(0, (fitted * scale - size) / 2);
        return Math.max(-limit, Math.min(limit, position * ratio + anchor * (1 - ratio) + delta));
      };
      return {
        scale,
        x: offset(rect.width, Math.min(rect.width, rect.height * aspect), old.x, at ? at.x - rect.left - rect.width / 2 : 0, dx),
        y: offset(rect.height, Math.min(rect.height, rect.width / aspect), old.y, at ? at.y - rect.top - rect.height / 2 : 0, dy),
      };
    });
  };
  const control = "grid size-11 place-items-center rounded-full hover:bg-white/15 disabled:opacity-35";
  return <>
    <div ref={frame} className={`relative min-h-0 flex-1 touch-none overflow-hidden select-none ${view.scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
      onDoubleClick={e => adjust(view.scale > 1 ? 0 : 2, { x: e.clientX, y: e.clientY })}
      onWheel={e => adjust(Math.exp(-e.deltaY * 0.002), { x: e.clientX, y: e.clientY })}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onLostPointerCapture={e => pointers.current.delete(e.pointerId)}
      onPointerMove={e => {
        const points = pointers.current;
        const old = points.get(e.pointerId);
        if (!old) return;
        const next = { x: e.clientX, y: e.clientY };
        points.set(e.pointerId, next);
        const other = [...points.values()].find(point => point !== next);
        if (other) {
          adjust(distance(next, other) / Math.max(1, distance(old, other)), other);
        } else if (view.scale > 1) adjust(1, undefined, next.x - old.x, next.y - old.y);
      }}>
      <div className="pointer-events-none absolute inset-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        <EquipmentImage src={src} alt={title} sizes="100vw" eager className="object-contain!" />
      </div>
    </div>
    <div dir="ltr" className="mx-auto my-3 flex items-center rounded-full border border-white/15 bg-white/10 p-1">
      <button type="button" className={control} disabled={view.scale <= 1} aria-label={t("gallery.out")} onClick={() => adjust(1 / 1.5)}><Minus size={20} /></button>
      <button type="button" className="h-11 w-20 rounded-full text-sm font-semibold tabular-nums hover:bg-white/15" aria-label={t("gallery.reset")} title={t("gallery.reset")} onClick={() => adjust(0)}>{Math.round(view.scale * 100)}%</button>
      <button type="button" className={control} disabled={view.scale >= 5} aria-label={t("gallery.in")} onClick={() => adjust(1.5)}><Plus size={20} /></button>
    </div>
  </>;
}
