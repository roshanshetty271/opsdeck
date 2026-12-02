import nodemailer from "nodemailer";
import type { MailTransport, OutgoingMail } from "./index";

/** Real SMTP. With Mailpit, its API is the authoritative record of what was sent. */
export class SmtpTransport implements MailTransport {
  private mailer;
  constructor(
    smtp: { host: string; port: number },
    private mailpitApi?: string,
  ) {
    this.mailer = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: false });
  }

  async send(m: OutgoingMail) {
    await this.mailer.sendMail({
      messageId: m.messageId,
      from: m.from,
      to: m.to,
      replyTo: m.replyTo,
      subject: m.subject,
      text: m.text,
      inReplyTo: m.inReplyTo,
      references: m.inReplyTo ? [m.inReplyTo] : undefined,
    });
  }

  async findSent(messageId: string): Promise<boolean | null> {
    if (!this.mailpitApi) return null;
    const id = messageId.replace(/^<|>$/g, "");
    const res = await fetch(
      `${this.mailpitApi}/api/v1/search?query=${encodeURIComponent(`message-id:"${id}"`)}`,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { messages_count?: number; messages?: unknown[] };
    return (body.messages_count ?? body.messages?.length ?? 0) > 0;
  }
}
