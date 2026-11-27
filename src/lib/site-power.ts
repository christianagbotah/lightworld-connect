import { InputError } from './auth-policy.ts';

export type SitePowerInput = {
  terminalWatts: number; gatewayWatts: number; accessPointCount: number;
  accessPointWatts: number; auxiliaryWatts: number; backupHours: number;
  batteryVoltage: number; usableBatteryPercent: number; systemEfficiencyPercent: number;
  peakSunHours: number;
};
function bounded(value:number,min:number,max:number,label:string):number {
  if(!Number.isSafeInteger(value)||value<min||value>max)
    throw new InputError(label+' must be a whole number from '+min+' to '+max+'.');
  return value;
}
export function estimateSitePower(input:SitePowerInput) {
  const terminal=bounded(input.terminalWatts,0,2000,'Terminal watts');
  const gateway=bounded(input.gatewayWatts,1,500,'Gateway watts');
  const count=bounded(input.accessPointCount,1,500,'Access point count');
  const ap=bounded(input.accessPointWatts,1,250,'Access point watts');
  const auxiliary=bounded(input.auxiliaryWatts,0,5000,'Auxiliary watts');
  const backup=bounded(input.backupHours,1,168,'Backup hours');
  const volts=bounded(input.batteryVoltage,12,48,'Battery voltage');
  if(![12,24,48].includes(volts))throw new InputError('Choose 12, 24 or 48 volts.');
  const usable=bounded(input.usableBatteryPercent,10,100,'Usable battery percentage');
  const efficiency=bounded(input.systemEfficiencyPercent,10,100,'System efficiency');
  const sun=bounded(input.peakSunHours,1,10,'Peak sun hours');
  const loadWatts=terminal+gateway+count*ap+auxiliary;
  const dailyWh=loadWatts*24;
  const batteryWh=Math.ceil(loadWatts*backup*10000/(usable*efficiency));
  const solarWatts=Math.ceil(dailyWh*100/(sun*efficiency));
  return {loadWatts,dailyWh,batteryWh,batteryAh:Math.ceil(batteryWh/volts),solarWatts,
    estimateOnly:true as const, electricalDesignVerified:false as const,
    installationAuthorized:false as const};
}
