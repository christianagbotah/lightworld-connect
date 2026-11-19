'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, ArrowRight, Building2, CheckCircle2, CircleAlert, ClipboardList,
  KeyRound, Loader2, LockKeyhole, Plus, RadioTower, RefreshCcw,
  ShieldCheck, Signal, Users, Wifi,
} from 'lucide-react';
import './console.css';

type PartnerRole = 'partner_admin' | 'partner_viewer';
type Principal = {
  customerId: string; email: string; displayName: string; platformAdmin: boolean;
  recentlyAuthenticated: boolean;
  memberships: { organizationId: string; organizationName: string; role: PartnerRole }[];
};
type Organization = {
  id: string; name: string; kind: 'partner' | 'enterprise';
  status: 'pending' | 'active' | 'suspended';
  contactEmail: string | null; websiteUrl: string | null; supportPhone: string | null;
  addressText: string | null; role: 'platform_admin' | PartnerRole; createdAt: string;
};
type Member = { customerId: string; email: string; displayName: string; role: PartnerRole; status: string };
type JsonResult = {
  error?: string; principal?: Principal; organizations?: Organization[];
  organization?: Organization; members?: Member[]; member?: Member;
};

async function getJson(url: string, options?: RequestInit): Promise<JsonResult> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const payload = await response.json() as JsonResult;
  if (!response.ok) throw new Error(payload.error || 'The request could not be completed.');
  return payload;
}

const initialOrganization = {
  name: '', kind: 'partner' as 'partner' | 'enterprise', contactEmail: '',
  websiteUrl: '', supportPhone: '', addressText: '',
};

export default function OperationsConsole() {
  const [loading, setLoading] = useState(true);
  const [principal, setPrincipal] = useState<Principal | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [organizationForm, setOrganizationForm] = useState(initialOrganization);
  const [memberForm, setMemberForm] = useState<{ email: string; role: PartnerRole }>({
    email: '', role: 'partner_viewer',
  });
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const [creatingMember, setCreatingMember] = useState(false);
  const [revokingMemberId, setRevokingMemberId] = useState<string | null>(null);
  const [memberPendingRevocation, setMemberPendingRevocation] = useState<Member | null>(null);
  const [view, setView] = useState<'overview' | 'create'>('overview');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refreshOrganizations = useCallback(async () => {
    const data = await getJson('/api/console/organizations');
    const next = data.organizations ?? [];
    setOrganizations(next);
    setSelectedId((current) => next.some((item) => item.id === current) ? current : next[0]?.id ?? '');
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await getJson('/api/console/self');
        if (!active || !data.principal) return;
        setPrincipal(data.principal);
        await refreshOrganizations();
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to access console.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [refreshOrganizations]);

  const selected = organizations.find((organization) => organization.id === selectedId) ?? null;
  const canViewMembers = selected?.role === 'platform_admin' || selected?.role === 'partner_admin';

  useEffect(() => {
    if (!selectedId || !canViewMembers) { setMembers([]); return; }
    let active = true;
    setLoadingMembers(true);
    void getJson('/api/console/organizations/' + encodeURIComponent(selectedId) + '/members')
      .then((data) => { if (active) setMembers(data.members ?? []); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load team.'); })
      .finally(() => { if (active) setLoadingMembers(false); });
    return () => { active = false; };
  }, [selectedId, canViewMembers]);

  async function createOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingOrganization(true);
    setError('');
    setNotice('');
    try {
      const result = await getJson('/api/console/organizations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(organizationForm),
      });
      await refreshOrganizations();
      if (result.organization) setSelectedId(result.organization.id);
      setOrganizationForm(initialOrganization);
      setView('overview');
      setNotice('Organization registered as pending. No network or commercial access was activated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create organization.');
    } finally {
      setCreatingOrganization(false);
    }
  }

  async function assignMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setCreatingMember(true);
    setError('');
    setNotice('');
    try {
      const result = await getJson('/api/console/organizations/' + encodeURIComponent(selected.id) + '/members', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memberForm),
      });
      if (result.member) {
        setMembers((current) => [result.member!, ...current.filter((item) => item.customerId !== result.member!.customerId)]);
      }
      setMemberForm({ email: '', role: 'partner_viewer' });
      setNotice('Membership updated. Only the selected organization’s access was changed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to assign team member.');
    } finally {
      setCreatingMember(false);
    }
  }

  async function revokeMember(member: Member) {
    if (!selected) return;
    setMemberPendingRevocation(null);
    setRevokingMemberId(member.customerId);
    setError('');
    setNotice('');
    try {
      const result = await getJson(
        '/api/console/organizations/' + encodeURIComponent(selected.id)
        + '/members/' + encodeURIComponent(member.customerId),
        { method: 'DELETE' },
      );
      setMembers((current) => current.map((item) => item.customerId === member.customerId
        ? { ...item, status: result.member?.status ?? 'suspended' } : item));
      setNotice('Organization access revoked. The customer’s other account functions remain unchanged.');
      // Re-check the current list, particularly after a self-role change.
      await refreshOrganizations();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to revoke member access.');
    } finally {
      setRevokingMemberId(null);
    }
  }

  return (
    <div className="console-shell">
      <aside className="console-sidebar" aria-label="Operations navigation">
        <Link href="/" className="console-brand"><span className="brand-mark"><Signal size={22}/></span>
          <span>Lightworld <strong>Connect</strong></span></Link>
        <p className="console-sidebar-kicker">Secure operations</p>
        <div className="console-menu">
          <button type="button" className={view === 'overview' ? 'active' : ''} onClick={() => setView('overview')}>
            <Building2 size={17}/> Organizations
          </button>
          {principal?.platformAdmin && (
            <button type="button" className={view === 'create' ? 'active' : ''} onClick={() => setView('create')}>
              <Plus size={17}/> Register partner
            </button>
          )}
          <Link href="/admin"><ClipboardList size={17}/> Public demo dashboard</Link>
          <Link href="/account"><ShieldCheck size={17}/> My customer account</Link>
          <Link href="/"><ArrowLeft size={17}/> Storefront</Link>
        </div>
        <div className="console-sidebar-bottom">
          <span className="console-lock"><LockKeyhole size={14}/> Restricted development portal</span>
          <small>No payment capture, activated network, telecom credentials or customer data-plane access.</small>
        </div>
      </aside>
      <main className="console-main">
        <header className="console-topbar">
          <div><span className="console-overline">Lightworld Technologies Ltd.</span>
            <h1>Operations console</h1><p>Secure partner onboarding and role-based team management.</p></div>
          <span className="console-dev-chip">Development · Not live</span>
        </header>
        {loading ? (
          <div className="console-state" role="status"><Loader2 className="animate-spin" size={27}/> Checking your access…</div>
        ) : !principal ? (
          <div className="console-state">
            <CircleAlert size={29}/><h2>Operations access restricted</h2>
            <p>{error || 'An authorized, email-verified platform or partner role is required.'}</p>
            <Link className="console-action" href="/account">Sign in to your account <ArrowRight size={16}/></Link>
          </div>
        ) : (
          <>
            <div className="console-identity">
              <div className="console-avatar"><Users size={19}/></div>
              <div><strong>{principal.displayName}</strong><small>{principal.email}</small></div>
              <span className="console-role">{principal.platformAdmin ? 'Platform administrator' : 'Partner team member'}</span>
            </div>
            {error && <div className="console-message error" role="alert"><CircleAlert size={17}/>{error}
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
            {notice && <div className="console-message success" role="status"><CheckCircle2 size={17}/>{notice}
              <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></div>}
            {!principal.recentlyAuthenticated && (
              <div className="console-message"><KeyRound size={17}/> Your sign-in is older than 30 minutes.
                Sign in again before making administrative changes.</div>
            )}
            <div className="console-stats" aria-label="Operations status">
              <div><small>Visible organizations</small><strong>{organizations.length}</strong><span>Scoped to your assigned role</span></div>
              <div><small>Commercial approval</small><strong>0</strong><span>No live partner agreements</span></div>
              <div><small>Wi-Fi connections</small><strong>0</strong><span>No connected RADIUS systems</span></div>
              <div><small>eSIM activations</small><strong>0</strong><span>No contracted provider connected</span></div>
            </div>
            {view === 'create' && principal.platformAdmin ? (
              <section className="console-panel">
                <div className="console-panel-title"><div><h2>Register an organization</h2><p>All organizations begin in pending review; creating one grants no operational privileges.</p></div>
                  <button className="console-small-button" onClick={() => setView('overview')}>Back to list</button></div>
                <form className="console-form" onSubmit={createOrganization}>
                  <label>Organization name<input required minLength={3} maxLength={120} value={organizationForm.name}
                    onChange={event => setOrganizationForm((old) => ({ ...old, name: event.target.value }))} placeholder="Legal or trading name"/></label>
                  <label>Organization type<select value={organizationForm.kind}
                    onChange={event => setOrganizationForm((old) => ({ ...old, kind: event.target.value as 'partner' | 'enterprise' }))}>
                    <option value="partner">Wi-Fi or business partner</option><option value="enterprise">Enterprise client</option>
                  </select></label>
                  <label>Contact email<input required type="email" maxLength={254} value={organizationForm.contactEmail}
                    onChange={event => setOrganizationForm((old) => ({ ...old, contactEmail: event.target.value }))} placeholder="contact@example.com"/></label>
                  <label>HTTPS website (optional)<input type="url" maxLength={255} value={organizationForm.websiteUrl}
                    onChange={event => setOrganizationForm((old) => ({ ...old, websiteUrl: event.target.value }))} placeholder="https://example.com"/></label>
                  <label>Support telephone (optional)<input type="tel" maxLength={35} value={organizationForm.supportPhone}
                    onChange={event => setOrganizationForm((old) => ({ ...old, supportPhone: event.target.value }))} placeholder="+233 ..."/></label>
                  <label>Office or operating address (optional)<textarea maxLength={500} rows={3} value={organizationForm.addressText}
                    onChange={event => setOrganizationForm((old) => ({ ...old, addressText: event.target.value }))} placeholder="Address and locality"/></label>
                  <div className="console-full"><button className="console-action" disabled={creatingOrganization || !principal.recentlyAuthenticated}>
                    {creatingOrganization && <Loader2 size={16} className="animate-spin"/>} Register as pending <ArrowRight size={16}/></button></div>
                </form>
              </section>
            ) : (
              <div className="console-workspace">
                <section className="console-panel">
                  <div className="console-panel-title"><div><h2>Organizations</h2>
                    <p>Only organizations you are authorized to access are displayed.</p></div>
                    <button className="console-small-button" onClick={() => {
                      setError('');
                      void refreshOrganizations().catch(() => setError('Unable to refresh organizations.'));
                    }}><RefreshCcw size={14}/> Refresh</button></div>
                  <div className="console-org-list">
                    {organizations.length === 0 && <p className="console-empty">No organizations are assigned. A platform administrator must complete access setup.</p>}
                    {organizations.map((org) => (
                      <button key={org.id} type="button" className={'console-org-card' + (selectedId === org.id ? ' selected' : '')}
                        aria-pressed={selectedId === org.id} onClick={() => { setSelectedId(org.id); setNotice(''); setError(''); }}>
                        <div className="console-org-icon"><Building2 size={18}/></div>
                        <div className="console-org-info"><strong>{org.name}</strong>
                          <small>{org.kind === 'partner' ? 'Partner' : 'Enterprise'} · {org.role.replace('_', ' ')}</small></div>
                        <span className={'console-state-pill ' + org.status}>{org.status}</span>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="console-panel">
                  {!selected ? (
                    <div className="console-empty-detail"><RadioTower size={25}/><h2>No organization selected</h2>
                      <p>Register a pending partner or ask a platform administrator to grant scoped access.</p></div>
                  ) : (
                    <>
                      <div className="console-panel-title"><div><span className="console-overline">Organization details</span>
                        <h2>{selected.name}</h2><p>Organization status: {selected.status}. This is not a live network account.</p></div>
                        <span className="console-state-pill">{selected.kind}</span></div>
                      <dl className="console-details">
                        <div><dt>Contact email</dt><dd>{selected.contactEmail || 'Not supplied'}</dd></div>
                        <div><dt>Support phone</dt><dd>{selected.supportPhone || 'Not supplied'}</dd></div>
                        <div><dt>Website</dt><dd>{selected.websiteUrl
                          ? <a href={selected.websiteUrl} target="_blank" rel="noopener noreferrer">{selected.websiteUrl}</a> : 'Not supplied'}</dd></div>
                        <div><dt>Address</dt><dd>{selected.addressText || 'Not supplied'}</dd></div>
                      </dl>
                      <div className="console-section-divider"/>
                      <h3 className="console-section-heading"><Users size={17}/> Team and permissions</h3>
                      {!canViewMembers ? (
                        <p className="console-empty">Viewer access does not include member details or administrative changes.</p>
                      ) : (
                        <>
                          {loadingMembers ? <p className="console-empty"><Loader2 size={15} className="animate-spin"/> Loading team…</p> : (
                            <div className="console-member-list">
                              {members.length === 0 && <p className="console-empty">No team members assigned yet.</p>}
                              {members.map((member) => (
                                <div className="console-member" key={member.customerId}>
                                  <span className="console-member-avatar"><Users size={15}/></span>
                                  <span><strong>{member.displayName}</strong><small>{member.email}</small></span>
                                  <em>{member.role.replace('_', ' ')} · {member.status}</em>
                                  {member.status === 'active'
                                    && (principal.platformAdmin || member.role === 'partner_viewer') && (
                                    <button type="button" className="console-revoke-member"
                                      disabled={revokingMemberId !== null || !principal.recentlyAuthenticated}
                                      onClick={() => setMemberPendingRevocation(member)}>
                                      {revokingMemberId === member.customerId ? 'Revoking…' : 'Revoke'}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <form className="console-member-form" onSubmit={assignMember}>
                            <p>Add an <strong>existing, email-verified account</strong>. Partner administrators can grant viewer access only.</p>
                            <label>Member email<input type="email" required maxLength={254} value={memberForm.email} placeholder="person@example.com"
                              onChange={event => setMemberForm((old) => ({ ...old, email: event.target.value }))}/></label>
                            <label>Assigned role<select value={memberForm.role}
                              onChange={event => setMemberForm((old) => ({ ...old, role: event.target.value as PartnerRole }))}>
                              <option value="partner_viewer">Partner viewer</option>
                              {principal.platformAdmin && <option value="partner_admin">Partner administrator</option>}
                            </select></label>
                            <button className="console-action" disabled={creatingMember || !principal.recentlyAuthenticated}>
                              {creatingMember && <Loader2 size={15} className="animate-spin"/>} Save membership
                            </button>
                          </form>
                        </>
                      )}
                    </>
                  )}
                </section>
              </div>
            )}
            {memberPendingRevocation && (
              <div className="console-dialog-backdrop" role="presentation"
                onMouseDown={(event) => { if (event.target === event.currentTarget) setMemberPendingRevocation(null); }}>
                <div className="console-dialog" role="alertdialog" aria-modal="true"
                  aria-labelledby="console-revoke-title" aria-describedby="console-revoke-description">
                  <h2 id="console-revoke-title">Revoke team access?</h2>
                  <p id="console-revoke-description">
                    Revoke {memberPendingRevocation.displayName} ({memberPendingRevocation.email}) from
                    {selected ? ' ' + selected.name : ' this organization'}? Their existing customer
                    account remains active, but they will lose access to this organization immediately.
                  </p>
                  <div className="console-dialog-actions">
                    <button type="button" className="console-small-button" onClick={() => setMemberPendingRevocation(null)}>
                      Cancel
                    </button>
                    <button type="button" className="console-revoke-confirm"
                      onClick={() => { void revokeMember(memberPendingRevocation); }}>
                      Revoke access
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="console-footer"><Wifi size={16}/> All partner records and access roles are for isolated development.
              Network infrastructure, supplier integrations and customer payments are disabled.</div>
          </>
        )}
      </main>
    </div>
  );
}
