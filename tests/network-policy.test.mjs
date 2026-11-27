import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePilotSite, validateProposedGateway, validatePilotSiteReview, validateSiteFeasibility } from '../src/lib/network-policy.ts';

test('pilot site registration validates exact location and starts pending', () => {
  const input = { name:' Accra Central  ',addressText:' 19 Independence Avenue, Accra ',
    region:' Greater Accra ',countryCode:'GH',latitude:5.557123456,longitude:-0.19212345,
    approvalStatus:'approved',networkActivated:true };
  const parsed=validatePilotSite(input);
  assert.deepEqual(parsed,{
    name:'Accra Central',addressText:'19 Independence Avenue, Accra',
    region:'Greater Accra',countryCode:'GH',latitude:5.5571235,longitude:-0.1921234,
  });
  assert.deepEqual(validatePilotSite({name:'Kumasi Pilot',addressText:'Adum, Kumasi, Ghana',
    region:'Ashanti'}),{
    name:'Kumasi Pilot',addressText:'Adum, Kumasi, Ghana',region:'Ashanti',countryCode:'GH',
    latitude:null,longitude:null,
  });
  assert.throws(()=>validatePilotSite({...input,latitude:91}),/latitude/);
  assert.throws(()=>validatePilotSite({...input,longitude:-181}),/longitude/);
  assert.throws(()=>validatePilotSite({...input,longitude:null}),/both/);
  assert.throws(()=>validatePilotSite({...input,countryCode:'ghana'}),/country/);
  assert.throws(()=>validatePilotSite({...input,name:'\u0000bad'}),/printable/);
  assert.throws(()=>validatePilotSite({...input,latitude:'5.56'}),/latitude/);
  for (const invisible of ['\u202e', '\u200b', '\u2066', '\u0085', '\ufeff', '\u061c', '\u180e', '\ud800', '\n', '\r', '\t']) {
    assert.throws(()=>validatePilotSite({...input,name:'Central'+invisible+'Router'}),/printable/);
    assert.throws(()=>validatePilotSite({...input,name:invisible+'Central Router'}),/printable/);
    assert.throws(()=>validatePilotSite({...input,name:'Central Router'+invisible}),/printable/);
    assert.throws(()=>validatePilotSite({...input,addressText:'Central'+invisible+' Avenue, Accra'}),/printable/);
  }
});

test('gateway proposals do not accept network activation or credentials', () => {
  const parsed=validateProposedGateway({
    nasId:'LWC-ACC-GW-001',publicLabel:' Pilot Router 1 ',
    gatewayType:'mikrotik',status:'active',vpnIdentity:'live-secret',
  });
  assert.deepEqual(parsed,{nasId:'LWC-ACC-GW-001',publicLabel:'Pilot Router 1',gatewayType:'mikrotik'});
  assert.throws(()=>validateProposedGateway({nasId:'not valid spaces'}),/NAS ID/);
  assert.throws(()=>validateProposedGateway({nasId:'admin;DROP TABLE'}),/NAS ID/);
  assert.throws(()=>validateProposedGateway({nasId:'LWC12',gatewayType:'cisco'}),/MikroTik/);
  assert.equal(validateProposedGateway({nasId:'gw-region-0001'}).publicLabel,null);
  assert.throws(()=>validateProposedGateway({nasId:'gw-region-0001',publicLabel:'Router\u202e001'}),/printable/);
  assert.throws(()=>validateProposedGateway({nasId:'gw-region-0001',publicLabel:'Router\u200b001'}),/printable/);
  assert.throws(()=>validateProposedGateway({nasId:'gw-region-0001',publicLabel:'\ufeffRouter'}),/printable/);
  assert.throws(()=>validateProposedGateway({nasId:'gw-region-0001',publicLabel:'Router\n'}),/printable/);
});

test('site review decisions reject unsafe transitions and hidden characters', () => {
  const reason='Survey photos and power infrastructure independently reviewed.';
  assert.deepEqual(validatePilotSiteReview({
    expectedStatus:'pending',status:'approved',note:'  '+reason+'  ',
  }),{expectedStatus:'pending',status:'approved',note:reason});
  assert.equal(validatePilotSiteReview({
    expectedStatus:'pending',status:'suspended',note:reason,
  }).status,'suspended');
  assert.equal(validatePilotSiteReview({
    expectedStatus:'approved',status:'suspended',note:reason,
  }).status,'suspended');
  assert.equal(validatePilotSiteReview({
    expectedStatus:'suspended',status:'pending',note:reason,
  }).status,'pending');
  assert.throws(()=>validatePilotSiteReview({
    expectedStatus:'suspended',status:'approved',note:reason,
  }),/pending before approval/);
  assert.throws(()=>validatePilotSiteReview({
    expectedStatus:'approved',status:'pending',note:reason,
  }),/Invalid review transition/);
  assert.throws(()=>validatePilotSiteReview({
    expectedStatus:'active',status:'approved',note:reason,
  }),/valid review decision/);
  assert.throws(()=>validatePilotSiteReview({
    expectedStatus:'pending',status:'active',note:reason,
  }),/valid review decision/);
  assert.throws(()=>validatePilotSiteReview({
    expectedStatus:'pending',status:'approved',note:'short',
  }),/printable/);
  for(const control of ['\u200b','\u202e','\u2066','\u061c','\u180e','\ud800','\n','\t','\r']) {
    assert.throws(()=>validatePilotSiteReview({
      expectedStatus:'pending',status:'approved',note:reason+control,
    }),/printable/);
  }
});


test('site feasibility preserves proposed inputs without approving any service',()=>{
  assert.deepEqual(validateSiteFeasibility({}),{siteKind:'unspecified',proposedBackhaul:'unknown',proposedPower:'unknown',estimatedPeakUsers:null});
  assert.deepEqual(validateSiteFeasibility({siteKind:'rural_community',proposedBackhaul:'satellite',proposedPower:'solar_battery',estimatedPeakUsers:250,networkActivated:true}),{siteKind:'rural_community',proposedBackhaul:'satellite',proposedPower:'solar_battery',estimatedPeakUsers:250});
  for(const bad of [{siteKind:'invalid'},{proposedBackhaul:'verified'},{proposedPower:'active'},{estimatedPeakUsers:'250'},{estimatedPeakUsers:0},{estimatedPeakUsers:10001},{estimatedPeakUsers:1.5},{estimatedPeakUsers:NaN}])
    assert.throws(()=>validateSiteFeasibility(bad));
});
