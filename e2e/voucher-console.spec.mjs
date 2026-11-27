import {test,expect} from '@playwright/test';
const org='10000000-0000-4000-8000-000000000001';
const customer='10000000-0000-4000-8000-000000000002';
const flags={developmentOnly:true,paymentVerified:false,voucherIssued:false,networkActivated:false};
async function setup(page,role,{initialReview}={}){
 const organization={id:org,name:'Fixture partner',kind:'partner',status:'pending',contactEmail:null,websiteUrl:null,supportPhone:null,addressText:null,role,createdAt:'2026-01-01T00:00:00Z'};
 const requests=[];
 const fixtureDraft={id:'10000000-0000-4000-8000-000000000003',quantity:50,unitPricePesewas:500,allowanceMiB:1024,validityMinutes:1440,commissionBps:1250,grossPesewas:'25000',commissionPesewas:'3125',netPesewas:'21875',createdAt:'2026-01-01T00:00:00Z'};
 let drafts=initialReview?[fixtureDraft]:[];
 let reviewState=initialReview||'draft';
 const reviewRequests=[];
 const stockRequests=[];
 const stockFlags={...flags,stockIsRehearsal:true,deliveryPerformed:false};
 let stockVersion=0;
 const stockReceipts=new Map();
 let allocations=[];
 const stockAgent={id:'10000000-0000-4000-8000-000000000099',code:'ACCRA-099',label:'Market kiosk'};
 const reviewFlags={...flags,approvalIsRehearsal:true,issuanceAuthorized:false};
 let agents=[];
 const agentFlags={developmentOnly:true,commercialSalesEnabled:false,payoutEnabled:false,networkActivated:false};
 await page.route('**/api/console/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/console/self')return route.fulfill({json:{principal:{customerId:customer,email:'fixture@example.invalid',displayName:'Fixture user',platformAdmin:role==='platform_admin',recentlyAuthenticated:true,memberships:[{organizationId:org,organizationName:organization.name,role}]}}});
  if(path==='/api/console/organizations')return route.fulfill({json:{organizations:[organization]}});
  if(path.endsWith('/sites'))return route.fulfill({json:{sites:[]}});
  if(path.endsWith('/members'))return route.fulfill({json:{members:[]}});
  if(path.endsWith('/stock')){
   if(reviewState!=='approved')return route.fulfill({status:409,json:{error:'Approved rehearsal required'}});
   if(route.request().method()==='GET'){
    const sum=state=>allocations.filter(a=>a.state===state).reduce((n,a)=>n+a.quantity,0);
    const reserved=sum('reserved'),uncertain=sum('uncertain'),delivered=sum('delivered'),released=sum('released'),retired=sum('retired');
    return route.fulfill({json:{...stockFlags,version:stockVersion,approvedQuantity:50,available:50-reserved-uncertain-delivered-retired,reserved,uncertain,delivered,released,retired,allocationCount:allocations.length,allocations,eligibleAgents:[stockAgent],historyLimit:50,agentLimit:50}});
   }
   const payload=route.request().postDataJSON();
   stockRequests.push(payload);
   const previous=stockReceipts.get(payload.requestId);
   if(previous){
    if(JSON.stringify(previous.payload)!==JSON.stringify(payload))return route.fulfill({status:409,json:{error:'Request conflict'}});
    return route.fulfill({status:200,json:{...previous.body,replayed:true}});
   }
   if(payload.expectedVersion!==stockVersion)return route.fulfill({status:409,json:{error:'Stock version changed'}});
   stockVersion++;
   const state=({reserve:'reserved',release:'released',mark_uncertain:'uncertain',confirm_delivery:'delivered',retire:'retired'})[payload.action];
   if(payload.action==='reserve')allocations.push({id:payload.allocationId,quantity:payload.quantity,agentCode:stockAgent.code,agentLabel:stockAgent.label,state,latestVersion:stockVersion});
   else allocations=allocations.map(a=>a.id===payload.allocationId?{...a,state,latestVersion:stockVersion}:a);
   const body={...stockFlags,state,version:stockVersion,eventId:'fixture-stock-event-'+stockVersion,allocationId:payload.allocationId,replayed:false};
   stockReceipts.set(payload.requestId,{payload,body});
   // Commit the fixture mutation but simulate a lost response.
   if(stockRequests.length===1)return route.fulfill({status:503,json:{error:'Temporary stock failure'}});
   return route.fulfill({status:201,json:body});
  }
  if(path.endsWith('/review')){
   const version=reviewState==='draft'?0:reviewState==='submitted'?1:2;
   if(route.request().method()==='GET')return route.fulfill({json:{...reviewFlags,state:reviewState,version,canSubmit:role==='partner_admin'&&reviewState==='draft',canReview:role==='platform_admin'&&reviewState==='submitted',canCancel:role==='partner_admin'&&['draft','submitted'].includes(reviewState)}});
   const payload=route.request().postDataJSON();
   reviewRequests.push(payload);
   reviewState=({submit:'submitted',approve:'approved',reject:'rejected',cancel:'cancelled'})[payload.action];
   return route.fulfill({status:201,json:{...reviewFlags,state:reviewState,version:version+1}});
  }
  if(path.endsWith('/voucher-agents')){
   if(route.request().method()==='GET')return route.fulfill({json:{...agentFlags,agents,limit:50}});
   const payload=route.request().postDataJSON();
   const agent={id:'fixture-agent',code:payload.code,label:payload.label||agents[0].label,status:payload.action==='suspend'?'suspended':'registered',version:payload.expectedVersion+1};
   agents=[agent];
   return route.fulfill({status:201,json:{...agentFlags,agent,replayed:false}});
  }
  if(path.endsWith('/voucher-drafts')){
   if(route.request().method()==='GET')return route.fulfill({json:{...flags,limit:50,drafts}});
   const payload=route.request().postDataJSON();
   requests.push(payload);
   if(requests.length===1)return route.fulfill({status:503,json:{error:'Fixture temporary failure'}});
   const draft={id:'10000000-0000-4000-8000-000000000003',quantity:50,unitPricePesewas:500,allowanceMiB:1024,validityMinutes:1440,commissionBps:1250,grossPesewas:'25000',commissionPesewas:'3125',netPesewas:'21875',createdAt:'2026-01-01T00:00:00Z'};
   drafts=[draft];
   return route.fulfill({status:201,json:{...flags,id:draft.id,created:true}});
  }
  return route.fulfill({status:404,json:{error:'Unexpected fixture route'}});
 });
 await page.goto('/console');
 return {panel:page.getByRole('region',{name:'Wi-Fi voucher draft management'}),requests,reviewRequests,stockRequests};
}
test('fixture manager saves draft and reuses request ID after temporary error',async({page})=>{
 const {panel,requests}=await setup(page,'partner_admin');
 await expect(panel.getByText('No voucher drafts yet.')).toBeVisible();
 await expect(panel.getByText('Gross ₵250.00 · Commission ₵31.25 · Net ₵218.75',{exact:true})).toBeVisible();
 const save=panel.getByRole('button',{name:'Save development estimate'});
 await save.click();
 await expect(panel.getByRole('alert')).toHaveText('Fixture temporary failure');
 await save.click();
 await expect(panel.getByText('Draft saved. No voucher was issued and no payment or access was created.')).toBeVisible();
 await expect(panel.getByText('50 vouchers · ₵5.00 each')).toBeVisible();
 expect(requests).toHaveLength(2);
 expect(requests[0]).toEqual(requests[1]);
});
test('fixture viewer sees history but cannot create a draft',async({page})=>{
 const {panel,requests}=await setup(page,'partner_viewer');
 await expect(panel.getByText('No voucher drafts yet.')).toBeVisible();
 await expect(panel.getByText('Read-only access.',{exact:false})).toBeVisible();
 await expect(panel.getByRole('button',{name:'Save development estimate'})).toHaveCount(0);
 expect(requests).toHaveLength(0);
});

test('fixture manager registers and suspends agent records without commercial access',async({page})=>{
 await setup(page,'partner_admin');
 const panel=page.getByRole('region',{name:'Voucher agent registry'});
 await expect(panel.getByText('No agents registered.')).toBeVisible();
 const agentCode=panel.getByLabel('Agent code');
 await agentCode.fill('ACCRA_001');
 expect(await agentCode.evaluate(el=>el.validity.patternMismatch)).toBe(true);
 await agentCode.fill('AB');
 expect(await agentCode.evaluate(el=>el.validity.valid)).toBe(false);
 await agentCode.fill('ACCRA-001');
 expect(await agentCode.evaluate(el=>el.validity.valid)).toBe(true);
 await panel.getByLabel('Public business label').fill('Market kiosk');
 await panel.getByRole('button',{name:'Register agent'}).click();
 await expect(panel.getByText('Market kiosk')).toBeVisible();
 await expect(panel.getByText('ACCRA-001 · Version 1')).toBeVisible();
 page.once('dialog',d=>d.accept());
 await panel.getByRole('button',{name:'Suspend agent'}).click();
 await expect(panel.getByText('suspended',{exact:true})).toBeVisible();
 await expect(panel.getByText('ACCRA-001 · Version 2')).toBeVisible();
 page.once('dialog',d=>d.accept());
 await panel.getByRole('button',{name:'Reinstate agent'}).click();
 await expect(panel.getByText('ACCRA-001 · Version 3')).toBeVisible();
 await expect(panel.getByText('registered',{exact:true})).toBeVisible();
});
test('fixture viewer has no agent mutation controls',async({page})=>{
 await setup(page,'partner_viewer');
 const panel=page.getByRole('region',{name:'Voucher agent registry'});
 await expect(panel.getByText('Read-only agent registry access.')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Register agent'})).toHaveCount(0);
});

test('fixture maker submits batch review without issuing access',async({page})=>{
 const {panel,reviewRequests}=await setup(page,'partner_admin',{initialReview:'draft'});
 await panel.getByRole('button',{name:'View batch review'}).click();
 await expect(panel.getByText('Review state: draft')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Approve rehearsal'})).toHaveCount(0);
 page.once('dialog',d=>d.accept());
 await panel.getByRole('button',{name:'Submit for review'}).click();
 await expect(panel.getByText('Review state: submitted')).toBeVisible();
 expect(reviewRequests).toHaveLength(1);
 expect(reviewRequests[0]).toMatchObject({action:'submit',expectedVersion:0});
});
test('fixture platform reviewer approves a submitted rehearsal',async({page})=>{
 const {panel,reviewRequests}=await setup(page,'platform_admin',{initialReview:'submitted'});
 await panel.getByRole('button',{name:'View batch review'}).click();
 await expect(panel.getByText('Review state: submitted')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Submit for review'})).toHaveCount(0);
 page.once('dialog',d=>d.accept());
 await panel.getByRole('button',{name:'Approve rehearsal'}).click();
 await expect(panel.getByText('Review state: approved')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Approve rehearsal'})).toHaveCount(0);
 expect(reviewRequests[0]).toMatchObject({action:'approve',expectedVersion:1});
});
test('fixture viewer can inspect review but cannot mutate',async({page})=>{
 const {panel}=await setup(page,'partner_viewer',{initialReview:'submitted'});
 await panel.getByRole('button',{name:'View batch review'}).click();
 await expect(panel.getByText('Review state: submitted')).toBeVisible();
 for(const name of ['Submit for review','Approve rehearsal','Reject rehearsal','Cancel draft review'])await expect(panel.getByRole('button',{name})).toHaveCount(0);
});

test('fixture stock manager retries identical request and quarantines allocation',async({page})=>{
 const {panel,stockRequests}=await setup(page,'partner_admin',{initialReview:'approved'});
 await panel.getByRole('button',{name:'View stock inventory'}).click();
 const stock=panel.getByRole('region',{name:'Voucher stock rehearsal'});
 await expect(stock.getByText('No allocations yet.')).toBeVisible();
 await stock.getByLabel('Registered agent').selectOption('10000000-0000-4000-8000-000000000099');
 await stock.getByLabel('Units',{exact:true}).fill('12');
 page.once('dialog',d=>d.accept());
 await stock.getByRole('button',{name:'Reserve stock',exact:true}).click();
 await expect(stock.getByRole('alert')).toHaveText('Temporary stock failure');
 await expect(stock.getByRole('button',{name:'Reserve stock',exact:true})).toBeDisabled();
 await stock.getByRole('button',{name:'Refresh stock'}).click();
 await expect(stock.getByText('ACCRA-099 · Market kiosk')).toBeVisible();
 await page.reload();
 await panel.getByRole('button',{name:'View stock inventory'}).click();
 await expect(stock.getByRole('button',{name:'Retry pending stock request'})).toBeVisible();
 expect(stockRequests).toHaveLength(1);
 await expect(stock.getByText('ACCRA-099 · Market kiosk')).toBeVisible();
 await expect(stock.getByRole('button',{name:'Reserve stock',exact:true})).toBeDisabled();
 await expect(stock.getByRole('button',{name:'Mark uncertain'})).toBeDisabled();
 await stock.getByRole('button',{name:'Retry pending stock request'}).click();
 await expect(stock.getByRole('button',{name:'Retry pending stock request'})).toHaveCount(0);
 await expect(stock.getByText('ACCRA-099 · Market kiosk')).toHaveCount(1);
 expect(stockRequests[0]).toEqual(stockRequests[1]);
 page.once('dialog',d=>d.accept());
 await stock.getByRole('button',{name:'Mark uncertain'}).click();
 await expect(stock.getByText('Uncertain stock cannot be released or reused.')).toBeVisible();
 await expect(stock.getByRole('button',{name:'Release',exact:true})).toHaveCount(0);
 page.once('dialog',d=>d.accept());
 await stock.getByRole('button',{name:'Retire',exact:true}).click();
 await expect(stock.getByText('Retired',{exact:true}).last()).toBeVisible();
 await expect(stock.getByRole('button',{name:'Retire',exact:true})).toHaveCount(0);
 expect(stockRequests.map(x=>x.action)).toEqual(['reserve','reserve','mark_uncertain','retire']);
});
test('fixture stock viewer cannot reserve or change allocations',async({page})=>{
 const {panel,stockRequests}=await setup(page,'partner_viewer',{initialReview:'approved'});
 await panel.getByRole('button',{name:'View stock inventory'}).click();
 const stock=panel.getByRole('region',{name:'Voucher stock rehearsal'});
 await expect(stock.getByText('Read-only inventory access.')).toBeVisible();
 await expect(stock.getByRole('button',{name:'Reserve stock',exact:true})).toHaveCount(0);
 expect(stockRequests).toHaveLength(0);
});
