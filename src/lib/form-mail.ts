import "server-only";

/** Public contact address shown on the site. */
export const contactInbox = "support@scentoriaprive.com";

export async function sendFormMail(message: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}) {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const from = process.env.BREVO_FROM_EMAIL?.trim();

  if (!apiKey || !from) {
    console.warn("[mail] Brevo configuration missing");
    return false;
  }

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: from, name: "Scentoria Privé" },
        to: [{ email: message.to }],
        replyTo: message.replyTo ? { email: message.replyTo } : undefined,
        subject: message.subject,
        textContent: message.text,
        htmlContent: message.html,
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.warn("[mail] Brevo request rejected", { status: response.status });
      return false;
    }

    const result = (await response.json()) as { messageId?: string } | null;
    return typeof result?.messageId === "string" && result.messageId.length > 0;
  } catch (error) {
    console.warn("[mail] Brevo request failed", { name: error instanceof Error ? error.name : "unknown" });
    return false;
  }
}
