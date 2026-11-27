import test from 'node:test';
import assert from 'node:assert/strict';
import {surveyKeys,summarizeSiteSurvey} from '../src/lib/site-survey-summary.ts';

const row=(checkKey,finding='reported_suitable',version=1)=>({checkKey,finding,version});
test('empty survey is incomplete',()=>{
 const s=summarizeSiteSurvey();
 assert.equal(s.outstanding.length,6);
 assert.equal(s.state,'Survey incomplete');
});
test('blocked overrides incomplete and current version overrides old',()=>{
 const s=summarizeSiteSurvey([row('power_feasibility'),row('power_feasibility','reported_blocked',2),row('host_permission')]);
 assert.deepEqual(s.blocked,['power_feasibility']);
 assert.deepEqual(s.suitable,['host_permission']);
 assert.equal(s.outstanding.length,4);
 assert.equal(s.state,'Reported blockers');
});
test('all suitable is documentation only, never authorization',()=>{
 const s=summarizeSiteSurvey(surveyKeys.map(key=>row(key)));
 assert.equal(s.suitable.length,6);
 assert.equal(s.installationAuthorized,false);
 assert.equal(s.networkActivated,false);
 assert.equal(s.independentReviewRequired,true);
});
test('duplicate latest evidence and invalid versions fail closed',()=>{
 const s=summarizeSiteSurvey([row('host_permission'),row('host_permission'),row('rf_coverage','reported_suitable',0),row('unknown')]);
 assert.equal(s.suitable.length,0);
 assert.equal(s.outstanding.length,6);
});
test('unrecognized finding cannot increase readiness',()=>{
 const s=summarizeSiteSurvey([row('host_permission','approved')]);
 assert.equal(s.outstanding.length,6);
});
