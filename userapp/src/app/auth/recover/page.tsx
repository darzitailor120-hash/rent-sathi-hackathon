"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, KeyRound, MailCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { recoverSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors } from "@/lib/auth";
import { invalidToast, withAuthToast } from "@/lib/auth-toast";
import { useI18n } from "@/components/i18n-provider";
import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { Button, Field } from "@/components/ui";

export default function RecoverPage() {
  const { t } = useI18n();
  // The server answers the same way whether or not the account exists, so the page cannot leak that either.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const f = useForm<z.input<typeof recoverSchema>>({ resolver: zodResolver(recoverSchema) });
  const onSubmit = f.handleSubmit(
    (v) => withAuthToast(async () => {
      await api("/auth/recover", { method: "POST", body: JSON.stringify(v) });
      setSentTo(v.email);
    }, { success: t("auth.sent") }, (e) => applyServerErrors(e, f.setError)),
    () => invalidToast(t("auth.fixFields")),
  );
  const back = (
    <Link href="/auth?mode=login" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
      <ArrowLeft size={16} className="rtl:-scale-x-100" aria-hidden />{t("auth.backToSignIn")}
    </Link>
  );

  return (
    <AuthShell heading={t("auth.recoverPanel.t")} text={t("auth.recoverPanel.d")}>
      {sentTo ? (
        <div className="space-y-6">
          <AuthHeading icon={<MailCheck size={26} aria-hidden />} title={t("auth.checkEmail")} lead={t("auth.checkEmailLead")} />
          <p className="rounded-2xl border border-line bg-canvas px-4 py-3 text-sm"><bdi dir="ltr" className="font-semibold">{sentTo}</bdi></p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {back}
            <Button variant="ghost" onClick={() => { setSentTo(null); f.reset(); }}>{t("auth.otherEmail")}</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-6">
          <AuthHeading icon={<KeyRound size={26} aria-hidden />} title={t("auth.recoverTitle")} lead={t("auth.recoverLead")} />
          <div className="space-y-4">
            <Field required label={t("auth.email")} type="email" autoComplete="email" dir="ltr" autoFocus {...f.register("email")} error={f.formState.errors.email?.message} />
            <Button type="submit" size="large" className="w-full" loading={f.formState.isSubmitting}>{t("auth.recoverSend")}</Button>
          </div>
          <div className="text-center">{back}</div>
        </form>
      )}
    </AuthShell>
  );
}
