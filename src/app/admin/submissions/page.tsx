import Link from "next/link";
import { Inbox } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import CopyLink from "@/components/CopyLink";
import { SubmissionStatusBadge } from "@/components/status";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table";
import { EmptyState } from "@/components/ui/misc";
import { appBase, fillPath } from "@/lib/urls";
import { cn, timeAgo } from "@/lib/utils";
import type { SubmissionStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

const FILTERS: { key: string; label: string; statuses: SubmissionStatus[]; blurb: string }[] = [
  {
    key: "review",
    label: "Waiting for you",
    statuses: ["SUBMITTED", "RESUBMITTED"],
    blurb: "Submitted and unreviewed. Oldest first."
  },
  {
    key: "returned",
    label: "Back with candidate",
    statuses: ["REJECTED"],
    blurb: "Changes requested. Waiting on their correction."
  },
  {
    key: "open",
    label: "Being filled",
    statuses: ["DRAFT"],
    blurb: "Started but not yet submitted."
  },
  {
    key: "done",
    label: "Approved",
    statuses: ["APPROVED"],
    blurb: "Documents generated and ready to download."
  },
  { key: "all", label: "Everything", statuses: [], blurb: "Every submission in the system." }
];

export default async function SubmissionsPage(
  props: {
    searchParams: Promise<{ filter?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const active = FILTERS.find((entry) => entry.key === searchParams.filter) ?? FILTERS[0];

  const submissions = await prisma.submission.findMany({
    where: active.statuses.length ? { status: { in: active.statuses } } : undefined,
    // The queue is worked oldest first; everything else reads newest first.
    orderBy:
      active.key === "review"
        ? [{ submittedAt: "asc" }, { updatedAt: "asc" }]
        : [{ updatedAt: "desc" }],
    take: 100,
    include: {
      group: { select: { id: true, name: true } },
      values: { select: { status: true } }
    }
  });

  const counts = await prisma.submission.groupBy({ by: ["status"], _count: { _all: true } });
  const countFor = (statuses: SubmissionStatus[]) =>
    statuses.length
      ? counts
          .filter((entry) => statuses.includes(entry.status as SubmissionStatus))
          .reduce((total, entry) => total + entry._count._all, 0)
      : counts.reduce((total, entry) => total + entry._count._all, 0);

  return (
    <AppShell
      crumbs={[{ label: "Review queue" }]}
      title="Review queue"
      description={active.blurb}
    >
      <nav className="mb-4 flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
        {FILTERS.map((filter) => {
          const count = countFor(filter.statuses);
          const current = filter.key === active.key;
          return (
            <Link
              key={filter.key}
              href={`/admin/submissions?filter=${filter.key}`}
              aria-current={current ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
                current
                  ? "bg-background font-medium shadow-xs ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {filter.label}
              <span
                className={cn(
                  "mono text-2xs",
                  filter.key === "review" && count > 0
                    ? "font-semibold text-critical"
                    : "text-muted-foreground"
                )}
              >
                {count}
              </span>
            </Link>
          );
        })}
      </nav>

      <Card>
        <CardContent className="p-0">
          {submissions.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Candidate</TableHead>
                  <TableHead>Pack</TableHead>
                  <TableHead>Review progress</TableHead>
                  <TableHead>{active.key === "review" ? "Waiting" : "Updated"}</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-5 text-right">Fill link</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {submissions.map((submission) => {
                  const verified = submission.values.filter((v) => v.status === "VERIFIED").length;
                  const rejected = submission.values.filter((v) => v.status === "REJECTED").length;
                  const since = submission.submittedAt ?? submission.updatedAt;
                  const late = active.key === "review" && Date.now() - since.getTime() > 2 * DAY;

                  return (
                    <TableRow key={submission.id}>
                      <TableCell className="pl-5">
                        <Link
                          className="font-medium hover:underline"
                          href={`/admin/submissions/${submission.id}`}
                        >
                          {submission.candidateName ||
                            submission.candidateEmail ||
                            "Unnamed candidate"}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Link
                          className="text-muted-foreground hover:underline"
                          href={`/admin/groups/${submission.group.id}`}
                        >
                          {submission.group.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <span className="mono text-xs">
                          {verified ? (
                            <span className="font-semibold text-positive">{verified} verified</span>
                          ) : (
                            <span className="text-muted-foreground">none verified</span>
                          )}
                          {rejected ? (
                            <>
                              <span className="text-muted-foreground"> · </span>
                              <span className="font-semibold text-critical">
                                {rejected} rejected
                              </span>
                            </>
                          ) : null}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "mono text-xs",
                            late ? "font-semibold text-critical" : "text-muted-foreground"
                          )}
                        >
                          {timeAgo(since)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <SubmissionStatusBadge status={submission.status} />
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <CopyLink
                          compact
                          base={appBase()}
                          path={fillPath(submission.accessToken)}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="p-5">
              <EmptyState
                icon={<Inbox />}
                title="Nothing here"
                hint="Submissions land in this queue as soon as a candidate sends their documents."
              />
            </div>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
