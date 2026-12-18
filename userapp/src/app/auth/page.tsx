"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { ShoppingBag, Store } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { loginSchema, registerSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors, safeNext, useRefreshMe, useSignIn } from "@/lib/auth";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Field } from "@/components/ui";

export default function AuthPage() {
  return (
    <Suspense>
      <AuthInner />
    </Suspense>
  );
}

function AuthInner() {
  const params = useSearchParams();
  const mode = params.get("mode") === "register" ? "register" : "login";
  const next = safeNext(params.get("next"));
  const { t } = useI18n();
  const requested = params.get("next");
  const nextQs = next !== "/" ? `&next=${encodeURIComponent(next)}` : "";
  return (
    <div className="space-y-6">
      <nav className="rs-tabs grid w-full grid-cols-2 [&>a]:justify-center" aria-label={t("nav.account")}>
        <Link href={`/auth?mode=login${nextQs}`} aria-current={mode === "login" ? "page" : undefined}>{t("common.signIn")}</Link>
        <Link href={`/auth?mode=register${nextQs}`} aria-current={mode === "register" ? "page" : undefined}>{t("auth.createAccount")}</Link>
      </nav>
      <h1 className="rs-title">{mode === "login" ? t("auth.signInTitle") : t("auth.registerTitle")}</h1>
      {mode === "login" ? <LoginForm next={requested} /> : <RegisterForm next={next} />}
    </div>
  );
}

function LoginForm({ next }: { next: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const signIn = useSignIn();
  const [error, setErr] = useState<string | null>(null);
  const f = useForm<z.input<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });
  const onSubmit = f.handleSubmit(async (v) => {
    setErr(null);
    try {
      router.push(await signIn(v, next));
    } catch (e) {
      setErr(applyServerErrors(e, f.setError));
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <Field label={t("auth.email")} type="email" autoComplete="email" dir="ltr" {...f.register("email")} error={f.formState.errors.email?.message} />
      <Field label={t("auth.password")} type="password" autoComplete="current-password" {...f.register("password")} error={f.formState.errors.password?.message} />
      <Button type="submit" size="large" className="w-full" disabled={f.formState.isSubmitting}>{t("common.signIn")}</Button>
      <Link href="/auth/recover" className="flex min-h-11 items-center justify-center text-sm font-semibold text-primary hover:underline">{t("auth.forgot")}</Link>
    </form>
  );
}

function RegisterForm({ next }: { next: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const refresh = useRefreshMe();
  const [error, setErr] = useState<string | null>(null);
  const f = useForm<z.input<typeof registerSchema>>({ resolver: zodResolver(registerSchema), defaultValues: { locale: "en", accountType: next.startsWith("/owner") ? "OWNER" : "USER" } });
  const onSubmit = f.handleSubmit(async (v) => {
    setErr(null);
    try {
      const body = { ...v, locale, phone: v.phone?.trim() ? v.phone : undefined };
      await api("/auth/register", { method: "POST", body: JSON.stringify(body) });
      await refresh();
      // Owners go straight to their business details; everyone else back to what they were doing.
      router.push(v.accountType === "OWNER" && next === "/" ? "/owner/start" : next);
    } catch (e) {
      setErr(applyServerErrors(e, f.setError));
    }
  });
  const err = f.formState.errors;
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t("auth.role")}</legend>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {([["USER", ShoppingBag], ["OWNER", Store]] as const).map(([role, Icon]) => (
            <label key={role} className="rs-choice items-start">
              <Icon size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block text-base font-bold">{t(`auth.role.${role}`)}</span>
                <span className="text-muted">{t(`auth.role.${role}.hint`)}</span>
              </span>
              <input type="radio" value={role} {...f.register("accountType")} className="mt-0.5" />
            </label>
          ))}
        </div>
        {f.watch("accountType") === "OWNER" && <p className="mt-2 text-sm text-muted">{t("auth.ownerNext")}</p>}
      </fieldset>
      <Field label={t("auth.name")} autoComplete="name" {...f.register("name")} error={err.name?.message} />
      <Field label={t("auth.email")} type="email" autoComplete="email" dir="ltr" {...f.register("email")} error={err.email?.message} />
      <Field label={t("auth.phone")} type="tel" autoComplete="tel" dir="ltr" hint={t("auth.phoneHint")} {...f.register("phone")} error={err.phone?.message} />
      <Field label={t("auth.password")} type="password" autoComplete="new-password" hint={t("auth.passwordHint")} {...f.register("password")} error={err.password?.message} />
      <Button type="submit" size="large" className="w-full" disabled={f.formState.isSubmitting}>{t("auth.createAccount")}</Button>
    </form>
  );
}
