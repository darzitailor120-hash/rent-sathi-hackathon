"use client";
import { useState } from "react";
import { Package } from "lucide-react";
import { mediaUrl } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { Photo } from "@/lib/tasks";

export function ListingPhoto({ path, slug, className }: { path?: string | null; slug?: string; className?: string }) {
  const src = mediaUrl(path ?? null, slug);
  const [failed, setFailed] = useState<string>();
  return (
    <span aria-hidden className={cn("relative grid min-h-0 min-w-0 shrink-0 place-items-center overflow-hidden bg-accent text-primary", className)}>
      {src && src !== failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- private photos require the signed-in user's cookie
        <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} className="absolute inset-0 size-full object-cover" />
      ) : <Package size={22} strokeWidth={1.6} className="max-w-full" />}
    </span>
  );
}

/** Square photo of an item. Several photos become a small collage. Decorative: the title beside it names the item. */
export function Thumb({ photos, className }: { photos: (Photo | null | undefined)[]; className?: string }) {
  const list = photos.filter((p): p is Photo => !!p).slice(0, 3);
  return (
    <span aria-hidden className={cn("grid shrink-0 gap-0.5 overflow-hidden rounded-xl bg-accent text-primary", list.length > 1 && "grid-cols-2", list.length === 3 && "grid-rows-2", className)}>
      {list.length === 0 && <span className="grid size-full place-items-center"><Package size={22} strokeWidth={1.6} /></span>}
      {list.map((p, i) => (
        <ListingPhoto key={p.path} path={p.path} slug={p.slug} className={cn("size-full", list.length === 3 && i === 0 && "row-span-2")} />
      ))}
    </span>
  );
}
