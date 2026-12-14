const brand = "Scentoria Privé";
const green = "#083534";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function contactEmail(input: {
  fullName: string;
  email: string;
  subject: string;
  phone: string;
  details: string;
}) {
  const subject = input.subject.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  const message = input.details.replace(/\r\n?/g, "\n");
  const fields = [
    { label: "Name", value: input.fullName },
    { label: "Email", value: input.email },
    { label: "Subject", value: subject },
    ...(input.phone ? [{ label: "Phone", value: input.phone }] : []),
  ];
  const fieldsHtml = fields.map(({ label, value }) => `
    <tr><td style="padding:0 0 12px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#262e2d;word-wrap:break-word;overflow-wrap:anywhere;">
      <strong style="color:${green};">${label}</strong><br>
      ${escapeHtml(value)}
    </td></tr>
  `).join("");

  return {
    subject: `[${brand}] Contact · ${subject}`,
    text: [
      brand,
      "New contact message",
      "",
      ...fields.map(({ label, value }) => `${label}: ${value}`),
      "",
      "Message",
      message,
    ].join("\n"),
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff">
    <tr><td align="center" style="padding:24px 16px;">
      <!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;table-layout:fixed;">
        <tr><td style="padding:0 0 18px;border-bottom:1px solid #c5a059;font-family:Arial,sans-serif;color:${green};">
          <p style="margin:0 0 7px;font-size:15px;line-height:21px;font-weight:bold;">${brand}</p>
          <h1 style="margin:0;font-size:26px;line-height:34px;font-weight:bold;">New contact message</h1>
        </td></tr>
        <tr><td style="padding:20px 0 8px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed;">
            ${fieldsHtml}
          </table>
        </td></tr>
        <tr><td style="padding:16px 0 0;border-top:1px solid #e8e2d8;font-family:Arial,sans-serif;color:#262e2d;word-wrap:break-word;overflow-wrap:anywhere;">
          <h2 style="margin:0 0 8px;font-size:18px;line-height:24px;color:${green};">Message</h2>
          <p style="margin:0;font-size:15px;line-height:24px;">${escapeHtml(message).replaceAll("\n", "<br>")}</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}
