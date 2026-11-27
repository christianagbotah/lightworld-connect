import { InputError } from './auth-policy.ts';

export type HardwareInventoryInput={
  model:string;serialNumber:string;baseMac:string;source:'device_label'|'routerboard_screen';
  note:string;expectedVersion:number;
};

export function validateHardwareInventory(raw:Record<string,unknown>):HardwareInventoryInput {
  const model=raw.model;
  if(typeof model!=='string' || model!==model.trim()
    || model.length<3 || model.length>80
    || !/^[A-Za-z0-9][A-Za-z0-9 .+_()/:-]{2,79}$/.test(model)){
    throw new InputError('Enter a valid MikroTik model (3–80 printable characters).');
  }
  const serial=raw.serialNumber;
  if(typeof serial!=='string' || !/^[A-Za-z0-9][A-Za-z0-9/-]{5,39}$/.test(serial)){
    throw new InputError('Enter a serial number of 6–40 letters, digits, slash or dash.');
  }
  const mac=raw.baseMac;
  if(typeof mac!=='string' ||
    !/^[0-9A-Fa-f]{2}([:-][0-9A-Fa-f]{2}){5}$/.test(mac)){
    throw new InputError('Enter a six-byte physical interface MAC address.');
  }
  const normalizedMac=mac.replaceAll('-',':').toUpperCase();
  const bytes=normalizedMac.split(':').map(x=>Number.parseInt(x,16));
  // Locally administered MACs can be software-assigned, not physical label proof;
  // reject them alongside multicast/broadcast and all-zero addresses.
  if((bytes[0]&3)!==0 || bytes.every(x=>x===0)
    || bytes.every(x=>x===255)){
    throw new InputError('Use a globally assigned, unicast physical interface MAC address.');
  }
  if(raw.source!=='device_label' && raw.source!=='routerboard_screen'){
    throw new InputError('Choose the source of the reported hardware identity.');
  }
  const note=raw.note;
  if(typeof note!=='string'||note!==note.trim()||note.length<20||note.length>400
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(note)
    || /(?:password|secret|api\s*key|token|private\s*key)\s*[:=]/i.test(note)){
    throw new InputError('Provide a 20–400 character single-line observation without credentials.');
  }
  if(typeof raw.expectedVersion!=='number'
    || !Number.isSafeInteger(raw.expectedVersion) || raw.expectedVersion<0
    || raw.expectedVersion>=1000000){
    throw new InputError('Refresh the hardware record before editing.',409);
  }
  return {model,serialNumber:serial.toUpperCase(),baseMac:normalizedMac,
    source:raw.source,note,expectedVersion:raw.expectedVersion};
}
