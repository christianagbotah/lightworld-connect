import { createHash } from 'node:crypto';
import { InputError } from './auth-policy.ts';
import { gatewayFieldCheckKeys, type GatewayFieldCheckKey } from './gateway-field-policy.ts';

export type ChecklistEvidence = {
  checkKey:GatewayFieldCheckKey;
  reportedStatus:'not_tested'|'reported_pass'|'reported_fail';
  version:number;
  actorId:string;
};
export type ChecklistDecision = 'accepted'|'rejected';

export function validateGatewayChecklistReview(input:Record<string,unknown>):{
  decision:ChecklistDecision;note:string;expectedVersion:number;
} {
  if(input.decision!=='accepted' && input.decision!=='rejected'){
    throw new InputError('Select accept or reject for the documentation checklist.');
  }
  if(typeof input.expectedVersion!=='number' ||
    !Number.isSafeInteger(input.expectedVersion) ||
    input.expectedVersion<0 || input.expectedVersion>=1000000){
    throw new InputError('Refresh the gateway review before submitting.',409);
  }
  const note=input.note;
  if(typeof note!=='string' || note!==note.trim()
    || note.length<20 || note.length>500
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(note)){
    throw new InputError('Provide a single-line, printable review reason of 20–500 characters.');
  }
  if(/(?:password|secret|api\s*key|token|private\s*key)\s*[:=]/i.test(note)){
    throw new InputError('Do not include passwords, credentials or keys in reviews.');
  }
  return {decision:input.decision,note,expectedVersion:input.expectedVersion};
}

export function checklistEvidenceHash(evidence:ChecklistEvidence[]):string {
  const unique=new Set<GatewayFieldCheckKey>();
  for(const item of evidence){
    if(!gatewayFieldCheckKeys.includes(item.checkKey) ||
      unique.has(item.checkKey) || !Number.isSafeInteger(item.version) || item.version<1 ||
      !['not_tested','reported_pass','reported_fail'].includes(item.reportedStatus)){
      throw new InputError('Invalid or repeated checklist evidence.');
    }
    unique.add(item.checkKey);
  }
  // Actor IDs intentionally excluded from public fingerprint: the immutable
  // field record version already binds its author and reported observation.
  const normalized=evidence.map(item=>({
    key:item.checkKey,version:item.version,status:item.reportedStatus,
  })).sort((a,b)=>a.key.localeCompare(b.key,'en'));
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export function checklistCanBeAccepted(
  evidence:ChecklistEvidence[],reviewerId:string,
):{accepted:boolean;reason:string} {
  const found=new Map(evidence.map(x=>[x.checkKey,x]));
  if(gatewayFieldCheckKeys.some(key=>found.get(key)?.reportedStatus!=='reported_pass')){
    return {accepted:false,reason:'All five latest self-reported field checks must show reported pass.'};
  }
  if(evidence.some(item=>item.actorId===reviewerId)){
    return {accepted:false,reason:'A different platform reviewer must assess reports submitted by another person.'};
  }
  return {accepted:true,reason:'All documentation prerequisites are present.'};
}
