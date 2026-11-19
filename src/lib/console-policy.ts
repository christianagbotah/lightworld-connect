import { InputError, normalizeEmail } from './auth-policy.ts';

export type OrganizationKind = 'partner' | 'enterprise';
export type PartnerRole = 'partner_admin' | 'partner_viewer';

export function validateOrganization(input: Record<string, unknown>) {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 3 || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InputError('Organization name must contain 3 to 120 printable characters.');
  }
  if (input.kind !== 'partner' && input.kind !== 'enterprise') {
    throw new InputError('Choose partner or enterprise organization.');
  }
  const kind = input.kind as OrganizationKind;
  const contactEmail = normalizeEmail(input.contactEmail);
  const addressText = typeof input.addressText === 'string' ? input.addressText.trim() : '';
  if (addressText.length > 500 || /[\u0000-\u001f\u007f]/.test(addressText)) {
    throw new InputError('Address is too long or contains unsupported characters.');
  }
  const supportPhone = typeof input.supportPhone === 'string' ? input.supportPhone.trim() : '';
  if (supportPhone.length > 35 || /[^+0-9\s().-]/.test(supportPhone)) throw new InputError('Invalid contact telephone.');
  let websiteUrl: string | null = null;
  if (input.websiteUrl !== undefined && input.websiteUrl !== '') {
    if (typeof input.websiteUrl !== 'string' || input.websiteUrl.length > 255) throw new InputError('Invalid website address.');
    let url: URL;
    try { url = new URL(input.websiteUrl); } catch { throw new InputError('Enter a valid HTTPS website URL.'); }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new InputError('Organization website must use HTTPS without embedded credentials.');
    }
    websiteUrl = url.toString();
  }
  return { name, kind, contactEmail, addressText, supportPhone, websiteUrl };
}

export function validateMember(input: Record<string, unknown>): { email: string; role: PartnerRole } {
  const email = normalizeEmail(input.email);
  if (input.role !== 'partner_admin' && input.role !== 'partner_viewer') {
    throw new InputError('Choose a supported partner role.');
  }
  return { email, role: input.role };
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}
