"use client";

import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Image, { type ImageProps } from "next/image";
import { useEffect, useState } from "react";
import { Button } from "./button";

export function ImageGallery({ images, previousLabel, nextLabel, label, dir = "ltr" }: {
  images: { src: ImageProps["src"]; alt: string }[];
  previousLabel: string;
  nextLabel: string;
  label: string;
  dir?: "ltr" | "rtl";
}) {
  const [ref, embla] = useEmblaCarousel({ direction: dir, loop: true });
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    if (!embla) return;
    const sync = () => setSelected(embla.selectedScrollSnap());
    sync();
    embla.on("select", sync).on("reInit", sync);
    return () => { embla.off("select", sync).off("reInit", sync); };
  }, [embla]);

  if (!images.length) return null;
  return <section aria-label={label} className="min-w-0">
    <div className="overflow-hidden rounded-xl" ref={ref}>
      <div className="flex touch-pan-y">
        {images.map(({ src, alt }, index) => (
          <div className="relative aspect-[4/3] min-w-0 flex-[0_0_100%] bg-accent" key={index} aria-hidden={index !== selected}>
            <Image src={src} alt={alt} fill sizes="(min-width: 768px) 45vw, 90vw" className="object-cover" />
          </div>
        ))}
      </div>
    </div>
    {images.length > 1 && <div className="mt-3 flex items-center justify-between gap-2">
      <Button variant="ghost" size="icon" aria-label={previousLabel} onClick={() => embla?.scrollPrev()}>
        <ChevronLeft aria-hidden size={18} className="rtl:-scale-x-100" />
      </Button>
      <bdi role="status" className="text-sm text-muted">{selected + 1} / {images.length}</bdi>
      <Button variant="ghost" size="icon" aria-label={nextLabel} onClick={() => embla?.scrollNext()}>
        <ChevronRight aria-hidden size={18} className="rtl:-scale-x-100" />
      </Button>
    </div>}
  </section>;
}
