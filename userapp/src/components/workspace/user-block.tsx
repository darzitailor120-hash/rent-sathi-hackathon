"use client";
import { Ban, CircleCheckBig, UserRound, UserX } from "lucide-react";
import { useI18n } from "../i18n-provider";
import { Button } from "../ui";
import { ConfirmAction } from "./confirm";
import { fmt } from "@/lib/owner";

/** Block or unblock a person's login. Blocking signs them out everywhere. */
export function UserBlockButton({ user, onDone, full }: { user: { id: string; name: string; status: string }; onDone: () => void; full?: boolean }) {
  const { t } = useI18n();
  return user.status === "SUSPENDED" ? (
    <ConfirmAction tone="primary" icon={CircleCheckBig} path={`/admin/users/${user.id}/unblock`} onDone={onDone}
      title={fmt(t("mg.unblockTitle"), { name: user.name })} body={t("mg.unblockBody")} confirmLabel={t("mg.unblock")}
      trigger={<Button variant="ghost" className={full ? "w-full" : ""}><UserRound size={16} aria-hidden />{t("mg.unblock")}</Button>} />
  ) : (
    <ConfirmAction needReason icon={Ban} path={`/admin/users/${user.id}/block`} onDone={onDone}
      title={fmt(t("mg.blockTitle"), { name: user.name })} body={t("mg.blockBody")} confirmLabel={t("mg.block")}
      trigger={<Button variant="ghost" className={`text-danger ${full ? "w-full" : ""}`}><UserX size={16} aria-hidden />{t("mg.blockAccount")}</Button>} />
  );
}
