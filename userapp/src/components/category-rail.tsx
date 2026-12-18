"use client";
import Link from "next/link";
import { AudioLines, Camera, Drill, Fan, Grid2X2, Lamp, Monitor, Projector, Tent, UtilityPole, Zap, type LucideIcon } from "lucide-react";
import type { Category } from "@/lib/catalog";
import { useI18n } from "./i18n-provider";

const icons: Record<string, LucideIcon> = {
  projectors: Projector, sound: AudioLines, generators: Zap, cameras: Camera, "tents-furniture": Tent,
  "power-tools": Drill, ladders: UtilityPole, cooling: Fan, lighting: Lamp, screens: Monitor,
};

/** One scrolling line of categories: links on the home page (`href`), filters on the search page (`onPick`). */
export function CategoryRail({ items, href, active, onPick }: { items: Category[]; href?: (slug: string) => string; active?: string | null; onPick?: (slug?: string) => void }) {
  const { t, locale } = useI18n();
  const inside = (slug: string, name: string) => {
    const Icon = icons[slug] ?? Grid2X2;
    return <><Icon size={26} strokeWidth={1.6} aria-hidden />{name}</>;
  };
  return (
    <nav aria-label={t("search.categories")} className="rs-cats">
      {onPick && <button type="button" className="rs-cat" aria-pressed={!active} onClick={() => onPick(undefined)}>{inside("", t("search.allCategories"))}</button>}
      {items.map((c) => {
        const name = locale === "ur" ? c.nameUr : c.nameEn;
        return href ? <Link key={c.slug} href={href(c.slug)} className="rs-cat">{inside(c.slug, name)}</Link>
          : <button key={c.slug} type="button" className="rs-cat" aria-pressed={active === c.slug} onClick={() => onPick?.(c.slug)}>{inside(c.slug, name)}</button>;
      })}
    </nav>
  );
}
