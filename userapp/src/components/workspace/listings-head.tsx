"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import type { Org } from "@/lib/owner";
import { useI18n } from "../i18n-provider";
import { Alert, Button, Field, inputStyles } from "../ui";
import { Sheet } from "../ui/sheet";
import { WorkspaceHead } from "./workspace-heading";

/** Items and packages are one place: the same title, search and "new" button, with two tabs. */
export function ListingsHead({ text, onText, create }: { text: string; onText: (v: string) => void; create: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <>
      <WorkspaceHead title={t("nav.listings")}>
        <label className="rs-search"><Search size={18} aria-hidden /><span className="sr-only">{t("inv.search")}</span>
          <input type="search" value={text} onChange={(e) => onText(e.target.value)} placeholder={t("inv.search")} /></label>
        {create}
      </WorkspaceHead>
      <nav aria-label={t("nav.listings")} className="rs-linetabs mb-6">
        {([["/owner/inventory", "inv.tab"], ["/owner/packages", "nav.packages"]] as const).map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{t(label)}</Link>)}
      </nav>
    </>
  );
}

/** Name it, pick the branch, and the editor opens. */
export function CreateSheet({ org, title, label, hint, minLength, openAtStart, onCreate }: {
  org: Org; title: string; label: string; hint: string; minLength: number; openAtStart: boolean; onCreate: (name: string, branchId: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(openAtStart);
  const [name, setName] = useState("");
  const [branchId, setBranchId] = useState(org.branches[0]?.id ?? "");
  const save = useMutation({ mutationFn: () => onCreate(name.trim(), branchId) });
  return (
    <Sheet title={title} closeLabel={t("common.close")} open={open} onOpenChange={setOpen} trigger={<Button><Plus size={17} aria-hidden />{title}</Button>}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field name="title" label={label} hint={hint} required autoFocus minLength={minLength} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        {org.branches.length > 1 && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-semibold">{t("inv.branch")}</span>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={inputStyles}>{org.branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.city})</option>)}</select>
          </label>
        )}
        {save.isError && <Alert tone="error">{save.error.message}</Alert>}
        <Button type="submit" size="large" className="w-full" disabled={save.isPending || name.trim().length < minLength}>{t("inv.continue")}</Button>
      </form>
    </Sheet>
  );
}
