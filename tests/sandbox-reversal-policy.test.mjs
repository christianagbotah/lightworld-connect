import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateSandboxReversal } from '../src/lib/sandbox-reversal-policy.ts';

const good=()=>({
  eventId:randomUUID(),originalJournalId:randomUUID(),
  amountPesewas:2500,currency:'GHS',reason:'Synthetic internal approval reversal for laboratory testing.',
});
test('synthetic reversal validates source, exact money and auditable reason',()=>{
  const expected=good();
  assert.deepEqual(validateSandboxReversal(expected),expected);
  for(const change of [
    {eventId:'invalid'},{originalJournalId:'not-a-journal'},{amountPesewas:-1},
    {amountPesewas:0},{amountPesewas:-0},
    {amountPesewas:2.5},{amountPesewas:Number.MAX_SAFE_INTEGER+1},
    {amountPesewas:'2500'},{currency:'USD'},{currency:'GHC'},
    {reason:'too short'},{reason:' reason with an outer space '},
    {reason:'Valid test text\nwith a control'},{reason:'Valid test text\u202ehidden bidi'},
    {reason:'Valid test text\u200bhidden zero-width'},
    {reason:'Valid test text\u2028hidden line separator'},
    {reason:'Valid test text\u2029hidden paragraph separator'},
  ]){
    assert.throws(()=>validateSandboxReversal({...expected,...change}));
  }
});
