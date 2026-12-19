"use client";
import Image from "next/image";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight, BadgeCheck, Box, Boxes, CalendarCheck, Store, Users, CalendarDays, CalendarX2, ChevronRight, ChevronsUpDown, ClipboardCheck, ClipboardList,
  LayoutDashboard, Layers, ListRestart, LogOut, PanelLeftClose, PanelLeftOpen, Plus, Receipt, Scale, Settings, ShieldCheck, Sun,
  Percent, UserRound, Wallet, X, type LucideIcon,
} from "lucide-react";
import type { MeResponse } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";
import { bucketOf, useOpenOrders } from "@/lib/tasks";
import { useI18n } from "../i18n-provider";
import { ThemeSwitch } from "../theme-switch";
import { LanguageSwitch } from "../language-switch";
import { Alert, Button, PageLoading } from "../ui";
import { OpsStatus } from "./ops-status";
import type { MessageKey } from "@/i18n/messages";

type Item = { href: string; label: MessageKey; Icon: LucideIcon; also?: string; roles?: string[]; badge?: "todo" | "review" };
type Group = { label: MessageKey; items: Item[] };

const OWNER_NAV: Group[] = [
  { label: "nav.grp.overview", items: [{ href: "/owner", label: "td.today", Icon: Sun, badge: "todo" }] },
  {
    label: "nav.grp.manage", items: [
      { href: "/owner/orders", label: "nav.orders", Icon: ClipboardList },
      { href: "/owner/calendar", label: "nav.calendar", Icon: CalendarDays },
      { href: "/owner/inventory", label: "nav.listings", Icon: Boxes, also: "/owner/packages" },
      { href: "/owner/finance", label: "nav.money", Icon: Wallet },
    ],
  },
];
const ADMIN_NAV: Group[] = [
  { label: "nav.grp.overview", items: [{ href: "/admin", label: "nav.overview", Icon: LayoutDashboard, roles: ["ADMIN"] }] },
  {
    label: "nav.grp.moderation", items: [
      { href: "/admin/review", label: "nav.reviewQueue", Icon: ClipboardCheck, roles: ["ADMIN"], badge: "review" },
      { href: "/admin/disputes", label: "nav.disputes", Icon: Scale, roles: ["SUPPORT", "ADMIN"] },
    ],
  },
  {
    label: "nav.grp.manage", items: [
      { href: "/admin/bookings", label: "mg.bookings", Icon: CalendarCheck, roles: ["ADMIN"] },
      { href: "/admin/suppliers", label: "mg.suppliers", Icon: Store, roles: ["ADMIN"] },
      { href: "/admin/users", label: "mg.users", Icon: Users, roles: ["ADMIN"] },
    ],
  },
  {
    label: "nav.grp.finance", items: [
      { href: "/admin/refunds", label: "nav.refunds", Icon: Receipt, roles: ["FINANCE", "ADMIN"] },
      { href: "/admin/payouts", label: "nav.payouts", Icon: Wallet, roles: ["FINANCE", "ADMIN"] },
      { href: "/admin/commission", label: "nav.commission", Icon: Percent, roles: ["ADMIN"] },
    ],
  },
  {
    label: "nav.grp.system",
    items: [
      { href: "/admin/jobs", label: "nav.jobs", Icon: ListRestart, roles: ["ADMIN"] },
      { href: "/admin/settings", label: "nav.settings", Icon: Settings, roles: ["ADMIN"] },
    ],
  },
];
const CREATE: Item[] = [
  { href: "/owner/inventory?new=1", label: "inv.new", Icon: Boxes },
  { href: "/owner/packages?new=1", label: "pk.new", Icon: Layers },
  { href: "/owner/calendar?block=1", label: "cal.block", Icon: CalendarX2 },
];

const COLLAPSE_KEY = "rs-sidebar-collapsed";

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const me = useMe();
  const path = usePathname();
  const router = useRouter();
  const member = me.data?.memberships[0];
  const open = useOpenOrders(member?.organizationId);
  const isAdmin = !!me.data?.platformRoles.includes("ADMIN");
  const onAdmin = path.startsWith("/admin");
  // Same query keys as the review page, so the badge and the page share one cache.
  const sup = useQuery({ queryKey: ["adm-suppliers", "SUBMITTED"], enabled: onAdmin && isAdmin, queryFn: () => api<{ items: unknown[] }>("/admin/verifications?status=SUBMITTED") });
  const lst = useQuery({ queryKey: ["adm-listings", "IN_REVIEW"], enabled: onAdmin && isAdmin, queryFn: () => api<{ items: unknown[] }>("/admin/listings?status=IN_REVIEW") });

  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1"); }, []);
  useEffect(() => { setDrawer(false); }, [path]);
  const toggle = () => setCollapsed((c) => { localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1"); return !c; });

  useEffect(() => {
    if (me.data === null) router.replace(`/auth?next=${encodeURIComponent(path)}`);
  }, [me.data, path, router]);

  if (me.isPending || me.data === null) return <div className="mx-auto max-w-4xl p-6"><PageLoading label={t("common.loading")} /></div>;
  if (me.isError) return <div className="p-6"><Alert tone="error">
    {me.error.message} <Button variant="ghost" onClick={() => me.refetch()}>{t("common.retry")}</Button>
  </Alert></div>;

  const user = me.data;
  const allowed = (i: Item) => !i.roles || i.roles.some((r) => (user.platformRoles as string[]).includes(r));
  const groups = (onAdmin ? ADMIN_NAV : member ? OWNER_NAV : [])
    .map((g) => ({ ...g, items: g.items.filter(allowed) }))
    .filter((g) => g.items.length);
  const items = groups.flatMap((g) => g.items);
  // UI gate only: every admin API route checks the role again on the server.
  const profileHref = onAdmin ? "/admin/profile" : "/owner/profile";
  const onProfile = path === profileHref;
  const denied = onAdmin && !onProfile && !items.some((i) => i.href === path || path.startsWith(`${i.href}/`) && i.href !== "/admin");
  const isActive = (i: Item) => path === i.href || (i.href !== "/owner" && i.href !== "/admin" && path.startsWith(`${i.href}/`)) || (!!i.also && path.startsWith(i.also));
  const counts = {
    todo: (open.data?.items ?? []).filter((o) => bucketOf(o) === "now").length,
    review: (sup.data?.items.length ?? 0) + (lst.data?.items.length ?? 0),
  };
  const current = items.find(isActive);
  const consoleName = t(onAdmin ? "nav.consoleAdmin" : "nav.consoleOwner");
  const home = workspaceHome(user) ?? "/owner/start";

  const nav = (mini: boolean) => (
    <SidebarBody mini={mini} profileHref={profileHref} groups={groups} isActive={isActive} counts={counts} user={user} admin={onAdmin}
      org={member?.organizationName} role={member?.role} owner={!!member} home={home} t={t} />
  );

  return (
    <Tooltip.Provider delayDuration={150}>
      <div className="rs-workspace min-h-dvh bg-canvas">
        <a href="#dashboard-main" className="skip-link rounded-lg bg-surface p-3">{t("nav.skipWorkspace")}</a>

        {/* Desktop sidebar */}
        <aside data-collapsed={collapsed ? "" : undefined}
          className={`fixed inset-y-0 start-0 z-40 hidden flex-col border-e border-white/5 bg-[#0b1f19] text-white/70 transition-[width] duration-200 lg:flex ${collapsed ? "w-[4.75rem]" : "w-[16.5rem]"}`}>
          {nav(collapsed)}
        </aside>

        {/* Mobile drawer */}
        <Dialog.Root open={drawer} onOpenChange={setDrawer}>
          <Dialog.Portal>
            <Dialog.Overlay className="rs-sheet-overlay fixed inset-0 z-50 bg-ink/50 lg:hidden" />
            <Dialog.Content className="rs-drawer fixed inset-y-0 start-0 z-50 flex w-[17rem] flex-col bg-[#0b1f19] text-white/70 outline-none lg:hidden">
              <Dialog.Title className="sr-only">{consoleName}</Dialog.Title>
              <Dialog.Description className="sr-only">{t("nav.workspace")}</Dialog.Description>
              <Dialog.Close aria-label={t("common.close")} className="absolute end-3 top-5 grid size-9 place-items-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white"><X size={18} aria-hidden /></Dialog.Close>
              {nav(false)}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <div className={`min-w-0 transition-[padding] duration-200 ${collapsed ? "lg:ps-[4.75rem]" : "lg:ps-[16.5rem]"}`}>
          {/* Top bar */}
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur-xl sm:px-6">
            <button type="button" onClick={() => setDrawer(true)} aria-label={t("nav.openWorkspaceMenu")}
              className="grid size-10 place-items-center rounded-xl text-muted hover:bg-canvas hover:text-ink lg:hidden"><PanelLeftOpen size={19} aria-hidden /></button>
            <button type="button" onClick={toggle} aria-label={t(collapsed ? "nav.expand" : "nav.collapse")} aria-expanded={!collapsed}
              className="hidden size-10 place-items-center rounded-xl text-muted hover:bg-canvas hover:text-ink lg:grid">
              {collapsed ? <PanelLeftOpen size={19} className="rtl:-scale-x-100" aria-hidden /> : <PanelLeftClose size={19} className="rtl:-scale-x-100" aria-hidden />}
            </button>
            <span aria-hidden className="hidden h-6 w-px bg-line sm:block" />
            <nav aria-label={t("nav.breadcrumb")} className="min-w-0 flex-1">
              <ol className="flex min-w-0 items-center gap-1.5 text-sm">
                <li className="hidden truncate text-muted sm:block"><Link href={home} className="hover:text-ink">{consoleName}</Link></li>
                {(current || onProfile) && <li aria-hidden className="hidden text-muted sm:block"><ChevronRight size={14} className="rtl:-scale-x-100" /></li>}
                {(current || onProfile) && <li className="truncate font-semibold" aria-current="page">{onProfile ? t("prof.title") : t(current!.label)}</li>}
              </ol>
            </nav>
            <div className="flex items-center gap-2">
              {onAdmin && isAdmin && <span className="max-md:hidden"><OpsStatus /></span>}
              {!onAdmin && member && <CreateMenu />}
              <ProfileMenu user={user} org={member?.organizationName} role={member?.role} owner={!!member} admin={onAdmin} profileHref={profileHref} align="end">
                <button type="button" aria-label={t("nav.account")} className="flex items-center gap-2 rounded-full p-1 pe-1 hover:bg-canvas sm:pe-3">
                  <UserAvatar avatar={user.avatar} name={user.name} />
                  <span className="hidden min-w-0 text-start leading-tight sm:block">
                    <span className="block max-w-36 truncate text-sm font-semibold">{user.name}</span>
                    <span className="block max-w-36 truncate text-xs text-muted">{onAdmin ? roleLine(user) : member ? t(`role.${member.role}` as MessageKey) : user.email}</span>
                  </span>
                </button>
              </ProfileMenu>
            </div>
          </header>

          <main data-workspace={onAdmin ? "admin" : "owner"} id="dashboard-main" tabIndex={-1} className="mx-auto min-w-0 max-w-[1440px] px-4 pt-6 pb-16 outline-none sm:px-6 lg:px-8 lg:pt-8">
            {denied ? <Alert tone="error">{t("admin.denied")}</Alert> : children}
          </main>
        </div>
      </div>
    </Tooltip.Provider>
  );
}

const roleLine = (u: MeResponse) => u.platformRoles.map((r) => r[0] + r.slice(1).toLowerCase()).join(" · ");

function UserAvatar({ name, dark, avatar }: { avatar?: string | null; name: string; dark?: boolean }) {
  return (
    <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-full font-heading text-sm font-bold ${dark ? "bg-[#6fdab4] text-[#06281f]" : "bg-gradient-to-br from-primary to-[#0b3d2e] text-primary-fg"}`}>
      {avatar ? <Image unoptimized src={avatar} alt="" width={36} height={36} className="size-9 rounded-full object-cover" /> : Array.from(name.trim())[0]?.toUpperCase()}
    </span>
  );
}

function SidebarBody({ mini, profileHref, groups, isActive, counts, user, admin, org, role, owner, home, t }: {
  mini: boolean; profileHref: string; groups: Group[]; isActive: (i: Item) => boolean; counts: Record<"todo" | "review", number>; user: MeResponse; admin: boolean;
  org?: string; role?: string; owner: boolean; home: string; t: (k: MessageKey) => string;
}) {
  const tip = (label: string, node: ReactNode) => !mini ? node : (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{node}</Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content side="right" sideOffset={10} className="z-50 rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-surface shadow-lift">{label}</Tooltip.Content></Tooltip.Portal>
    </Tooltip.Root>
  );
  return (
    <>
      <Link href={home} aria-label="RentSathi AI" className={`flex h-16 shrink-0 items-center gap-2.5 border-b border-white/[.07] font-heading text-lg font-extrabold tracking-[-.04em] text-white ${mini ? "justify-center" : "px-5"}`}>
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#6fdab4] text-[#06281f]"><Box size={19} aria-hidden /></span>
        {!mini && <span dir="ltr" className="whitespace-nowrap">RentSathi <span className="text-[#6fdab4]">AI</span></span>}
      </Link>

      {/* Workspace switch-style card */}
      <div className={`mt-4 ${mini ? "px-3" : "px-3.5"}`}>
        {tip(admin ? t("nav.platform") : org ?? user.name, (
          <div className={`flex items-center gap-3 rounded-xl bg-white/[.05] ring-1 ring-white/[.08] ${mini ? "justify-center p-2" : "p-2.5"}`}>
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[#6fdab4] to-[#1d7a5c] font-heading font-bold text-[#06281f]" aria-hidden>
              {admin ? <ShieldCheck size={18} /> : Array.from(org ?? user.name)[0]?.toUpperCase()}
            </span>
            {!mini && (
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-white">{admin ? t("nav.consoleAdmin") : org ?? user.name}</span>
                <span className="block truncate text-xs text-white/50">{admin ? t("nav.platform") : role ? t(`role.${role}` as MessageKey) : ""}</span>
              </span>
            )}
          </div>
        ))}
      </div>

      <nav aria-label={t("nav.workspace")} className="mt-3 min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((g) => (
          <div key={g.label} className="mt-4">
            {mini ? <span aria-hidden className="mx-auto mb-2 block h-px w-6 bg-white/10" /> : <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-[.12em] text-white/35 uppercase">{t(g.label)}</p>}
            <ul className="space-y-0.5">
              {g.items.map((i) => {
                const on = isActive(i);
                const n = i.badge ? counts[i.badge] : 0;
                return (
                  <li key={i.href}>
                    {tip(t(i.label), (
                      <Link href={i.href} aria-current={on ? "page" : undefined} aria-label={mini ? t(i.label) : undefined}
                        className={`group relative flex min-h-10 items-center gap-3 rounded-lg text-sm font-medium transition-colors ${mini ? "justify-center" : "px-3"} ${on ? "bg-white/[.09] text-white" : "hover:bg-white/[.05] hover:text-white"}`}>
                        {on && <span aria-hidden className="absolute inset-y-2 -start-3 w-1 rounded-e-full bg-[#6fdab4]" />}
                        <i.Icon size={18} strokeWidth={on ? 2.2 : 1.8} className={on ? "text-[#6fdab4]" : "text-white/50 group-hover:text-white"} aria-hidden />
                        {!mini && <span className="flex-1 truncate">{t(i.label)}</span>}
                        {n > 0 && (mini
                          ? <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-danger ring-2 ring-[#0b1f19]" aria-label={String(n)} />
                          : <span className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white tabular-nums">{n}</span>)}
                      </Link>
                    ))}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {!admin && owner && (
          <div className="mt-4">
            {mini ? <span aria-hidden className="mx-auto mb-2 block h-px w-6 bg-white/10" /> : <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-[.12em] text-white/35 uppercase">{t("nav.quickCreate")}</p>}
            <ul className="space-y-0.5">
              {CREATE.map(({ href, label, Icon }) => (
                <li key={href}>{tip(t(label), (
                  <Link href={href} aria-label={mini ? t(label) : undefined} className={`flex min-h-10 items-center gap-3 rounded-lg text-sm transition-colors hover:bg-white/[.05] hover:text-white ${mini ? "justify-center" : "px-3"}`}>
                    <Icon size={17} className="text-white/50" aria-hidden />{!mini && t(label)}
                  </Link>
                ))}</li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      {/* Profile */}
      <div className="border-t border-white/[.07] p-3">
        <ProfileMenu user={user} org={org} role={role} owner={owner} admin={admin} profileHref={profileHref} side="top" align="start">
          <button type="button" aria-label={t("nav.account")} className={`flex w-full items-center gap-3 rounded-xl text-start transition-colors hover:bg-white/[.06] ${mini ? "justify-center p-1.5" : "p-2"}`}>
            <UserAvatar avatar={user.avatar} name={user.name} dark />
            {!mini && (
              <>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-sm font-semibold text-white">{user.name}</span>
                  <span className="block truncate text-xs text-white/50">{user.email}</span>
                </span>
                <ChevronsUpDown size={16} className="shrink-0 text-white/40" aria-hidden />
              </>
            )}
          </button>
        </ProfileMenu>
      </div>
    </>
  );
}

/** Account dropdown: who is signed in, where to go, preferences and sign out. */
function ProfileMenu({ user, org, role, owner, admin, profileHref, children, side = "bottom", align }: {
  user: MeResponse; profileHref: string; org?: string; role?: string; owner: boolean; admin: boolean; children: ReactNode; side?: "top" | "bottom"; align: "start" | "end";
}) {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: () => { qc.clear(); router.push("/auth"); },
  });
  const adminHome = workspaceHome({ ...user, memberships: [] });
  const item = (href: string, label: MessageKey, Icon: LucideIcon) => (
    <Dropdown.Item key={href} asChild><Link href={href} className="rs-menu-item"><Icon size={17} aria-hidden />{t(label)}</Link></Dropdown.Item>
  );
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{children}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content side={side} align={align} sideOffset={8} className="rs-menu z-50 w-72">
          <div className="flex items-center gap-3 px-3 pt-2 pb-3">
            <UserAvatar avatar={user.avatar} name={user.name} />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
              <p className="mt-0.5 truncate text-xs font-semibold text-primary">{admin ? roleLine(user) : org ? `${org} · ${t(`role.${role}` as MessageKey)}` : t("auth.role.USER")}</p>
            </div>
          </div>
          <Dropdown.Separator className="h-px bg-line" />
          <div className="py-1.5">
            {item(profileHref, "nav.myProfile", UserRound)}
            {admin && user.platformRoles.includes("ADMIN") && item("/admin/settings", "nav.settings", Settings)}
            {!admin && owner && item("/owner/settings", "nav.settings", Settings)}
            {owner && item("/owner/start", "nav.profile", BadgeCheck)}
            {adminHome?.startsWith("/admin") && !admin && item(adminHome, "nav.consoleAdmin", ShieldCheck)}
            {owner && admin && item("/owner", "nav.consoleOwner", Sun)}
            {item("/", "nav.renterView", ArrowLeftRight)}
          </div>
          <Dropdown.Separator className="h-px bg-line" />
          <div className="flex items-center justify-between px-1 py-1.5"><LanguageSwitch /><ThemeSwitch /></div>
          <Dropdown.Separator className="h-px bg-line" />
          <div className="pt-1.5">
            <Dropdown.Item onSelect={(e) => { e.preventDefault(); logout.mutate(); }} disabled={logout.isPending} className="rs-menu-item text-danger">
              <LogOut size={17} aria-hidden />{t("common.signOut")}
            </Dropdown.Item>
            {logout.isError && <Alert tone="error">{logout.error.message}</Alert>}
          </div>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

/** One button to add anything, from every owner page. */
function CreateMenu() {
  const { t } = useI18n();
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild><Button aria-label={t("nav.create")} className="max-sm:size-10 max-sm:px-0"><Plus size={18} aria-hidden /><span className="max-sm:hidden">{t("nav.create")}</span></Button></Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={8} className="rs-menu z-50">
          {CREATE.map(({ href, label, Icon }) => <Dropdown.Item key={href} asChild><Link href={href} className="rs-menu-item"><Icon size={18} aria-hidden />{t(label)}</Link></Dropdown.Item>)}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
