import { createTransport } from 'nodemailer';
import { mailConnectionPolicy } from './mail-configuration';

type EmailPurpose = 'verify_email' | 'reset_password';

export function emailDeliveryConfigured(): boolean {
  return mailConnectionPolicy(process.env) !== null;
}

export async function sendAccountEmail(to: string, purpose: EmailPurpose, token: string): Promise<void> {
  const config = mailConnectionPolicy(process.env);
  if (!config) throw new Error('Account email delivery is not securely configured.');
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && !config.insecureLab,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    ...(process.env.SMTP_USERNAME && process.env.SMTP_PASSWORD
      ? { auth: { user: process.env.SMTP_USERNAME, pass: process.env.SMTP_PASSWORD } }
      : {}),
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  });
  const action = purpose === 'verify_email' ? 'verify' : 'reset';
  // Fragments are not sent in HTTP requests, keeping the one-time token out
  // of server access logs. It is processed by the account recovery UI.
  const url = config.origin + '/account#' + action + '=' + encodeURIComponent(token);
  const subject = purpose === 'verify_email'
    ? 'Verify your Lightworld Connect email'
    : 'Reset your Lightworld Connect password';
  const body = purpose === 'verify_email'
    ? 'Confirm ownership of your Lightworld Connect email address by opening the link below. The link expires in 30 minutes.\n\n'
    : 'A password reset was requested for your Lightworld Connect account. The link expires in 15 minutes. If you did not request this, ignore this email.\n\n';
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to,
      subject,
      text: body + url + '\n\nLightworld Connect · This link can be used only once.\n',
    });
  } finally {
    transport.close();
  }
}
