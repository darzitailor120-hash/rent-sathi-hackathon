import { Package } from "lucide-react";
import { mediaUrl } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { Photo } from "@/lib/tasks";

/** Square photo of an item. Several photos become a small collage. Decorative: the title beside it names the item. */
export function Thumb({ photos, className }: { photos: (Photo | null | undefined)[]; className?: string }) {
  const list = photos.filter((p): p is Photo => !!p).slice(0, 3);
  return (
    <span aria-hidden className={cn("grid shrink-0 gap-0.5 overflow-hidden rounded-xl bg-accent text-primary", list.length > 1 && "grid-cols-2", list.length === 3 && "grid-rows-2", className)}>
      {list.length === 0 && <span className="grid size-full place-items-center"><Package size={22} strokeWidth={1.6} /></span>}
      {list.map((p, i) => (
        // eslint-disable-next-line @next/next/no-img-element -- unpublished photos need the owner's cookie
        <img key={p.path} src={mediaUrl(p.path, p.slug)!} alt="" loading="lazy" className={cn("size-full min-h-0 min-w-0 object-cover", list.length === 3 && i === 0 && "row-span-2")} />
      ))}
    </span>
  );
}
