"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Heart, KeyRound, Languages, LogOut, Mail, MonitorSmartphone, Package, ShieldCheck, SlidersHorizontal, Store, SunMoon, UserRound, type LucideIcon } from "lucide-react";
import { ChangePassword } from "@/components/change-password";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";
import { fmt as fill } from "@/lib/format";
import { device, DeviceIcon } from "@/components/devices";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitch } from "@/components/language-switch";
import { ThemeSwitch } from "@/components/theme-switch";
import { SignInPrompt } from "@/components/page-head";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";
import { LoadingButton } from "@/components/ui/button";

type SessionRow = { id: string; userAgent: string | null; ip: string | null; lastSeenAt: string; current: boolean };
/** How many other devices show before "Show all". */
const FIRST = 3;

export default function AccountPage() {
  const { t, locale } = useI18n();
  const me = useMe();
  const qc = useQueryClient();
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api<{ items: SessionRow[] }>("/me/sessions"),
    enabled: !!me.data,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
  const revokeOthers = useMutation({
    mutationFn: () => api<{ revoked: number }>("/me/sessions", { method: "DELETE" }),
    onSuccess: (r) => {
      setNotice(fill(t("account.revokedOthers"), { n: r.revoked }));
      setShowAll(false);
      return qc.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: async () => {
      qc.clear();
      router.push("/");
    },
  });

  if (me.isPending) return <PageLoading label={t("common.loading")} />;
  if (me.isError)
    return (
      <Alert tone="error">
        {me.error.message} <Button variant="ghost" onClick={() => me.refetch()}>{t("common.retry")}</Button>
      </Alert>
    );
  if (!me.data) return <SignInPrompt icon={UserRound} title={t("account.title")} text={t("account.signedOut")} next="/account" />;

  const u = me.data;
  const workspace = workspaceHome(u);
  const dateTime = new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Karachi" });
  const rel = new Intl.RelativeTimeFormat(locale === "ur" ? "ur" : "en", { numeric: "auto" });
  const ago = (iso: string) => {
    const mins = Math.round((Date.now() - +new Date(iso)) / 60_000);
    if (mins < 2) return t("account.activeNow");
    if (mins < 60) return rel.format(-mins, "minute");
    if (mins < 60 * 24) return rel.format(-Math.round(mins / 60), "hour");
    return rel.format(-Math.round(mins / 1440), "day");
  };

  const items = sessions.data?.items ?? [];
  const current = items.find((s) => s.current);
  const others = items.filter((s) => !s.current);
  const shown = showAll ? others : others.slice(0, FIRST);

  const links = [
    ["/bookings", Package, t("nav.rentals"), t("account.rentalsHint")],
    ["/saved", Heart, t("nav.saved"), t("account.savedHint")],
    [workspace ?? "/owner/start", Store, u.memberships[0]?.organizationName ?? t(workspace ? "nav.dashboard" : "nav.becomeSupplier"),
      u.memberships[0] ? `${t(`role.${u.memberships[0].role}` as MessageKey)} · ${t(`approval.${u.memberships[0].approvalStatus}` as MessageKey)}` : workspace ? u.platformRoles.join(", ") : t("home.owner.d")],
  ] as const;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Profile */}
      <header className="relative overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
        <div aria-hidden className="h-20 bg-gradient-to-r from-[#0b3d2e] via-primary to-[#1f8a66] sm:h-24" />
        <div className="flex flex-wrap items-end gap-4 px-5 pb-5 sm:px-6">
          <span aria-hidden className="-mt-10 grid size-20 shrink-0 place-items-center rounded-3xl border-4 border-surface bg-gradient-to-br from-primary to-[#0b3d2e] font-heading text-3xl font-bold text-primary-fg shadow-lift sm:-mt-12 sm:size-24">{Array.from(u.name)[0]?.toUpperCase()}</span>
          <div className="min-w-0 flex-1 basis-56 pt-2">
            <h1 className="truncate font-heading text-2xl font-extrabold tracking-tight sm:text-3xl">{u.name}</h1>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex min-w-0 items-center gap-1.5"><Mail size={14} className="shrink-0" aria-hidden /><bdi className="break-all">{u.email}</bdi></span>
              <Pill className="bg-accent text-primary">{t(u.accountType === "OWNER" ? "account.typeOwner" : "account.typeRenter")}</Pill>
            </p>
          </div>
          <LoadingButton variant="ghost" loading={logout.isPending} onClick={() => logout.mutate()}><LogOut size={16} aria-hidden />{t("common.signOut")}</LoadingButton>
        </div>
      </header>
      {logout.isError && <Alert tone="error">{logout.error.message}</Alert>}

      {/* Shortcuts */}
      <ul className="grid gap-3 sm:grid-cols-3">
        {links.map(([href, Icon, name, hint]) => (
          <li key={href}>
            <Link href={href} className="group flex h-full items-center gap-3.5 rounded-3xl border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-lift">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary transition-colors group-hover:bg-primary group-hover:text-primary-fg"><Icon size={20} strokeWidth={1.9} aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-heading font-bold">{name}</span>
                <span className="line-clamp-2 block text-xs text-muted">{hint}</span>
              </span>
              <ChevronRight size={17} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary rtl:-scale-x-100" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>

      {/* Security and preferences side by side */}
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title={t("account.security")} icon={ShieldCheck}>
          <Setting icon={KeyRound} label={t("pw.label")} hint={t("pw.hint")}><ChangePassword /></Setting>
        </Panel>
        <Panel title={t("account.prefs")} icon={SlidersHorizontal}>
          <Setting icon={Languages} label={t("common.language")}><LanguageSwitch /></Setting>
          <Setting icon={SunMoon} label={t("account.theme")}><ThemeSwitch /></Setting>
        </Panel>
      </div>

      <section className="space-y-3" aria-labelledby="sessions-title">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-primary"><MonitorSmartphone size={18} aria-hidden /></span>
          <div>
            <h2 id="sessions-title" className="font-heading text-lg font-bold">{t("account.sessions")}</h2>
            <p className="text-sm text-muted">{t("account.sessionsHint")}</p>
          </div>
        </div>

        {sessions.isPending && <p className="text-muted">{t("common.loading")}</p>}
        {sessions.isError && <Alert tone="error">{sessions.error.message} <Button variant="ghost" onClick={() => sessions.refetch()}>{t("common.retry")}</Button></Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {(revoke.isError || revokeOthers.isError) && <Alert tone="error">{(revoke.error ?? revokeOthers.error)?.message}</Alert>}

        {current && (
          <div className="flex items-center gap-4 rounded-3xl border border-primary/30 bg-accent/40 p-4 shadow-card sm:p-5">
            <DeviceIcon d={device(current.userAgent, t)} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="truncate" dir="ltr" title={current.userAgent ?? undefined}>{device(current.userAgent, t).name}</span>
                <Pill className="bg-primary text-primary-fg">{t("account.thisDevice")}</Pill>
              </p>
              <p className="text-sm text-muted">{t("account.activeNow")}</p>
            </div>
          </div>
        )}

        {sessions.isSuccess && (
          <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas/60 px-4 py-3 sm:px-5">
              <h3 className="font-semibold">{t("account.otherDevices")} <span className="text-muted">({others.length})</span></h3>
              {others.length > 0 && (
                <LoadingButton variant="danger" size="compact" loading={revokeOthers.isPending} disabled={revoke.isPending}
                  onClick={() => { if (window.confirm(t("account.revokeOthersConfirm"))) { setNotice(null); revokeOthers.mutate(); } }}>
                  <LogOut size={15} aria-hidden />{t("account.revokeOthers")}
                </LoadingButton>
              )}
            </div>
            {others.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted sm:px-5">{t("account.noOtherDevices")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((s) => {
                  const d = device(s.userAgent, t);
                  const busy = revoke.isPending && revoke.variables === s.id;
                  return (
                    <li key={s.id} className="flex items-center gap-4 px-4 py-3 sm:px-5">
                      <DeviceIcon d={d} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold" dir="ltr" title={s.userAgent ?? undefined}>{d.name}</p>
                        <p className="text-xs text-muted">
                          {+new Date(s.lastSeenAt) > Date.now() - 2 * 60_000 ? "" : `${t("account.lastActive")}: `}<time dateTime={s.lastSeenAt} title={dateTime.format(new Date(s.lastSeenAt))}>{ago(s.lastSeenAt)}</time>
                          {s.ip && <> · <bdi dir="ltr">{s.ip.replace(/^::ffff:/, "")}</bdi></>}
                        </p>
                      </div>
                      <LoadingButton variant="subtle" size="compact" loading={busy} disabled={revokeOthers.isPending || (revoke.isPending && !busy)}
                        onClick={() => { setNotice(null); revoke.mutate(s.id); }}>{t("account.revoke")}</LoadingButton>
                    </li>
                  );
                })}
              </ul>
            )}
            {others.length > FIRST && (
              <div className="border-t border-line px-4 py-2 sm:px-5">
                <Button variant="link" size="compact" className="px-0" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                  {showAll ? t("account.showFewer") : fill(t("account.showAll"), { n: others.length })}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function Panel({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
      <h2 className="flex items-center gap-2 border-b border-line bg-canvas/60 px-5 py-3.5 font-heading font-bold"><Icon size={17} className="text-primary" aria-hidden />{title}</h2>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

function Setting({ icon: Icon, label, hint, children }: { icon: LucideIcon; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-16 flex-wrap items-center gap-3 px-5 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-canvas text-muted"><Icon size={17} aria-hidden /></span>
      <span className="min-w-0 flex-1 basis-32"><span className="block font-medium">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      {children}
    </div>
  );
}
