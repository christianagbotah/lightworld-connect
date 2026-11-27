import { withTransaction } from './database';
import { assertCurrentMemberManager, getRoleAtOrganization, type ConsolePrincipal } from './console-access';
import { InputError } from './auth-policy';
import { validateGatewayFieldReport, type GatewayFieldCheckKey,
  type GatewayFieldReportedStatus } from './gateway-field-policy';

export type GatewayFieldCheck = {
  id:string;
  gatewayId:string;
  checkKey:GatewayFieldCheckKey;
  reportedStatus:GatewayFieldReportedStatus;
  note:string;
  version:number;
  reportedAt:string;
};

export type GatewayFieldCheckRow = {
  id:string;gateway_id:string;check_key:GatewayFieldCheckKey;
  reported_status:GatewayFieldReportedStatus;note:string;
  version:number;created_at:Date;
};
export function renderGatewayFieldCheck(row:GatewayFieldCheckRow):GatewayFieldCheck {
  return {
    id:row.id,gatewayId:row.gateway_id,checkKey:row.check_key,
    reportedStatus:row.reported_status,note:row.note,
    version:row.version,reportedAt:row.created_at.toISOString(),
  };
}

export async function recordGatewayFieldCheck(
  principal:ConsolePrincipal, organizationId:string, siteId:string,
  gatewayId:string, payload:Record<string,unknown>,
):Promise<{check:GatewayFieldCheck;unchanged:boolean;live:false;
  gatewayPaired:false;validatedByPlatform:false}>{
  const role=getRoleAtOrganization(principal,organizationId);
  if(role!=='partner_admin' && role!=='platform_admin') {
    throw new InputError('Only an organization administrator may submit field observations.',403);
  }
  const input=validateGatewayFieldReport(payload);
  return withTransaction(async db=>{
    // Keep the same organization -> site -> gateway lock order used for
    // other inventory mutations, and re-check the actor's current role.
    const org=await db.query<{status:string}>(
      "SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
      [organizationId],
    );
    if(!org.rowCount)throw new InputError('Organization not found.',404);
    if(org.rows[0].status==='suspended'){
      throw new InputError('Suspended organizations cannot submit gateway findings.',403);
    }
    await assertCurrentMemberManager(db,principal,organizationId);
    const site=await db.query<{approval_status:string}>(
      'SELECT approval_status FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE',
      [siteId,organizationId],
    );
    if(!site.rowCount)throw new InputError('Site not found in this organization.',404);
    if(site.rows[0].approval_status==='suspended'){
      throw new InputError('Suspended sites cannot receive new field reports.',403);
    }
    const gateway=await db.query(
      "SELECT id FROM gateways WHERE id=$1 AND site_id=$2 AND status='proposed' FOR UPDATE",
      [gatewayId,siteId],
    );
    if(!gateway.rowCount)throw new InputError('Proposed gateway not found at this site.',404);
    const prior=await db.query<GatewayFieldCheckRow>(
      `SELECT id,gateway_id,check_key,reported_status,note,version,created_at
       FROM gateway_field_check_events
       WHERE gateway_id=$1 AND check_key=$2
       ORDER BY version DESC LIMIT 1`,
      [gatewayId,input.checkKey],
    );
    const previous=prior.rows[0];
    if((previous?.version??0)!==input.expectedVersion){
      throw new InputError('This gateway field check changed. Refresh the checklist.',409);
    }
    if(previous && previous.reported_status===input.reportedStatus && previous.note===input.note){
      return {check:renderGatewayFieldCheck(previous),unchanged:true,
        live:false,gatewayPaired:false,validatedByPlatform:false};
    }
    const inserted=await db.query<GatewayFieldCheckRow>(
      `INSERT INTO gateway_field_check_events
       (gateway_id,site_id,organization_id,actor_id,check_key,reported_status,note,version)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id,gateway_id,check_key,reported_status,note,version,created_at`,
      [gatewayId,siteId,organizationId,principal.customerId,input.checkKey,
        input.reportedStatus,input.note,(previous?.version??0)+1],
    );
    await db.query(
      `INSERT INTO audit_events
       (actor_id,organization_id,action,entity_type,entity_id,metadata)
       VALUES($1,$2,'console.gateway.field_report','gateway',$3,$4::jsonb)`,
      [principal.customerId,organizationId,gatewayId,JSON.stringify({
        siteId,checkKey:input.checkKey,reportedStatus:input.reportedStatus,
        version:inserted.rows[0].version,selfReported:true,
      })],
    );
    return {check:renderGatewayFieldCheck(inserted.rows[0]),unchanged:false,
      live:false,gatewayPaired:false,validatedByPlatform:false};
  });
}
