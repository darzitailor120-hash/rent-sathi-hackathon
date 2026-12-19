"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Check, Info, ShoppingBag, Store } from "lucide-react";
import { AnimatePresence, LazyMotion, domMax } from "motion/react";
import * as m from "motion/react-m";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { loginSchema, registerSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors, safeNext, useMe, useSignIn, workspaceHome } from "@/lib/auth";
import { useI18n } from "@/components/i18n-provider";
import { Button, Field, PageLoading } from "@/components/ui";
import { invalidToast, withAuthToast } from "@/lib/auth-toast";
import { Wordmark } from "@/components/market-header";

export default function AuthPage() {
  return (
    <Suspense>
      <AuthInner />
    </Suspense>
  );
}

type Mode = "login" | "register";
const spring = { type: "spring", stiffness: 420, damping: 38, mass: 0.8 } as const;

function AuthInner() {
  const me = useMe();
  const router = useRouter();
  const { t } = useI18n();
  const params = useSearchParams();
  // Already signed in: carry on to where they were going (or their workspace) instead of showing the form.
  const destination = me.data ? (params.get("next") ? safeNext(params.get("next")) : workspaceHome(me.data) ?? "/") : null;
  useEffect(() => { if (destination) router.replace(destination); }, [destination, router]);
  if (destination) return <PageLoading label={t("common.loading")} />;
  return <AuthCard />;
}

function AuthCard() {
  const params = useSearchParams();
  const mode: Mode = params.get("mode") === "register" ? "register" : "login";
  const next = safeNext(params.get("next"));
  const { t } = useI18n();
  const requested = params.get("next");
  const nextQs = next !== "/" ? `&next=${encodeURIComponent(next)}` : "";
  const register = mode === "register";
  // Switch in place: no navigation, so nothing reloads; the address still changes for back links and sharing.
  const go = (event: React.MouseEvent, to: Mode) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (to === mode) return;
    const query = new URLSearchParams(window.location.search);
    query.set("mode", to);
    window.history.replaceState(null, "", `/auth?${query}`);
  };
  const dir = register ? 1 : -1;
  // The email of an account just created, filled in on the sign-in form.
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  const toLogin = (email: string) => {
    setCreatedEmail(email);
    const query = new URLSearchParams(window.location.search);
    query.set("mode", "login");
    window.history.replaceState(null, "", `/auth?${query}`);
  };

  return (
    <LazyMotion features={domMax}>
      <m.div layout transition={spring} className="mx-auto grid max-w-5xl overflow-hidden rounded-[2rem] border border-line bg-surface shadow-lift md:min-h-[44rem] md:grid-cols-2">
        <m.aside layout transition={spring} style={{ order: register ? 2 : 0 }} aria-hidden
          className="relative isolate hidden flex-col justify-between overflow-hidden bg-[#06130f] p-9 text-white md:flex">
          <Image src="/marketplace/hero.webp" alt="" fill priority sizes="32rem" className="-z-20 object-cover object-[78%_center] opacity-80" />
          <div className="absolute inset-0 -z-10 bg-linear-to-t from-[#06130f] via-[#06130f]/60 via-45% to-[#06130f]/20" />
          <div className="absolute -top-24 -start-24 -z-10 size-80 rounded-full bg-[radial-gradient(closest-side,rgb(16_185_129/.35),transparent)]" />
          <span className="w-fit rounded-full border border-white/15 bg-white/10 px-3 py-2 backdrop-blur-md"><Wordmark onDark /></span>
          <AnimatePresence mode="popLayout" initial={false}>
            <m.div key={mode} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.22, delay: 0.05 } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
              <p className="max-w-[16ch] font-heading text-[2.1rem] leading-[1.08] font-extrabold tracking-[-.035em]">{t(register ? "home.title" : "auth.panel.t")}</p>
              <p className="mt-3 max-w-[38ch] leading-relaxed text-white/75">{t(register ? "home.subtitle" : "auth.panel.d")}</p>
              {register && <ul className="mt-6 space-y-2.5">
                {([1, 2, 3] as const).map((n) => (
                  <li key={n} className="flex items-center gap-3 text-sm font-medium">
                    <span className="grid size-6 place-items-center rounded-full bg-[#6fdab4] text-[#06130f]"><Check size={14} strokeWidth={3} /></span>{t(`home.how.${n}.t`)}
                  </li>
                ))}
              </ul>}
              <div className="mt-8 flex gap-1.5">
                <span className={`h-1.5 rounded-full transition-all duration-500 ${register ? "w-3 bg-white/30" : "w-8 bg-[#6fdab4]"}`} />
                <span className={`h-1.5 rounded-full transition-all duration-500 ${register ? "w-8 bg-[#6fdab4]" : "w-3 bg-white/30"}`} />
              </div>
            </m.div>
          </AnimatePresence>
        </m.aside>

        <m.div layout="position" transition={spring} style={{ order: 1 }} className="min-w-0 self-center px-5 py-8 sm:px-10 sm:py-10">
          <nav aria-label={t("nav.account")} className="relative grid grid-cols-2 rounded-full border border-line bg-canvas p-1">
            {([["login", "common.signIn"], ["register", "auth.createAccount"]] as const).map(([value, label]) => (
              <Link key={value} href={`/auth?mode=${value}${nextQs}`} onClick={(event) => go(event, value)} aria-current={mode === value ? "page" : undefined}
                className="relative flex min-h-11 items-center justify-center rounded-full text-sm font-semibold">
                {mode === value && <m.span layoutId="auth-tab" transition={spring} className="absolute inset-0 rounded-full bg-secondary shadow-card" />}
                <span className={`relative transition-colors duration-200 ${mode === value ? "text-secondary-fg" : "text-muted hover:text-ink"}`}>{t(label)}</span>
              </Link>
            ))}
          </nav>
          {/* popLayout: the new form appears at once while the old one fades out on top, so there is never an empty card. */}
          <AnimatePresence mode="popLayout" initial={false} custom={dir}>
            <m.div key={mode} custom={dir} className="mt-7 space-y-6"
              initial={{ opacity: 0, x: 20 * dir }} animate={{ opacity: 1, x: 0, transition: { duration: 0.2, ease: "easeOut" } }}
              exit={{ opacity: 0, x: -20 * dir, transition: { duration: 0.1, ease: "easeIn" } }}>
              <div>
                <h1 className="font-heading text-[1.9rem] leading-tight font-extrabold tracking-[-.03em]">{register ? t("auth.registerTitle") : t("auth.welcomeBack")}</h1>
                <p className="mt-1.5 text-muted">{t(register ? "auth.registerLead" : "auth.signInLead")}</p>
              </div>
              {register ? <RegisterForm onCreated={toLogin} /> : <LoginForm next={requested} email={createdEmail} />}
            </m.div>
          </AnimatePresence>
        </m.div>
      </m.div>
    </LazyMotion>
  );
}

function LoginForm({ next, email }: { next: string | null; email: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const signIn = useSignIn();
  const f = useForm<z.input<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: email ?? "" } });
  const onSubmit = f.handleSubmit(
    (v) => withAuthToast(async () => router.push(await signIn(v, next)),
      { success: t("auth.signedIn") }, (e) => applyServerErrors(e, f.setError)),
    () => invalidToast(t("auth.fixFields")),
  );
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <Field required label={t("auth.email")} type="email" autoComplete="email" dir="ltr" {...f.register("email")} error={f.formState.errors.email?.message} />
      <Field required label={t("auth.password")} type="password" autoComplete="current-password" autoFocus={!!email} {...f.register("password")} error={f.formState.errors.password?.message} />
      <Button type="submit" size="large" className="w-full" loading={f.formState.isSubmitting}>{t("common.signIn")}</Button>
      <Link href="/auth/recover" className="flex min-h-11 items-center justify-center text-sm font-semibold text-primary hover:underline">{t("auth.forgot")}</Link>
    </form>
  );
}

function RegisterForm({ onCreated }: { onCreated: (email: string) => void }) {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const f = useForm<z.input<typeof registerSchema>>({ resolver: zodResolver(registerSchema), defaultValues: { locale: "en", accountType: params.get("next")?.startsWith("/owner") ? "OWNER" : "USER" } });
  const onSubmit = f.handleSubmit(
    (v) => withAuthToast(async () => {
      const body = { ...v, locale, phone: v.phone?.trim() ? v.phone : undefined };
      await api("/auth/register", { method: "POST", body: JSON.stringify(body) });
      // Registering opens a session; end it so the person signs in themselves. Signing in then
      // sends owners to their business setup and everyone else back to where they were.
      await api("/auth/logout", { method: "POST", toast: false }).catch(() => {});
      onCreated(v.email);
    }, { success: t("auth.created") }, (e) => applyServerErrors(e, f.setError)),
    () => invalidToast(t("auth.fixFields")),
  );
  const err = f.formState.errors;
  const accountType = f.watch("accountType");
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t("auth.role")}</legend>
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-line bg-canvas p-1">
          {([["USER", ShoppingBag], ["OWNER", Store]] as const).map(([role, Icon]) => {
            const on = accountType === role;
            return (
              <label key={role} className="relative flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-offset-1 has-[input:focus-visible]:outline-primary">
                {on && <m.span layoutId="role-pick" transition={spring} aria-hidden className="absolute inset-0 rounded-xl bg-surface shadow-card ring-1 ring-primary/25" />}
                <Icon size={18} aria-hidden className={`relative transition-colors duration-200 ${on ? "text-primary" : "text-muted"}`} />
                <span className={`relative transition-colors duration-200 ${on ? "text-ink" : "text-muted hover:text-ink"}`}>{t(`auth.role.${role}`)}</span>
                <input type="radio" value={role} {...f.register("accountType")} className="sr-only" />
              </label>
            );
          })}
        </div>
        {/* Fixed two-line area: the texts crossfade in place, so the fields below never move. */}
        <div className="relative mt-2 h-[2.1rem]" aria-live="polite">
        <AnimatePresence initial={false}>
          <m.p key={accountType} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}
            className="absolute inset-x-0 top-0 flex items-start gap-1.5 text-[.8rem] leading-snug text-muted">
            <Info size={14} className="mt-px shrink-0 text-primary" aria-hidden />
            <span>{t(`auth.role.${accountType ?? "USER"}.hint`)}{accountType === "OWNER" && <>. {t("auth.ownerNext")}</>}</span>
          </m.p>
        </AnimatePresence>
        </div>
      </fieldset>
      <Field required label={t("auth.name")} autoComplete="name" {...f.register("name")} error={err.name?.message} />
      <Field required label={t("auth.email")} type="email" autoComplete="email" dir="ltr" {...f.register("email")} error={err.email?.message} />
      <Field label={t("auth.phone")} type="tel" autoComplete="tel" dir="ltr" hint={t("auth.phoneHint")} {...f.register("phone")} error={err.phone?.message} />
      <Field required label={t("auth.password")} type="password" autoComplete="new-password" hint={t("auth.passwordHint")} {...f.register("password")} error={err.password?.message} />
      <Button type="submit" size="large" className="w-full" loading={f.formState.isSubmitting}>{t("auth.createAccount")}</Button>
    </form>
  );
}
