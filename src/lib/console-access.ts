import { getDatabase, withTransaction } from './database';
import { withTenantReader } from './tenant-reader';
import { currentCustomer } from './customer-auth';
import { InputError } from './auth-policy';
import { validateOrganization, validateMember, type PartnerRole } from './console-policy';

export type Membership = {
  organizationId: string;
  organizationName: string;
  role: PartnerRole;
};

export type ConsolePrincipal = {
  customerId: string;
  email: string;
  displayName: string;
  platformAdmin: boolean;
  memberships: Membership[];
  recentlyAuthenticated: boolean;
};

export type ConsoleOrganization = {
  id: string;
  name: string;
  kind: 'partner' | 'enterprise';
  status: 'pending' | 'active' | 'suspended';
  contactEmail: string | null;
  websiteUrl: string | null;
  supportPhone: string | null;
  addressText: string | null;
  role: 'platform_admin' | PartnerRole;
  createdAt: string;
};

type OrgRow = {
  id: string; name: string; kind: 'partner' | 'enterprise';
  status: 'pending' | 'active' | 'suspended';
  contact_email: string | null; website_url: string | null; support_phone: string | null;
  address_text: string | null; role: 'platform_admin' | PartnerRole; created_at: Date;
};

function renderOrganization(row: OrgRow): ConsoleOrganization {
  return {
    id: row.id, name: row.name, kind: row.kind, status: row.status,
    contactEmail: row.contact_email, websiteUrl: row.website_url,
    supportPhone: row.support_phone, addressText: row.address_text,
    role: row.role, createdAt: row.created_at.toISOString(),
  };
}

export async function requireConsolePrincipal({ mutation = false }: { mutation?: boolean } = {}): Promise<ConsolePrincipal> {
  const current = await currentCustomer();
  if (!current) throw new InputError('Sign in to access the operations console.', 401);
  if (!current.account.emailVerified) {
    throw new InputError('Confirm your email before accessing organization operations.', 403);
  }
  if (!current.account.mfaEnabled || !current.mfaVerifiedAt) {
    throw new InputError('An authenticator is required. Set up MFA in My Account, then sign in again.', 403);
  }
  const db = getDatabase();
  const [staff, memberships] = await Promise.all([
    db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL",
      [current.account.id],
    ),
    db.query<{ organization_id: string; name: string; role: PartnerRole }>(
      `SELECT m.organization_id,o.name,m.role
       FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
       WHERE m.customer_id=$1 AND m.status='active'
         AND o.kind IN ('partner','enterprise') AND o.status <> 'suspended'
       ORDER BY o.name LIMIT 100`,
      [current.account.id],
    ),
  ]);
  const platformAdmin = staff.rowCount !== null && staff.rowCount > 0;
  if (!platformAdmin && !memberships.rowCount) {
    throw new InputError('Your account does not have an operations role.', 403);
  }
  const recentlyAuthenticated = new Date(current.sessionCreatedAt).getTime() > Date.now() - 30 * 60 * 1000;
  if (mutation && !recentlyAuthenticated) {
    throw new InputError('Sign in again before changing organization access or details.', 403);
  }
  return {
    customerId: current.account.id,
    email: current.account.email,
    displayName: current.account.displayName,
    platformAdmin,
    memberships: memberships.rows.map((m) => ({
      organizationId: m.organization_id,
      organizationName: m.name,
      role: m.role,
    })),
    recentlyAuthenticated,
  };
}

export async function listConsoleOrganizations(principal: ConsolePrincipal): Promise<ConsoleOrganization[]> {
  const db = getDatabase();
  const result = principal.platformAdmin
    ? await db.query<OrgRow>(
      `SELECT o.id,o.name,o.kind,o.status,o.created_at,
        c.contact_email,c.website_url,c.support_phone,c.address_text,
        'platform_admin'::text AS role
       FROM organizations o LEFT JOIN organization_contacts c ON c.organization_id=o.id
       WHERE o.kind IN ('partner','enterprise')
       ORDER BY o.created_at DESC,o.id DESC LIMIT 100`,
    )
    : await (process.env.LWC_TENANT_READER_ROLE
      ? (async () => {
        const current = await currentCustomer();
        if (!current || current.account.id !== principal.customerId) {
          throw new InputError('Sign in again to access partner data.', 401);
        }
        return withTenantReader(principal.customerId, current.tokenHash, (reader) => reader.query<OrgRow>(
        `SELECT o.id,o.name,o.kind,o.status,o.created_at,
          c.contact_email,c.website_url,c.support_phone,c.address_text,m.role
         FROM organizations o
         JOIN organization_memberships m ON m.organization_id=o.id
         LEFT JOIN organization_contacts c ON c.organization_id=o.id
         WHERE m.customer_id=$1 AND m.status='active'
           AND o.kind IN ('partner','enterprise') AND o.status <> 'suspended'
         ORDER BY o.created_at DESC,o.id DESC LIMIT 100`,
        [principal.customerId],
      ));
      })()
      : db.query<OrgRow>(
        `SELECT o.id,o.name,o.kind,o.status,o.created_at,
          c.contact_email,c.website_url,c.support_phone,c.address_text,m.role
         FROM organizations o
         JOIN organization_memberships m ON m.organization_id=o.id
         LEFT JOIN organization_contacts c ON c.organization_id=o.id
         WHERE m.customer_id=$1 AND m.status='active'
           AND o.kind IN ('partner','enterprise') AND o.status <> 'suspended'
         ORDER BY o.created_at DESC,o.id DESC LIMIT 100`,
        [principal.customerId],
      ));
  return result.rows.map(renderOrganization);
}

export async function createConsoleOrganization(principal: ConsolePrincipal, payload: Record<string, unknown>): Promise<ConsoleOrganization> {
  if (!principal.platformAdmin) throw new InputError('Only platform administrators can register organizations.', 403);
  const input = validateOrganization(payload);
  return await withTransaction(async (db) => {
    const stillAdmin = await db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL FOR SHARE",
      [principal.customerId],
    );
    if (!stillAdmin.rowCount) throw new InputError('Your platform role is no longer active.', 403);
    const inserted = await db.query<{
      id: string; name: string; kind: 'partner' | 'enterprise';
      status: 'pending' | 'active' | 'suspended'; created_at: Date;
    }>(
      "INSERT INTO organizations(name,kind,status) VALUES ($1,$2,'pending') RETURNING id,name,kind,status,created_at",
      [input.name, input.kind],
    );
    const organization = inserted.rows[0];
    await db.query(
      'INSERT INTO organization_contacts(organization_id,contact_email,website_url,support_phone,address_text) VALUES ($1,$2,$3,$4,$5)',
      [organization.id, input.contactEmail, input.websiteUrl, input.supportPhone || null, input.addressText || null],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.organization.create','organization',$2,$3::jsonb)",
      [principal.customerId, organization.id, JSON.stringify({ kind: input.kind, status: 'pending' })],
    );
    return renderOrganization({
      ...organization, contact_email: input.contactEmail, website_url: input.websiteUrl,
      support_phone: input.supportPhone || null, address_text: input.addressText || null,
      role: 'platform_admin',
    });
  });
}

export function getRoleAtOrganization(principal: ConsolePrincipal, organizationId: string): 'platform_admin' | PartnerRole | null {
  if (principal.platformAdmin) return 'platform_admin';
  return principal.memberships.find((membership) => membership.organizationId === organizationId)?.role ?? null;
}

export type ConsoleMember = {
  customerId: string; email: string; displayName: string; role: PartnerRole; status: 'active' | 'suspended';
};

export async function listConsoleMembers(principal: ConsolePrincipal, organizationId: string): Promise<ConsoleMember[]> {
  const role = getRoleAtOrganization(principal, organizationId);
  if (role !== 'platform_admin' && role !== 'partner_admin') throw new InputError('You cannot view this organization’s members.', 403);
  const result = await getDatabase().query<{
    customer_id: string; email: string; display_name: string;
    role: PartnerRole; status: 'active' | 'suspended';
  }>(
    `SELECT m.customer_id,c.email,c.display_name,m.role,m.status
     FROM organization_memberships m JOIN customers c ON c.id=m.customer_id
     JOIN organizations o ON o.id=m.organization_id AND o.kind IN ('partner','enterprise')
     WHERE m.organization_id=$1 ORDER BY m.granted_at DESC LIMIT 100`,
    [organizationId],
  );
  return result.rows.map((row) => ({
    customerId: row.customer_id, email: row.email, displayName: row.display_name,
    role: row.role, status: row.status,
  }));
}

// Refresh the actor's role under database row locks. A membership revoked
// during an in-flight request must not authorize a subsequent write.
export async function assertCurrentMemberManager(
  db: import('pg').PoolClient, principal: ConsolePrincipal, organizationId: string,
): Promise<'platform_admin' | 'partner_admin'> {
  if (principal.platformAdmin) {
    const staff = await db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL FOR SHARE",
      [principal.customerId],
    );
    if (!staff.rowCount) throw new InputError('Your platform role is no longer active.', 403);
    return 'platform_admin';
  }
  const actor = await db.query<{ role: PartnerRole; status: string }>(
    'SELECT role,status FROM organization_memberships WHERE organization_id=$1 AND customer_id=$2 FOR SHARE',
    [organizationId,principal.customerId],
  );
  if (actor.rows[0]?.status !== 'active' || actor.rows[0]?.role !== 'partner_admin') {
    throw new InputError('You no longer have permission to manage this team.', 403);
  }
  return 'partner_admin';
}

export async function assignConsoleMember(
  principal: ConsolePrincipal, organizationId: string, payload: Record<string, unknown>,
): Promise<ConsoleMember> {
  const actorRole = getRoleAtOrganization(principal, organizationId);
  if (actorRole !== 'platform_admin' && actorRole !== 'partner_admin') {
    throw new InputError('You cannot manage members of this organization.', 403);
  }
  const input = validateMember(payload);
  if (actorRole === 'partner_admin' && input.role !== 'partner_viewer') {
    throw new InputError('Partner administrators may only assign viewer access.', 403);
  }
  return await withTransaction(async (db) => {
    const organization = await db.query(
      "SELECT id,status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
      [organizationId],
    );
    if (!organization.rows[0]) throw new InputError('Organization not found.', 404);
    if (organization.rows[0].status === 'suspended') throw new InputError('This organization is suspended.', 403);
    const confirmedRole = await assertCurrentMemberManager(db, principal, organizationId);
    if (confirmedRole === 'partner_admin' && input.role !== 'partner_viewer') {
      throw new InputError('Partner administrators may only assign viewer access.', 403);
    }
    const person = await db.query<{ id: string; email: string; display_name: string }>(
      'SELECT id,email,display_name FROM customers WHERE lower(email)=$1 AND email_verified_at IS NOT NULL',
      [input.email],
    );
    if (!person.rows[0]) throw new InputError('Assign an existing customer with a verified email address.', 422);
    const account = person.rows[0];
    const existing = await db.query<{ role: PartnerRole }>(
      'SELECT role FROM organization_memberships WHERE organization_id=$1 AND customer_id=$2 FOR UPDATE',
      [organizationId, account.id],
    );
    if (confirmedRole !== 'platform_admin' && existing.rows[0]?.role === 'partner_admin') {
      throw new InputError('Only a platform administrator may change an administrator’s membership.', 403);
    }
    await db.query(
      `INSERT INTO organization_memberships(organization_id,customer_id,role,granted_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (organization_id,customer_id)
       DO UPDATE SET role=EXCLUDED.role,status='active',granted_at=now(),granted_by=EXCLUDED.granted_by`,
      [organizationId,account.id,input.role,principal.customerId],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.member.assign','customer',$3,$4::jsonb)",
      [principal.customerId,organizationId,account.id,JSON.stringify({ role: input.role })],
    );
    return { customerId: account.id, email: account.email, displayName: account.display_name, role: input.role, status: 'active' };
  });
}


export async function revokeConsoleMember(
  principal: ConsolePrincipal, organizationId: string, targetCustomerId: string,
): Promise<{ customerId: string; role: PartnerRole; status: 'suspended'; alreadyRevoked: boolean }> {
  if (!getRoleAtOrganization(principal,organizationId)
    || getRoleAtOrganization(principal,organizationId) === 'partner_viewer') {
    throw new InputError('You cannot revoke members of this organization.', 403);
  }
  return await withTransaction(async (db) => {
    const org = await db.query(
      "SELECT id,status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
      [organizationId],
    );
    if (!org.rowCount) throw new InputError('Organization not found.', 404);
    if (org.rows[0].status === 'suspended') throw new InputError('This organization is suspended.', 403);
    const actorRole = await assertCurrentMemberManager(db,principal,organizationId);
    const target = await db.query<{ role: PartnerRole; status: 'active' | 'suspended' }>(
      'SELECT role,status FROM organization_memberships WHERE organization_id=$1 AND customer_id=$2 FOR UPDATE',
      [organizationId,targetCustomerId],
    );
    if (!target.rowCount) throw new InputError('Member not found in this organization.', 404);
    const member = target.rows[0];
    if (actorRole === 'partner_admin' && member.role !== 'partner_viewer') {
      throw new InputError('Partner administrators can only revoke viewer access.', 403);
    }
    if (principal.customerId === targetCustomerId && actorRole === 'partner_admin') {
      throw new InputError('Use a platform administrator to change your own administrator access.', 403);
    }
    const alreadyRevoked = member.status === 'suspended';
    if (!alreadyRevoked) {
      await db.query(
        "UPDATE organization_memberships SET status='suspended' WHERE organization_id=$1 AND customer_id=$2",
        [organizationId,targetCustomerId],
      );
      await db.query(
        "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.member.revoke','customer',$3,$4::jsonb)",
        [principal.customerId,organizationId,targetCustomerId,JSON.stringify({ previousRole: member.role })],
      );
    }
    return { customerId: targetCustomerId, role: member.role, status: 'suspended', alreadyRevoked };
  });
}
