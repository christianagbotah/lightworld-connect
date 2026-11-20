#!/usr/bin/env node
/**
 * ONLY for offline software-key lab fixtures; never for RouterOS attestation.
 * Never log private keys or save them inside the application checkout.
 *
 * new  : node scripts/lab-ed25519-fixture.mjs new /private/offline/lwc-lab.pem
 * sign : node scripts/lab-ed25519-fixture.mjs sign /private/offline/lwc-lab.pem < challenge.txt
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign as signEd } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const [, , command, pathname] = process.argv;
const file=pathname?resolve(pathname):'';
const checkout=resolve(process.cwd());
if(!['new','sign'].includes(command) || !file ||
  file===checkout || file.startsWith(checkout+sep)){
  console.error('Lab fixture usage: new|sign <private-key-file-outside-repository>');
  process.exit(2);
}
if(command==='new'){
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const pem=privateKey.export({format:'pem',type:'pkcs8'});
  // O_EXCL prevents accidental overwrites of another lab key.
  writeFileSync(file,pem,{mode:0o600,flag:'wx'});
  const publicDer=publicKey.export({format:'der',type:'spki'});
  console.log(JSON.stringify({labOnly:true,physicalDeviceVerified:false,
    publicKeySpkiBase64:publicDer.toString('base64'),
    keySha256:createHash('sha256').update(publicDer).digest('hex'),
    privateKeySavedTo:file}));
}else{
  const metadata=statSync(file);
  if((metadata.mode & 0o077)!==0 || !metadata.isFile()){
    console.error('Refusing to load an unprotected or non-regular LAB key file (require chmod 600).');
    process.exit(2);
  }
  const privateKey=createPrivateKey(readFileSync(file));
  if(privateKey.asymmetricKeyType!=='ed25519')throw Error('Only an offline lab Ed25519 key is supported.');
  let challenge='';
  for await(const chunk of process.stdin){
    challenge+=chunk.toString();
    if(challenge.length>1024)throw Error('Lab challenge is too large.');
  }
  // A trailing newline from a text-file editor is NOT part of the
  // canonical signed message. Do not otherwise trim/rewrite bytes.
  if(challenge.endsWith('\r\n'))challenge=challenge.slice(0,-2);
  else if(challenge.endsWith('\n'))challenge=challenge.slice(0,-1);
  if(!challenge.startsWith('LWC-LAB-KEY-POSSESSION-V1|') ||
    challenge.split('|').length!==9 ||
    /[\r\n\0]/.test(challenge)){
    throw Error('Invalid canonical laboratory challenge.');
  }
  const signature=signEd(null,Buffer.from(challenge,'utf8'),privateKey);
  console.log(JSON.stringify({labOnly:true,
    physicalDeviceVerified:false,
    signatureBase64:signature.toString('base64')}));
}
