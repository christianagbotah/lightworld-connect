'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CheckCircle2, CircleAlert, Clock3, LockKeyhole, Signal, Wifi, Zap } from 'lucide-react';
import { formatPesewas, plans } from '@/lib/catalog';

export default function PortalPage() {
  const wifiPlans = plans.filter((plan) => plan.channel === 'wifi');
  const [selectedId, setSelectedId] = useState(wifiPlans[1].id);
  const [connected, setConnected] = useState(false);
  const plan = wifiPlans.find((p) => p.id === selectedId)!;

  return (
    <main className="portal-wrap">
      <div className="portal-card">
        <Link className="brand" href="/" style={{ marginBottom: 34 }}>
          <span className="brand-mark"><Signal size={21}/></span>
          <span>Lightworld <span>Connect</span></span>
        </Link>
        <div className="portal-icon"><Wifi size={32}/></div>
        <div className="kicker">Demo captive portal</div>
        <h1>Welcome to a smarter connection.</h1>
        <p>Imagine joining a Lightworld partner Wi-Fi hotspot, even if your phone has no SIM. Choose a pass to see how the future access journey will work.</p>
        <div className="portal-demo"><CircleAlert size={15} style={{ display: 'inline', verticalAlign: 'middle' }} /> This page is not linked to a router. All usage and access demonstrations are simulated.</div>
        <div className="field-label" style={{ marginTop: 22 }}>Choose a sample Wi-Fi pass</div>
        {wifiPlans.map((p) => (
          <label className="portal-option" key={p.id} style={{ cursor: 'pointer', borderColor: selectedId === p.id ? '#54dbc8' : undefined }}>
            <input type="radio" name="wifi-plan" value={p.id} checked={selectedId === p.id}
              onChange={() => {setSelectedId(p.id);setConnected(false);}} aria-label={p.name} style={{ accentColor: '#4ee1d0' }}/>
            <div style={{ flex: 1 }}><strong>{p.name}</strong><small>{p.quotaGb === null ? 'Timed session' : String(p.quotaGb) + 'GB'} · {p.durationHours === 1 ? '1 hour' : String(p.durationHours / 24) + ' day(s)'}</small></div>
            <strong>{formatPesewas(p.amountPesewas)}</strong>
          </label>
        ))}
        <button className="btn btn-primary btn-full" style={{ marginTop: 19 }} onClick={() => setConnected(true)} disabled={connected}>
          {connected ? <CheckCircle2 size={17}/> : <Zap size={17}/>}
          {connected ? 'Demo session simulated' : 'Preview authorization'} {!connected && <ArrowRight size={16}/>}
        </button>
        {connected ? (
          <div className="alert" role="status">
            <strong>Simulation complete — no network access was granted.</strong>
            In production, a verified payment would create a real entitlement. The RADIUS gateway would authenticate this device and enforce the quota and expiry.
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 13, marginTop: 22, color: '#8aa1b5', fontSize: 11, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><LockKeyhole size={13}/> Guest network isolation</span>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><Clock3 size={13}/> Usage-controlled sessions</span>
        </div>
        <Link href="/" style={{ color: '#75e4db', display: 'inline-flex', alignItems: 'center', gap: 7, marginTop: 29, fontSize: 12 }}><ArrowLeft size={15}/> Back to plans</Link>
      </div>
    </main>
  );
}
