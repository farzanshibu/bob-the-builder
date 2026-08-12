"use client";

import * as React from "react";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Calendar03Icon
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * A date field with a real calendar.
 *
 * `<input type="date">` renders differently in every browser, shows the date in
 * whatever order the operating system prefers — mm/dd/yyyy to a machine set to
 * US English, whoever is actually filling the form — and on a phone hands the
 * whole thing to a native wheel the page cannot style. This is one calendar,
 * the same everywhere, reading day-first.
 *
 * The value on the wire stays `YYYY-MM-DD`. That is what the validator parses,
 * what the generator prints and what the database holds; only the display
 * changes.
 */

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

/** Parses the stored value without letting a timezone shift it a day. */
function parseISO(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? "").trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toISO(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Day-first, spelled month: unambiguous to everyone who reads it. */
export function formatDate(value: string): string {
  const date = parseISO(value);
  if (!date) return "";
  return `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)} ${date.getFullYear()}`;
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** The 6×7 grid for a month, Monday first, padded with the neighbouring days. */
function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  // getDay() is Sunday-first; shift so Monday is column 0.
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - lead);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

export interface DatePickerProps {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** Sits inside a sentence on the document canvas rather than in a form. */
  inline?: boolean;
  className?: string;
  id?: string;
  title?: string;
  /** ISO bounds, if the field sets them. */
  min?: string;
  max?: string;
}

export function DatePicker({
  value,
  onValueChange,
  placeholder = "Pick a date",
  disabled,
  invalid,
  inline = false,
  className,
  id,
  title,
  min,
  max
}: DatePickerProps) {
  const selected = parseISO(value);
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState(() => selected ?? new Date());

  // Reopening on a filled field should land on the month that value is in.
  React.useEffect(() => {
    if (open && selected) setView(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const minDate = min ? parseISO(min) : null;
  const maxDate = max ? parseISO(max) : null;
  const today = new Date();

  const days = monthGrid(view.getFullYear(), view.getMonth());

  function choose(date: Date) {
    onValueChange(toISO(date));
    setOpen(false);
  }

  function outOfRange(date: Date) {
    if (minDate && date < minDate && !sameDay(date, minDate)) return true;
    if (maxDate && date > maxDate && !sameDay(date, maxDate)) return true;
    return false;
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          title={title}
          disabled={disabled}
          aria-invalid={invalid}
          data-invalid={invalid}
          data-filled={Boolean(value)}
          className={cn(
            "touch-manipulation items-center gap-1.5 text-left",
            inline
              ? "slot-input inline-flex"
              : cn(
                  "inline-flex h-8 w-full min-w-0 rounded-2xl border border-transparent bg-input/50 px-2.5 text-sm transition-[color,box-shadow] duration-200",
                  "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none",
                  invalid && "border-destructive ring-3 ring-destructive/20",
                  disabled && "pointer-events-none opacity-50"
                ),
            className
          )}
        >
          <HugeiconsIcon
            icon={Calendar03Icon}
            strokeWidth={2}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-foreground")}>
            {value ? formatDate(value) : placeholder}
          </span>
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-auto p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous month"
            onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} className="size-4" />
          </Button>
          <span className="text-sm font-medium">
            {MONTHS[view.getMonth()]} {view.getFullYear()}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next month"
            onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}
          >
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="size-4" />
          </Button>
        </div>

        <div className="grid grid-cols-7 gap-0.5" role="grid">
          {WEEKDAYS.map((day) => (
            <span
              key={day}
              className="flex h-7 items-center justify-center text-2xs font-medium text-muted-foreground"
            >
              {day}
            </span>
          ))}
          {days.map((date) => {
            const outside = date.getMonth() !== view.getMonth();
            const isSelected = selected ? sameDay(date, selected) : false;
            const blocked = outOfRange(date);
            return (
              <button
                key={date.toISOString()}
                type="button"
                disabled={blocked}
                aria-selected={isSelected}
                onClick={() => choose(date)}
                className={cn(
                  "flex h-8 w-8 touch-manipulation items-center justify-center rounded-lg text-xs transition-colors",
                  outside && "text-muted-foreground/40",
                  !isSelected && !blocked && "hover:bg-muted",
                  // Today is a landmark, not a selection — an outline, not a fill.
                  sameDay(date, today) && !isSelected && "ring-1 ring-border",
                  isSelected && "bg-primary font-semibold text-primary-foreground",
                  blocked && "cursor-not-allowed opacity-30"
                )}
              >
                {date.getDate()}
              </button>
            );
          })}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!outOfRange(today)) choose(today);
            }}
          >
            Today
          </Button>
          {value ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                onValueChange("");
                setOpen(false);
              }}
            >
              Clear
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default DatePicker;
