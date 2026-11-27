import { InputError } from './auth-policy.ts';

export const SESSION_COOKIE = 'lwc_session';
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

export function enforceSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  const appOrigin = process.env.APP_ORIGIN || new URL(request.url).origin;
  if (process.env.NODE_ENV === 'production' && !process.env.APP_ORIGIN) {
    throw new InputError('Application origin is not configured.', 503);
  }
  if (!origin || origin !== appOrigin) {
    throw new InputError('Cross-origin request rejected.', 403);
  }
}

export async function readLimitedJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new InputError('Expected application/json.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('Request body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) throw new InputError('Request body is too large.', 413);
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not an object');
    return json as Record<string, unknown>;
  } catch {
    throw new InputError('Invalid JSON object.');
  }
}
