/**
 * Email, when the server has an account to send from (SMTP_URL and MAIL_FROM).
 * Without one nothing pretends to be sent: administrators copy links instead.
 */
import { createTransport, type Transporter } from "nodemailer";
import { log } from "./log";

/** Links in emails need the site's real address, so production also needs REALPASS_PUBLIC_URL. */
export const mailReady = () => Boolean(process.env.SMTP_URL?.trim() && process.env.MAIL_FROM?.trim() && (process.env.NODE_ENV !== "production" || process.env.REALPASS_PUBLIC_URL?.trim()));

export const publicUrl = () => (process.env.REALPASS_PUBLIC_URL?.trim() || "http://localhost:3000").replace(/\/$/, "");

const g = globalThis as unknown as { __realpassMail?: { url: string; t: Transporter } };

function transport(): Transporter {
  const url = process.env.SMTP_URL!.trim();
  if (g.__realpassMail?.url !== url) {
    // Refuse to send over an unencrypted connection, except to a mail catcher on this computer.
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
    g.__realpassMail = { url, t: createTransport({ url, requireTLS: !local, connectionTimeout: 8000, socketTimeout: 10_000, disableFileAccess: true, disableUrlAccess: true } as Parameters<typeof createTransport>[0]) };
  }
  return g.__realpassMail!.t;
}

export interface Mail {
  to: string;
  subject: string;
  /** Short paragraphs of plain text. */
  lines: string[];
  link?: { label: string; url: string };
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Says whether the mail server accepted it. Never throws: a mail problem must not undo what the person did. */
export async function sendMail(m: Mail): Promise<boolean> {
  if (!mailReady()) return false;
  const footer = "HallTempo sends this only about your own account. Nobody from HallTempo will ask for your password.";
  try {
    await transport().sendMail({
      from: process.env.MAIL_FROM,
      to: { name: "", address: m.to },
      subject: m.subject.replace(/[\r\n]+/g, " "),
      text: [...m.lines, ...(m.link ? [`${m.link.label}:\n${m.link.url}`] : []), footer].join("\n\n"),
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:520px">${m.lines.map((l) => `<p>${escape(l)}</p>`).join("")}${
        m.link ? `<p><a href="${escape(m.link.url)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">${escape(m.link.label)}</a></p><p style="font-size:13px;color:#6b7280;word-break:break-all">${escape(m.link.url)}</p>` : ""
      }<p style="font-size:13px;color:#6b7280">${escape(footer)}</p></div>`,
    });
    return true;
  } catch (e) {
    log.error("an email could not be sent", new Error((e as { code?: string }).code ?? "unknown reason")); // the original message can contain the address
    return false;
  }
}
