"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Box, ChevronDown, Heart, LayoutDashboard, LogIn, LogOut, MapPin, Menu, Plus, Scale, UserPlus, UserRound, type LucideIcon } from "lucide-react";
import { cityBySlug } from "@rentsathi/shared";
import { useState } from "react";
import { useI18n } from "./i18n-provider";
import { ThemeSwitch } from "./theme-switch";
import { LanguageSwitch } from "./language-switch";
import { LocationPicker } from "./location-picker";
import { placeParams, usePlace } from "./place-provider";
import { marketNav, marketSection } from "./market-nav";
import { Sheet } from "./ui/sheet";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";

const iconLink = "grid size-11 shrink-0 place-items-center rounded-full hover:bg-accent hover:text-primary";

/** "Dashboard" for suppliers and staff, "List equipment" for everyone else. */
function useWorkspaceLink() {
  const { t } = useI18n();
  const home = workspaceHome(useMe().data);
  return home ? { href: home, label: t("nav.dashboard"), Icon: LayoutDashboard } : { href: "/owner/start", label: t("nav.list"), Icon: Plus };
}

export function Wordmark() {
  return (
    <span dir="ltr" className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap font-heading text-lg font-extrabold tracking-[-0.04em] sm:text-xl">
      <span className="rs-mark grid size-9 place-items-center rounded-xl">
        <Box size={20} strokeWidth={2.15} aria-hidden />
      </span>
      RentSathi <span className="-ms-1 text-primary">AI</span>
    </span>
  );
}

export function MarketHeader({ compact }: { compact: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <a href="#main" className="skip-link rounded-lg bg-surface p-3 print:hidden">{t("nav.skip")}</a>
      <header className="sticky top-0 z-30 border-b border-line bg-surface/92 backdrop-blur-md print:hidden">
        <div className="mx-auto flex min-h-[72px] max-w-[1320px] items-center justify-between gap-2 px-4 sm:px-8">
          <Link href="/" className="inline-flex min-h-11 shrink-0 items-center rounded-lg" aria-label="RentSathi AI"><Wordmark /></Link>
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
  const workspace = useWorkspaceLink();
  const [cityOpen, setCityOpen] = useState(false);
  const path = usePathname();
  const router = useRouter();
  const active = marketSection(path);
  // Rentals belong to a person: the link appears once they are signed in.
  const signedIn = !!useMe().data;
  const city = place.city && cityBySlug(place.city);
  const location = city ? (locale === "ur" ? city.nameUr : city.nameEn) : t(place.lat === undefined ? "search.chooseCity" : "search.nearMe");

  return (
    <>
      <nav aria-label={t("nav.primary")} className="hidden min-w-0 flex-1 justify-center gap-0.5 lg:flex">
        {marketNav.filter(({ href }) => href !== "/saved" && href !== "/account" && (signedIn || href !== "/bookings")).map(({ href, label }) => (
          <Link key={href} href={href === "/" ? "/search" : href} aria-current={active === href ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold whitespace-nowrap xl:px-4 ${active === href ? "bg-accent text-primary" : "text-muted hover:text-ink"}`}>
            {t(label)}
          </Link>
        ))}
      </nav>
      <div className="flex shrink-0 items-center gap-1">
        <Sheet open={cityOpen} onOpenChange={setCityOpen} title={t("search.city")} closeLabel={t("common.close")}
          trigger={
            <button type="button" aria-label={`${t("search.city")}: ${location}`} title={location}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-line px-2 text-sm font-medium hover:bg-accent xl:px-3">
              <MapPin size={17} className="shrink-0 text-primary" aria-hidden />
              <span className="hidden max-w-28 truncate sm:inline lg:hidden xl:inline">{location}</span>
              <ChevronDown size={13} className="hidden shrink-0 xl:block" aria-hidden />
            </button>
          }>
          <LocationPicker value={place} onChange={(next) => {
            choosePlace(next);
            setCityOpen(false);
            if (path === "/search") {
              const filters = new URLSearchParams(window.location.search);
              for (const key of ["city", "lat", "lng", "radiusKm"]) filters.delete(key);
              placeParams(next).forEach((value, key) => filters.set(key, value));
              router.replace(filters.size ? `/search?${filters}` : "/search", { scroll: false });
            }
          }} />
        </Sheet>
        <Link href={workspace.href} className="hidden min-h-11 items-center rounded-full px-3 text-sm font-semibold whitespace-nowrap hover:bg-canvas lg:inline-flex">{workspace.label}</Link>
        <Link href="/saved" aria-label={t("nav.saved")} aria-current={active === "/saved" ? "page" : undefined}
          className={`${iconLink} hidden lg:grid ${active === "/saved" ? "bg-accent text-primary" : "text-ink"}`}><Heart size={19} aria-hidden /></Link>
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
        <button type="button" aria-label={t("nav.openMenu")} className="ms-1 flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface py-1 ps-3 pe-1 hover:shadow-lift">
          <Menu size={17} aria-hidden />
          <span className="grid size-8 place-items-center rounded-full bg-secondary text-sm font-bold text-secondary-fg" aria-hidden>{user ? Array.from(user.name)[0]?.toUpperCase() : <UserRound size={16} />}</span>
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
          <ul className="border-t border-line py-1.5">{item(workspace.href, workspace.label, workspace.Icon)}</ul>
          <div className="flex items-center justify-between border-t border-line px-1 py-1.5"><LanguageSwitch /><ThemeSwitch /></div>
          {user && <div className="border-t border-line pt-1.5"><button type="button" className="rs-menu-item w-full" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={18} aria-hidden />{t("common.signOut")}</button></div>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MarketFooter() {
  const { t } = useI18n();
  const workspace = useWorkspaceLink();
  const active = marketSection(usePathname());
  const signedIn = !!useMe().data;
  const groups = [
    { label: "footer.marketplace", links: marketNav.filter(({ href }) => href === "/" || href === "/assistant") },
    { label: "footer.renter", links: marketNav.filter(({ href }) => (signedIn && href === "/bookings") || href === "/saved") },
  ] as const;

  return (
    <footer className="border-t border-line bg-surface print:hidden">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-8">
        <div className="grid grid-cols-2 gap-x-5 gap-y-5 py-6 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-8 sm:py-8">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <Link href="/" aria-label="RentSathi AI" className="inline-flex min-h-11 items-center rounded-lg"><Wordmark /></Link>
            <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">{t("footer.tagline")}</p>
          </div>
          {groups.map(({ label, links }) => (
            <nav key={label} aria-label={t(label)} className="min-w-0">
              <p className="mb-1 text-sm font-semibold">{t(label)}</p>
              <ul>
                {links.map(({ href, label }) => (
                  <li key={href}>
                    <Link href={href === "/" ? "/search" : href} aria-current={active === href ? "page" : undefined}
                      className="inline-flex min-h-11 items-center rounded-lg text-sm text-muted hover:text-primary hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-primary">
                      {href === "/assistant" ? t("asst.title") : t(label)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-6 border-t border-line py-2">
          <p className="py-2 text-xs text-muted" dir="ltr">© RentSathi AI</p>
          <Link href={workspace.href} className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-primary hover:underline">
            {workspace.label}<ArrowUpRight size={16} className="rtl:-scale-x-100" aria-hidden />
          </Link>
        </div>
      </div>
    </footer>
  );
}
