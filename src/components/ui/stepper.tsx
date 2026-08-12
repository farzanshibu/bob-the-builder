"use client";

import { Check, CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StepDescriptor {
  id: string;
  title: string;
  /** Every answer this step asks for is filled in. */
  complete?: boolean;
  /** Something on this step failed validation and still needs attention. */
  invalid?: boolean;
}

/**
 * The rail above a wizard. It is a summary and a way back — never a way
 * forward past a step that has not been answered, which is the wizard's whole
 * reason for existing.
 */
export function Stepper({
  steps,
  current,
  furthest,
  onSelect,
  className
}: {
  steps: StepDescriptor[];
  current: number;
  /** The last step reached so far. Anything beyond it stays locked. */
  furthest: number;
  onSelect: (index: number) => void;
  className?: string;
}) {
  return (
    <nav aria-label="Form steps" className={cn("scroll-thin sm:overflow-x-auto", className)}>
      {/* Step labels never shrink, so a workbook with many sheets scrolls its
          rail rather than crushing every title into an unreadable column. */}
      <ol className="hidden items-start sm:flex">
        {steps.map((step, index) => {
          const state =
            step.invalid && index !== current
              ? "invalid"
              : index === current
                ? "current"
                : step.complete
                  ? "complete"
                  : "upcoming";
          const reachable = index <= furthest;

          return (
            <li key={step.id} className={cn("flex min-w-0 items-start", index && "flex-1")}>
              {index ? (
                <span
                  aria-hidden
                  className={cn(
                    "mt-3.5 h-px min-w-4 flex-1 transition-colors",
                    index <= furthest ? "bg-foreground/25" : "bg-border"
                  )}
                />
              ) : null}
              <button
                type="button"
                disabled={!reachable}
                aria-current={index === current ? "step" : undefined}
                onClick={() => onSelect(index)}
                className={cn(
                  "group flex max-w-[11rem] shrink-0 flex-col items-center gap-1.5 rounded-md px-2 py-1 text-center transition-colors",
                  reachable ? "cursor-pointer hover:bg-accent" : "cursor-default"
                )}
              >
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full border text-2xs font-semibold transition-colors",
                    state === "current" && "border-foreground bg-foreground text-background",
                    state === "complete" && "border-positive bg-positive text-positive-foreground",
                    state === "invalid" && "border-critical bg-critical text-critical-foreground",
                    state === "upcoming" && "border-border bg-background text-muted-foreground"
                  )}
                >
                  {state === "complete" ? (
                    <Check className="size-3.5" />
                  ) : state === "invalid" ? (
                    <CircleAlert className="size-3.5" />
                  ) : (
                    index + 1
                  )}
                </span>
                <span
                  className={cn(
                    "line-clamp-2 text-2xs leading-tight",
                    state === "current"
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground group-hover:text-foreground"
                  )}
                >
                  {step.title}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Below sm the rail cannot stay legible, so it becomes one line of text. */}
      <p className="text-xs sm:hidden">
        <span className="mono text-muted-foreground">
          Step {current + 1} of {steps.length}
        </span>
        <span className="ml-2 font-semibold">{steps[current]?.title}</span>
      </p>
    </nav>
  );
}
