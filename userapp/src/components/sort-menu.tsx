"use client";

import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";

export type SortOption = { value: string; label: string; Icon: LucideIcon };

/** A pill that opens a styled list of sort orders: keyboard, typeahead and screen readers come from Radix Select. */
export function SortMenu({ label, value, options, onChange }: { label: string; value: string; options: SortOption[]; onChange: (value: string) => void }) {
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <span className="hidden text-muted sm:inline" aria-hidden>{label}</span>
      <Select.Root value={current.value} onValueChange={onChange}>
        <Select.Trigger aria-label={label}
          className="group inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full border border-line bg-surface ps-3.5 pe-3 text-sm font-semibold hover:border-ink/40 hover:bg-canvas data-[state=open]:border-primary data-[state=open]:bg-accent data-[state=open]:text-primary">
          <current.Icon size={16} className="shrink-0 text-primary" aria-hidden />
          <span className="truncate"><Select.Value /></span>
          <Select.Icon asChild>
            <ChevronDown size={16} className="shrink-0 text-muted transition-transform group-data-[state=open]:rotate-180" aria-hidden />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content position="popper" align="end" sideOffset={8} className="rs-menu min-w-[var(--radix-select-trigger-width)]">
            <Select.Viewport>
              {options.map(({ value: v, label: l, Icon }) => (
                <Select.Item key={v} value={v}
                  className="rs-menu-item cursor-pointer outline-none select-none data-[state=checked]:font-semibold data-[state=checked]:text-primary">
                  <Icon size={17} aria-hidden />
                  <Select.ItemText>{l}</Select.ItemText>
                  <Select.ItemIndicator className="ms-auto"><Check size={16} className="text-primary" aria-hidden /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
