"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight, BadgeCheck, Box, Boxes, CalendarDays, CalendarX2, ClipboardList, Layers, ListRestart, LogOut, Menu, Plus,
  Receipt, Scale, Settings, ShieldCheck, Sun, Wallet, type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";
import { bucketOf, useOpenOrders } from "@/lib/tasks";
import { useI18n } from "../i18n-provider";
import { ThemeSwitch } from "../theme-switch";
import { LanguageSwitch } from "../language-switch";
import { Alert, Button, PageLoading } from "../ui";
import type { MessageKey } from "@/i18n/messages";

type Item = { href: string; label: MessageKey; Icon: LucideIcon; also?: string; roles?: string[] };
/** The five places an owner works in. Everything set up once (settings, profile) lives in the account menu. */
const ownerTabs: Item[] = [
  { href: "/owner", label: "td.today", Icon: Sun },
  { href: "/owner/orders", label: "nav.orders", Icon: ClipboardList },
  { href: "/owner/calendar", label: "nav.calendar", Icon: CalendarDays },
  { href: "/owner/inventory", label: "nav.listings", Icon: Boxes, also: "/owner/packages" },
  { href: "/owner/finance", label: "nav.money", Icon: Wallet },
];
const adminTabs: Item[] = [
  { href: "/admin", label: "nav.review", Icon: ShieldCheck, roles: ["ADMIN"] },
  { href: "/admin/disputes", label: "nav.disputes", Icon: Scale, roles: ["SUPPORT", "ADMIN"] },
  { href: "/admin/refunds", label: "nav.refunds", Icon: Receipt, roles: ["FINANCE", "ADMIN"] },
  { href: "/admin/payouts", label: "nav.payouts", Icon: Wallet, roles: ["FINANCE", "ADMIN"] },
  { href: "/admin/jobs", label: "nav.jobs", Icon: ListRestart, roles: ["ADMIN"] },
];
const CREATE: Item[] = [
  { href: "/owner/inventory?new=1", label: "inv.new", Icon: Boxes },
  { href: "/owner/packages?new=1", label: "pk.new", Icon: Layers },
  { href: "/owner/calendar?block=1", label: "cal.block", Icon: CalendarX2 },
];

export function DashboardWordmark() {
  return (
    <span dir="ltr" className="inline-flex items-center gap-2.5 whitespace-nowrap font-heading text-lg font-extrabold tracking-[-.04em]">
      <span className="rs-mark grid size-9 place-items-center rounded-xl"><Box size={19} aria-hidden /></span>
      <span className="hidden min-[420px]:inline md:hidden xl:inline">RentSathi <span className="text-primary">AI</span></span>
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const me = useMe();
  const path = usePathname();
  const router = useRouter();
  const member = me.data?.memberships[0];
  const open = useOpenOrders(member?.organizationId);

  useEffect(() => {
    if (me.data === null) router.replace(`/auth?next=${encodeURIComponent(path)}`);
  }, [me.data, path, router]);

  if (me.isPending || me.data === null) return <div className="mx-auto max-w-4xl p-6"><PageLoading label={t("common.loading")} /></div>;
  if (me.isError) return <div className="p-6"><Alert tone="error">
    {me.error.message} <Button variant="ghost" onClick={() => me.refetch()}>{t("common.retry")}</Button>
  </Alert></div>;

  const user = me.data;
  const admin = path.startsWith("/admin");
  const adminItems = adminTabs.filter((i) => i.roles!.some((r) => (user.platformRoles as string[]).includes(r)));
  const tabs = admin ? adminItems : member ? ownerTabs : [];
  // UI gate only: every admin API route checks the role again on the server.
  const denied = admin && !adminItems.some((i) => i.href === path);
  const todo = (open.data?.items ?? []).filter((o) => bucketOf(o) === "now").length;
  const isActive = (i: Item) => path === i.href || (i.href !== "/owner" && i.href !== "/admin" && path.startsWith(`${i.href}/`)) || (!!i.also && path.startsWith(i.also));

  return (
    <div className="rs-workspace min-h-dvh bg-surface">
      <a href="#dashboard-main" className="skip-link rounded-lg bg-surface p-3">{t("nav.skipWorkspace")}</a>
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-[1520px] items-center justify-between gap-3 px-4 sm:px-6 lg:h-[4.5rem] lg:px-10">
          <Link href={workspaceHome(user) ?? "/owner/start"} aria-label="RentSathi AI" className="inline-flex min-h-11 items-center xl:w-64"><DashboardWordmark /></Link>
          {tabs.length > 0 && (
            <nav aria-label={t("nav.workspace")} className="hidden h-full md:block">
              <ul className="flex h-full">
                {tabs.map((i) => (
                  <li key={i.href}>
                    <Link href={i.href} aria-current={isActive(i) ? "page" : undefined} className="rs-toptab">
                      {t(i.label)}{i.href === "/owner" && todo > 0 && <Count n={todo} />}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div className="flex items-center justify-end gap-2 xl:w-64">
            <Link href="/" className="hidden min-h-11 items-center rounded-full px-3 text-sm font-semibold whitespace-nowrap hover:bg-canvas xl:inline-flex">{t("nav.renterView")}</Link>
            {!admin && member && <CreateMenu />}
            <AccountMenu org={member?.organizationName} role={member?.role} name={user.name} owner={!!member} adminHome={adminItems[0]?.href} admin={admin} />
          </div>
        </div>
      </header>

      <main data-workspace={admin ? "admin" : "owner"} id="dashboard-main" tabIndex={-1} className="mx-auto min-w-0 max-w-[1520px] px-4 pt-6 pb-28 outline-none sm:px-6 md:pb-16 lg:px-10 lg:pt-10">
        {denied ? <Alert tone="error">{t("admin.denied")}</Alert> : children}
      </main>

      {tabs.length > 0 && (
        <nav aria-label={t("nav.workspace")} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          <ul className="mx-auto flex max-w-md">
            {tabs.map((i) => (
              <li key={i.href} className="min-w-0 flex-1">
                <Link href={i.href} aria-current={isActive(i) ? "page" : undefined}
                  className={`relative flex min-h-16 flex-col items-center justify-center gap-1 px-0.5 text-center text-[11px] leading-tight ${isActive(i) ? "font-bold text-primary" : "font-medium text-muted"}`}>
                  <i.Icon size={22} strokeWidth={isActive(i) ? 2.3 : 1.7} aria-hidden />{t(i.label)}
                  {i.href === "/owner" && todo > 0 && <span className="absolute start-1/2 top-1.5 ms-1"><Count n={todo} /></span>}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-surface tabular-nums">{n}</span>;
}

/** One button to add anything, from every owner page. */
function CreateMenu() {
  const { t } = useI18n();
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild><Button variant="ghost" aria-label={t("nav.create")} className="max-sm:size-11 max-sm:px-0"><Plus size={18} aria-hidden /><span className="max-sm:hidden">{t("nav.create")}</span></Button></Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={8} className="rs-menu">
          {CREATE.map(({ href, label, Icon }) => <Dropdown.Item key={href} asChild><Link href={href} className="rs-menu-item"><Icon size={18} aria-hidden />{t(label)}</Link></Dropdown.Item>)}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function AccountMenu({ org, role, name, owner, admin, adminHome }: { org?: string; role?: string; name: string; owner: boolean; admin: boolean; adminHome?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: () => { qc.clear(); router.push("/auth"); },
  });
  const item = (href: string, label: MessageKey, Icon: LucideIcon) => <li key={href}><Link href={href} onClick={() => setOpen(false)} className="rs-menu-item"><Icon size={18} aria-hidden />{t(label)}</Link></li>;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={t(open ? "nav.closeMenu" : "nav.openWorkspaceMenu")} className="flex min-h-11 items-center gap-2 rounded-full border border-line py-1 ps-3 pe-1 hover:shadow-lift">
          <Menu size={17} aria-hidden />
          <span className="grid size-8 place-items-center rounded-full bg-secondary text-sm font-bold text-secondary-fg" aria-hidden>{Array.from(name)[0]?.toUpperCase()}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} aria-label={t("nav.account")} className="rs-menu w-72">
          <div className="px-3 pt-2 pb-3">
            <p className="truncate font-bold">{org ?? name}</p>
            <p className="truncate text-sm text-muted">{org ? `${name} · ${t(`role.${role}` as MessageKey)}` : t(admin ? "nav.platform" : "auth.role.USER")}</p>
          </div>
          <ul className="border-t border-line py-1.5">
            {owner && item("/owner/settings", "nav.settings", Settings)}
            {item("/owner/start", owner ? "nav.profile" : "nav.becomeSupplier", BadgeCheck)}
            {adminHome && !admin && item(adminHome, "nav.platform", ShieldCheck)}
            {owner && admin && item("/owner", "nav.dashboard", Sun)}
            {item("/", "nav.renterView", ArrowLeftRight)}
          </ul>
          <div className="flex items-center justify-between border-t border-line px-1 py-1.5"><LanguageSwitch /><ThemeSwitch /></div>
          <div className="border-t border-line pt-1.5">
            <button type="button" className="rs-menu-item w-full" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={18} aria-hidden />{t("common.signOut")}</button>
            {logout.isError && <Alert tone="error">{logout.error.message}</Alert>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
