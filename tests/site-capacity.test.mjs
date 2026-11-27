import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateSiteCapacity } from '../src/lib/site-capacity.ts';
const input={peakUsers:100,concurrentPercent:40,perUserMbps:2,usableBackhaulMbps:100,reservePercent:20,usersPerAccessPoint:25};
test('capacity planner reserves headroom and computes simultaneous users and AP capacity',()=>{
  const r=estimateSiteCapacity(input);
  assert.equal(r.concurrentUsers,40); assert.equal(r.requiredMbps,80);
  assert.equal(r.availableMbps,80); assert.equal(r.minimumBackhaulMbps,100);
  assert.equal(r.estimatedAccessPoints,2); assert.equal(r.meetsIllustrativeDemand,true);
  assert.equal(r.coverageVerified,false); assert.equal(r.installationAuthorized,false);
});
test('rounds up demand, down capacity and reports shortfall',()=>{
  const r=estimateSiteCapacity({...input,peakUsers:101,usableBackhaulMbps:79});
  assert.equal(r.concurrentUsers,41); assert.equal(r.availableMbps,63);
  assert.equal(r.capacityGapMbps,19); assert.equal(r.minimumBackhaulMbps,103);
});
test('rejects invalid, fractional, nonfinite and unbounded assumptions',()=>{
  for(const patch of [{peakUsers:0},{concurrentPercent:101},{perUserMbps:NaN},{reservePercent:100},{usersPerAccessPoint:0},{usableBackhaulMbps:1.5},{peakUsers:10001}])
    assert.throws(()=>estimateSiteCapacity({...input,...patch}));
});
