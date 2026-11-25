import { withTransaction } from './database';
import { assertCurrentMemberManager,getRoleAtOrganization,type ConsolePrincipal } from './console-access';
import { InputError } from './auth-policy';
import { validateSiteSurvey,type SurveyKey,type SurveyFinding } from './site-survey-policy';
export type SurveyRow={id:string;site_id:string;check_key:SurveyKey;finding:SurveyFinding;note:string;version:number;created_at:Date};
export function renderSiteSurvey(row:SurveyRow){
 return {id:row.id,siteId:row.site_id,checkKey:row.check_key,finding:row.finding,note:row.note,version:row.version,reportedAt:row.created_at.toISOString()};
}
export type SiteSurvey=ReturnType<typeof renderSiteSurvey>;
export async function recordSiteSurvey(principal:ConsolePrincipal,organizationId:string,siteId:string,payload:Record<string,unknown>){
 const role=getRoleAtOrganization(principal,organizationId);
 if(role!=='partner_admin'&&role!=='platform_admin')throw new InputError('Only organization administrators can record surveys.',403);
 const input=validateSiteSurvey(payload);
 return withTransaction(async db=>{
  const org=await db.query<{status:string}>("SELECT status FROM organizations WHERE id=$1 AND kind IN ('partner','enterprise') FOR UPDATE",[organizationId]);
  if(!org.rowCount)throw new InputError('Organization not found.',404);
  if(org.rows[0].status==='suspended')throw new InputError('Suspended organizations cannot submit surveys.',403);
  await assertCurrentMemberManager(db,principal,organizationId);
  const site=await db.query<{approval_status:string}>('SELECT approval_status FROM sites WHERE id=$1 AND partner_organization_id=$2 FOR UPDATE',[siteId,organizationId]);
  if(!site.rowCount)throw new InputError('Site not found in this organization.',404);
  if(site.rows[0].approval_status==='suspended')throw new InputError('Suspended sites cannot receive surveys.',403);
  const prior=(await db.query<SurveyRow>('SELECT id,site_id,check_key,finding,note,version,created_at FROM site_survey_events WHERE site_id=$1 AND check_key=$2 ORDER BY version DESC LIMIT 1',[siteId,input.checkKey])).rows[0];
  if((prior?.version??0)!==input.expectedVersion)throw new InputError('Survey changed. Refresh before submitting.',409);
  if(prior&&prior.finding===input.finding&&prior.note===input.note)return {survey:renderSiteSurvey(prior),unchanged:true,live:false,networkActivated:false};
  const inserted=(await db.query<SurveyRow>(`INSERT INTO site_survey_events(site_id,organization_id,actor_id,check_key,finding,note,version)
  VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,site_id,check_key,finding,note,version,created_at`,
  [siteId,organizationId,principal.customerId,input.checkKey,input.finding,input.note,input.expectedVersion+1])).rows[0];
  await db.query("INSERT INTO audit_events(actor_id,organization_id,action,entity_type,entity_id,metadata) VALUES($1,$2,'console.site.survey','site',$3,$4::jsonb)",[principal.customerId,organizationId,siteId,JSON.stringify({checkKey:input.checkKey,finding:input.finding,version:inserted.version,selfReported:true})]);
  return {survey:renderSiteSurvey(inserted),unchanged:false,live:false,networkActivated:false};
 });
}
