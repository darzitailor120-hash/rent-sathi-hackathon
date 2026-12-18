"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Heart, LogOut, Monitor, Package, Smartphone, Store, Tablet, Terminal, UserRound, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe, workspaceHome } from "@/lib/auth";
import { fmt as fill } from "@/lib/format";
import type { MessageKey } from "@/i18n/messages";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitch } from "@/components/language-switch";
import { ThemeSwitch } from "@/components/theme-switch";
import { SignInPrompt } from "@/components/page-head";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";
import { LoadingButton } from "@/components/ui/button";

type SessionRow = { id: string; userAgent: string | null; ip: string | null; lastSeenAt: string; current: boolean };
type Device = { name: string; Icon: LucideIcon; browser: boolean };

/** How many other devices show before "Show all". */
const FIRST = 3;

/** "Chrome on Windows" and a matching icon; scripts and API clients (curl, Postman…) are named as apps. */
function device(ua: string | null, t: (k: MessageKey) => string): Device {
  if (!ua) return { name: t("common.unknownDevice"), Icon: Monitor, browser: false };
  const browser = ([["Edg", "Edge"], ["OPR", "Opera"], ["SamsungBrowser", "Samsung Internet"], ["Firefox", "Firefox"], ["Chrome", "Chrome"], ["Safari", "Safari"]] as const).find(([k]) => ua.includes(`${k}/`))?.[1];
  const system = ([["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Windows", "Windows"], ["Mac OS X", "Mac"], ["Linux", "Linux"]] as const).find(([k]) => ua.includes(k))?.[1];
  if (browser && system) {
    const Icon = system === "iPad" ? Tablet : system === "Android" || system === "iPhone" ? Smartphone : Monitor;
    return { name: `${browser} on ${system}`, Icon, browser: true };
  }
  return { name: fill(t("account.otherApp"), { name: ua.split(/[\s/]/)[0] || ua }), Icon: Terminal, browser: false };
}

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
    <div className="mx-auto max-w-4xl space-y-10">
      <header className="flex flex-wrap items-center gap-5 rounded-3xl border border-line bg-surface p-5 sm:p-6">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-primary font-heading text-2xl font-bold text-primary-fg sm:size-20 sm:text-3xl">{Array.from(u.name)[0]?.toUpperCase()}</span>
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="rs-title">{u.name}</h1>
          <p className="break-all text-muted"><bdi>{u.email}</bdi></p>
        </div>
        <LoadingButton variant="ghost" loading={logout.isPending} onClick={() => logout.mutate()}><LogOut size={16} aria-hidden />{t("common.signOut")}</LoadingButton>
      </header>
      {logout.isError && <Alert tone="error">{logout.error.message}</Alert>}

      <ul className="grid gap-3 sm:grid-cols-3">
        {links.map(([href, Icon, name, hint]) => (
          <li key={href}>
            <Link href={href} className="group flex h-full items-center gap-4 rounded-3xl border border-line bg-surface p-5 transition-shadow hover:shadow-lift sm:flex-col sm:items-start sm:gap-5">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary"><Icon size={22} strokeWidth={1.8} aria-hidden /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-lg font-bold">{name}<ChevronRight size={18} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden /></span>
                <span className="block text-sm text-muted">{hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <section>
        <h2 className="mb-2 text-xl font-bold">{t("account.prefs")}</h2>
        <div className="divide-y divide-line rounded-3xl border border-line bg-surface px-5">
          <div className="flex min-h-16 items-center justify-between gap-3"><span className="font-medium">{t("common.language")}</span><LanguageSwitch /></div>
          <div className="flex min-h-16 items-center justify-between gap-3"><span className="font-medium">{t("account.theme")}</span><ThemeSwitch /></div>
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="sessions-title">
        <div>
          <h2 id="sessions-title" className="text-xl font-bold">{t("account.sessions")}</h2>
          <p className="text-sm text-muted">{t("account.sessionsHint")}</p>
        </div>

        {sessions.isPending && <p className="text-muted">{t("common.loading")}</p>}
        {sessions.isError && <Alert tone="error">{sessions.error.message} <Button variant="ghost" onClick={() => sessions.refetch()}>{t("common.retry")}</Button></Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {(revoke.isError || revokeOthers.isError) && <Alert tone="error">{(revoke.error ?? revokeOthers.error)?.message}</Alert>}

        {current && (
          <div className="flex items-center gap-4 rounded-3xl border border-primary/30 bg-accent/40 p-4 sm:p-5">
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
          <div className="rounded-3xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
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

function DeviceIcon({ d }: { d: Device }) {
  return (
    <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${d.browser ? "bg-accent text-primary" : "bg-canvas text-muted"}`}>
      <d.Icon size={20} strokeWidth={1.8} aria-hidden />
    </span>
  );
}
