import { InputError } from './auth-policy.ts';
export const surveyKeys=['host_permission','backhaul_feasibility','power_feasibility','rf_coverage','installation_safety','community_demand'] as const;
export type SurveyKey=typeof surveyKeys[number];
export type SurveyFinding='not_assessed'|'reported_suitable'|'reported_blocked';
export function validateSiteSurvey(raw:Record<string,unknown>) {
 if(typeof raw.checkKey!=='string'||!surveyKeys.includes(raw.checkKey as SurveyKey))throw new InputError('Choose a supported survey item.');
 if(raw.finding!=='not_assessed'&&raw.finding!=='reported_suitable'&&raw.finding!=='reported_blocked')throw new InputError('Choose a reported finding.');
 if(typeof raw.expectedVersion!=='number'||!Number.isSafeInteger(raw.expectedVersion)||raw.expectedVersion<0||raw.expectedVersion>=1000000)throw new InputError('Refresh the survey before submitting.',409);
 if(typeof raw.note!=='string'||raw.note!==raw.note.trim()||raw.note.length<15||raw.note.length>500||/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw.note)||/(?:password|secret|token|api\s*key|private\s*key)\s*[:=]/i.test(raw.note))throw new InputError('Enter a single-line observation of 15–500 characters, without credentials.');
 return {checkKey:raw.checkKey as SurveyKey,finding:raw.finding as SurveyFinding,expectedVersion:raw.expectedVersion,note:raw.note};
}
