"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { resetPasswordSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors, useRefreshMe } from "@/lib/auth";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Field } from "@/components/ui";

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
  const refresh = useRefreshMe();
  const [done, setDone] = useState(false);
  const [error, setErr] = useState<string | null>(null);
  const f = useForm<z.input<typeof resetPasswordSchema>>({ resolver: zodResolver(resetPasswordSchema), defaultValues: { token } });
  const onSubmit = f.handleSubmit(async (v) => {
    setErr(null);
    try {
      await api("/auth/reset", { method: "POST", body: JSON.stringify(v) });
      await refresh();
      setDone(true);
    } catch (e) {
      setErr(applyServerErrors(e, f.setError));
    }
  });
  return (
    <div className="space-y-6">
      <h1 className="rs-title">{t("auth.resetTitle")}</h1>
      {done ? (
        <>
          <Alert tone="success">{t("auth.resetDone")}</Alert>
          <Button asChild size="large" className="w-full"><Link href="/auth">{t("common.signIn")}</Link></Button>
        </>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {(error || f.formState.errors.token) && <Alert tone="error">{error ?? f.formState.errors.token?.message}</Alert>}
          <input type="hidden" {...f.register("token")} />
          <Field label={t("auth.newPassword")} type="password" autoComplete="new-password" hint={t("auth.passwordHint")} {...f.register("password")} error={f.formState.errors.password?.message} />
          <Button type="submit" size="large" className="w-full" disabled={f.formState.isSubmitting}>{t("auth.resetSave")}</Button>
          <Link href="/auth/recover" className="flex min-h-11 items-center justify-center text-sm font-semibold text-primary hover:underline">{t("auth.recoverSend")}</Link>
        </form>
      )}
    </div>
  );
}
