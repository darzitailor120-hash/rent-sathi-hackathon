"use client";

import { forwardRef, useState, type ComponentProps, type InputHTMLAttributes, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Clock3, Eye, EyeOff, Info } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "./i18n-provider";

import { buttonStyles } from "./ui/button";

export { Button, buttonStyles } from "./ui/button";

/** Shared look for text inputs, selects and textareas. 16px on phones, so iOS does not zoom in on focus. */
/** The red star after a required field's label. Screen readers hear "required" from the input itself. */
export const RequiredMark = () => <span aria-hidden className="ms-0.5 text-danger">*</span>;

export const inputStyles = "min-h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base sm:text-sm disabled:bg-canvas disabled:text-muted";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string };

/** Labelled input with hint and error wired up for screen readers. Password fields get a show/hide eye. */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, id, className, type, ...p }, ref) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  const fid = id ?? p.name;
  const desc = [hint && `${fid}-hint`, error && `${fid}-error`].filter(Boolean).join(" ") || undefined;
  const password = type === "password";
  const input = (
    <input
      ref={ref}
      id={fid}
      type={password && shown ? "text" : type}
      aria-invalid={!!error}
      aria-describedby={desc}
      className={cn(inputStyles, error && "border-danger", password && "pe-12", className)}
      {...p}
    />
  );
  return (
    <div className="space-y-1.5">
      <label htmlFor={fid} className="block text-sm font-semibold">{label}{p.required && <RequiredMark />}</label>
      {password ? (
        <div className="relative">
          {input}
          <button type="button" onClick={() => setShown((v) => !v)} aria-label={t(shown ? "auth.hidePassword" : "auth.showPassword")} aria-pressed={shown}
            aria-controls={fid} disabled={p.disabled}
            className="absolute inset-y-0 end-1 my-auto grid size-10 place-items-center rounded-lg text-muted transition-colors hover:bg-canvas hover:text-ink disabled:opacity-50">
            {shown ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
          </button>
        </div>
      ) : input}
      {hint && <p id={`${fid}-hint`} className="text-xs text-muted">{hint}</p>}
      {error && <p id={`${fid}-error`} className="text-sm text-danger">{error}</p>}
    </div>
  );
});

const alertStyles = {
  info: ["border-line bg-surface", Info],
  error: ["border-danger/30 bg-danger-bg text-danger", CircleAlert],
  success: ["border-success/30 bg-success-bg text-success", CircleCheck],
  pending: ["border-pending/30 bg-pending-bg text-pending", Clock3],
} as const;

export const Alert = ({ tone = "info", children }: { tone?: keyof typeof alertStyles; children: ReactNode }) => {
  const [styles, Icon] = alertStyles[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-2xl border p-3.5 text-sm ${styles}`}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};

export const Card = ({ className, ...props }: ComponentProps<"div">) => <div className={cn("rs-panel", className)} {...props} />;

/** Small status label. Colour never carries the meaning alone: the text does. */
export const Pill = ({ className, ...props }: ComponentProps<"span">) =>
  <span className={cn("inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap", className)} {...props} />;

/** A file picker that looks like a button and keeps the keyboard focus ring. */
export const FileButton = ({ children, ...input }: Omit<ComponentProps<"input">, "type">) => (
  <label className={cn(buttonStyles({ variant: "ghost" }), "cursor-pointer has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary")}>
    {children}
    <input type="file" className="sr-only" {...input} />
  </label>
);

export const PageLoading = ({ label }: { label: string }) => (
  <div role="status" aria-label={label} className="space-y-5">
    <span className="block h-9 w-56 max-w-full rounded-xl bg-line/70 motion-safe:animate-pulse" />
    <span className="block h-40 rounded-2xl bg-line/60 motion-safe:animate-pulse" />
    <span className="block h-24 rounded-2xl bg-line/40 motion-safe:animate-pulse" />
  </div>
);
