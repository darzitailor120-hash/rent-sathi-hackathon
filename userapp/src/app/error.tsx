"use client";
import { useEffect } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => { console.error(error); }, [error]);
  return <Alert tone="error">{t("error.page")} <Button variant="ghost" className="ms-2" onClick={reset}>{t("common.retry")}</Button></Alert>;
}
