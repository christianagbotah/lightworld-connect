import test from 'node:test';
import assert from 'node:assert/strict';
import {surveyKeys,validateSiteSurvey} from '../src/lib/site-survey-policy.ts';
const valid={checkKey:'backhaul_feasibility',finding:'reported_suitable',expectedVersion:0,note:'Proposed satellite path requires measurement.'};
test('all six survey topics accept bounded observations only',()=>{
 for(const checkKey of surveyKeys)assert.deepEqual(validateSiteSurvey({...valid,checkKey,networkActivated:true}),{...valid,checkKey});
});
test('invalid findings, versions, credentials and control characters are rejected',()=>{
 for(const patch of [{checkKey:'activate'},{finding:'approved'},{expectedVersion:-1},{expectedVersion:1.5},{expectedVersion:1000000},{note:'password: test data do not save'},{note:'short'},{note:'Observation with\nline break'},{note:'x'.repeat(501)}])assert.throws(()=>validateSiteSurvey({...valid,...patch}));
});
