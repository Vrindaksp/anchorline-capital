import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export interface InboundEmail {
  uid: number;
  subject: string;
  body: string;
  from: string;
  date: string;
}

export function hasEmail() {
  return !!(process.env.AGENT_EMAIL && process.env.AGENT_EMAIL_APP_PASSWORD);
}

function evaluator() {
  return process.env.EVALUATOR_EMAIL || "squad_1@pg27.mesaschool.co";
}

/** Fetch unread emails from the evaluator and mark them as read. */
export async function fetchInstructionEmails(): Promise<InboundEmail[]> {
  const imap = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: process.env.AGENT_EMAIL!, pass: process.env.AGENT_EMAIL_APP_PASSWORD! },
    logger: false,
  });
  const out: InboundEmail[] = [];
  await imap.connect();
  const lock = await imap.getMailboxLock("INBOX");
  try {
    const uids = await imap.search({ seen: false, from: evaluator() }, { uid: true });
    if (uids && uids.length) {
      for await (const msg of imap.fetch(uids, { source: true, envelope: true }, { uid: true })) {
        if (!msg.source) continue;
        const parsed = await simpleParser(msg.source);
        out.push({
          uid: msg.uid,
          subject: parsed.subject || "(no subject)",
          body: (parsed.text || (typeof parsed.html === "string" ? parsed.html.replace(/<[^>]+>/g, " ") : "")).trim(),
          from: parsed.from?.text || evaluator(),
          date: (parsed.date || new Date()).toISOString(),
        });
      }
      await imap.messageFlagsAdd(uids, ["\\Seen"], { uid: true });
    }
  } finally {
    lock.release();
    await imap.logout().catch(() => {});
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export async function sendReport(subject: string, html: string, text: string) {
  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.AGENT_EMAIL!, pass: process.env.AGENT_EMAIL_APP_PASSWORD! },
  });
  await transport.sendMail({
    from: `Anchorline Pilot Agent <${process.env.AGENT_EMAIL}>`,
    to: evaluator(),
    subject,
    html,
    text,
  });
}
