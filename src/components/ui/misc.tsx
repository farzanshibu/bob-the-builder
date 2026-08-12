import * as React from "react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * Small pieces the shadcn registry does not ship, kept in one file so the
 * generated components stay untouched and upgradeable.
 */

/** A progress bar that can carry a verdict colour. */
export function Meter({
  value,
  className,
  tone = "default"
}: {
  value: number;
  className?: string;
  tone?: "default" | "positive" | "critical" | "attention";
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const fill = {
    default: "bg-primary",
    positive: "bg-positive",
    critical: "bg-critical",
    attention: "bg-attention"
  }[tone];
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-500 ease-out", fill)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/** Compact native select for dense inspector panels. */
export const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <div className="relative">
    <select
      ref={ref}
      className={cn(
        "flex h-8 w-full appearance-none rounded-md border border-input bg-background px-2.5 pr-7 text-xs shadow-xs transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  </div>
));
NativeSelect.displayName = "NativeSelect";

/** Checkbox plus its text, the pairing used all over the inspector panels. */
export function CheckField({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent",
        disabled && "cursor-not-allowed opacity-50"
      )}
    >
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next === true)}
      />
      <span className="min-w-0">
        <span className="block text-xs font-medium leading-tight">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-2xs leading-snug text-muted-foreground">{hint}</span>
        ) : null}
      </span>
    </label>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
  className
}: {
  icon?: React.ReactNode;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 text-center",
        className
      )}
    >
      {icon ? (
        <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-semibold">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** Section heading used above card groups on every page. */
export function SectionTitle({
  children,
  description,
  action,
  className
}: {
  children: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-3 flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold tracking-tight">{children}</h2>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="mono pointer-events-none inline-flex h-5 select-none items-center gap-0.5 rounded border bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
      {children}
    </kbd>
  );
}
