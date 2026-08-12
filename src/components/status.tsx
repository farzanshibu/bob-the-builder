import { CheckCircle2, CircleDashed, Clock, PenLine, RotateCcw, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { SUBMISSION_STATUS_LABELS, type SubmissionStatus } from "@/lib/types";

type Tone = "positive" | "critical" | "attention" | "muted" | "outline";

/**
 * One place decides which words in this product are allowed to be green or red.
 * Everything not in a decided state stays grey, so a coloured word always means
 * something happened.
 */
export const SUBMISSION_TONE: Record<SubmissionStatus, Tone> = {
  DRAFT: "muted",
  SUBMITTED: "attention",
  RESUBMITTED: "attention",
  REJECTED: "critical",
  APPROVED: "positive"
};

const SUBMISSION_ICON: Record<SubmissionStatus, typeof Clock> = {
  DRAFT: PenLine,
  SUBMITTED: Clock,
  RESUBMITTED: RotateCcw,
  REJECTED: XCircle,
  APPROVED: CheckCircle2
};

export function SubmissionStatusBadge({
  status,
  className,
  showIcon = true
}: {
  status: string;
  className?: string;
  showIcon?: boolean;
}) {
  const key = (status as SubmissionStatus) in SUBMISSION_TONE ? (status as SubmissionStatus) : "DRAFT";
  const Icon = SUBMISSION_ICON[key];
  return (
    <Badge variant={SUBMISSION_TONE[key] as never} className={cn("gap-1.5", className)}>
      {showIcon ? <Icon className="size-3" /> : null}
      {SUBMISSION_STATUS_LABELS[key]}
    </Badge>
  );
}

const FIELD_TONE = {
  VERIFIED: "positive",
  REJECTED: "critical",
  PENDING: "muted"
} as const;

const FIELD_LABEL = {
  VERIFIED: "Verified",
  REJECTED: "Rejected",
  PENDING: "Not reviewed"
} as const;

const FIELD_ICON = {
  VERIFIED: CheckCircle2,
  REJECTED: XCircle,
  PENDING: CircleDashed
} as const;

export function FieldStatusBadge({
  status,
  className
}: {
  status: "PENDING" | "VERIFIED" | "REJECTED";
  className?: string;
}) {
  const Icon = FIELD_ICON[status];
  return (
    <Badge variant={FIELD_TONE[status] as never} className={cn("gap-1.5", className)}>
      <Icon className="size-3" />
      {FIELD_LABEL[status]}
    </Badge>
  );
}

export function GroupStatusBadge({ status }: { status: string }) {
  const tone = status === "PUBLISHED" ? "positive" : status === "ARCHIVED" ? "muted" : "outline";
  const label = status === "PUBLISHED" ? "Live" : status === "ARCHIVED" ? "Archived" : "Draft";
  return <Badge variant={tone as never}>{label}</Badge>;
}

/**
 * A number that changed, with its direction. Green up / red down is only
 * correct when up is genuinely good, so callers pass `goodDirection`.
 */
export function Delta({
  value,
  goodDirection = "up",
  suffix = "%",
  label
}: {
  value: number;
  goodDirection?: "up" | "down";
  suffix?: string;
  label?: string;
}) {
  if (!Number.isFinite(value) || value === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <span className="mono">no change</span>
        {label ? <span>{label}</span> : null}
      </span>
    );
  }
  const up = value > 0;
  const good = goodDirection === "up" ? up : !up;
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <span
        className={cn(
          "mono inline-flex items-center gap-0.5 font-semibold",
          good ? "text-positive" : "text-critical"
        )}
      >
        {up ? "↑" : "↓"}
        {Math.abs(value)}
        {suffix}
      </span>
      {label ? <span className="text-muted-foreground">{label}</span> : null}
    </span>
  );
}
