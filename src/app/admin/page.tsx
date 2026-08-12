import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileStack,
  Inbox,
  Plus,
  TriangleAlert
} from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import PipelineStrip, { type Stage } from "@/components/dashboard/PipelineStrip";
import { SubmissionStatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table";
import { EmptyState, Meter } from "@/components/ui/misc";
import { parseJson } from "@/lib/variables";
import { timeAgo } from "@/lib/utils";
import type { VariableProperties } from "@/lib/types";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

export default async function DashboardPage() {
  const [submissions, groups, rejections, variables] = await Promise.all([
    prisma.submission.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        group: { select: { id: true, name: true } },
        values: { select: { status: true } },
        _count: { select: { values: true } }
      }
    }),
    prisma.documentGroup.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        _count: { select: { templates: true, variables: true, submissions: true } }
      }
    }),
    prisma.rejectionComment.findMany({
      orderBy: { createdAt: "desc" },
      take: 400,
      include: {
        fieldValue: {
          select: { globalVariableId: true, variable: { select: { name: true, label: true } } }
        }
      }
    }),
    prisma.globalVariable.findMany({ select: { id: true, properties: true } })
  ]);

  const counts = {
    DRAFT: submissions.filter((s) => s.status === "DRAFT").length,
    SUBMITTED: submissions.filter((s) => s.status === "SUBMITTED" || s.status === "RESUBMITTED")
      .length,
    REJECTED: submissions.filter((s) => s.status === "REJECTED").length,
    APPROVED: submissions.filter((s) => s.status === "APPROVED").length
  };

  const stages: Stage[] = [
    {
      status: "DRAFT",
      label: "Being filled",
      hint: "Candidates are still typing. Nothing to do.",
      count: counts.DRAFT,
      href: "/admin/submissions?filter=open"
    },
    {
      status: "SUBMITTED",
      label: "Waiting for you",
      hint: "Submitted and unreviewed. This is the queue.",
      count: counts.SUBMITTED,
      href: "/admin/submissions?filter=review",
      actionable: true
    },
    {
      status: "REJECTED",
      label: "Back with candidate",
      hint: "Changes requested. Waiting on their correction.",
      count: counts.REJECTED,
      href: "/admin/submissions?filter=returned"
    },
    {
      status: "APPROVED",
      label: "Approved",
      hint: "Documents generated and ready to download.",
      count: counts.APPROVED,
      href: "/admin/submissions?filter=done"
    }
  ];

  // Oldest first: a reviewer should always take the item that has waited longest.
  const queue = submissions
    .filter((s) => s.status === "SUBMITTED" || s.status === "RESUBMITTED")
    .sort((a, b) => (a.submittedAt ?? a.updatedAt).getTime() - (b.submittedAt ?? b.updatedAt).getTime());

  const stale = queue.filter(
    (s) => Date.now() - (s.submittedAt ?? s.updatedAt).getTime() > 2 * DAY
  );

  // Which fields send candidates back most often. This is the one number that
  // changes what an admin does next: it points at a badly worded question.
  const friction = new Map<string, { label: string; name: string; count: number }>();
  rejections.forEach((comment) => {
    const variable = comment.fieldValue?.variable;
    if (!variable) return;
    const entry = friction.get(variable.name) ?? {
      label: variable.label,
      name: variable.name,
      count: 0
    };
    entry.count += 1;
    friction.set(variable.name, entry);
  });
  const topFriction = Array.from(friction.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const worstCount = topFriction[0]?.count ?? 0;

  const approvedWithTimes = submissions.filter((s) => s.approvedAt && s.submittedAt);
  const medianHours = median(
    approvedWithTimes.map(
      (s) => (s.approvedAt!.getTime() - s.submittedAt!.getTime()) / 3_600_000
    )
  );

  const missingHints = variables.filter((variable) => {
    const props = parseJson<VariableProperties>(variable.properties, {});
    return !props.tooltip;
  }).length;

  return (
    <AppShell
      crumbs={[{ label: "Dashboard" }]}
      title="Dashboard"
      description="Where every document pack stands, and what is waiting on a person."
      actions={
        <>
          <Button variant="outline" asChild>
            <Link href="/admin/groups">
              <FileStack className="size-4" />
              All packs
            </Link>
          </Button>
          <Button asChild>
            <Link href="/admin/groups?new=1">
              <Plus className="size-4" />
              New pack
            </Link>
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <PipelineStrip stages={stages} />

        <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
          {/* Needs you now */}
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Inbox className="size-4" />
                  Needs you now
                </CardTitle>
                <CardDescription>
                  Oldest first. {stale.length > 0 ? (
                    <span className="font-semibold text-critical">
                      {stale.length} waiting more than two days.
                    </span>
                  ) : (
                    "Nothing has waited more than two days."
                  )}
                </CardDescription>
              </div>
              <Button variant="outline" size="sm" asChild>
                <Link href="/admin/submissions?filter=review">
                  Open queue
                  <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {queue.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Candidate</TableHead>
                      <TableHead>Pack</TableHead>
                      <TableHead>Waiting</TableHead>
                      <TableHead className="pr-5 text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {queue.slice(0, 7).map((submission) => {
                      const waited = Date.now() - (submission.submittedAt ?? submission.updatedAt).getTime();
                      const late = waited > 2 * DAY;
                      return (
                        <TableRow key={submission.id}>
                          <TableCell className="pl-5">
                            <Link
                              href={`/admin/submissions/${submission.id}`}
                              className="font-medium hover:underline"
                            >
                              {submission.candidateName ?? submission.candidateEmail ?? "Unnamed"}
                            </Link>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {submission.group.name}
                          </TableCell>
                          <TableCell>
                            <span
                              className={
                                late ? "mono text-xs font-semibold text-critical" : "mono text-xs"
                              }
                            >
                              {timeAgo(submission.submittedAt ?? submission.updatedAt)}
                            </span>
                          </TableCell>
                          <TableCell className="pr-5 text-right">
                            <SubmissionStatusBadge status={submission.status} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <div className="p-5">
                  <EmptyState
                    icon={<CheckCircle2 />}
                    title="The queue is empty"
                    hint="Every submitted pack has been reviewed."
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <div className="space-y-6">
            {/* Turnaround */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Clock className="size-4" />
                  Review turnaround
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="tnum text-3xl font-semibold leading-none tracking-tight">
                    {medianHours === null ? "—" : `${medianHours.toFixed(1)}h`}
                  </p>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Median time from submitted to approved, across{" "}
                    {approvedWithTimes.length} approved pack
                    {approvedWithTimes.length === 1 ? "" : "s"}.
                  </p>
                </div>
                <div className="space-y-2 border-t pt-3">
                  <Row
                    label="First-pass approvals"
                    value={`${counts.APPROVED}`}
                    tone="positive"
                  />
                  <Row
                    label="Sent back for changes"
                    value={`${counts.REJECTED}`}
                    tone={counts.REJECTED > 0 ? "critical" : "muted"}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Field friction */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <TriangleAlert className="size-4" />
                  Questions that get rejected
                </CardTitle>
                <CardDescription>
                  A field rejected often is usually asked badly, not answered badly.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {topFriction.length ? (
                  <ul className="space-y-3">
                    {topFriction.map((entry) => (
                      <li key={entry.name}>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm">{entry.label}</span>
                          <span className="mono shrink-0 text-xs font-semibold text-critical">
                            {entry.count}
                          </span>
                        </div>
                        <Meter
                          className="mt-1.5 h-1"
                          tone="critical"
                          value={worstCount ? (entry.count / worstCount) * 100 : 0}
                        />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-2 text-sm text-muted-foreground">
                    No field has been rejected yet.
                  </p>
                )}
                {missingHints > 0 ? (
                  <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{missingHints}</span> field
                    {missingHints === 1 ? " has" : "s have"} no hint for the candidate.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Packs */}
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileStack className="size-4" />
                Document packs
              </CardTitle>
              <CardDescription>
                Templates filled together. A field named the same way in two documents is asked once.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin/groups">
                Manage
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {groups.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Pack</TableHead>
                    <TableHead>Documents</TableHead>
                    <TableHead>Fields</TableHead>
                    <TableHead>Submissions</TableHead>
                    <TableHead className="pr-5 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.map((group) => (
                    <TableRow key={group.id}>
                      <TableCell className="pl-5">
                        <Link
                          href={`/admin/groups/${group.id}`}
                          className="font-medium hover:underline"
                        >
                          {group.name}
                        </Link>
                        {group.description ? (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {group.description}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="mono text-xs">{group._count.templates}</TableCell>
                      <TableCell className="mono text-xs">{group._count.variables}</TableCell>
                      <TableCell className="mono text-xs">{group._count.submissions}</TableCell>
                      <TableCell className="pr-5 text-right">
                        <Badge
                          variant={
                            group.status === "PUBLISHED" ? ("positive" as never) : ("muted" as never)
                          }
                        >
                          {group.status === "PUBLISHED" ? "Live" : "Draft"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="p-5">
                <EmptyState
                  icon={<FileStack />}
                  title="No packs yet"
                  hint="Create a pack, then upload the Word and Excel templates that belong in it."
                  action={
                    <Button asChild>
                      <Link href="/admin/groups?new=1">
                        <Plus className="size-4" />
                        New pack
                      </Link>
                    </Button>
                  }
                />
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

function Row({
  label,
  value,
  tone
}: {
  label: string;
  value: string;
  tone: "positive" | "critical" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={
          tone === "positive"
            ? "mono text-sm font-semibold text-positive"
            : tone === "critical"
              ? "mono text-sm font-semibold text-critical"
              : "mono text-sm font-semibold"
        }
      >
        {value}
      </span>
    </div>
  );
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
