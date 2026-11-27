import { createHash } from 'node:crypto';
import { withTransaction } from './database';
import { InputError } from './auth-policy';
import { assertCurrentMemberManager, getRoleAtOrganization,
  type ConsolePrincipal } from './console-access';
import { checklistEvidenceHash } from './gateway-checklist-policy';
import {
  parseLabEd25519PublicKey,labChallengeMessage,compareChallengeDigest,
  validateLabSignaturePayload,verifyLabSignature,
} from './gateway-lab-key-policy';

type GateContext = {
  hardwareVersion:number;
  checklistVersion:number;
  siteVersion:number;
};
type ChallengeRow = {
  id:string;issued_by:string;public_key_spki_base64:string;key_sha256:string;
  challenge_sha256:string;hardware_version:number;
  checklist_review_version:number;site_review_version:number;
  expires_at:Date;consumed_at:Date|null;failed_attempts:number;
};
type GateRow={id:string;version:number;decision:'accepted'|'rejected';
  evidence_hash:string;site_review_version:number};
type HardwareRow={version:number};

async function lockLabGatewayContext(db:import('pg').PoolClient,
  orgId:string,siteId:string,gatewayId:string):Promise<GateContext>{
  const organization=await db.query<{status:string}>(
    "SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",
    [orgId],
  );
  if(!organization.rows[0])throw new InputError('Organization not found.',404);
  if(organization.rows[0].status==='suspended'){
    throw new InputError('Suspended organizations cannot run lab key proofs.',403);
  }
  const site=await db.query<{approval_status:string;review_version:number}>(
    'SELECT approval_status,review_version FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE',
    [siteId,orgId],
  );
  if(!site.rows[0])throw new InputError('Site not found in this organization.',404);
  if(site.rows[0].approval_status!=='approved'){
    throw new InputError('Platform-approved site documentation is required for this lab fixture.',409);
  }
  const gateway=await db.query(
    "SELECT id FROM gateways WHERE id=$1 AND site_id=$2 AND status='proposed' FOR UPDATE",
    [gatewayId,siteId],
  );
  if(!gateway.rows[0])throw new InputError('Proposed gateway not found at this site.',404);
  const hardware=await db.query<HardwareRow>(
    'SELECT version FROM gateway_hardware_inventory WHERE gateway_id=$1',
    [gatewayId],
  );
  if(!hardware.rows[0])throw new InputError('Record claimed hardware labels before a lab key proof.',409);
  const latestReview=await db.query<GateRow>(
    `SELECT id,version,decision,evidence_hash,site_review_version
     FROM gateway_checklist_review_events WHERE gateway_id=$1 ORDER BY version DESC LIMIT 1`,
    [gatewayId],
  );
  const review=latestReview.rows[0];
  if(!review || review.decision!=='accepted' ||
    review.site_review_version!==site.rows[0].review_version){
    throw new InputError('A current, accepted platform documentation checklist is required.',409);
  }
  const fields=await db.query<{check_key:'physical_installation'|'power_backup'|'guest_isolation'|'radius_lab'|'traffic_lab';
    reported_status:'not_tested'|'reported_pass'|'reported_fail';version:number}>(
    `SELECT check_key,reported_status,version FROM (
       SELECT check_key,reported_status,version,
         row_number() OVER(PARTITION BY check_key ORDER BY version DESC) AS rank
       FROM gateway_field_check_events
       WHERE gateway_id=$1 AND site_id=$2 AND organization_id=$3
     ) evidence WHERE rank=1 ORDER BY check_key`,
    [gatewayId,siteId,orgId],
  );
  const fingerprint=checklistEvidenceHash(fields.rows.map(row=>({
    checkKey:row.check_key,reportedStatus:row.reported_status,
    version:row.version,actorId:'',
  })));
  if(review.evidence_hash!==fingerprint ||
    fields.rowCount!==5 || fields.rows.some(row=>row.reported_status!=='reported_pass')){
    throw new InputError('Gateway checklist changed; obtain a new platform documentation review.',409);
  }
  return {hardwareVersion:hardware.rows[0].version,
    checklistVersion:review.version,siteVersion:site.rows[0].review_version};
}

export async function issueGatewayLabKeyChallenge(
  principal:ConsolePrincipal,orgId:string,siteId:string,gatewayId:string,
  payload:Record<string,unknown>,
):Promise<{challengeId:string;challengeText:string;expiresAt:string;
  keySha256:string;labOnly:true;deviceVerified:false;gatewayPaired:false;
  networkActivated:false;credentialsIssued:false}>{
  if(!principal.platformAdmin)throw new InputError('Only platform administrators may issue a laboratory key challenge.',403);
  const publicKey=parseLabEd25519PublicKey(payload.publicKeySpkiBase64);
  if(!Number.isSafeInteger(payload.expectedHardwareVersion) ||
    !Number.isSafeInteger(payload.expectedChecklistVersion)){
    throw new InputError('Refresh the expected hardware and checklist versions.',409);
  }
  return withTransaction(async db=>{
    const staff=await db.query(
      "SELECT customer_id FROM platform_staff WHERE customer_id=$1 AND role='platform_admin' AND revoked_at IS NULL FOR SHARE",
      [principal.customerId],
    );
    if(!staff.rowCount)throw new InputError('Platform administrator access has been revoked.',403);
    const context=await lockLabGatewayContext(db,orgId,siteId,gatewayId);
    if(context.hardwareVersion!==payload.expectedHardwareVersion ||
      context.checklistVersion!==payload.expectedChecklistVersion){
      throw new InputError('Hardware or checklist changed; refresh the gateway record.',409);
    }
    const pending=await db.query(
      `SELECT id FROM gateway_lab_key_challenges WHERE gateway_id=$1 AND
       consumed_at IS NULL AND expires_at>now() AND failed_attempts<5 LIMIT 1`,
      [gatewayId],
    );
    if(pending.rowCount)throw new InputError('An unexpired lab key challenge already exists for this gateway.',409);
    const recent=await db.query<{count:string}>(
      "SELECT count(*)::text AS count FROM gateway_lab_key_challenges WHERE gateway_id=$1 AND issued_at>now()-interval '24 hours'",
      [gatewayId],
    );
    if(Number(recent.rows[0].count)>=10){
      throw new InputError('Maximum of ten lab key challenges per gateway in 24 hours.',429);
    }
    const challenge=labChallengeMessage({
      organizationId:orgId,siteId,gatewayId,
      hardwareVersion:context.hardwareVersion,
      checklistVersion:context.checklistVersion,siteReviewVersion:context.siteVersion,
      keySha256:publicKey.sha256,
    });
    const recorded=await db.query<{id:string;expires_at:Date}>(
      `INSERT INTO gateway_lab_key_challenges
        (organization_id,site_id,gateway_id,issued_by,public_key_spki_base64,
         key_sha256,challenge_sha256,hardware_version,checklist_review_version,
         site_review_version,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '5 minutes')
       RETURNING id,expires_at`,
      [orgId,siteId,gatewayId,principal.customerId,publicKey.keyBase64,
        publicKey.sha256,challenge.sha256,context.hardwareVersion,
        context.checklistVersion,context.siteVersion],
    );
    await db.query(
      `INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
       VALUES($1,$2,'console.gateway.lab_key_challenge','gateway',$3,$4::jsonb)`,
      [principal.customerId,orgId,gatewayId,JSON.stringify({
        challengeId:recorded.rows[0].id,keySha256:publicKey.sha256,
        hardwareVersion:context.hardwareVersion,labOnly:true,
      })],
    );
    return {challengeId:recorded.rows[0].id,challengeText:challenge.text,
      expiresAt:recorded.rows[0].expires_at.toISOString(),
      keySha256:publicKey.sha256,labOnly:true as const,deviceVerified:false as const,
      gatewayPaired:false as const,networkActivated:false as const,
      credentialsIssued:false as const};
  });
}

export async function submitGatewayLabKeySignature(
  principal:ConsolePrincipal,orgId:string,siteId:string,gatewayId:string,
  payload:Record<string,unknown>,
):Promise<{accepted:boolean;reason:'signature_verified'|'signature_mismatch';
  labOnly:true;softwareKeyPossessionOnly:true;
  deviceVerified:false;gatewayPaired:false;networkActivated:false}>{
  const role=getRoleAtOrganization(principal,orgId);
  if(role!=='partner_admin' && role!=='platform_admin'){
    throw new InputError('Only an administrator can submit a laboratory key proof.',403);
  }
  const input=validateLabSignaturePayload(payload);
  return withTransaction(async db=>{
    // Match lock order used for all other proposed gateway mutations.
    const context=await lockLabGatewayContext(db,orgId,siteId,gatewayId);
    await assertCurrentMemberManager(db,principal,orgId);
    const row=await db.query<ChallengeRow>(
      `SELECT id,issued_by,public_key_spki_base64,key_sha256,challenge_sha256,
       hardware_version,checklist_review_version,site_review_version,expires_at,
       consumed_at,failed_attempts
       FROM gateway_lab_key_challenges
       WHERE id=$1 AND organization_id=$2 AND site_id=$3 AND gateway_id=$4 FOR UPDATE`,
      [input.challengeId,orgId,siteId,gatewayId],
    );
    const challenge=row.rows[0];
    if(!challenge)throw new InputError('Unknown laboratory key challenge for this gateway.',404);
    if(challenge.issued_by===principal.customerId){
      throw new InputError('The challenge issuer must not sign off their own software key proof.',403);
    }
    if(challenge.consumed_at)throw new InputError('Laboratory challenge was already used.',409);
    if(challenge.failed_attempts>=5 || challenge.expires_at.getTime()<=Date.now()){
      throw new InputError('Laboratory key challenge expired or exceeded its attempt limit.',409);
    }
    if(challenge.hardware_version!==context.hardwareVersion ||
      challenge.checklist_review_version!==context.checklistVersion ||
      challenge.site_review_version!==context.siteVersion){
      throw new InputError('The lab key challenge is stale after gateway documentation changed.',409);
    }
    const valid=compareChallengeDigest(input.challengeText,challenge.challenge_sha256) &&
      verifyLabSignature(input.challengeText,challenge.public_key_spki_base64,input.signature);
    const flags={labOnly:true as const,softwareKeyPossessionOnly:true as const,
      deviceVerified:false as const,gatewayPaired:false as const,
      networkActivated:false as const};
    if(!valid){
      await db.query('UPDATE gateway_lab_key_challenges SET failed_attempts=failed_attempts+1 WHERE id=$1',
        [challenge.id]);
      return {accepted:false,reason:'signature_mismatch' as const,...flags};
    }
    await db.query('UPDATE gateway_lab_key_challenges SET consumed_at=now() WHERE id=$1',
      [challenge.id]);
    await db.query(
      `INSERT INTO gateway_lab_key_proof_events
       (challenge_id,organization_id,site_id,gateway_id,responded_by,key_sha256,
        signature_sha256,hardware_version,checklist_review_version,site_review_version)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [challenge.id,orgId,siteId,gatewayId,principal.customerId,challenge.key_sha256,
        createHash('sha256').update(input.signature).digest('hex'),
        challenge.hardware_version,challenge.checklist_review_version,
        challenge.site_review_version],
    );
    await db.query(
      `INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata)
       VALUES($1,$2,'console.gateway.lab_key_proof','gateway',$3,$4::jsonb)`,
      [principal.customerId,orgId,gatewayId,
        JSON.stringify({challengeId:challenge.id,labOnly:true,
          softwareKeyPossessionOnly:true,deviceVerified:false})],
    );
    return {accepted:true,reason:'signature_verified' as const,...flags};
  });
}
