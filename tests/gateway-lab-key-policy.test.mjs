import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,generateKeyPairSync,sign } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import {
  parseLabEd25519PublicKey,labChallengeMessage,
  validateLabSignaturePayload,compareChallengeDigest,verifyLabSignature,
} from '../src/lib/gateway-lab-key-policy.ts';

const pair=()=>generateKeyPairSync('ed25519');
test('Ed25519 lab key format rejects private keys and noncanonical public keys',()=>{
  const {publicKey,privateKey}=pair();
  const encoded=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const record=parseLabEd25519PublicKey(encoded);
  assert.equal(record.keyBase64,encoded);
  assert.equal(record.sha256,createHash('sha256').update(Buffer.from(encoded,'base64')).digest('hex'));
  for(const bad of [
    privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),
    encoded.slice(0,-1)+'$',encoded+'=',encoded.slice(1),
    'A'.repeat(60),'',null,123,'too short',
  ])assert.throws(()=>parseLabEd25519PublicKey(bad));
});
test('bound one-time lab challenge has exact signature verification',()=>{
  const {publicKey,privateKey}=pair();
  const encoded=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const input={
    organizationId:randomUUID(),siteId:randomUUID(),gatewayId:randomUUID(),
    hardwareVersion:4,checklistVersion:6,siteReviewVersion:2,
    keySha256:parseLabEd25519PublicKey(encoded).sha256,
  };
  const challenge=labChallengeMessage({...input,nonce:'A'.repeat(43)});
  const same=labChallengeMessage({...input,nonce:'A'.repeat(43)});
  assert.equal(challenge.sha256,same.sha256);
  assert.ok(compareChallengeDigest(challenge.text,challenge.sha256));
  assert.equal(compareChallengeDigest(challenge.text+'!',challenge.sha256),false);
  const signature=sign(null,Buffer.from(challenge.text),privateKey);
  const payload=validateLabSignaturePayload({
    challengeId:randomUUID(),challengeText:challenge.text,
    signatureBase64:signature.toString('base64'),
  });
  assert.equal(verifyLabSignature(payload.challengeText,encoded,payload.signature),true);
  assert.equal(verifyLabSignature(payload.challengeText+'!',encoded,payload.signature),false);
  const different=pair().publicKey.export({type:'spki',format:'der'}).toString('base64');
  assert.equal(verifyLabSignature(payload.challengeText,different,payload.signature),false);
  const changed=labChallengeMessage({...input,hardwareVersion:5,nonce:'A'.repeat(43)});
  assert.notEqual(challenge.sha256,changed.sha256);
  assert.notEqual(challenge.sha256,labChallengeMessage({...input,siteReviewVersion:3,nonce:'A'.repeat(43)}).sha256);
  assert.notEqual(challenge.sha256,labChallengeMessage({...input,nonce:'B'.repeat(43)}).sha256);
});
test('invalid lab proof signatures and challenge requests fail closed',()=>{
  const {publicKey,privateKey}=pair();
  const encoded=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const keySha256=parseLabEd25519PublicKey(encoded).sha256;
  const input={organizationId:randomUUID(),siteId:randomUUID(),gatewayId:randomUUID(),
    hardwareVersion:1,checklistVersion:1,siteReviewVersion:1,keySha256};
  const message=labChallengeMessage(input).text;
  const sig=sign(null,Buffer.from(message),privateKey).toString('base64');
  for(const bad of [
    {challengeId:'bad'}, {challengeText:'x'},
    {challengeText:message+'\n'}, {signatureBase64:'bad'},
    {signatureBase64:sig.slice(0,-2)+'$$'},
    {signatureBase64:sig+'a'},
  ])assert.throws(()=>validateLabSignaturePayload({
    challengeId:randomUUID(),challengeText:message,signatureBase64:sig,...bad,
  }));
  for(const bad of [
    {hardwareVersion:0},{siteReviewVersion:-1},
    {organizationId:'invalid'},{keySha256:'invalid'},{nonce:'short'},
  ])assert.throws(()=>labChallengeMessage({...input,...bad}));
});
