"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, ShieldCheck, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { changePasswordSchema, type ChangePasswordInput } from "@rentsathi/shared";
import { api, ApiRequestError } from "@/lib/api";
import { applyServerErrors } from "@/lib/auth";
import { useI18n } from "./i18n-provider";
import { Alert, Button, Field } from "./ui";
import { dialogOverlay } from "./ui/confirmation-dialog";

const EMPTY: ChangePasswordInput = { currentPassword: "", newPassword: "", confirmPassword: "" };

/** Change password while signed in: current password, then the new one twice. No email code. */
export function ChangePassword() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = useForm<ChangePasswordInput>({ resolver: zodResolver(changePasswordSchema), defaultValues: EMPTY });

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) { f.reset(EMPTY); setError(null); }
  };

  const submit = f.handleSubmit(async (v) => {
    setError(null);
    try {
      await api("/me/password", { method: "POST", body: JSON.stringify(v) });
      qc.invalidateQueries({ queryKey: ["sessions"] });
      close(false);
    } catch (e) {
      // Field problems (like a wrong current password) go under their field; anything else shows above the buttons.
      const message = applyServerErrors(e, f.setError);
      if (!(e instanceof ApiRequestError && e.body?.fieldErrors)) setError(message);
    }
  });

  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Trigger asChild>
        <Button variant="ghost"><KeyRound size={16} aria-hidden />{t("pw.change")}</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={`${dialogOverlay} backdrop-blur-sm`} />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-3xl border border-line bg-surface text-ink shadow-xl rtl:translate-x-1/2 motion-safe:data-[state=open]:animate-[overlay-in_220ms_ease-out]">
          <div className="flex items-start gap-4 border-b border-line bg-canvas/60 p-5 sm:p-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-fg shadow-card"><KeyRound size={20} aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-heading text-xl font-bold">{t("pw.title")}</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">{t("pw.lead")}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label={t("common.close")} className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"><X size={18} aria-hidden /></button>
            </Dialog.Close>
          </div>

          <form onSubmit={submit} noValidate className="space-y-4 p-5 sm:p-6">
            <Field required label={t("pw.current")} type="password" autoComplete="current-password" autoFocus
              error={f.formState.errors.currentPassword?.message} {...f.register("currentPassword")} />
            <div className="h-px bg-line" aria-hidden />
            <Field required label={t("pw.new")} type="password" autoComplete="new-password" hint={t("auth.passwordHint")}
              error={f.formState.errors.newPassword?.message} {...f.register("newPassword")} />
            <Field required label={t("pw.confirm")} type="password" autoComplete="new-password"
              error={f.formState.errors.confirmPassword?.message} {...f.register("confirmPassword")} />

            <p className="flex items-start gap-2 rounded-xl bg-accent/60 px-3.5 py-2.5 text-xs text-primary">
              <ShieldCheck size={15} className="mt-px shrink-0" aria-hidden />{t("pw.note")}
            </p>
            {error && <Alert tone="error">{error}</Alert>}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Dialog.Close asChild><Button variant="ghost">{t("common.cancel")}</Button></Dialog.Close>
              <Button type="submit" loading={f.formState.isSubmitting}>{t("pw.save")}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
