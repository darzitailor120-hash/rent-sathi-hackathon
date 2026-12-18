"use client";
import Link from "next/link";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "./i18n-provider";
import { Button } from "./ui";

/** Title row at the top of a page: heading, optional line of help, and controls on the far side. */
export function PageHead({ title, intro, children }: { title: string; intro?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0"><h1 className="rs-title">{title}</h1>{intro && <p className="mt-1.5 text-muted">{intro}</p>}</div>
      {children && <div className="flex min-w-0 flex-wrap items-center gap-2.5">{children}</div>}
    </header>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-2 rounded-full text-sm font-semibold text-muted hover:text-primary">
      <ArrowLeft size={17} className="rtl:-scale-x-100" aria-hidden />{children}
    </Link>
  );
}

/** Centred message with one next step, for empty lists and missing pages. */
export function EmptyState({ icon: Icon, heading, text, href, action }: { icon: LucideIcon; heading?: string; text: string; href: string; action: string }) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center gap-4 rounded-3xl border border-dashed border-line bg-surface px-5 py-12 text-center">
      <span className="grid size-16 place-items-center rounded-full bg-accent text-primary"><Icon size={26} strokeWidth={1.7} aria-hidden /></span>
      {heading && <h1 className="rs-title">{heading}</h1>}
      <p className="max-w-[42ch] text-muted">{text}</p>
      <Button asChild size="large"><Link href={href}>{action}</Link></Button>
    </div>
  );
}

export function SignInPrompt({ icon, title, text, next }: { icon: LucideIcon; title: string; text: string; next: string }) {
  const { t } = useI18n();
  return <EmptyState icon={icon} heading={title} text={text} href={`/auth?next=${encodeURIComponent(next)}`} action={t("common.signIn")} />;
}
