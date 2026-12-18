import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:pointer-events-none disabled:opacity-60 motion-safe:transition-[background-color,color,transform] motion-safe:duration-150 motion-safe:active:scale-[.98] whitespace-normal text-center",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-fg hover:bg-primary-hover",
        secondary: "bg-secondary text-secondary-fg hover:bg-secondary/85",
        ghost: "border border-line bg-surface text-ink hover:border-ink/40 hover:bg-canvas",
        outline: "border border-primary text-primary hover:bg-accent",
        subtle: "text-ink hover:bg-accent",
        danger: "bg-danger-bg text-danger hover:bg-danger-bg/75",
        onDark: "bg-white text-[#13201b] hover:bg-white/85",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: { default: "px-5", compact: "px-3.5", large: "min-h-12 px-6 text-base", icon: "size-11" },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonStyles> & { asChild?: boolean };

export function Button({ asChild, className, variant, size, type = "button", ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return <Component {...(!asChild && { type })} className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}

export function LoadingButton({ loading, children, disabled, ...props }: Omit<ButtonProps, "asChild"> & { loading: boolean }) {
  return <Button {...props} disabled={disabled || loading} aria-busy={loading}>
    {loading && <LoaderCircle size={16} aria-hidden className="motion-safe:animate-spin" />}{children}
  </Button>;
}
