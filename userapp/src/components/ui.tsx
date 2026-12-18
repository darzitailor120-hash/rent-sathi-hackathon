import { forwardRef, type ComponentProps, type InputHTMLAttributes, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Clock3, Info } from "lucide-react";
import { cn } from "@/lib/cn";

import { buttonStyles } from "./ui/button";

export { Button, buttonStyles } from "./ui/button";

/** Shared look for text inputs, selects and textareas. 16px on phones, so iOS does not zoom in on focus. */
export const inputStyles = "min-h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base sm:text-sm disabled:bg-canvas disabled:text-muted";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string };

/** Labelled input with hint and error wired up for screen readers. */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, id, className, ...p }, ref) {
  const fid = id ?? p.name;
  const desc = [hint && `${fid}-hint`, error && `${fid}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={fid} className="block text-sm font-semibold">{label}</label>
      <input
        ref={ref}
        id={fid}
        aria-invalid={!!error}
        aria-describedby={desc}
        className={cn(inputStyles, error && "border-danger", className)}
        {...p}
      />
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
