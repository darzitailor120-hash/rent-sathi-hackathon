"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { MarketFooter, MarketHeader } from "./market-header";
import { PlaceProvider } from "./place-provider";
import { BottomNav } from "./bottom-nav";

export function AppFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  // Owner and admin pages have their own frame (components/workspace/shell.tsx).
  if (/^\/(owner|admin)(\/|$)/.test(path)) return children;
  if (path === "/ui-preview") return <main id="main" className="mx-auto max-w-[1440px] px-3 pb-12 pt-5 sm:px-8">{children}</main>;

  const focused = path === "/checkout" || path.startsWith("/checkout/") || path.endsWith("/receipt");
  const auth = path.startsWith("/auth");

  return (
    <PlaceProvider>
      <div className={`flex min-h-dvh flex-col print:block print:min-h-0 ${focused ? "" : "pb-[calc(4rem+1px+env(safe-area-inset-bottom))] md:pb-0 print:pb-0"}`}>
        <MarketHeader compact={focused} />
        <main data-view={path.split("/")[1] || "home"} id="main" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1320px] flex-1 px-4 pb-14 pt-6 outline-none sm:px-8 sm:pt-8 print:p-0">
          {children}
        </main>
        {!focused && <>{!auth && <MarketFooter />}<BottomNav /></>}
      </div>
    </PlaceProvider>
  );
}
