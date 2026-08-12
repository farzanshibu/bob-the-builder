import Link from "next/link";
import { Users } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import { SubmissionStatusBadge } from "@/components/status";
import CopyLink from "@/components/CopyLink";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table";
import { EmptyState, Meter } from "@/components/ui/misc";
import { appBase, fillPath } from "@/lib/urls";
import { initials, timeAgo } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function CandidatesPage() {
  const submissions = await prisma.submission.findMany({
    orderBy: { updatedAt: "desc" },
    include: {
      group: { select: { id: true, name: true, _count: { select: { variables: true } } } },
      values: { select: { value: true, status: true } }
    }
  });

  return (
    <AppShell
      crumbs={[{ label: "Candidates" }]}
      title="Candidates"
      description="Everyone who has been sent a pack, and how far they have got."
    >
      <Card>
        <CardContent className="p-0">
          {submissions.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Candidate</TableHead>
                  <TableHead>Pack</TableHead>
                  <TableHead className="w-40">Progress</TableHead>
                  <TableHead>Rejected</TableHead>
                  <TableHead>Last activity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-5 text-right">Link</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {submissions.map((submission) => {
                  const total = submission.group._count.variables || 1;
                  const filled = submission.values.filter((value) => value.value.trim()).length;
                  const rejected = submission.values.filter(
                    (value) => value.status === "REJECTED"
                  ).length;
                  const percent = Math.min(100, Math.round((filled / total) * 100));
                  const name =
                    submission.candidateName ?? submission.candidateEmail ?? "Unnamed candidate";

                  return (
                    <TableRow key={submission.id}>
                      <TableCell className="pl-5">
                        <Link
                          href={`/admin/submissions/${submission.id}`}
                          className="flex items-center gap-2.5 hover:underline"
                        >
                          <Avatar className="size-7">
                            <AvatarFallback className="bg-muted text-2xs font-semibold">
                              {initials(name)}
                            </AvatarFallback>
                          </Avatar>
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{name}</span>
                            {submission.candidateEmail && submission.candidateName ? (
                              <span className="block truncate text-2xs text-muted-foreground">
                                {submission.candidateEmail}
                              </span>
                            ) : null}
                          </span>
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/admin/groups/${submission.group.id}`}
                          className="text-muted-foreground hover:underline"
                        >
                          {submission.group.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Meter
                            value={percent}
                            className="w-20"
                            tone={percent === 100 ? "positive" : "default"}
                          />
                          <span className="mono text-2xs text-muted-foreground">{percent}%</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {rejected ? (
                          <span className="mono text-xs font-semibold text-critical">
                            {rejected}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {timeAgo(submission.updatedAt)}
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
                icon={<Users />}
                title="No candidates yet"
                hint="Open a pack and send a fill link to invite the first one."
              />
            </div>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
