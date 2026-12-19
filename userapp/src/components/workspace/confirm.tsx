"use client";
// A confirm modal for admin actions that change someone's access (suspend, block, reactivate).
import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation } from "@tanstack/react-query";
import { TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useI18n } from "../i18n-provider";
import { Alert, Button, inputStyles } from "../ui";
import { api } from "@/lib/api";

export function ConfirmAction({ trigger, title, body, confirmLabel, path, tone = "danger", needReason, icon: Icon = TriangleAlert, onDone }: {
  trigger: ReactNode; title: ReactNode; body: ReactNode; confirmLabel: string; path: string;
  tone?: "danger" | "primary"; needReason?: boolean; icon?: LucideIcon; onDone: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: () => api(path, { method: "POST", body: JSON.stringify(needReason ? { reason: reason.trim() } : {}) }),
    onSuccess: () => { setOpen(false); setReason(""); onDone(); },
  });
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) m.reset(); }}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="rs-sheet-overlay fixed inset-0 z-50 bg-ink/40 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed start-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface p-6 shadow-lift outline-none rtl:translate-x-1/2">
          <form onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
            <div className="flex items-start gap-4">
              <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${tone === "danger" ? "bg-danger-bg text-danger" : "bg-accent text-primary"}`}><Icon size={20} aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <Dialog.Title className="font-heading text-lg font-bold">{title}</Dialog.Title>
                <Dialog.Description className="mt-1 text-sm text-muted">{body}</Dialog.Description>
              </div>
              <Dialog.Close aria-label={t("common.close")} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-canvas"><X size={17} aria-hidden /></Dialog.Close>
            </div>
            {needReason && (
              <label className="mt-5 block space-y-1.5">
                <span className="block text-sm font-semibold">{t("mg.reason")} <span className="text-danger">*</span></span>
                <textarea required minLength={5} maxLength={500} rows={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder={t("mg.reasonPh")} className={`${inputStyles} py-2.5`} />
                <span className="block text-xs text-muted">{t("mg.reasonHint")}</span>
              </label>
            )}
            {m.isError && <div className="mt-4"><Alert tone="error">{m.error.message}</Alert></div>}
            <div className="mt-6 flex justify-end gap-2">
              <Dialog.Close asChild><Button type="button" variant="ghost">{t("common.cancel")}</Button></Dialog.Close>
              <Button type="submit" variant={tone === "danger" ? "danger" : "primary"} loading={m.isPending} disabled={needReason && reason.trim().length < 5}>{confirmLabel}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
