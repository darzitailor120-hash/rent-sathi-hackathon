"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "./i18n-provider";
import { marketNav, marketSection } from "./market-nav";
import { useMe } from "@/lib/auth";

export function BottomNav() {
  const { t } = useI18n();
  const section = marketSection(usePathname());
  const signedIn = !!useMe().data;

  return (
    <nav aria-label={t("nav.primary")} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul className="mx-auto flex max-w-md justify-between">
        {marketNav.filter(({ href }) => signedIn || href !== "/bookings").map(({ href, label, Icon }) => {
          const active = section === href;
          return (
            <li key={href} className="min-w-0 flex-1">
              <Link href={href} aria-current={active ? "page" : undefined}
                className={`flex min-h-16 flex-col items-center justify-center gap-1 text-center text-[11px] leading-tight ${active ? "font-bold text-primary" : "font-medium text-muted hover:text-primary"}`}>
                <span className={`grid h-7 w-12 place-items-center rounded-full ${active ? "bg-accent" : ""}`}><Icon size={20} strokeWidth={active ? 2.2 : 1.75} aria-hidden /></span>
                {t(label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
