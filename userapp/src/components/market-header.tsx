"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Box, ChevronDown, Heart, LayoutDashboard, LogIn, LogOut, MapPin, Plus, Scale, UserPlus, UserRound, type LucideIcon } from "lucide-react";
import { cityBySlug } from "@rentsathi/shared";
import { useState } from "react";
import { useI18n } from "./i18n-provider";
import { ThemeSwitch } from "./theme-switch";
import { LanguageSwitch } from "./language-switch";
import { LocationDropdown } from "./location-picker";
import { placeParams, usePlace } from "./place-provider";
import { marketNav, marketSection } from "./market-nav";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";
import { useFavorites } from "@/lib/favorites";


/** The user's workspace for the menu: "Dashboard" for owners and staff, "List equipment" for an owner still setting up. Nothing for renters. */
function useWorkspaceLink() {
  const { t } = useI18n();
  const home = workspaceHome(useMe().data);
  if (!home) return null;
  return home === "/owner/start" ? { href: home, label: t("nav.list"), Icon: Plus } : { href: home, label: t("nav.dashboard"), Icon: LayoutDashboard };
}

/** The bar's main button. Owners get "List equipment" (a new listing, or business setup first); staff get "Dashboard". */
function useBarAction() {
  const { t } = useI18n();
  const me = useMe().data;
  if (!me) return null;
  if (me.memberships.length) return { href: "/owner/inventory?new=1", label: t("nav.list"), Icon: Plus };
  if (me.accountType === "OWNER") return { href: "/owner/start", label: t("nav.list"), Icon: Plus };
  const home = workspaceHome(me);
  return home ? { href: home, label: t("nav.dashboard"), Icon: LayoutDashboard } : null;
}

export function Wordmark({ onDark = false }: { onDark?: boolean }) {
  return (
    <span dir="ltr" className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap font-heading text-lg font-extrabold tracking-[-0.04em] sm:text-xl">
      <span className="rs-mark grid size-9 place-items-center rounded-xl">
        <Box size={20} strokeWidth={2.15} aria-hidden />
      </span>
      RentSathi <span className={`-ms-1 ${onDark ? "text-[#6fdab4]" : "text-primary"}`}>AI</span>
    </span>
  );
}

export function MarketHeader({ compact }: { compact: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <a href="#main" className="skip-link rounded-lg bg-surface p-3 print:hidden">{t("nav.skip")}</a>
      <header className="sticky top-0 z-30 mx-auto w-full max-w-[1320px] px-3 pt-3 sm:px-8 print:hidden">
        <div className="flex min-h-16 items-center justify-between gap-2 rounded-full border border-line/80 bg-surface/80 ps-3 pe-2 shadow-[0_10px_40px_-16px_rgb(6_19_15/.28)] backdrop-blur-xl backdrop-saturate-150 sm:ps-4">
          <Link href="/" className="inline-flex min-h-11 shrink-0 items-center rounded-full" aria-label="RentSathi AI"><Wordmark /></Link>
          {compact ? (
            <div className="flex items-center gap-1"><LanguageSwitch compact /><ThemeSwitch /></div>
          ) : <HeaderNavigation />}
        </div>
      </header>
    </>
  );
}

function HeaderNavigation() {
  const { t, locale } = useI18n();
  const { place, choosePlace } = usePlace();
  const action = useBarAction();
  const signedInFavorites = useFavorites(!!useMe().data);
  const savedCount = signedInFavorites.data?.items.length ?? 0;
  const path = usePathname();
  const router = useRouter();
  const active = marketSection(path);
  // Rentals belong to a person: the link appears once they are signed in.
  const signedIn = !!useMe().data;
  const city = place.city && cityBySlug(place.city);
  const location = city ? (locale === "ur" ? city.nameUr : city.nameEn) : t(place.lat === undefined ? "search.chooseCity" : "search.nearMe");

  return (
    <>
      <nav aria-label={t("nav.primary")} className="hidden min-w-0 flex-1 justify-center lg:flex"><div className="flex gap-0.5 rounded-full border border-line/70 bg-canvas/80 p-1">
        {marketNav.filter(({ href }) => href !== "/saved" && href !== "/account" && (signedIn || href !== "/bookings")).map(({ href, label }) => (
          <Link key={href} href={href === "/" ? "/search" : href} aria-current={active === href ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors xl:px-5 ${active === href ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"}`}>
            {t(label)}
          </Link>
        ))}
      </div></nav>
      <div className="flex shrink-0 items-center gap-1">
        <LocationDropdown value={place} onChange={next => {
          choosePlace(next);
          if (path === "/search") {
            const filters = new URLSearchParams(window.location.search);
            for (const key of ["city", "lat", "lng", "radiusKm"]) filters.delete(key);
            placeParams(next).forEach((value, key) => filters.set(key, value));
            router.replace(filters.size ? `/search?${filters}` : "/search", { scroll: false });
          }
        }}>
            <button type="button" aria-label={`${t("search.city")}: ${location}`} title={location}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-line/80 bg-canvas/70 px-2 text-sm font-semibold hover:bg-accent xl:px-3.5">
              <MapPin size={17} className="shrink-0 text-primary" aria-hidden />
              <span className="hidden max-w-28 truncate sm:inline lg:hidden xl:inline">{location}</span>
              <ChevronDown size={13} className="hidden shrink-0 xl:block" aria-hidden />
            </button>
        </LocationDropdown>
        {action && <Link href={action.href} className="hidden min-h-11 items-center gap-1.5 rounded-full bg-secondary px-4 text-sm font-semibold whitespace-nowrap text-secondary-fg transition hover:opacity-90 lg:inline-flex"><action.Icon size={16} aria-hidden />{action.label}</Link>}
        <Link href="/saved" aria-label={savedCount ? `${t("nav.saved")} (${savedCount})` : t("nav.saved")} aria-current={active === "/saved" ? "page" : undefined}
          className={`relative hidden size-11 shrink-0 place-items-center rounded-full border transition lg:grid ${active === "/saved" ? "border-primary/30 bg-accent text-primary" : "border-line/80 bg-canvas/70 text-ink hover:border-primary/30 hover:bg-accent hover:text-primary"}`}>
          <Heart size={18} aria-hidden className={savedCount ? "fill-current" : ""} />
          {savedCount > 0 && <span aria-hidden className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-surface bg-primary px-1 text-[.65rem] leading-none font-bold text-primary-fg">{savedCount > 99 ? "99+" : savedCount}</span>}
        </Link>
        <UserMenu />
      </div>
    </>
  );
}

/** Everything about the person in one place: their pages, language, theme and signing out. */
function UserMenu() {
  const { t } = useI18n();
  const me = useMe();
  const path = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const workspace = useWorkspaceLink();
  const [open, setOpen] = useState(false);
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: () => { qc.clear(); setOpen(false); router.push("/"); },
  });
  const item = (href: string, label: string, Icon: LucideIcon) => (
    <li key={label}><Link href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined} className="rs-menu-item"><Icon size={18} aria-hidden />{label}</Link></li>
  );
  const user = me.data;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={t("nav.openMenu")} className="group ms-0.5 flex min-h-11 items-center gap-2 rounded-full border border-line/80 bg-canvas/70 py-1 ps-1 pe-2.5 transition hover:border-primary/30 hover:bg-accent data-[state=open]:border-primary/40 data-[state=open]:bg-accent">
          <span className="relative grid size-9 place-items-center rounded-full bg-linear-to-br from-primary to-[#10b981] text-sm font-bold text-white shadow-sm ring-2 ring-surface" aria-hidden>
            {user ? Array.from(user.name)[0]?.toUpperCase() : <UserRound size={17} />}
            {user && <span className="absolute -end-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface bg-emerald-400" />}
          </span>
          <span className="hidden max-w-28 truncate text-sm font-semibold sm:inline">{user ? user.name.split(" ")[0] : t("common.signIn")}</span>
          <ChevronDown size={15} className="text-muted transition-transform group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} aria-label={t("nav.menu")} className="rs-menu w-72">
          {user && <div className="border-b border-line px-3 pt-2 pb-3"><p className="truncate font-bold">{user.name}</p><p className="truncate text-sm text-muted"><bdi>{user.email}</bdi></p></div>}
          {/* Tablets have neither the bar links nor the phone's bottom navigation. */}
          <ul className="hidden border-b border-line py-1.5 md:block lg:hidden">
            {marketNav.filter(({ href }) => href === "/" || href === "/assistant").map(({ href, label, Icon }) => item(href === "/" ? "/search" : href, t(label), Icon))}
          </ul>
          <ul className="py-1.5">
            {user ? <>
              {marketNav.filter(({ href }) => ["/bookings", "/saved", "/account"].includes(href)).map(({ href, label, Icon }) => item(href, t(label), Icon))}
            </> : <>{item("/auth", t("common.signIn"), LogIn)}{item("/auth?mode=register", t("nav.signUp"), UserPlus)}</>}
            {item("/compare", t("compare.title"), Scale)}
          </ul>
          {workspace && <ul className="border-t border-line py-1.5">{item(workspace.href, workspace.label, workspace.Icon)}</ul>}
          <div className="flex items-center justify-between border-t border-line px-1 py-1.5"><LanguageSwitch /><ThemeSwitch /></div>
          {user && <div className="border-t border-line pt-1.5"><button type="button" className="rs-menu-item w-full" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={18} aria-hidden />{t("common.signOut")}</button></div>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MarketFooter() {
  const { t } = useI18n();
  const me = useMe().data;
  const active = marketSection(usePathname());
  const signedIn = !!me;
  // Only owners get the shortcut: straight to a new listing, or to setting up the business first.
  const listHref = me?.memberships.length ? "/owner/inventory?new=1" : me?.accountType === "OWNER" ? "/owner/start" : null;
  const groups = [
    { label: "footer.marketplace", links: marketNav.filter(({ href }) => href === "/" || href === "/assistant") },
    { label: "footer.renter", links: marketNav.filter(({ href }) => (signedIn && href === "/bookings") || href === "/saved") },
  ] as const;

  return (
    <footer className="relative isolate mt-6 w-full overflow-hidden bg-[#06130f] text-white print:hidden">
      <div aria-hidden className="absolute -top-40 start-[8%] -z-10 size-[24rem] rounded-full bg-[radial-gradient(closest-side,rgb(16_185_129/.18),transparent)]" />
      <div className="mx-auto max-w-[1320px] px-6 pt-9 sm:px-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-[1.6fr_1fr_1fr]">
          <div className="col-span-2 min-w-0 md:col-span-1">
            <Link href="/" aria-label="RentSathi AI" className="inline-flex min-h-11 items-center rounded-lg"><Wordmark onDark /></Link>
            <p className="mt-2 max-w-xs text-sm leading-relaxed text-white/60">{t("footer.tagline")}</p>
          </div>
          {groups.map(({ label, links }) => (
            <nav key={label} aria-label={t(label)} className="min-w-0">
              <p className="mb-1 text-xs font-bold tracking-[.14em] text-white/45 uppercase">{t(label)}</p>
              <ul>
                {links.map(({ href, label, Icon }) => (
                  <li key={href}>
                    <Link href={href === "/" ? "/search" : href} aria-current={active === href ? "page" : undefined}
                      className="group inline-flex min-h-10 items-center gap-2.5 rounded-lg text-sm text-white/75 transition-colors hover:text-white aria-[current=page]:font-semibold aria-[current=page]:text-[#6fdab4]">
                      <Icon size={16} className="text-white/40 transition-colors group-hover:text-[#6fdab4]" aria-hidden />
                      {href === "/assistant" ? t("asst.title") : t(label)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 border-t border-white/10 py-1.5">
          <p className="py-2 text-xs text-white/45" dir="ltr">© {new Date().getFullYear()} RentSathi AI</p>
          {listHref && <Link href={listHref} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-semibold text-[#6fdab4] transition-colors hover:text-white">
            {t("nav.list")}<ArrowUpRight size={15} className="rtl:-scale-x-100" aria-hidden />
          </Link>}
        </div>
      </div>
    </footer>
  );
}
