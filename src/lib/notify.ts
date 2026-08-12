import { prisma } from "./db";

/**
 * Messages are written to the database and picked up by whatever transport you
 * plug in. Nothing is sent from here, so a missing SMTP config can never block a
 * review decision. Point `deliver()` at your mailer to turn these into email.
 */
export async function queueNotification(input: {
  submissionId: string;
  recipient: string;
  subject: string;
  body: string;
  channel?: "email" | "in_app";
}) {
  return prisma.notification.create({
    data: {
      submissionId: input.submissionId,
      recipient: input.recipient,
      subject: input.subject,
      body: input.body,
      channel: input.channel ?? (input.recipient ? "email" : "in_app")
    }
  });
}

export async function notifyChangesRequested(
  submissionId: string,
  recipient: string | null,
  fields: { label: string; comment: string }[]
) {
  const lines = fields.map((field) => `• ${field.label}: ${field.comment}`).join("\n");
  return queueNotification({
    submissionId,
    recipient: recipient ?? "",
    subject: "A few details need correcting",
    body: `Your reviewer asked for changes to ${fields.length} field${fields.length === 1 ? "" : "s"}:\n\n${lines}\n\nOpen your documents link to update and resubmit.`
  });
}

export async function notifyApproved(submissionId: string, recipient: string | null) {
  return queueNotification({
    submissionId,
    recipient: recipient ?? "",
    subject: "Your documents are approved",
    body: "Every field has been verified. Your completed documents are ready to download."
  });
}

/**
 * Replace the body of this function with your mail transport. It marks whatever
 * it accepts as sent, so retries are just a matter of calling it again.
 */
export async function deliverQueued(limit = 50) {
  const queued = await prisma.notification.findMany({
    where: { sentAt: null, channel: "email", recipient: { not: "" } },
    orderBy: { createdAt: "asc" },
    take: limit
  });

  for (const message of queued) {
    console.log(`[notify] ${message.recipient} — ${message.subject}`);
    await prisma.notification.update({
      where: { id: message.id },
      data: { sentAt: new Date() }
    });
  }
  return queued.length;
}
