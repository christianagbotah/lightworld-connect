import { withTransaction } from './database';
import { InputError } from './auth-policy';
import type { ConsolePrincipal } from './console-access';
import { checklistCanBeAccepted, checklistEvidenceHash,
  validateGatewayChecklistReview, type ChecklistDecision,
  type ChecklistEvidence } from './gateway-checklist-policy';

type ReviewRow={
  id:string;gateway_id:string;decision:ChecklistDecision;note:string;
  version:number;evidence_hash:string;site_review_version:number;created_at:Date;
};
type EvidenceRow={
  actor_id:string;check_key:ChecklistEvidence['checkKey'];
  reported_status:ChecklistEvidence['reportedStatus'];version:number;
};

export type GatewayChecklistReview={
  id:string;decision:ChecklistDecision;note:string;version:number;
  reviewedAt:string;current:boolean;documentationOnly:true;
  gatewayPaired:false;hardwareVerified:false;networkActivated:false;
};

export function renderGatewayChecklistReview(
  row:ReviewRow,
  hash:string,
  siteReviewVersion:number,
  siteApproved:boolean,
  orgAllowed:boolean,
):GatewayChecklistReview {
  return {
    id:row.id,decision:row.decision,note:row.note,
    version:row.version,reviewedAt:row.created_at.toISOString(),
    current:row.evidence_hash===hash && row.site_review_version===siteReviewVersion
      && siteApproved && orgAllowed,
    documentationOnly:true,gatewayPaired:false,hardwareVerified:false,
    networkActivated:false,
  };
}

export async function reviewGatewayChecklist(
  principal:ConsolePrincipal,organizationId:string,siteId:string,
  gatewayId:string,payload:Record<string,unknown>,
):Promise<{review:GatewayChecklistReview;unchanged:boolean;
  documentationOnly:true;hardwareVerified:false;
  gatewayPaired:false;networkActivated:false;credentialsIssued:false}> {
  if(!principal.platformAdmin)throw new InputError('Only platform administrators may review gateway documentation.',403);
  const input=validateGatewayChecklistReview(payload);
  return withTransaction(async db=>{
    const role=await db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL FOR SHARE",
      [principal.customerId],
    );
    if(!role.rowCount)throw new InputError('Your platform role is no longer active.',403);
    const org=await db.query<{status:string}>(
      "SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
      [organizationId],
    );
    if(!org.rowCount)throw new InputError('Organization not found.',404);
    if(org.rows[0].status==='suspended')throw new InputError('Suspended organizations cannot have a documentation review.',403);
    const site=await db.query<{approval_status:string;review_version:number}>(
      "SELECT approval_status,review_version FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE",
      [siteId,organizationId],
    );
    if(!site.rowCount)throw new InputError('Site not found at this organization.',404);
    if(site.rows[0].approval_status!=='approved'){
      throw new InputError('A platform-approved site document is required before gateway checklist review.',409);
    }
    const gateway=await db.query(
      "SELECT id FROM gateways WHERE id=$1 AND site_id=$2 AND status='proposed' FOR UPDATE",
      [gatewayId,siteId],
    );
    if(!gateway.rowCount)throw new InputError('Proposed gateway not found at this site.',404);

    const fields=await db.query<EvidenceRow>(
      `SELECT actor_id,check_key,reported_status,version FROM (
        SELECT actor_id,check_key,reported_status,version,
          row_number() OVER(PARTITION BY check_key ORDER BY version DESC) AS rn
        FROM gateway_field_check_events
        WHERE gateway_id=$1 AND site_id=$2 AND organization_id=$3
      ) fields WHERE rn=1 ORDER BY check_key`,
      [gatewayId,siteId,organizationId],
    );
    const evidence=fields.rows.map(row=>({
      actorId:row.actor_id,checkKey:row.check_key,
      reportedStatus:row.reported_status,version:row.version,
    }));
    const hash=checklistEvidenceHash(evidence);
    if(input.decision==='accepted'){
      const eligibility=checklistCanBeAccepted(evidence,principal.customerId);
      if(!eligibility.accepted)throw new InputError(eligibility.reason,409);
    }
    const prior=await db.query<ReviewRow>(
      `SELECT id,gateway_id,decision,note,version,evidence_hash,site_review_version,created_at
       FROM gateway_checklist_review_events WHERE gateway_id=$1
       ORDER BY version DESC LIMIT 1`,[gatewayId],
    );
    const previous=prior.rows[0];
    if((previous?.version??0)!==input.expectedVersion){
      throw new InputError('The documentation review changed. Refresh and retry.',409);
    }
    const common={documentationOnly:true as const,hardwareVerified:false as const,
      gatewayPaired:false as const,networkActivated:false as const,
      credentialsIssued:false as const};
    if(previous && previous.decision===input.decision && previous.note===input.note &&
      previous.evidence_hash===hash && previous.site_review_version===site.rows[0].review_version){
      return {review:renderGatewayChecklistReview(previous,hash,site.rows[0].review_version,true,true),
        unchanged:true,...common};
    }
    const result=await db.query<ReviewRow>(
      `INSERT INTO gateway_checklist_review_events
       (gateway_id,site_id,organization_id,actor_id,decision,note,evidence_hash,
        site_review_version,version)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id,gateway_id,decision,note,version,evidence_hash,site_review_version,created_at`,
      [gatewayId,siteId,organizationId,principal.customerId,input.decision,
        input.note,hash,site.rows[0].review_version,(previous?.version??0)+1],
    );
    await db.query(
      `INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
       VALUES ($1,$2,'console.gateway.checklist_review','gateway',$3,$4::jsonb)`,
      [principal.customerId,organizationId,gatewayId,JSON.stringify({
        siteId,decision:input.decision,version:result.rows[0].version,
        evidenceHash:hash,siteReviewVersion:site.rows[0].review_version,
        documentationOnly:true,
      })],
    );
    return {review:renderGatewayChecklistReview(result.rows[0],hash,site.rows[0].review_version,true,true),
      unchanged:false,...common};
  });
}
