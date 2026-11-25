'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity, ArrowRight, ArrowUpRight, Check, CheckCircle2,
  Clock3, Cloud, Compass, CreditCard, Globe2, MapPin,
  RadioTower, Router, ShieldCheck, Signal, Smartphone,
  Sparkles, Wifi, X, Zap, Loader2, UserRound
} from 'lucide-react';
import { plans, hotspots, formatPesewas, type Plan, type Channel } from '@/lib/catalog';
import InstallPreview from './install-preview';
import { simulateGuestCheckout, type GuestCheckoutPreview } from '@/lib/guest-checkout';

type ChannelFilter = 'all' | Channel;
type SimulatedOrder = GuestCheckoutPreview;

const isPublicDemoBuild = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

const durationText = (hours: number): string => {
  if (hours === 1) return '1 hour';
  if (hours === 24) return '24 hours';
  if (hours % 168 === 0) return String(hours / 168) + ' week' + (hours > 168 ? 's' : '');
  if (hours % 24 === 0) return String(hours / 24) + ' days';
  return String(hours) + ' hours';
};

export default function ConnectDashboard() {
  const [filter, setFilter] = useState<ChannelFilter>('all');
  const [selected, setSelected] = useState<Plan | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [hotspotId, setHotspotId] = useState(hotspots[0].id);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SimulatedOrder | null>(null);
  const [error, setError] = useState('');
  const [quoteKey, setQuoteKey] = useState('');
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quoteSaved, setQuoteSaved] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const filteredPlans = useMemo(() => plans.filter((p) => filter === 'all' || p.channel === filter), [filter]);
  const modalRef = useRef<HTMLDivElement>(null);
  const modalCloseRef = useRef<HTMLButtonElement>(null);
  const checkoutGeneration = useRef(0);

  useEffect(() => {
    if (!selected) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    modalCloseRef.current?.focus();
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCheckout();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled]), a[href]'
      ) ?? []);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      const outside = !controls.includes(document.activeElement as HTMLElement);
      if (event.shiftKey && (outside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (outside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeys);
    return () => {
      document.removeEventListener('keydown', handleKeys);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, [selected]);

  function closeCheckout() {
    checkoutGeneration.current += 1;
    setSelected(null);
    setQuoteSaving(false);
  }

  function resetCheckoutSelection() {
    checkoutGeneration.current += 1;
    setResult(null);
    setError('');
    setQuoteKey(crypto.randomUUID());
    setQuoteSaved(null);
    setQuoteError('');
    setQuoteSaving(false);
  }

  function openCheckout(plan: Plan) {
    checkoutGeneration.current += 1;
    setQuoteSaving(false);
    setSelected(plan);
    setQuantity(1);
    setHotspotId(hotspots[0].id);
    setResult(null);
    setError('');
    setQuoteKey(crypto.randomUUID());
    setQuoteSaved(null);
    setQuoteError('');
  }

  async function saveDemoQuote() {
    if (!selected || !quoteKey || quoteSaving) return;
    const generation = checkoutGeneration.current;
    setQuoteSaving(true);
    setQuoteSaved(null);
    setQuoteError('');
    try {
      const response = await fetch('/api/account/quotes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: quoteKey, planId: selected.id, quantity,
          ...(selected.channel === 'wifi' ? { hotspotId } : {}),
        }),
      });
      const payload = await response.json() as { quote?: { id: string }; error?: string };
      if (!response.ok || !payload.quote) {
        throw new Error(response.status === 401
          ? 'Sign in to your customer account to save this selection.'
          : payload.error || 'Unable to save demo selection.');
      }
      if (checkoutGeneration.current === generation) setQuoteSaved(payload.quote.id);
    } catch (cause) {
      if (checkoutGeneration.current === generation)
        setQuoteError(cause instanceof Error ? cause.message : 'Unable to save demo selection.');
    } finally {
      if (checkoutGeneration.current === generation) setQuoteSaving(false);
    }
  }

  async function simulatePurchase() {
    if (!selected || submitting) return;
    setSubmitting(true);
    setResult(null);
    setError('');
    try {
      if (!isPublicDemoBuild) {
        throw new Error('Guest simulations are disabled outside the development preview.');
      }
      // Read-only public preview: nothing is sent to a payment, account or
      // provisioning API and no information is persisted on this device.
      const preview = simulateGuestCheckout({
        planId: selected.id,
        quantity,
        ...(selected.channel === 'wifi' ? { hotspotId } : {}),
      });
      setResult(preview);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'An unexpected error occurred.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="demo-ribbon">
        <div><Sparkles size={14} /><strong>Development preview</strong> All plans, locations and transactions below are illustrative. No live service is available.</div>
      </div>
      <header className="site-header">
        <nav className="site-wrap site-nav" aria-label="Primary navigation">
          <Link className="brand" href="/" aria-label="Lightworld Connect home">
            <span className="brand-mark"><Signal size={22} strokeWidth={2.8} /></span>
            <span>Lightworld <span>Connect</span></span>
          </Link>
          <div className="nav-links">
            <a href="#plans">Data plans</a>
            <a href="#how">How it works</a>
            <a href="#coverage">Pilot network</a>
            <Link href="/network-planner">Network planner</Link>
          </div>
          <div className="nav-actions">
            <Link className="btn btn-outline nav-account-link" href="/account"><UserRound size={15}/> My account</Link>
            <Link className="btn btn-outline" href="/portal">Wi-Fi portal</Link>
            <Link className="btn btn-primary" href="/admin">View dashboard <ArrowUpRight size={15} /></Link>
          </div>
        </nav>
      </header>
      <main>
        <section className="site-wrap hero">
          <div>
            <div className="eyebrow"><span style={{ width: 7, height: 7, borderRadius: 20, background: '#5fe3d3' }} /> Ghana-first connectivity platform</div>
            <h1>Your internet.<br /><em>Your freedom.</em><br />One account.</h1>
            <p className="hero-lead">
              A new way to access the digital world. Discover mobile eSIM plans and connected Wi-Fi hotspots through one beautifully simple experience—designed for Ghana.
            </p>
            <div className="hero-buttons">
              <a className="btn btn-primary" href="#plans">Explore demo plans <ArrowRight size={17} /></a>
              <Link className="btn btn-outline" href="/portal"><Wifi size={16} /> Try Wi-Fi portal</Link>
              <InstallPreview />
            </div>
            <div className="hero-micro">
              <span><ShieldCheck size={15} /> Built for transparency</span>
              <span><Globe2 size={15} /> Designed to scale</span>
            </div>
          </div>
          <div className="hero-art" aria-label="Illustration representing eSIM and Wi-Fi connectivity">
            <div className="orb" />
            <div className="globe-shell">
              <div className="globe-ring">
                <div className="globe-inner"><Globe2 size={108} strokeWidth={1.1} /></div>
              </div>
              <span className="globe-dot dot-one" />
              <span className="globe-dot dot-two" />
              <span className="globe-dot dot-three" />
            </div>
            <div className="float-card float-a">
              <span className="float-icon"><Smartphone size={20}/></span>
              <span><strong>Mobile eSIM</strong><small>No physical SIM required</small></span>
            </div>
            <div className="float-card float-b">
              <span className="float-icon"><Wifi size={22}/></span>
              <span><strong>Connected Wi-Fi</strong><small>Any Wi-Fi-ready phone</small></span>
            </div>
            <div className="float-card float-c">
              <span className="float-icon"><Cloud size={19}/></span>
              <span><strong>Cloud-managed</strong><small>One shared experience</small></span>
            </div>
          </div>
        </section>
        <section className="site-wrap section" id="plans">
          <div className="section-heading">
            <div>
              <div className="kicker">Discover connectivity</div>
              <h2>A plan for every connection.</h2>
              <p className="section-sub">Choose a sample Wi-Fi pass or mobile eSIM package. Prices are placeholders for UX testing, not commercial offers.</p>
            </div>
            <div className="tabbar" role="group" aria-label="Filter demo plans">
              {([
                ['all', 'All plans'],
                ['wifi', 'Wi-Fi'],
                ['esim', 'eSIM'],
              ] as const).map(([value, label]) =>
                <button key={value} aria-pressed={filter === value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>
              )}
            </div>
          </div>
          <div className="plan-grid">
            {filteredPlans.map((plan) => (
              <article className={'plan-card' + (plan.popular ? ' featured' : '')} key={plan.id}>
                <div className="plan-top">
                  <span className="plan-channel">{plan.channel === 'wifi' ? <Wifi size={12} /> : <Smartphone size={12} />}{plan.badge}</span>
                  {plan.popular ? <span className="plan-popular"><Sparkles size={11} style={{ display: 'inline' }}/> DEMO FAVORITE</span> : null}
                </div>
                <h3>{plan.name}</h3>
                <p className="plan-desc">{plan.description}</p>
                <div className="plan-price">{formatPesewas(plan.amountPesewas)} <small>/ demo pass</small></div>
                <div className="plan-includes">
                  <span><Activity size={14} /> {plan.quotaGb === null ? 'Timed access' : String(plan.quotaGb) + 'GB'}</span>
                  <span><Clock3 size={14} /> {durationText(plan.durationHours)}</span>
                </div>
                <button className={plan.popular ? 'btn btn-primary' : 'btn btn-outline'} onClick={() => openCheckout(plan)}>
                  Simulate purchase <ArrowRight size={15}/>
                </button>
              </article>
            ))}
          </div>
        </section>
        <section className="site-wrap section" id="how">
          <div className="kicker">One connected experience</div>
          <h2>Two ways to get online.</h2>
          <p className="section-sub">The right connection depends on your device and where you are. The platform will orchestrate both without pretending cloud software replaces a real network.</p>
          <div className="feature-grid">
            <article className="feature-card">
              <span className="feature-icon"><Smartphone size={24}/></span>
              <h3>eSIM, without the plastic</h3>
              <p>Compatible phones can install a digital mobile profile from an approved wholesale supplier and use data on participating carrier networks.</p>
            </article>
            <article className="feature-card">
              <span className="feature-icon"><Router size={24}/></span>
              <h3>Wi-Fi for every phone</h3>
              <p>No eSIM? Connect to a partner hotspot, open a captive portal and use an authorized pass. Requires a nearby participating access point.</p>
            </article>
            <article className="feature-card">
              <span className="feature-icon"><CreditCard size={24}/></span>
              <h3>Simple, trusted payments</h3>
              <p>One purchase interface for both channels, with separate entitlements, clear quotas and verified payment integrations in future releases.</p>
            </article>
          </div>
        </section>
        <section className="site-wrap section" id="coverage">
          <div className="pilot-panel">
            <div>
              <div className="kicker">Network expansion</div>
              <h2>Designed for real places, not just screens.</h2>
              <p className="section-sub">The proposed pilot includes sample sites in Ghana. No hotspot listed here is installed, online or available to the public.</p>
              <Link href="/admin" className="btn btn-outline" style={{ marginTop: 15 }}>Explore network operations <ArrowUpRight size={16}/></Link>
            </div>
            <div className="pilot-list">
              {hotspots.map((place) => (
                <div className="pilot-row" key={place.id}>
                  <div className="location-icon"><MapPin size={18}/></div>
                  <div><div className="pilot-name">{place.name}</div><div className="pilot-loc">{place.district} Region, Ghana</div></div>
                  <span className="pilot-state">Proposed</span>
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className="site-wrap section">
          <div className="cta">
            <div>
              <div className="kicker">Connect differently</div>
              <h2>One platform. More possibilities.</h2>
              <p>Wi-Fi partner onboarding, independent eSIM providers and reliable usage accounting—designed to work together.</p>
            </div>
            <Link className="btn btn-primary" href="/portal">Preview the Wi-Fi experience <ArrowRight size={16}/></Link>
          </div>
        </section>
      </main>
      <footer className="site-wrap site-footer">
        <span>© 2026 Lightworld Technologies Ltd. · Lightworld Connect</span>
        <span>Development prototype · Not a telecom service or live bundle offer</span>
      </footer>

      {selected ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) closeCheckout(); }}>
          <div ref={modalRef} className="modal-card" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
            <div className="modal-header">
              <div><div className="kicker">Demo checkout</div><h2 id="checkout-title" style={{ fontSize: 26, letterSpacing: '-.8px', marginBottom: 3 }}>{selected.name}</h2><p style={{ fontSize: 12, color: '#9bb0c1', margin: 0 }}>No money will be collected or data activated.</p></div>
              <button ref={modalCloseRef} className="icon-button" aria-label="Close dialog" onClick={closeCheckout}><X size={19}/></button>
            </div>
            <div className="modal-row">
              <span>Quantity</span>
              <div className="stepper">
                <button aria-label="Decrease quantity" disabled={quantity === 1 || quoteSaving} onClick={() => { setQuantity((v) => Math.max(1, v - 1)); resetCheckoutSelection(); }}>−</button>
                <span>{quantity}</span>
                <button aria-label="Increase quantity" disabled={quantity === 5 || quoteSaving} onClick={() => { setQuantity((v) => Math.min(5, v + 1)); resetCheckoutSelection(); }}>+</button>
              </div>
            </div>
            {selected.channel === 'wifi' ? (
              <div style={{ margin: '21px 0' }}>
                <label className="field-label" htmlFor="sim-hotspot">Illustrative hotspot</label>
                <select id="sim-hotspot" className="field-select" value={hotspotId} disabled={quoteSaving} onChange={(e) => { setHotspotId(e.target.value); resetCheckoutSelection(); }}>
                  {hotspots.map((h) => <option value={h.id} key={h.id}>{h.name}</option>)}
                </select>
              </div>
            ) : (
              <div className="portal-demo">An eSIM-compatible device and a real wholesale supplier will be required for production activation.</div>
            )}
            <div className="modal-row" style={{ paddingTop: 19, borderTop: '1px solid #345064' }}>
              <span style={{ color: '#aebfcf' }}>Illustrative total</span>
              <strong style={{ fontSize: 27 }}>{formatPesewas(selected.amountPesewas * quantity)}</strong>
            </div>
            <button className="btn btn-primary btn-full" disabled={submitting} onClick={simulatePurchase}>
              {submitting ? <Loader2 size={16} className="animate-spin"/> : <Zap size={16}/>}
              {submitting ? 'Running simulation…' : 'Preview checkout — no payment'}
            </button>
            {isPublicDemoBuild ? (
              <p className="checkout-browser-only">
                <ShieldCheck size={16} />
                This preview runs entirely in your browser. Saving quotes to a customer
                account is disabled until secure account testing opens.
              </p>
            ) : (
              <button className="btn btn-outline btn-full" disabled={submitting || quoteSaving}
                onClick={() => void saveDemoQuote()} style={{ marginTop: 10 }}>
                {quoteSaving ? <Loader2 size={16} className="animate-spin"/> : <UserRound size={16}/>}
                {quoteSaving ? 'Saving demo quote…' : 'Save this demo quote to my account'}
              </button>
            )}
            {quoteSaved && <div className="alert" role="status">
              <strong><CheckCircle2 size={15} style={{ display: 'inline', verticalAlign: 'middle' }}/> Saved to your account</strong>
              Quote {quoteSaved.slice(0, 8)}. Not paid or activated. <Link href="/account">View saved quotes</Link>
            </div>}
            {quoteError && <div className="alert" role="alert" style={{ borderColor: '#aa5b5b', background: '#47202a', color: '#ffd0d0' }}>
              {quoteError} <Link href="/account" style={{ textDecoration: 'underline', color: '#ffffff' }}>Open account</Link>
            </div>}
            {result ? (
              <section className="checkout-preview-receipt" role="status" aria-label="Illustrative checkout outcome">
                <div className="checkout-preview-receipt-header">
                  <CheckCircle2 size={22} />
                  <div><strong>Preview completed</strong><small>{result.confirmation}</small></div>
                </div>
                <dl className="checkout-preview-receipt-rows">
                  <div><dt>Sample plan</dt><dd>{result.plan}</dd></div>
                  <div><dt>Connection type</dt><dd>{result.channel === 'wifi' ? 'Wi-Fi' : 'Mobile eSIM'}</dd></div>
                  {result.selectedHotspotName && <div><dt>Proposed hotspot</dt><dd>{result.selectedHotspotName}</dd></div>}
                  <div><dt>Quantity</dt><dd>{result.quantity}</dd></div>
                  <div className="checkout-preview-receipt-total"><dt>Illustrative total</dt><dd>{result.totalFormatted}</dd></div>
                </dl>
                <p className="checkout-preview-receipt-notice">
                  <ShieldCheck size={16} />
                  No money charged. No account or order created. No hotspot access,
                  mobile data or eSIM profile issued. This preview disappears when
                  you close or reload the page.
                </p>
              </section>
            ) : null}
            {error ? <div className="alert" style={{ borderColor: '#aa5b5b', background: '#47202a', color: '#ffd0d0' }} role="alert">{error}</div> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
