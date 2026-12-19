"use client";
import Image from "next/image";
// The signed-in person's profile, shown inside the dashboard (admin console or owner dashboard).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, BadgeCheck, Camera, MapPin, Building2, Check, KeyRound, Languages, LogOut, Mail, Receipt, Scale, ShieldCheck, SunMoon, type LucideIcon,
} from "lucide-react";
import { PROFILE_AND_LISTING_PHOTO_MAX_BYTES, type MeResponse } from "@rentsathi/shared";
import { ChangePassword } from "../change-password";
import { device, DeviceIcon } from "../devices";
import { useI18n } from "../i18n-provider";
import { LanguageSwitch } from "../language-switch";
import { ThemeSwitch } from "../theme-switch";
import { Alert, Button, Field, PageLoading } from "../ui";
import { ago, Badge, DataTable, PageHeader, Panel, statusTone, type Column } from "./kit";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmt, useOrg, type Branch } from "@/lib/owner";
import type { MessageKey } from "@/i18n/messages";

type SessionRow = { id: string; userAgent: string | null; ip: string | null; lastSeenAt: string; createdAt: string; current: boolean };

const ROLE_INFO: Record<MeResponse["platformRoles"][number], { Icon: LucideIcon; desc: MessageKey }> = {
  ADMIN: { Icon: ShieldCheck, desc: "prof.role.ADMIN" },
  FINANCE: { Icon: Receipt, desc: "prof.role.FINANCE" },
  SUPPORT: { Icon: Scale, desc: "prof.role.SUPPORT" },
};

export function ProfilePage({ admin }: { admin: boolean }) {
  const { t } = useI18n();
  const [avatar, setAvatar] = useState<string | null | undefined>();
  const fileInput = useRef<HTMLInputElement>(null);
  const me = useMe();
  const qc = useQueryClient();
  const router = useRouter();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ items: SessionRow[] }>("/me/sessions"), enabled: !!me.data });
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: () => { qc.clear(); router.push("/auth"); },
  });
  if (!me.data) return <PageLoading label={t("common.loading")} />;
  const u = me.data;
  const photo = avatar === undefined ? u.avatar : avatar;
  const roleText = admin ? u.platformRoles.map((r) => t(`prof.roleName.${r}` as MessageKey)).join(" · ") : u.memberships[0] ? t(`role.${u.memberships[0].role}` as MessageKey) : t("auth.role.USER");

  return (
    <div className="space-y-6">
      <PageHeader title={t("prof.title")} description={t("prof.lead")} />

      {/* Identity card */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
        <div aria-hidden className="h-28 bg-[radial-gradient(120%_140%_at_0%_0%,#1d7a5c_0%,#0b3d2e_45%,#0b1f19_100%)] sm:h-32" />
        <div className="flex flex-wrap items-end gap-4 px-5 pb-5 sm:px-6">
          <div className="relative -mt-10 size-20 shrink-0 sm:size-24">
            <span aria-hidden className="relative grid size-full place-items-center overflow-hidden rounded-2xl bg-[#6fdab4] font-heading text-3xl font-extrabold text-[#06281f] ring-4 ring-surface">
              {photo ? <Image unoptimized src={photo} alt="" fill className="object-cover object-center" /> : Array.from(u.name.trim())[0]?.toUpperCase()}
            </span>
            {!admin && (
              <button type="button" title={t("prof.changePhoto")} aria-label={t("prof.changePhoto")}
                onClick={() => fileInput.current?.click()}
                className="absolute -end-1 -bottom-1 grid size-9 place-items-center rounded-full border-[3px] border-surface bg-primary text-primary-fg shadow-card hover:brightness-110">
                <Camera size={18} aria-hidden />
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 pt-3">
            <h2 className="truncate font-heading text-xl font-extrabold tracking-tight sm:text-2xl">{u.name}</h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center min-w-0 gap-1.5"><Mail size={14} className="shrink-0" aria-hidden /><bdi className="break-all">{u.email}</bdi></span>
              {!admin && u.location && <span className="inline-flex min-w-0 items-center gap-1.5"><MapPin size={14} className="shrink-0" aria-hidden /><bdi className="break-words">{u.location}</bdi></span>}
              <span className="inline-flex items-center gap-1.5"><BadgeCheck size={14} aria-hidden />{roleText}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full">
            <Badge dot tone={u.status === "ACTIVE" ? "green" : "red"}>{t(`prof.status.${u.status}` as MessageKey)}</Badge>
            {u.platformRoles.map((r) => <Badge key={r} tone="primary">{t(`prof.roleName.${r}` as MessageKey)}</Badge>)}
            {u.memberships.length > 0 && <Badge tone="blue">{t("prof.owner")}</Badge>}
          </div>
        </div>
        <dl className="grid grid-cols-2 divide-line border-t border-line sm:grid-cols-4 sm:divide-x">
          {([
            [t("prof.fact.type"), admin ? t("prof.staff") : t(u.accountType === "OWNER" ? "account.typeOwner" : "account.typeRenter")],
            [t("prof.fact.language"), u.locale === "ur" ? "اردو" : "English"],
            [t("prof.fact.devices"), sessions.data ? String(sessions.data.items.length) : "—"],
            [t("prof.fact.access"), admin ? String(u.platformRoles.length) : String(u.memberships.length)],
          ] as const).map(([k, v], i) => (
            <div key={k} className={`border-line px-5 py-4 sm:px-6 ${i % 2 ? "max-sm:border-s" : ""} ${i >= 2 ? "max-sm:border-t" : ""}`}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5 font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          <Details user={u} owner={!admin} avatar={avatar} setAvatar={setAvatar} fileInput={fileInput} />
          <Panel title={t("account.security")} description={t("prof.securityLead")} bodyClassName="divide-y divide-line">
            <Row icon={KeyRound} label={t("pw.label")} hint={t("pw.hint")}><ChangePassword /></Row>
            <Row icon={LogOut} label={t("prof.signOutHere")} hint={t("prof.signOutHereHint")}>
              <Button variant="ghost" className="text-danger" loading={logout.isPending} onClick={() => logout.mutate()}><LogOut size={16} aria-hidden />{t("common.signOut")}</Button>
            </Row>
          </Panel>
          <Sessions q={sessions} />
        </div>

        <div className="min-w-0 space-y-6">
          <Access user={u} admin={admin} />
          <Panel title={t("account.prefs")} bodyClassName="divide-y divide-line">
            <Row icon={Languages} label={t("prof.language")}><LanguageSwitch /></Row>
            <Row icon={SunMoon} label={t("prof.theme")}><ThemeSwitch /></Row>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, hint, children }: { icon: LucideIcon; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-16 flex-wrap items-center gap-3 px-5 py-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-canvas text-muted"><Icon size={17} aria-hidden /></span>
      <span className="min-w-0 flex-1 basis-40"><span className="block text-sm font-semibold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      {children}
    </div>
  );
}

function branchLocation(branch: Branch) {
  return [branch.area, branch.city].filter(Boolean).join(", ");
}

function BusinessLocation({ branches, onUse }: { branches: Branch[]; onUse: (address: string, location: string) => void }) {
  const { t } = useI18n();
  if (!branches.length) return null;
  return (
    <section className="grid gap-3 rounded-xl border border-line bg-canvas p-4 text-sm sm:col-span-2">
      <h3 className="flex items-center gap-2 font-semibold"><MapPin size={17} className="text-primary" aria-hidden />{t("prof.businessLocation")}</h3>
      {branches.map((branch) => {
        const place = branchLocation(branch);
        return (
          <div key={branch.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-48 break-words">
              <p className="font-medium">{branch.name} · {place}</p>
              <p className="text-muted">{branch.addressLine}</p>
            </div>
            <a className="font-semibold text-primary underline underline-offset-4" target="_blank" rel="noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${branch.latitude},${branch.longitude}`}>{t("prof.map")}</a>
            <Button type="button" variant="ghost" onClick={() => onUse(branch.addressLine, place)}>{t("prof.useAddress")}</Button>
          </div>
        );
      })}
    </section>
  );
}

type DetailsProps = {
  user: MeResponse;
  owner: boolean;
  avatar: string | null | undefined;
  setAvatar: (value: string | null | undefined) => void;
  fileInput: RefObject<HTMLInputElement | null>;
};

function Details(props: DetailsProps) {
  return props.owner ? <OwnerDetails {...props} /> : <DetailsForm {...props} branches={[]} />;
}

function OwnerDetails(props: DetailsProps) {
  const { org } = useOrg();
  return <DetailsForm {...props} branches={org?.role === "OWNER" ? org.branches : []} />;
}

function DetailsForm({ user, owner, avatar, setAvatar, fileInput, branches }: DetailsProps & { branches: Branch[] }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [name, setName] = useState(user.name);
  const [addressDraft, setAddress] = useState<string>();
  const [locationDraft, setLocation] = useState<string>();
  const branch = branches.length === 1 ? branches[0] : undefined;
  const address = addressDraft ?? user.profileAddress ?? branch?.addressLine ?? "";
  const location = locationDraft ?? user.location ?? (branch ? branchLocation(branch) : "");
  const [reading, setReading] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const preview = avatar === undefined ? user.avatar : avatar;

  const upload = useMutation({
    mutationFn: (photo: string) => api("/me", {
      method: "PATCH",
      body: JSON.stringify({ avatar: photo }),
    }),
    onMutate: (photo) => setAvatar(photo),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
    onSettled: () => setAvatar(undefined),
  });
  const uploading = reading || upload.isPending;

  function choosePhoto(file: File) {
    upload.reset();
    setSaved(false);
    setPhotoError(false);
    if (file.size > PROFILE_AND_LISTING_PHOTO_MAX_BYTES || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setPhotoError(true);
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onload = () => upload.mutate(String(reader.result));
    reader.onerror = () => setPhotoError(true);
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(file);
  }
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => api<{ name: string }>("/me", { method: "PATCH", body: JSON.stringify({
      name: name.trim(),
      ...(owner && { profileAddress: address.trim() || null, location: location.trim() || null, ...(avatar === null && { avatar: null }) }),
    }) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      setAvatar(undefined);
      setSaved(true);
    },
  });
  const dirty = name.trim() !== user.name || (owner && (
    address.trim() !== (user.profileAddress ?? "") || location.trim() !== (user.location ?? "") ||
    avatar === null && !!user.avatar
  ));
  const nameValid = name.trim().length >= 2 && name.trim().length <= 80;
  const valid = nameValid && !uploading && !save.isPending;
  return (
    <Panel title={t("prof.details")} description={t("prof.detailsLead")}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (dirty && valid) save.mutate(); }}>
        {owner && (
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            <div className="grid min-w-0 flex-1 basis-56 gap-1">
              <button type="button" disabled={uploading || save.isPending} onClick={() => fileInput.current?.click()}
                className="flex w-fit items-center gap-2 text-sm font-semibold text-primary hover:underline">
                <Camera size={16} aria-hidden />{t("prof.changePhoto")}
              </button>
              <input ref={fileInput} hidden aria-label={t("prof.photo")} type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || save.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) choosePhoto(file);
                }} />
              {upload.isError && <span role="alert" className="text-sm text-danger">{upload.error.message}</span>}
              {uploading && <span role="status" className="text-sm text-muted">{t("common.loading")}</span>}
              {upload.isSuccess && avatar === undefined && <span role="status" className="text-sm text-success">{t("prof.saved")}</span>}
              <span role={photoError ? "alert" : undefined} className={photoError ? "text-xs text-danger" : "text-xs font-normal text-muted"}>{t("prof.photoHint")}</span>
            </div>
            {preview && <Button type="button" variant="ghost" disabled={uploading || save.isPending}
              onClick={() => { upload.reset(); setAvatar(user.avatar ? null : undefined); setPhotoError(false); setSaved(false); }}>{t("prof.removePhoto")}</Button>}
          </div>
        )}
        <Field id="profile-name" label={t("prof.name")} required error={!nameValid ? t("prof.nameError") : undefined} value={name} maxLength={80} autoComplete="name"
          onChange={(e) => { setName(e.target.value); setSaved(false); }} />
        <Field id="profile-email" label={t("prof.email")} hint={t("prof.emailHint")} value={user.email} readOnly dir="ltr" className="bg-canvas text-muted" />
        {owner && <>
          <BusinessLocation branches={branches} onUse={(street, place) => {
            setAddress(street);
            setLocation(place);
            setSaved(false);
          }} />
          <Field id="profile-address" label={t("prof.address")} value={address} maxLength={300} autoComplete="street-address"
            onChange={(e) => { setAddress(e.target.value); setSaved(false); }} />
          <Field id="profile-location" label={t("prof.location")} value={location} maxLength={100} autoComplete="address-level2"
            onChange={(e) => { setLocation(e.target.value); setSaved(false); }} />
        </>}
        <div className="flex flex-wrap items-center justify-end gap-3 sm:col-span-2">
          {save.isError && <span className="me-auto text-sm text-danger">{save.error.message}</span>}
          {saved && !dirty && <span className="me-auto inline-flex items-center gap-1.5 text-sm font-semibold text-success"><Check size={16} aria-hidden />{t("prof.saved")}</span>}
          <Button type="button" variant="ghost" disabled={(!dirty && !photoError) || save.isPending || uploading} onClick={() => {
            setName(user.name);
            setAddress(user.profileAddress ?? "");
            setLocation(user.location ?? "");
            setAvatar(undefined);
            setPhotoError(false);
            setSaved(false);
            save.reset();
          }}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!dirty || !valid} loading={save.isPending}>{t("prof.save")}</Button>
        </div>
      </form>
    </Panel>
  );
}

function Access({ user, admin }: { user: MeResponse; admin: boolean }) {
  const { t } = useI18n();
  return (
    <Panel title={t("prof.access")} description={t("prof.accessLead")} bodyClassName="divide-y divide-line">
      {user.platformRoles.map((r) => {
        const { Icon, desc } = ROLE_INFO[r];
        return (
          <div key={r} className="flex items-start gap-3 px-5 py-3.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-primary"><Icon size={17} aria-hidden /></span>
            <span className="min-w-0"><span className="block text-sm font-semibold">{t(`prof.roleName.${r}` as MessageKey)}</span><span className="block text-xs text-muted">{t(desc)}</span></span>
          </div>
        );
      })}
      {user.memberships.map((m) => (
        <div key={m.organizationId} className="flex items-start gap-3 px-5 py-3.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-info-bg text-info"><Building2 size={17} aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{m.organizationName}</span>
            <span className="block text-xs text-muted">{t(`role.${m.role}` as MessageKey)}</span>
          </span>
          <Badge dot tone={statusTone(m.approvalStatus)}>{t(`adm.st.${m.approvalStatus === "DRAFT" ? "SUBMITTED" : m.approvalStatus}` as MessageKey)}</Badge>
        </div>
      ))}
      {!user.platformRoles.length && !user.memberships.length && <p className="px-5 py-4 text-sm text-muted">{t("prof.noAccess")}</p>}
      {admin && user.memberships.length > 0 && (
        <Link href="/owner" className="flex items-center justify-between gap-2 px-5 py-3 text-sm font-semibold text-primary hover:bg-canvas">{t("nav.consoleOwner")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>
      )}
      {!admin && user.platformRoles.length > 0 && (
        <Link href="/admin" className="flex items-center justify-between gap-2 px-5 py-3 text-sm font-semibold text-primary hover:bg-canvas">{t("nav.consoleAdmin")}<ArrowRight size={15} className="rtl:-scale-x-100" aria-hidden /></Link>
      )}
    </Panel>
  );
}

function Sessions({ q }: { q: ReturnType<typeof useQuery<{ items: SessionRow[] }>> }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
  const revokeOthers = useMutation({
    mutationFn: () => api<{ revoked: number }>("/me/sessions", { method: "DELETE" }),
    onSuccess: (r) => { setNotice(fmt(t("account.revokedOthers"), { n: r.revoked })); return qc.invalidateQueries({ queryKey: ["sessions"] }); },
  });
  const rows = [...(q.data?.items ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const others = rows.filter((s) => !s.current).length;
  const cols: Column<SessionRow>[] = [
    {
      key: "device", header: t("prof.col.device"), cell: (s) => {
        const d = device(s.userAgent, t);
        return (
          <span className="flex items-center gap-3">
            <DeviceIcon d={d} />
            <span className="min-w-0"><span className="block max-w-56 truncate font-semibold" dir="ltr" title={s.userAgent ?? undefined}>{d.name}</span>
              {s.current ? <span className="text-xs font-semibold text-primary">{t("account.thisDevice")}</span> : <span className="text-xs text-muted">{fmt(t("prof.since"), { when: ago(s.createdAt) })}</span>}</span>
          </span>
        );
      },
    },
    { key: "ip", header: t("prof.col.ip"), hideBelow: "md", cell: (s) => <bdi dir="ltr" className="text-muted">{s.ip?.replace(/^::ffff:/, "") ?? "—"}</bdi> },
    { key: "seen", header: t("account.lastActive"), sort: (s) => s.lastSeenAt, cell: (s) => s.current ? <Badge dot tone="green">{t("account.activeNow")}</Badge> : <span className="text-muted">{ago(s.lastSeenAt)}</span> },
    {
      key: "act", header: <span className="sr-only">{t("account.revoke")}</span>, align: "end", cell: (s) => s.current ? null : (
        <Button variant="ghost" loading={revoke.isPending && revoke.variables === s.id} disabled={revokeOthers.isPending} onClick={() => { setNotice(null); revoke.mutate(s.id); }}>{t("account.revoke")}</Button>
      ),
    },
  ];
  return (
    <Panel title={t("account.sessions")} description={t("account.sessionsHint")} bodyClassName=""
      actions={others > 0 ? (
        <Button variant="danger" loading={revokeOthers.isPending} onClick={() => { if (window.confirm(t("account.revokeOthersConfirm"))) { setNotice(null); revokeOthers.mutate(); } }}>
          <LogOut size={15} aria-hidden />{t("account.revokeOthers")}
        </Button>
      ) : undefined}>
      {(notice || q.isError || revoke.isError || revokeOthers.isError) && (
        <div className="px-5 pt-4">
          {notice && <Alert tone="success">{notice}</Alert>}
          {q.isError && <Alert tone="error">{q.error.message}</Alert>}
          {(revoke.isError || revokeOthers.isError) && <Alert tone="error">{(revoke.error ?? revokeOthers.error)?.message}</Alert>}
        </div>
      )}
      <DataTable label={t("account.sessions")} rows={rows} loading={q.isPending} columns={cols} pageSize={8} selectedId={rows.find((s) => s.current)?.id} />
    </Panel>
  );
}

