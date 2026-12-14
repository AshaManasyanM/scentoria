import nodemailer from "nodemailer";

/** Public contact address shown on the site. */
export const contactInbox = "support@scentoriaprive.com";

export async function sendFormMail(message: {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}) {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim() || user;
  const port = Number(process.env.SMTP_PORT?.trim() || 587);

  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.warn("[mail] SMTP configuration missing or invalid");
    return false;
  }

  try {
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    const result = await transport.sendMail({
      ...message,
      from,
      to: { address: message.to, name: "" },
      replyTo: message.replyTo ? { address: message.replyTo, name: "" } : undefined,
    });
    return result.accepted.length > 0 && result.rejected.length === 0;
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : "unknown";
    console.warn("[mail] SMTP send failed", { code });
    return false;
  }
}
