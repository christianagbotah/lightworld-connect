import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHardwareInventory } from '../src/lib/gateway-hardware-policy.ts';

const input=()=>({
  model:'hAP ax3',serialNumber:'6737057562dd',baseMac:'00:0c:42:00:be:4a',
  source:'device_label',expectedVersion:0,
  note:'Technician copied model, serial and MAC from the equipment sticker.',
});

test('claimed MikroTik identity normalizes serial and globally assigned MAC',()=>{
  const x=validateHardwareInventory(input());
  assert.equal(x.serialNumber,'6737057562DD');
  assert.equal(x.baseMac,'00:0C:42:00:BE:4A');
  assert.equal(x.model,'hAP ax3');
  assert.equal(x.source,'device_label');
  assert.equal(validateHardwareInventory({...input(),
    baseMac:'00-0c-42-00-be-4a',source:'routerboard_screen'}).baseMac,
    '00:0C:42:00:BE:4A');
});
test('reject spoofable invalid physical MACs, malformed serials and credentials',()=>{
  for(const bad of [
    {baseMac:'ff:ff:ff:ff:ff:ff'},
    {baseMac:'00:00:00:00:00:00'},
    {baseMac:'01:00:5e:00:00:01'},
    {baseMac:'02:0c:42:00:be:4a'},
    {baseMac:'00:0c:42:00:be:zz'},
    {baseMac:'00:0c:42:00:be'},
    {serialNumber:'ABC'},
    {serialNumber:'HW SN 12345'},
    {serialNumber:'ABC123\u202e'},
    {model:'router\nname'},
    {model:' '},
    {source:'verified'},
    {source:'trusted_firmware'},
    {expectedVersion:-1},
    {expectedVersion:'0'},
    {expectedVersion:1.5},
    {note:'secret: real-mikrotik-credential'},
    {note:'Observation with \u200b invisible marker included'},
    {note:'short'},
  ]) assert.throws(()=>validateHardwareInventory({...input(),...bad}),
    undefined,JSON.stringify(bad));
});
