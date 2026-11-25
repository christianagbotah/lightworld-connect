// Server-only SMTP readiness policy. Static configuration is necessary but
// never sufficient for proof of live delivery or verified sender ownership.
export type MailConnectionPolicy = {
  host: string;
  port: number;
  secure: boolean;
  insecureLab: boolean;
  origin: string;
};

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function mailConnectionPolicy(env: Record<string, string | undefined>): MailConnectionPolicy | null {
  if (env.SMTP_ENABLED !== 'yes') return null;
  const host = env.SMTP_HOST || '';
  if (!/^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[::1\])$/.test(host) ||
      host.length > 253) return null;
  const portText = env.SMTP_PORT || '';
  if (!/^\d{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const from = env.SMTP_FROM || '';
  const address = '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}';
  const sender = new RegExp('^(?:' + address + '|[^<>\\r\\n]{1,100}<' + address + '>)$');
  if (from.length > 254 || !sender.test(from)) return null;

  let origin: URL;
  try { origin = new URL(env.APP_ORIGIN || ''); } catch { return null; }
  if (!['https:', 'http:'].includes(origin.protocol) ||
      origin.username || origin.password || origin.pathname !== '/' ||
      origin.search || origin.hash) return null;
  if (origin.protocol === 'http:' && !isLoopback(origin.hostname)) return null;

  const insecureLab = env.SMTP_ALLOW_INSECURE_LOOPBACK === 'yes' &&
    isLoopback(host) && isLoopback(origin.hostname);
  const hasUser = Boolean(env.SMTP_USERNAME);
  const hasPass = Boolean(env.SMTP_PASSWORD);
  if (hasUser !== hasPass || (!hasUser && !insecureLab)) return null;
  return { host, port, secure: port === 465, insecureLab, origin: origin.origin };
}
