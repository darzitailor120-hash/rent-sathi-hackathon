import type { LucideIcon } from "lucide-react";

/** One part of the search bar that opens a sheet: what it is, and what is chosen. */
export function SearchField({ icon: Icon, label, value, ...props }: { icon: LucideIcon; label: string; value: string } & React.ComponentProps<"button">) {
  return (
    <button {...props} type="button" className="flex min-h-14 w-full min-w-0 items-center gap-2.5 rounded-2xl px-3 text-start hover:bg-canvas md:rounded-full">
      <Icon size={19} className="shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold">{label}</span>
        <span className="block truncate text-sm text-muted">{value}</span>
      </span>
    </button>
  );
}
