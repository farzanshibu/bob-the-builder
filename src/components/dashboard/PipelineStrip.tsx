import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SubmissionStatus } from "@/lib/types";

export interface Stage {
  status: SubmissionStatus;
  label: string;
  hint: string;
  count: number;
  href: string;
  /** True when a person has to act on this stage. */
  actionable?: boolean;
}

/**
 * The submission lifecycle, drawn as the pipeline it actually is.
 *
 * A row of four disconnected KPI tiles would hide the thing that matters here:
 * these are not four measures, they are one queue, and work moves left to
 * right. Only the stages waiting on a human carry colour.
 */
export default function PipelineStrip({ stages }: { stages: Stage[] }) {
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);

  return (
    <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 lg:grid-cols-4">
      {stages.map((stage, index) => {
        const share = total ? Math.round((stage.count / total) * 100) : 0;
        const tone =
          stage.count === 0
            ? "muted"
            : stage.status === "REJECTED"
              ? "critical"
              : stage.status === "APPROVED"
                ? "positive"
                : stage.actionable
                  ? "attention"
                  : "muted";

        return (
          <Link
            key={stage.status}
            href={stage.href}
            className="group relative flex flex-col justify-between bg-card p-4 transition-colors hover:bg-muted/50"
          >
            {index < stages.length - 1 ? (
              <ChevronRight
                aria-hidden
                className="absolute -right-2 top-1/2 z-10 hidden size-4 -translate-y-1/2 text-border lg:block"
              />
            ) : null}

            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{stage.label}</p>
                <p
                  className={cn(
                    "tnum mt-1 text-3xl font-semibold leading-none tracking-tight",
                    tone === "critical" && "text-critical",
                    tone === "positive" && "text-positive",
                    tone === "attention" && "text-attention"
                  )}
                >
                  {stage.count}
                </p>
              </div>
            </div>

            <div className="mt-4">
              <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-500",
                    tone === "critical" && "bg-critical",
                    tone === "positive" && "bg-positive",
                    tone === "attention" && "bg-attention",
                    tone === "muted" && "bg-muted-foreground/30"
                  )}
                  style={{ width: `${share}%` }}
                />
              </div>
              <p className="mt-2 text-2xs leading-snug text-muted-foreground">{stage.hint}</p>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
