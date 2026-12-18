"use client";
import { SearchX } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { EmptyState } from "@/components/page-head";

export default function NotFound() {
  const { t } = useI18n();
  return <EmptyState icon={SearchX} heading={t("nf.title")} text={t("nf.body")} href="/search" action={t("saved.browse")} />;
}
