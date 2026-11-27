export class InputError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') throw new InputError('Enter a valid email address.');
  const email = value.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)) {
    throw new InputError('Enter a valid email address.');
  }
  return email;
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
    throw new InputError('Password must contain between 12 and 128 characters.');
  }
  return value;
}

export function validateDisplayName(value: unknown): string {
  if (typeof value !== 'string') throw new InputError('Enter your full name.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InputError('Name must contain 2 to 80 printable characters.');
  }
  return name;
}

export function emailRateBucket(email: string): string {
  // Non-sensitive stable input: SHA-256 is applied by the server service.
  return 'customer-login:' + email;
}
