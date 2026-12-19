"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { ApprovalSwitch } from "@/components/workspace/approval-switch";
import { PageHeader, Panel } from "@/components/workspace/kit";

export default function AdminSettingsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <PageHeader title={t("nav.settings")} />
      <Panel title={t("adm.listings")} actions={
        <Link href="/admin/review" className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
          {t("nav.reviewQueue")}<ArrowRight size={16} className="rtl:-scale-x-100" aria-hidden />
        </Link>
      }>
        <div className="max-w-lg"><ApprovalSwitch /></div>
      </Panel>
    </div>
  );
}
