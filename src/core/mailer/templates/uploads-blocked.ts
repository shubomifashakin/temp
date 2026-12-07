const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatUtc = (date: Date) =>
  `${new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} UTC`;

const SERIF = "'Playfair','Playfair Display',Georgia,'Times New Roman',serif";
const MONO =
  "'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

export function uploadsBlockedEmail({
  name,
  blockedUntil,
  supportMail,
}: {
  name: string;
  blockedUntil: Date;
  supportMail: string;
}) {
  const until = escapeHtml(formatUtc(blockedUntil));
  const support = escapeHtml(supportMail);

  return {
    subject: 'Your uploads have been paused',
    html: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
    <title>Your uploads have been paused</title>
    <link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500&family=Playfair:wght@700&display=swap" rel="stylesheet" />
  </head>
  <body style="margin:0;padding:0;background:#0a0a0a;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      Uploads on your account are paused until ${until}.
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0a0a0a" style="background:#0a0a0a;">
      <tr>
        <td align="center" style="padding:40px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
            <tr>
              <td style="padding:0 4px 24px;font-family:${SERIF};font-size:26px;font-weight:700;color:#fafafa;">
                Temp
              </td>
            </tr>
            <tr>
              <td bgcolor="#171717" style="background:#171717;border:1px solid #262626;border-radius:10px;padding:36px 32px;">
                <h1 style="margin:0 0 20px;font-family:${SERIF};font-size:28px;line-height:1.2;font-weight:700;color:#fafafa;">
                  Your uploads have been paused
                </h1>
                <p style="margin:0 0 16px;font-family:${MONO};font-size:14px;line-height:1.7;color:#a1a1a1;">
                  Hello ${escapeHtml(name)},
                </p>
                <p style="margin:0 0 16px;font-family:${MONO};font-size:14px;line-height:1.7;color:#a1a1a1;">
                  Several files you uploaded recently were removed because they were flagged as malware
                  or weren&#39;t a supported file type. To keep Temp safe for everyone, we&#39;ve
                  temporarily paused uploads on your account.
                </p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
                  <tr>
                    <td bgcolor="#0a0a0a" style="background:#0a0a0a;border:1px solid #262626;border-left:3px solid #f97316;border-radius:4px;padding:16px 20px;">
                      <p style="margin:0 0 4px;font-family:${MONO};font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#737373;">
                        Uploads resume
                      </p>
                      <p style="margin:0;font-family:${MONO};font-size:15px;font-weight:500;color:#fafafa;">
                        ${until}
                      </p>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 16px;font-family:${MONO};font-size:14px;line-height:1.7;color:#a1a1a1;">
                  Your existing files and links are not affected, and uploads will resume automatically
                  at that time.
                </p>
                <p style="margin:0;font-family:${MONO};font-size:14px;line-height:1.7;color:#a1a1a1;">
                  If you think this is a mistake, reply to this email or contact
                  <a href="mailto:${support}" style="color:#f97316;text-decoration:none;">${support}</a>
                  and we&#39;ll take a look.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 4px 0;font-family:${MONO};font-size:12px;line-height:1.6;color:#737373;">
                Temp &middot; secure, ephemeral file sharing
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
