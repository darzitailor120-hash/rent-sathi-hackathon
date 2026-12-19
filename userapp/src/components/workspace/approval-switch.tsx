"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { api } from "@/lib/api";

export function ApprovalSwitch() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const path = "/admin/settings/listings";
  const key = ["listing-settings"];
  const settings = useQuery({ queryKey: key, queryFn: () => api<{ approvalRequired: boolean }>(path) });
  const update = useMutation({
    mutationFn: (approvalRequired: boolean) => api<{ approvalRequired: boolean }>(path, {
      method: "PATCH", body: JSON.stringify({ approvalRequired }),
    }),
    onSuccess: (data) => { qc.setQueryData(key, data); },
  });
  const required = settings.data?.approvalRequired;
  return (
    <div className="grid gap-1">
      <button type="button" role="switch" aria-checked={!!required}
        disabled={required === undefined || update.isPending} onClick={() => update.mutate(!required)}
        className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-line bg-surface px-4 text-sm font-semibold disabled:opacity-60">
        {t("adm.approvalRequired")}
        <span aria-hidden className={`flex h-6 w-11 shrink-0 rounded-full p-1 ${required ? "justify-end bg-primary" : "bg-muted"}`}>
          <span className="size-4 rounded-full bg-white" />
        </span>
      </button>
      {required !== undefined && <p className="text-xs text-muted">{t(required ? "adm.reviewOn" : "adm.reviewOff")}</p>}
      {(settings.error || update.error) && <p role="alert" className="text-sm text-danger">{(settings.error ?? update.error)?.message}</p>}
    </div>
  );
}
