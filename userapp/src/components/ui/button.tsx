import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Children, isValidElement, type ComponentProps } from "react";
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

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonStyles> & {
  asChild?: boolean;
  /** While true: a spinner replaces the button's own icon, it is disabled and says it is busy. */
  loading?: boolean;
};

export function Button({ asChild, className, variant, size, type = "button", loading = false, disabled, children, ...props }: ButtonProps) {
  if (asChild) return <Slot className={cn(buttonStyles({ variant, size }), className)} {...props}>{children}</Slot>;
  return (
    <button type={type} className={cn(buttonStyles({ variant, size }), loading && "cursor-progress", className)}
      disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading ? <><LoaderCircle size={17} aria-hidden className="shrink-0 motion-safe:animate-spin" />{withoutIcon(children)}</> : children}
    </button>
  );
}

/** Drops a leading icon so the spinner takes its place instead of sitting beside it. */
function withoutIcon(children: React.ReactNode) {
  const list = Children.toArray(children);
  const first = list[0];
  return isValidElement(first) && typeof first.type !== "string" && (first.props as { "aria-hidden"?: boolean })["aria-hidden"] ? list.slice(1) : list;
}

/** Kept for existing callers: the same as `<Button loading>`. */
export function LoadingButton(props: Omit<ButtonProps, "asChild"> & { loading: boolean }) {
  return <Button {...props} />;
}
