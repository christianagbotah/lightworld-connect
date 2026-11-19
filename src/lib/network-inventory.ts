import { getDatabase, withTransaction } from './database';
import { currentCustomer } from './customer-auth';
import {
  assertCurrentMemberManager, getRoleAtOrganization, type ConsolePrincipal,
} from './console-access';
import { withTenantReader } from './tenant-reader';
import { InputError } from './auth-policy';
import { validatePilotSite, validateProposedGateway } from './network-policy';

export type PilotGateway = {
  id: string; siteId: string; nasId: string; gatewayType: 'mikrotik';
  publicLabel: string | null; status: 'proposed'; createdAt: string;
};
export type PilotSite = {
  id: string; organizationId: string; name: string; addressText: string;
  region: string; countryCode: string; latitude: number | null;
  longitude: number | null; approvalStatus: 'pending' | 'approved' | 'suspended';
  createdAt: string; gateways: PilotGateway[];
};

type SiteRow = {
  id: string; partner_organization_id: string; name: string; address_text: string;
  region: string; country_code: string; geolat: string | null; geolong: string | null;
  approval_status: 'pending' | 'approved' | 'suspended'; created_at: Date;
};
type GatewayRow = {
  id: string; site_id: string; radius_nas_id: string; gateway_type: 'mikrotik';
  public_label: string | null; status: 'proposed'; created_at: Date;
};
const SITE_FIELDS = 'id,partner_organization_id,name,address_text,region,country_code,geolat,geolong,approval_status,created_at';
const GATEWAY_FIELDS = 'id,site_id,radius_nas_id,gateway_type,public_label,status,created_at';

function gateway(row: GatewayRow): PilotGateway {
  return {
    id: row.id, siteId: row.site_id, nasId: row.radius_nas_id,
    gatewayType: row.gateway_type, publicLabel: row.public_label,
    status: row.status, createdAt: row.created_at.toISOString(),
  };
}
function site(row: SiteRow, gateways: PilotGateway[] = []): PilotSite {
  return {
    id: row.id, organizationId: row.partner_organization_id,
    name: row.name, addressText: row.address_text,
    region: row.region, countryCode: row.country_code,
    latitude: row.geolat === null ? null : Number(row.geolat),
    longitude: row.geolong === null ? null : Number(row.geolong),
    approvalStatus: row.approval_status,
    createdAt: row.created_at.toISOString(), gateways,
  };
}
function requireOrganizationRole(principal: ConsolePrincipal, organizationId: string): void {
  if (!getRoleAtOrganization(principal,organizationId)) {
    throw new InputError('You cannot access another organization’s pilot sites.',403);
  }
}

export async function listPilotSites(
  principal: ConsolePrincipal, organizationId: string,
): Promise<PilotSite[]> {
  requireOrganizationRole(principal,organizationId);
  const work = async (db: import('pg').PoolClient | import('pg').Pool) => {
    const sites = await db.query<SiteRow>(
      `SELECT ${SITE_FIELDS} FROM sites WHERE partner_organization_id=$1
       ORDER BY created_at DESC,id DESC LIMIT 100`,
      [organizationId],
    );
    const gateways = await db.query<GatewayRow>(
      `SELECT g.id,g.site_id,g.radius_nas_id,g.gateway_type,g.public_label,g.status,g.created_at
       FROM gateways g JOIN sites s ON s.id=g.site_id
       WHERE s.partner_organization_id=$1
       ORDER BY g.created_at DESC,g.id DESC LIMIT 500`,
      [organizationId],
    );
    const bySite = new Map<string,PilotGateway[]>();
    for (const row of gateways.rows) {
      const existing = bySite.get(row.site_id) ?? [];
      existing.push(gateway(row));
      bySite.set(row.site_id,existing);
    }
    return sites.rows.map(row => site(row,bySite.get(row.id) ?? []));
  };
  if (principal.platformAdmin || !process.env.LWC_TENANT_READER_ROLE) {
    return work(getDatabase());
  }
  const current = await currentCustomer();
  if (!current || current.account.id !== principal.customerId) {
    throw new InputError('Your session must be refreshed before reading partner sites.',401);
  }
  return withTenantReader(principal.customerId,current.tokenHash,work);
}

export async function createPilotSite(
  principal: ConsolePrincipal, organizationId: string, payload: Record<string,unknown>,
): Promise<PilotSite> {
  const role = getRoleAtOrganization(principal,organizationId);
  if (role !== 'platform_admin' && role !== 'partner_admin') {
    throw new InputError('Only organization administrators can prepare pilot sites.',403);
  }
  const input = validatePilotSite(payload);
  return withTransaction(async (db) => {
    const org = await db.query(
      "SELECT id,status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
      [organizationId],
    );
    if (!org.rowCount) throw new InputError('Organization not found.',404);
    if (org.rows[0].status === 'suspended') throw new InputError('Suspended organizations cannot register sites.',403);
    await assertCurrentMemberManager(db,principal,organizationId);
    const count = await db.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM sites WHERE partner_organization_id=$1',[organizationId],
    );
    if (Number(count.rows[0].count) >= 100) {
      throw new InputError('Maximum of 100 pilot sites reached for this organization.',429);
    }
    const inserted = await db.query<SiteRow>(
      `INSERT INTO sites(partner_organization_id,name,address_text,region,country_code,
       geolat,geolong,approval_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
       RETURNING ${SITE_FIELDS}`,
      [organizationId,input.name,input.addressText,input.region,input.countryCode,
        input.latitude,input.longitude],
    );
    const row = inserted.rows[0];
    await db.query(
      "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.site.propose','site',$3,$4::jsonb)",
      [principal.customerId,organizationId,row.id,JSON.stringify({ approvalStatus:'pending',countryCode:input.countryCode })],
    );
    return site(row);
  });
}

export async function proposePilotGateway(
  principal: ConsolePrincipal, organizationId: string, siteId: string,
  payload: Record<string,unknown>,
): Promise<PilotGateway> {
  const role = getRoleAtOrganization(principal,organizationId);
  if (role !== 'platform_admin' && role !== 'partner_admin') {
    throw new InputError('Only organization administrators can propose pilot gateways.',403);
  }
  const input = validateProposedGateway(payload);
  try {
    return await withTransaction(async (db) => {
      const org = await db.query(
        "SELECT id,status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
        [organizationId],
      );
      if (!org.rowCount) throw new InputError('Organization not found.',404);
      if (org.rows[0].status === 'suspended') throw new InputError('Suspended organizations cannot propose gateways.',403);
      await assertCurrentMemberManager(db,principal,organizationId);
      const selected = await db.query<{ approval_status: string }>(
        'SELECT approval_status FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE',
        [siteId,organizationId],
      );
      if (!selected.rowCount) throw new InputError('Pilot site not found in this organization.',404);
      if (selected.rows[0].approval_status === 'suspended') {
        throw new InputError('Suspended sites cannot accept proposed gateways.',403);
      }
      const count = await db.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM gateways WHERE site_id=$1',[siteId],
      );
      if (Number(count.rows[0].count) >= 20) {
        throw new InputError('Maximum of 20 gateway proposals reached for this site.',429);
      }
      const inserted = await db.query<GatewayRow>(
        `INSERT INTO gateways(site_id,gateway_type,radius_nas_id,public_label,status)
         VALUES($1,'mikrotik',$2,$3,'proposed') RETURNING ${GATEWAY_FIELDS}`,
        [siteId,input.nasId,input.publicLabel],
      );
      const row = inserted.rows[0];
      await db.query(
        "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES($1,$2,'console.gateway.propose','gateway',$3,$4::jsonb)",
        [principal.customerId,organizationId,row.id,JSON.stringify({ siteId, gatewayType:'mikrotik' })],
      );
      return gateway(row);
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw new InputError('That gateway NAS ID is already registered.',409);
    }
    throw error;
  }
}
