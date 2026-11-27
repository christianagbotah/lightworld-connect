import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  validateGatewayChecklistReview,checklistEvidenceHash,checklistCanBeAccepted,
} from '../src/lib/gateway-checklist-policy.ts';
const keys=['physical_installation','power_backup','guest_isolation','radius_lab','traffic_lab'];
const evidence=(actorId=randomUUID())=>keys.map((checkKey,index)=>({
  checkKey,reportedStatus:'reported_pass',version:index+1,actorId,
}));

test('checklist review accepts only a printable version-bound review reason',()=>{
  const good={decision:'accepted',expectedVersion:0,
    note:'Site-level gateway documentation was reviewed and accepted; this is not a hardware test.'};
  assert.deepEqual(validateGatewayChecklistReview(good),good);
  for(const changed of [
    {decision:'certified'}, {decision:'paired'}, {expectedVersion:-1},
    {expectedVersion:1.5},{expectedVersion:1000000},{expectedVersion:'0'},
    {note:'short'},{note:' Valid review reason with leading space'},
    {note:'Valid credential entry token: a-b-c'},
    {note:'Invalid review note \u2028 hidden separator'},
    {note:'Review note with invisible \u200b data'},
  ])assert.throws(()=>validateGatewayChecklistReview({...good,...changed}));
});
test('all five field reports must pass, with different reviewer than any reporter',()=>{
  const person=randomUUID();
  const items=evidence(person);
  assert.equal(checklistCanBeAccepted(items,randomUUID()).accepted,true);
  assert.equal(checklistCanBeAccepted(items,person).accepted,false);
  assert.equal(checklistCanBeAccepted(items.slice(1),randomUUID()).accepted,false);
  assert.equal(checklistCanBeAccepted(items.map((x,i)=>i===3?{...x,reportedStatus:'reported_fail'}:x),randomUUID()).accepted,false);
});
test('review digest is deterministic by key and changes when field versions or statuses change',()=>{
  const items=evidence();
  const hash=checklistEvidenceHash(items);
  assert.match(hash,/^[a-f0-9]{64}$/);
  assert.equal(hash,checklistEvidenceHash([...items].reverse()));
  assert.notEqual(hash,checklistEvidenceHash(items.map((x,i)=>i===2?{...x,version:x.version+1}:x)));
  assert.notEqual(hash,checklistEvidenceHash(items.map((x,i)=>i===0?{...x,reportedStatus:'reported_fail'}:x)));
  assert.throws(()=>checklistEvidenceHash([...items,items[0]]));
});
