'use client';
import { useState } from 'react';
import Link from 'next/link';
import { estimateSiteCapacity, type SiteCapacityInput } from '@/lib/site-capacity';

const fields: {key:keyof SiteCapacityInput;label:string;min:number;max:number}[]=[
  {key:'peakUsers',label:'People at peak time',min:1,max:10000},
  {key:'concurrentPercent',label:'Simultaneously active (%)',min:1,max:100},
  {key:'perUserMbps',label:'Target Mbps per active user',min:1,max:100},
  {key:'usableBackhaulMbps',label:'Measured or assumed backhaul Mbps',min:1,max:100000},
  {key:'reservePercent',label:'Capacity reserve (%)',min:0,max:90},
  {key:'usersPerAccessPoint',label:'Assumed active users per access point',min:1,max:200},
];
export default function NetworkPlanner(){
  const [values,setValues]=useState<Record<keyof SiteCapacityInput,string>>({
    peakUsers:'100',concurrentPercent:'40',perUserMbps:'2',usableBackhaulMbps:'100',reservePercent:'20',usersPerAccessPoint:'25',
  });
  let result:ReturnType<typeof estimateSiteCapacity>|null=null;
  try {
    if(fields.some(f=>values[f.key].trim()===''))throw new Error('Missing assumption');
    result=estimateSiteCapacity(Object.fromEntries(fields.map(f=>[f.key,Number(values[f.key])])) as SiteCapacityInput);
  }catch{}
  return <main className="site-wrap" style={{paddingBlock:32,maxWidth:900}}>
    <Link className="btn btn-outline" href="/">← Lightworld Connect</Link>
    <p className="kicker" style={{marginTop:24}}>Ghana-first · Rural and public Wi-Fi</p>
    <h1 style={{fontSize:'clamp(30px,6vw,48px)',marginBlock:12}}>Community network planner</h1>
    <p>Estimate a candidate site's peak bandwidth and access-point capacity before a physical survey. All figures are illustrative engineering assumptions, not coverage or commercial service promises.</p>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))',gap:16,marginBlock:24}}>
      {fields.map(f=><label key={f.key} style={{display:'grid',gap:8}}>
        <span>{f.label}</span><input className="field-select" type="number" min={f.min} max={f.max} step={1} value={values[f.key]} onChange={e=>setValues(v=>({...v,[f.key]:e.target.value}))}/>
      </label>)}
    </div>
    <section aria-live="polite" style={{padding:20,border:'1px solid #385369',borderRadius:16,background:'#102133'}}>
      <h2>Planning estimate</h2>
      {result?<><p><strong>{result.concurrentUsers}</strong> simultaneous users · <strong>{result.requiredMbps} Mbps</strong> demand</p>
        <p>{result.availableMbps} Mbps available after reserve · {result.minimumBackhaulMbps} Mbps minimum assumed backhaul</p>
        <p>{result.estimatedAccessPoints} capacity-based access points (coverage may require more)</p>
        <p>{result.meetsIllustrativeDemand?'Assumed capacity meets demand.':'Estimated shortfall: '+result.capacityGapMbps+' Mbps.'}</p></>:<p>Enter valid whole-number assumptions within the indicated ranges.</p>}
    </section>
    <p style={{marginTop:20}}>A site survey, measured RF coverage and throughput, commercial backhaul permission, power planning and regulatory authorization are required. This planner does not create a site or enable service.</p>
  </main>;
}
