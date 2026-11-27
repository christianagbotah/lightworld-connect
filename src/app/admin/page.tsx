import Link from 'next/link';
import {
  Activity, AlertTriangle, ArrowLeft, Box, Building2, ChevronRight, CircleDollarSign,
  Cloud, CreditCard, Gauge, LayoutDashboard, MapPin, RadioTower, Router, Settings2, ShieldCheck, Signal, Smartphone, Users, Wifi,
} from 'lucide-react';
import { hotspots, plans } from '@/lib/catalog';
import { providerStatus } from '@/lib/provider-adapters';

const tiles = [
  { title: 'Connected customers', value: '0', note: 'No live customers', icon: Users },
  { title: 'Online hotspots', value: '0 / 0', note: 'Pilot hardware not deployed', icon: Wifi },
  { title: 'eSIM activations', value: '0', note: 'No supplier connected', icon: Smartphone },
  { title: 'Revenue collected', value: '₵0.00', note: 'No payment gateway active', icon: CircleDollarSign },
];

export default function AdminPage() {
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Link className="brand" href="/" style={{ marginBottom: 38, fontSize: 17 }}>
          <span className="brand-mark"><Signal size={19}/></span><span>Lightworld <span>Connect</span></span>
        </Link>
        <div className="kicker" style={{ padding: '0 12px' }}>Operations</div>
        <Link className="active" href="/admin"><LayoutDashboard size={17}/> Public demo overview</Link>
        <Link href="/console"><ShieldCheck size={17}/> Secure operations console</Link>
        <Link href="/admin#hotspots"><Router size={17}/> Hotspots</Link>
        <Link href="/admin#providers"><RadioTower size={17}/> Providers</Link>
        <Link href="/admin#catalog"><Box size={17}/> Bundle catalogue</Link>
        <Link href="/"><ArrowLeft size={17}/> Customer storefront</Link>
        <div style={{ borderTop: '1px solid #293c4c', paddingTop: 20, marginTop: 25 }}>
          <div className="portal-demo" style={{ lineHeight: 1.8 }}>This is a PUBLIC DEMO, not the secure operations console. No actual administration, payment or network control occurs here.</div>
        </div>
      </aside>
      <main className="admin-main">
        <div style={{ display: 'flex', alignItems: 'start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 20 }}>
          <div><div className="kicker">Network operations centre</div><h1 className="admin-title">Your platform, at a glance.</h1><p className="admin-muted">A functional development shell for telecom provisioning and cloud hotspot operations.</p></div>
          <Link href="/console" className="btn btn-outline"><ShieldCheck size={16}/> Secure operations <ChevronRight size={17}/></Link>
        </div>
        <div className="admin-footnote"><AlertTriangle size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 8 }}/> Demo mode: zero real customers, providers, purchases, network gateways or active subscriptions.</div>
        <section className="stat-grid" aria-label="Current operations metrics">
          {tiles.map((tile) => (
            <div className="stat-card" key={tile.title}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><small>{tile.title}</small><tile.icon size={19} color="#67e7d5"/></div>
              <strong>{tile.value}</strong><span>{tile.note}</span>
            </div>
          ))}
        </section>
        <section className="admin-grid">
          <div className="admin-box" id="hotspots">
            <h2><MapPin size={18} color="#5de2cf" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 10 }}/> Proposed hotspot locations</h2>
            <table className="admin-table">
              <thead><tr><th>Site</th><th>Region</th><th>Status</th></tr></thead>
              <tbody>{hotspots.map((site) => (
                <tr key={site.id}><td>{site.name}</td><td>{site.district}</td><td><span className="status-pill">Not installed</span></td></tr>
              ))}</tbody>
            </table>
          </div>
          <div className="admin-box" id="providers">
            <h2><Cloud size={18} color="#5de2cf" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 10 }}/> Provider connections</h2>
            {providerStatus.map((provider) => (
              <div className="admin-info" key={provider.name}><div><strong>{provider.name}</strong><div className="admin-muted" style={{ fontSize: 11 }}>{provider.mode}</div></div><span className="status-pill">Not connected</span></div>
            ))}
          </div>
        </section>
        <section className="admin-grid" style={{ marginTop: 16 }}>
          <div className="admin-box" id="catalog">
            <h2><Box size={18} color="#5de2cf" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 10 }}/> Demo bundle inventory</h2>
            <table className="admin-table">
              <thead><tr><th>Plan</th><th>Channel</th><th>Quota</th><th>State</th></tr></thead>
              <tbody>{plans.map((plan) => (
                <tr key={plan.id}><td>{plan.name}</td><td>{plan.channel.toUpperCase()}</td><td>{plan.quotaGb === null ? 'Timed' : String(plan.quotaGb) + 'GB'}</td><td><span className="status-pill">Sample</span></td></tr>
              ))}</tbody>
            </table>
          </div>
          <div className="admin-box">
            <h2><ShieldCheck size={18} color="#5de2cf" style={{ display: 'inline', verticalAlign: 'middle', marginRight: 10 }}/> Production readiness</h2>
            {[
              ['Project repository', 'Created'],
              ['Frontend prototype', 'In development'],
              ['Payment confirmation', 'Not connected'],
              ['FreeRADIUS pilot', 'Not connected'],
              ['eSIM API agreement', 'Not signed'],
              ['Regulatory clarification', 'Pending'],
            ].map(([title, status]) => <div className="admin-info" key={title}><span>{title}</span><strong>{status}</strong></div>)}
          </div>
        </section>
        <div className="site-footer" style={{ marginTop: 30 }}>
          <span>Lightworld Connect · Internal demo UI</span>
          <span>No real customer or network management is enabled.</span>
        </div>
      </main>
    </div>
  );
}
