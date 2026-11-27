// Read-only summary of partner-reported observations. Never authorizes a site.
export const surveyKeys = [
  'host_permission','backhaul_feasibility','power_feasibility',
  'rf_coverage','installation_safety','community_demand',
] as const;
export type SurveyKey = typeof surveyKeys[number];

type Observation = {checkKey:string; finding:string; version:number};

export function summarizeSiteSurvey(rows: readonly Observation[] = []) {
  const suitable: SurveyKey[] = [];
  const blocked: SurveyKey[] = [];
  const outstanding: SurveyKey[] = [];
  for (const key of surveyKeys) {
    const matches = rows.filter(row => row.checkKey === key);
    // Ambiguous or invalid evidence is never counted as suitable.
    if (matches.some(row => !Number.isSafeInteger(row.version) || row.version < 1)) {
      outstanding.push(key);
      continue;
    }
    const latest = Math.max(0,...matches.map(row => row.version));
    const current = matches.filter(row => row.version === latest);
    if (current.length !== 1) outstanding.push(key);
    else if (current[0].finding === 'reported_blocked') blocked.push(key);
    else if (current[0].finding === 'reported_suitable') suitable.push(key);
    else outstanding.push(key);
  }
  const state = blocked.length ? 'Reported blockers'
    : outstanding.length ? 'Survey incomplete' : 'All observations reported suitable';
  return {suitable,blocked,outstanding,state,installationAuthorized:false as const,
    networkActivated:false as const, independentReviewRequired:true as const};
}
