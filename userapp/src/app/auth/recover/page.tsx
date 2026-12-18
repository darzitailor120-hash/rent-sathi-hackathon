"use client";
import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { recoverSchema } from "@rentsathi/shared";
import { api } from "@/lib/api";
import { applyServerErrors } from "@/lib/auth";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, Field } from "@/components/ui";

export default function RecoverPage() {
  const { t } = useI18n();
  const [done, setDone] = useState<string | null>(null);
  const [error, setErr] = useState<string | null>(null);
  const f = useForm<z.input<typeof recoverSchema>>({ resolver: zodResolver(recoverSchema) });
  const onSubmit = f.handleSubmit(async (v) => {
    setErr(null);
    try {
      const r = await api<{ message: string }>("/auth/recover", { method: "POST", body: JSON.stringify(v) });
      setDone(r.message);
    } catch (e) {
      setErr(applyServerErrors(e, f.setError));
    }
  });
  return (
    <div className="space-y-6">
      <h1 className="rs-title">{t("auth.recoverTitle")}</h1>
      {done ? (
        <Alert tone="success">{done}</Alert>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <Field label={t("auth.email")} type="email" autoComplete="email" dir="ltr" {...f.register("email")} error={f.formState.errors.email?.message} />
          <Button type="submit" size="large" className="w-full" disabled={f.formState.isSubmitting}>{t("auth.recoverSend")}</Button>
        </form>
      )}
      <Link href="/auth" className="flex min-h-11 items-center justify-center text-sm font-semibold text-primary hover:underline">{t("common.signIn")}</Link>
    </div>
  );
}
