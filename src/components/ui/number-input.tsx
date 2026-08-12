"use client";

import * as React from "react";
import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "@/lib/utils";

/**
 * A number field with its own stepper.
 *
 * The browser's native spinner is a different size, shape and colour in every
 * engine, appears only on hover in some, and cannot be reached at all on a
 * touch screen. This replaces it with two buttons that match the rest of the
 * product and are large enough to press with a thumb.
 *
 * The value stays a string end to end. Every field in this app stores one, and
 * a number that round-trips through `Number` loses a leading zero — which is
 * exactly what an account number or a PIN code is made of.
 */
export interface NumberInputProps
  extends Omit<React.ComponentProps<"input">, "type" | "value" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Sits inline in a document rather than in a form. */
  inline?: boolean;
  invalid?: boolean;
}

function clamp(value: number, min?: number, max?: number) {
  if (min !== undefined && value < min) return min;
  if (max !== undefined && value > max) return max;
  return value;
}

/** How many decimals the step implies, so 0.1 + 0.2 does not print 0.30000000000000004. */
function precisionOf(step: number) {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

export function NumberInput({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  inline = false,
  invalid = false,
  disabled,
  className,
  ...props
}: NumberInputProps) {
  const nudge = React.useCallback(
    (direction: 1 | -1) => {
      const current = Number(value);
      // An empty or unparseable box starts from the floor if there is one, so
      // the first press lands somewhere legal rather than on NaN.
      const base = Number.isFinite(current) && value.trim() !== "" ? current : (min ?? 0) - step * direction;
      const next = clamp(base + step * direction, min, max);
      onValueChange(next.toFixed(precisionOf(step)));
    },
    [value, min, max, step, onValueChange]
  );

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    // The arrow keys are what a keyboard user reaches for; the native input
    // would give them back only if we kept type="number".
    if (event.key === "ArrowUp") {
      event.preventDefault();
      nudge(1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      nudge(-1);
    }
  }

  const atMin = min !== undefined && Number(value) <= min && value.trim() !== "";
  const atMax = max !== undefined && Number(value) >= max && value.trim() !== "";

  return (
    <span
      data-slot="number-input"
      data-inline={inline || undefined}
      className={cn(
        "inline-flex items-center gap-0.5",
        inline
          ? "align-baseline"
          : "h-8 w-full min-w-0 rounded-2xl border border-transparent bg-input/50 pr-1 transition-[color,box-shadow] duration-200 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30",
        !inline && invalid && "border-destructive ring-3 ring-destructive/20",
        disabled && "pointer-events-none opacity-50",
        className
      )}
    >
      <input
        {...props}
        // Deliberately not type="number": that is what draws the native
        // spinner we are replacing, and it also refuses to hold a leading zero.
        type="text"
        inputMode="decimal"
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        data-invalid={invalid}
        data-filled={Boolean(value)}
        onKeyDown={onKeyDown}
        onChange={(event) => onValueChange(event.target.value)}
        className={cn(
          inline
            ? "slot-input"
            : "min-w-0 flex-1 bg-transparent px-2.5 py-1 text-sm outline-none placeholder:text-muted-foreground"
        )}
      />
      <span className="flex shrink-0 flex-col">
        <Stepper direction="up" disabled={disabled || atMax} onPress={() => nudge(1)} />
        <Stepper direction="down" disabled={disabled || atMin} onPress={() => nudge(-1)} />
      </span>
    </span>
  );
}

function Stepper({
  direction,
  disabled,
  onPress
}: {
  direction: "up" | "down";
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      disabled={disabled}
      aria-label={direction === "up" ? "Increase" : "Decrease"}
      // onPointerDown, not onClick: the input keeps focus, so a run of presses
      // does not flicker the focus ring on and off.
      onPointerDown={(event) => {
        event.preventDefault();
        onPress();
      }}
      className={cn(
        "flex h-3.5 w-5 touch-manipulation items-center justify-center rounded-[4px] text-muted-foreground transition-colors",
        "hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
      )}
    >
      <HugeiconsIcon
        icon={direction === "up" ? ArrowUp01Icon : ArrowDown01Icon}
        strokeWidth={2.5}
        className="size-3"
      />
    </button>
  );
}

export default NumberInput;
