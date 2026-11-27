import { renderSiteSurvey, type SiteSurvey, type SurveyRow } from './site-surveys';
import { getDatabase, withTransaction } from './database';
import { currentCustomer } from './customer-auth';
import {
  assertCurrentMemberManager, getRoleAtOrganization, type ConsolePrincipal,
} from './console-access';
import { withTenantReader } from './tenant-reader';
import { InputError } from './auth-policy';
import { validatePilotSite, validateProposedGateway, validatePilotSiteReview, validateSiteFeasibility } from './network-policy';
import { renderGatewayFieldCheck, type GatewayFieldCheck, type GatewayFieldCheckRow } from './gateway-field-reports';
import { checklistEvidenceHash } from './gateway-checklist-policy';
import { renderGatewayChecklistReview, type GatewayChecklistReview } from './gateway-checklist-reviews';
import { renderHardwareInventory, type GatewayHardwareInventory } from './gateway-hardware-inventory';


export type LabSoftwareKeyProof = {
  verifiedAt:string;keySha256:string;current:boolean;
  labOnly:true;softwareKeyPossessionOnly:true;
  deviceVerified:false;gatewayPaired:false;networkActivated:false;
};
export type PilotGateway = {
  id: string; siteId: string; nasId: string; gatewayType: 'mikrotik';
  publicLabel: string | null; status: 'proposed'; createdAt: string;
  fieldChecks: GatewayFieldCheck[];
  checklistReview: GatewayChecklistReview | null;
  hardware: GatewayHardwareInventory | null;
  labKeyProof: LabSoftwareKeyProof | null;
};
export type PilotSiteReview = {
  id: string; priorStatus: 'pending' | 'approved' | 'suspended';
  newStatus: 'pending' | 'approved' | 'suspended';
  note: string; reviewedAt: string; version: number;
};
export type PilotSite = {
  id: string; organizationId: string; name: string; addressText: string;
  region: string; countryCode: string; latitude: number | null;
  longitude: number | null; approvalStatus: 'pending' | 'approved' | 'suspended';
  createdAt: string; gateways: PilotGateway[];
  reviewedAt: string | null; reviewNote: string | null;
  reviewVersion: number; reviewHistory: PilotSiteReview[];
  feasibility: ReturnType<typeof validateSiteFeasibility>;
  surveys: SiteSurvey[];
};

type SiteRow = {
  id: string; partner_organization_id: string; name: string; address_text: string;
  region: string; country_code: string; geolat: string | null; geolong: string | null;
  approval_status: 'pending' | 'approved' | 'suspended'; created_at: Date;
  reviewed_at: Date | null; review_note: string | null; review_version: number;
  site_kind: ReturnType<typeof validateSiteFeasibility>['siteKind'];
  proposed_backhaul: ReturnType<typeof validateSiteFeasibility>['proposedBackhaul'];
  proposed_power: ReturnType<typeof validateSiteFeasibility>['proposedPower'];
  estimated_peak_users: number | null;
};
type GatewayRow = {
  id: string; site_id: string; radius_nas_id: string; gateway_type: 'mikrotik';
  public_label: string | null; status: 'proposed'; created_at: Date;
};
const SITE_FIELDS = 'id,partner_organization_id,name,address_text,region,country_code,geolat,geolong,approval_status,created_at,reviewed_at,review_note,review_version,site_kind,proposed_backhaul,proposed_power,estimated_peak_users';
const GATEWAY_FIELDS = 'id,site_id,radius_nas_id,gateway_type,public_label,status,created_at';

function gateway(
  row:GatewayRow,fieldChecks:GatewayFieldCheck[]=[],
  checklistReview:GatewayChecklistReview|null=null,
  hardware:GatewayHardwareInventory|null=null,
  labKeyProof:LabSoftwareKeyProof|null=null,
):PilotGateway {
  return {
    id: row.id, siteId: row.site_id, nasId: row.radius_nas_id,
    gatewayType: row.gateway_type, publicLabel: row.public_label,
    status: row.status, createdAt: row.created_at.toISOString(),
    fieldChecks,checklistReview,hardware,labKeyProof,
  };
}
function site(row: SiteRow, gateways: PilotGateway[] = [], reviewHistory: PilotSiteReview[] = [], surveys: SiteSurvey[] = []): PilotSite {
  return {
    id: row.id, organizationId: row.partner_organization_id,
    name: row.name, addressText: row.address_text,
    region: row.region, countryCode: row.country_code,
    latitude: row.geolat === null ? null : Number(row.geolat),
    longitude: row.geolong === null ? null : Number(row.geolong),
    approvalStatus: row.approval_status,
    createdAt: row.created_at.toISOString(), gateways,
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    reviewNote: row.review_note, reviewVersion: row.review_version,
    reviewHistory,surveys,
    feasibility:{siteKind:row.site_kind,proposedBackhaul:row.proposed_backhaul,proposedPower:row.proposed_power,estimatedPeakUsers:row.estimated_peak_users},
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
    const latestFieldChecks = await db.query<GatewayFieldCheckRow>(
      `SELECT id,gateway_id,check_key,reported_status,note,version,created_at
       FROM (
         SELECT e.*,row_number() OVER(
           PARTITION BY gateway_id,check_key ORDER BY version DESC
         ) AS rn
         FROM gateway_field_check_events e
         WHERE organization_id=$1
       ) latest WHERE rn=1 ORDER BY gateway_id,check_key`,
      [organizationId],
    );
    const checksByGateway = new Map<string,GatewayFieldCheck[]>();
    for (const row of latestFieldChecks.rows) {
      const existing = checksByGateway.get(row.gateway_id) ?? [];
      existing.push(renderGatewayFieldCheck(row));
      checksByGateway.set(row.gateway_id,existing);
    }
    const latestChecklistReviews = await db.query<{
      id:string;gateway_id:string;decision:'accepted'|'rejected';note:string;
      version:number;evidence_hash:string;site_review_version:number;created_at:Date;
    }>(`SELECT id,gateway_id,decision,note,version,evidence_hash,site_review_version,created_at
        FROM (
          SELECT r.*,row_number() OVER(PARTITION BY gateway_id ORDER BY version DESC) AS rn
          FROM gateway_checklist_review_events r WHERE organization_id=$1
        ) latest WHERE rn=1`,[organizationId]);
    const checklistByGateway = new Map(latestChecklistReviews.rows.map(row=>[row.gateway_id,row]));
    const siteLookup = new Map(sites.rows.map(row=>[row.id,row]));
    const organizationStatus = await db.query<{status:string}>(
      'SELECT status FROM organizations WHERE id=$1',[organizationId],
    );
    const hardwareLabels=await db.query<{
      gateway_id:string;model:string;serial_number:string;base_mac:string;
      version:number;updated_at:Date;
    }>(`SELECT gateway_id,model,serial_number,base_mac,version,updated_at
        FROM gateway_hardware_inventory WHERE organization_id=$1`,[organizationId]);
    const hardwareByGateway=new Map(hardwareLabels.rows.map(row=>[row.gateway_id,row]));
    const proofEvents=await db.query<{
      gateway_id:string;key_sha256:string;verified_at:Date;
      hardware_version:number;checklist_review_version:number;site_review_version:number;
    }>(`SELECT gateway_id,key_sha256,verified_at,hardware_version,
           checklist_review_version,site_review_version FROM (
        SELECT p.*,row_number() OVER(
          PARTITION BY gateway_id ORDER BY verified_at DESC,id DESC
        ) AS rn FROM gateway_lab_key_proof_events p
        WHERE organization_id=$1
      ) latest WHERE rn=1`,[organizationId]);
    const proofByGateway=new Map(proofEvents.rows.map(row=>[row.gateway_id,row]));
    const bySite = new Map<string,PilotGateway[]>();
    for (const row of gateways.rows) {
      const fieldChecks=checksByGateway.get(row.id)??[];
      const review=checklistByGateway.get(row.id);
      const owningSite=siteLookup.get(row.site_id);
      const evidenceHash=checklistEvidenceHash(fieldChecks.map(check=>({
        checkKey:check.checkKey,reportedStatus:check.reportedStatus,
        version:check.version,actorId:'',
      })));
      const reviewResult=review && owningSite
        ? renderGatewayChecklistReview(review,evidenceHash,owningSite.review_version,
            owningSite.approval_status==='approved',organizationStatus.rows[0]?.status!=='suspended')
        : null;
      const existing = bySite.get(row.site_id) ?? [];
      const identity=hardwareByGateway.get(row.id);
      const proof=proofByGateway.get(row.id);
      const labKeyProof:LabSoftwareKeyProof|null=proof?{
        verifiedAt:proof.verified_at.toISOString(),keySha256:proof.key_sha256,
        current:Boolean(identity && review && reviewResult?.current &&
          review.decision==='accepted' &&
          proof.hardware_version===identity.version &&
          proof.checklist_review_version===review.version &&
          proof.site_review_version===owningSite?.review_version &&
          owningSite?.approval_status==='approved' &&
          organizationStatus.rows[0]?.status!=='suspended'),
        labOnly:true,softwareKeyPossessionOnly:true,
        deviceVerified:false,gatewayPaired:false,networkActivated:false,
      }:null;
      existing.push(gateway(row,fieldChecks,reviewResult,
        identity?renderHardwareInventory(identity):null,labKeyProof));
      bySite.set(row.site_id,existing);
    }
    const reviews = await db.query<{
      id: string; site_id: string;
      prior_status: PilotSiteReview['priorStatus']; new_status: PilotSiteReview['newStatus'];
      note: string; review_version: number; created_at: Date;
    }>(`SELECT id,site_id,prior_status,new_status,note,review_version,created_at
       FROM (
         SELECT e.*,row_number() OVER(PARTITION BY site_id ORDER BY created_at DESC,id DESC) AS rn
         FROM pilot_site_review_events e WHERE organization_id=$1
       ) ordered WHERE rn <= 8 ORDER BY created_at DESC,id DESC`,
      [organizationId],
    );
    const bySiteReviews = new Map<string,PilotSiteReview[]>();
    for (const entry of reviews.rows) {
      const items = bySiteReviews.get(entry.site_id) ?? [];
      items.push({
        id:entry.id,priorStatus:entry.prior_status,newStatus:entry.new_status,
        note:entry.note,version:entry.review_version,reviewedAt:entry.created_at.toISOString(),
      });
      bySiteReviews.set(entry.site_id,items);
    }
    const observations=await db.query<SurveyRow>(`SELECT DISTINCT ON(site_id,check_key) id,site_id,check_key,finding,note,version,created_at
      FROM site_survey_events WHERE organization_id=$1 ORDER BY site_id,check_key,version DESC`,[organizationId]);
    const bySiteSurveys=new Map<string,SiteSurvey[]>();
    for(const row of observations.rows){const items=bySiteSurveys.get(row.site_id)??[];items.push(renderSiteSurvey(row));bySiteSurveys.set(row.site_id,items);}
    return sites.rows.map(row => site(row,bySite.get(row.id) ?? [],bySiteReviews.get(row.id) ?? [],bySiteSurveys.get(row.id)??[]));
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


export async function reviewPilotSite(
  principal: ConsolePrincipal, organizationId: string, siteId: string,
  payload: Record<string, unknown>,
): Promise<{ site: PilotSite; unchanged: boolean }> {
  if (!principal.platformAdmin) {
    throw new InputError('Only platform administrators can review site documentation.',403);
  }
  const input = validatePilotSiteReview(payload);
  return withTransaction(async (db) => {
    const platform = await db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL FOR SHARE",
      [principal.customerId],
    );
    if (!platform.rowCount) throw new InputError('Your platform role is no longer active.',403);
    const org = await db.query<{ status: string }>(
      "SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR SHARE",
      [organizationId],
    );
    if (!org.rowCount) throw new InputError('Organization not found.',404);
    if (input.status === 'approved' && org.rows[0].status === 'suspended') {
      throw new InputError('Cannot approve a site for a suspended organization.',403);
    }
    const selected = await db.query<SiteRow>(
      `SELECT ${SITE_FIELDS} FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE`,
      [siteId,organizationId],
    );
    if (!selected.rowCount) throw new InputError('Site not found in this organization.',404);
    const before = selected.rows[0];
    if (before.approval_status !== input.expectedStatus) {
      throw new InputError('Site status changed since you opened the review. Refresh and try again.',409);
    }
    if (before.approval_status === input.status) {
      return { site: site(before), unchanged: true };
    }
    const updated = await db.query<SiteRow>(
      `UPDATE sites SET approval_status=$1,reviewed_by=$2,reviewed_at=now(),
       review_note=$3,review_version=review_version+1 WHERE id=$4
       RETURNING ${SITE_FIELDS}`,
      [input.status,principal.customerId,input.note,siteId],
    );
    const after = updated.rows[0];
    await db.query(
      `INSERT INTO pilot_site_review_events
       (site_id,organization_id,actor_id,prior_status,new_status,note,review_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [siteId,organizationId,principal.customerId,before.approval_status,
        input.status,input.note,after.review_version],
    );
    await db.query(
      "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.site.review','site',$3,$4::jsonb)",
      [principal.customerId,organizationId,siteId,JSON.stringify({
        previous:before.approval_status, next:input.status, version:after.review_version,
      })],
    );
    return { site:site(after), unchanged:false };
  });
}

export async function createPilotSite(
  principal: ConsolePrincipal, organizationId: string, payload: Record<string,unknown>,
): Promise<PilotSite> {
  const role = getRoleAtOrganization(principal,organizationId);
  if (role !== 'platform_admin' && role !== 'partner_admin') {
    throw new InputError('Only organization administrators can prepare pilot sites.',403);
  }
  const input = validatePilotSite(payload);
  const feasibility = validateSiteFeasibility(payload);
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
       geolat,geolong,approval_status,site_kind,proposed_backhaul,proposed_power,estimated_peak_users)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11)
       RETURNING ${SITE_FIELDS}`,
      [organizationId,input.name,input.addressText,input.region,input.countryCode,
        input.latitude,input.longitude,feasibility.siteKind,feasibility.proposedBackhaul,feasibility.proposedPower,feasibility.estimatedPeakUsers],
    );
    const row = inserted.rows[0];
    await db.query(
      "INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES ($1,$2,'console.site.propose','site',$3,$4::jsonb)",
      [principal.customerId,organizationId,row.id,JSON.stringify({ approvalStatus:'pending',countryCode:input.countryCode,feasibility })],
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
