"use client";
import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, LinkIcon, LockKeyhole } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { resetPasswordSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors, useRefreshMe } from "@/lib/auth";
import { invalidToast, withAuthToast } from "@/lib/auth-toast";
import { useI18n } from "@/components/i18n-provider";
import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { Button, Field } from "@/components/ui";

export default function ResetPage() {
  return (
    <Suspense>
      <ResetInner />
    </Suspense>
  );
}

function ResetInner() {
  const { t } = useI18n();
  const token = useSearchParams().get("token") ?? "";
  return (
    <AuthShell heading={t("auth.resetPanel.t")} text={t("auth.resetPanel.d")}>
      {token ? <ResetForm token={token} /> : (
        <div className="space-y-6">
          <AuthHeading icon={<LinkIcon size={26} aria-hidden />} title={t("auth.badLink")} lead={t("auth.badLinkLead")} />
          <Button asChild size="large" className="w-full"><Link href="/auth/recover">{t("auth.newLink")}</Link></Button>
          <BackToSignIn />
        </div>
      )}
    </AuthShell>
  );
}

function ResetForm({ token }: { token: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const refresh = useRefreshMe();
  const f = useForm<z.input<typeof resetPasswordSchema>>({ resolver: zodResolver(resetPasswordSchema), defaultValues: { token } });
  const onSubmit = f.handleSubmit(
    (v) => withAuthToast(async () => {
      await api("/auth/reset", { method: "POST", body: JSON.stringify(v) });
      // The reset signs out every device, this one included: forget the old session and sign in fresh.
      await refresh();
      router.replace("/auth?mode=login");
    }, { success: t("auth.resetDone") }, (e) => applyServerErrors(e, f.setError)),
    (errors) => invalidToast(t(errors.token ? "auth.badLinkLead" : "auth.fixFields")),
  );
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <AuthHeading icon={<LockKeyhole size={26} aria-hidden />} title={t("auth.resetTitle")} lead={t("auth.resetLead")} />
      <div className="space-y-4">
        <input type="hidden" {...f.register("token")} />
        <Field required label={t("auth.newPassword")} type="password" autoComplete="new-password" autoFocus hint={t("auth.passwordHint")} {...f.register("password")} error={f.formState.errors.password?.message} />
        <Button type="submit" size="large" className="w-full" loading={f.formState.isSubmitting}>{t("auth.resetSave")}</Button>
      </div>
      <BackToSignIn />
    </form>
  );
}

function BackToSignIn() {
  const { t } = useI18n();
  return (
    <div className="text-center">
      <Link href="/auth?mode=login" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
        <ArrowLeft size={16} className="rtl:-scale-x-100" aria-hidden />{t("auth.backToSignIn")}
      </Link>
    </div>
  );
}
