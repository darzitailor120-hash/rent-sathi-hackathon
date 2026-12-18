"use client";

import Image from "next/image";
import { ImageOff } from "lucide-react";
import { useState } from "react";
import { useI18n } from "./i18n-provider";

export function EquipmentImage({ src, alt = "", sizes, eager = false, className = "" }: {
  src: string | null;
  alt?: string;
  sizes: string;
  eager?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-accent text-sm text-muted">
      <ImageOff aria-hidden size={23} />
      <span>{t("card.noPhoto")}</span>
    </div>
  );

  return <Image src={src} alt={alt} fill sizes={sizes} unoptimized loading={eager ? "eager" : "lazy"}
    className={`object-cover ${className}`} onError={() => setFailed(src)} />;
}
