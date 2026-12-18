import type { ComponentProps, ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

const badgeStyles = cva("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold", {
  variants: { tone: { neutral: "bg-accent text-ink", success: "bg-success-bg text-success", pending: "bg-pending-bg text-pending", danger: "bg-danger-bg text-danger", info: "bg-info-bg text-info" } },
  defaultVariants: { tone: "neutral" },
});

export function StatusBadge({ tone, className, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeStyles>) {
  return <span className={cn(badgeStyles({ tone }), className)} {...props} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block rounded-lg bg-line/70 motion-safe:animate-pulse", className)} />;
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="space-y-2 rounded-2xl border border-dashed border-line bg-canvas p-4">
    <h3 className="font-semibold">{title}</h3><p className="text-sm text-muted">{description}</p>{action}
  </div>;
}

export function ProgressBar({ label, value }: { label: string; value: number }) {
  const percent = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  return <div className="space-y-1.5">
    <div className="flex flex-wrap justify-between gap-x-2 text-sm font-medium"><span>{label}</span><bdi>{percent}%</bdi></div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full bg-primary motion-safe:transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  </div>;
}
