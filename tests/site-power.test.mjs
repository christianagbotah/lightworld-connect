import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateSitePower} from '../src/lib/site-power.ts';
const base={terminalWatts:75,gatewayWatts:15,accessPointCount:2,accessPointWatts:15,auxiliaryWatts:0,backupHours:12,batteryVoltage:24,usableBatteryPercent:80,systemEfficiencyPercent:80,peakSunHours:5};
test('continuous network load, battery derating and solar daily energy',()=>{
 const r=estimateSitePower(base);
 assert.equal(r.loadWatts,120);assert.equal(r.dailyWh,2880);assert.equal(r.batteryWh,2250);assert.equal(r.batteryAh,94);assert.equal(r.solarWatts,720);
 assert.equal(r.electricalDesignVerified,false);assert.equal(r.installationAuthorized,false);
});
test('larger site scales and rounds conservative estimates upward',()=>{
 const r=estimateSitePower({...base,accessPointCount:3,auxiliaryWatts:1});
 assert.equal(r.loadWatts,136);assert.equal(r.dailyWh,3264);assert.equal(r.batteryWh,2550);assert.equal(r.batteryAh,107);assert.equal(r.solarWatts,816);
});
test('invalid voltage, zero denominators, fractional and nonfinite values fail closed',()=>{
 for(const patch of [{batteryVoltage:36},{peakSunHours:0},{systemEfficiencyPercent:0},{usableBatteryPercent:101},{gatewayWatts:NaN},{accessPointCount:1.5},{backupHours:169}])assert.throws(()=>estimateSitePower({...base,...patch}));
});
