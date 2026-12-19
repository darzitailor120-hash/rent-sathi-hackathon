"use client";

import * as Checkbox from "@radix-ui/react-checkbox";
import * as Select from "@radix-ui/react-select";
import * as Switch from "@radix-ui/react-switch";
import { Check, ChevronDown, Eye, EyeOff, Search } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";

export const inputStyles = "min-h-12 w-full min-w-0 rounded-xl border border-line bg-surface px-3.5 text-ink placeholder:text-muted aria-invalid:border-danger";
export const popoverStyles = "z-50 max-h-[min(20rem,var(--radix-popper-available-height,20rem))] max-w-[calc(100vw-2rem)] overflow-auto rounded-xl border border-line bg-surface p-1 text-ink shadow-lg motion-safe:data-[state=open]:animate-[overlay-in_160ms_ease-out]";

export function FormField({ label, error, children }: { label: string; error?: string; children: (props: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return <div className="min-w-0 space-y-1.5">
    <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
    {children({ id, "aria-invalid": !!error, "aria-describedby": error ? `${id}-error` : undefined })}
    {error && <p id={`${id}-error`} className="text-sm text-danger">{error}</p>}
  </div>;
}

export function TextInput({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(inputStyles, className)} {...props} />;
}

export function SearchInput(props: ComponentProps<"input">) {
  return <div className="relative min-w-0">
    <Search size={16} aria-hidden className="pointer-events-none absolute start-3 top-3.5 text-muted" />
    <TextInput {...props} type="search" className={cn("ps-9", props.className)} />
  </div>;
}

export function PasswordInput({ showLabel, hideLabel, ...props }: ComponentProps<"input"> & { showLabel: string; hideLabel: string }) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return <div className="relative min-w-0">
    <TextInput {...props} type={visible ? "text" : "password"} className={cn("pe-12", props.className)} />
    <Button variant="subtle" size="icon" onClick={() => setVisible(!visible)} aria-label={visible ? hideLabel : showLabel}
      className="absolute end-0 top-0"><Icon size={17} aria-hidden /></Button>
  </div>;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea {...props} className={cn(inputStyles, "min-h-24 resize-y py-2", className)} />;
}

export function AppSelect({ options, placeholder, dir, id, ...props }: Omit<ComponentProps<typeof Select.Root>, "children"> & {
  options: { value: string; label: string }[];
  placeholder?: string;
  id?: string;
}) {
  return (
    <Select.Root {...props} dir={dir}>
      <Select.Trigger id={id} className={cn(inputStyles, "group flex cursor-pointer items-center justify-between gap-2 text-start transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 data-[state=open]:border-primary data-[state=open]:ring-3 data-[state=open]:ring-primary/20 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-muted")}>
        <Select.Value placeholder={placeholder} />
        <Select.Icon asChild><ChevronDown size={16} className="shrink-0 text-muted transition-transform group-data-[state=open]:rotate-180" aria-hidden /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={6} className={cn(popoverStyles, "min-w-[var(--radix-select-trigger-width)] rounded-2xl p-1.5 shadow-lift")}>
          <Select.Viewport className="max-h-64">
            {options.map(({ value, label }) => (
              <Select.Item key={value} value={value} className="flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[state=checked]:font-semibold data-[state=checked]:text-primary">
                <Select.ItemText>{label}</Select.ItemText>
                <Select.ItemIndicator><Check size={16} className="text-primary" aria-hidden /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

export function CheckControl(props: ComponentProps<typeof Checkbox.Root>) {
  return <Checkbox.Root {...props} className={cn("grid size-6 shrink-0 place-items-center rounded-md border border-muted bg-surface data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-fg", props.className)}>
    <Checkbox.Indicator><Check size={15} aria-hidden /></Checkbox.Indicator>
  </Checkbox.Root>;
}

export function SwitchControl(props: ComponentProps<typeof Switch.Root>) {
  return <Switch.Root {...props} className={cn("box-content flex h-6 w-11 shrink-0 items-center rounded-full border border-muted bg-line p-0.5 data-[state=checked]:border-primary data-[state=checked]:bg-primary", props.className)}>
    <Switch.Thumb className="size-5 rounded-full bg-surface shadow motion-safe:transition-transform data-[state=checked]:translate-x-5 rtl:data-[state=checked]:-translate-x-5" />
  </Switch.Root>;
}
