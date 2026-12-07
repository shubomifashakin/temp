const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function uploadsBlockedEmail({
  name,
  blockedUntil,
  supportMail,
}: {
  name: string;
  blockedUntil: Date;
  supportMail: string;
}) {
  const until = blockedUntil.toUTCString();
  const support = escapeHtml(supportMail);

  return {
    subject: 'Your uploads have been paused',
    html: `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:32px;">
            <tr>
              <td>
                <h1 style="margin:0 0 16px;font-size:20px;font-weight:600;">Your uploads have been paused</h1>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">Hello ${escapeHtml(name)},</p>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
                  Several files you uploaded recently were removed because they were flagged as malware
                  or weren't a supported file type. To protect other users, we've paused uploads on your
                  account until <strong>${escapeHtml(until)}</strong>.
                </p>
                <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
                  Your existing files and links are not affected. Uploads will resume automatically after that time.
                </p>
                <p style="margin:0;font-size:15px;line-height:1.6;">
                  If you think this is a mistake, reply to this email or contact
                  <a href="mailto:${support}" style="color:#18181b;">${support}</a> and we'll take a look.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
