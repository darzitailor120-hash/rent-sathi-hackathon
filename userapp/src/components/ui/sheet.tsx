"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function Sheet({ title, closeLabel, trigger, children, open, onOpenChange }: {
  title: string;
  closeLabel: string;
  /** Leave out for a sheet that only opens from code (`open`). */
  trigger?: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55 data-[state=open]:animate-[overlay-in_220ms_ease-out] data-[state=closed]:animate-[overlay-out_160ms_ease-in]" />
        <Dialog.Content aria-describedby={undefined} className="market-sheet fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-surface shadow-lift px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 sm:inset-y-0 sm:start-auto sm:w-full sm:max-w-md sm:max-h-none sm:rounded-none">
          <div className="mb-5 flex items-center justify-between gap-3">
            <Dialog.Title className="text-xl font-bold tracking-tight">{title}</Dialog.Title>
            <Dialog.Close className="grid size-11 shrink-0 place-items-center rounded-full bg-canvas hover:bg-accent" aria-label={closeLabel}>
              <X size={20} aria-hidden />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
