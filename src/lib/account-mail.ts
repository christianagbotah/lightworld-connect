import { createTransport } from 'nodemailer';

type EmailPurpose = 'verify_email' | 'reset_password';

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1';
}

export function emailDeliveryConfigured(): boolean {
  return process.env.SMTP_ENABLED === 'yes'
    && !!process.env.SMTP_HOST
    && !!process.env.SMTP_PORT
    && !!process.env.SMTP_FROM
    && !!process.env.APP_ORIGIN;
}

function linkOrigin(): string {
  const raw = process.env.APP_ORIGIN;
  if (!raw) throw new Error('Account email origin not configured.');
  const url = new URL(raw);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('APP_ORIGIN must be an origin without path, credentials, or query.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    throw new Error('Account email links require HTTPS, except for isolated loopback development.');
  }
  return url.origin;
}

export async function sendAccountEmail(to: string, purpose: EmailPurpose, token: string): Promise<void> {
  if (!emailDeliveryConfigured()) throw new Error('Account email delivery is not configured.');
  const host = process.env.SMTP_HOST!;
  const port = Number(process.env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP port is invalid.');
  }
  const insecureLab = process.env.SMTP_ALLOW_INSECURE_LOOPBACK === 'yes' && isLoopback(host)
    && isLoopback(new URL(linkOrigin()).hostname);
  const secure = port === 465;
  const transport = createTransport({
    host,
    port,
    secure,
    requireTLS: !secure && !insecureLab,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    ...(process.env.SMTP_USERNAME && process.env.SMTP_PASSWORD
      ? { auth: { user: process.env.SMTP_USERNAME, pass: process.env.SMTP_PASSWORD } }
      : {}),
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  });
  const action = purpose === 'verify_email' ? 'verify' : 'reset';
  const url = linkOrigin() + '/account#' + action + '=' + encodeURIComponent(token);
  const subject = purpose === 'verify_email'
    ? 'Verify your Lightworld Connect email'
    : 'Reset your Lightworld Connect password';
  const text = purpose === 'verify_email'
    ? 'Confirm ownership of your Lightworld Connect email address by opening the link below. The link expires in 30 minutes.\n\n'
    : 'A password reset was requested for your Lightworld Connect account. The link expires in 15 minutes. If you did not request this, ignore this email.\n\n';
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to,
      subject,
      text: text + url + '\n\nLightworld Connect · This link can be used only once.\n',
    });
  } finally {
    transport.close();
  }
}
