'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, CircleAlert, Eye, EyeOff, Loader2, LockKeyhole, LogOut, ShieldCheck, Signal, UserRound } from 'lucide-react';
import './account.css';

type Account = { id: string; email: string; displayName: string; identityStatus: string };
type AccountResponse = { account?: Account | null; error?: string };

export default function AccountPage() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [profileName, setProfileName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const response = await fetch('/api/account', { cache: 'no-store' });
      if (response.status === 503) {
        setUnavailable(true);
        return;
      }
      if (response.status === 401) {
        setAccount(null);
        return;
      }
      if (!response.ok) throw new Error('The account service could not be reached.');
      const data = await response.json() as AccountResponse;
      if (data.account) {
        setAccount(data.account);
        setProfileName(data.account.displayName);
      }
    } catch {
      setError('Unable to reach the account service.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const response = await fetch('/api/auth/' + (mode === 'register' ? 'register' : 'login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, ...(mode === 'register' ? { displayName } : {}) }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok || !data.account) throw new Error(data.error || 'Unable to complete this request.');
      setAccount(data.account);
      setProfileName(data.account.displayName);
      setPassword('');
      setMessage(mode === 'register' ? 'Your account was created. It remains unverified until identity checks are enabled.' : 'You are signed in.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const response = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: profileName }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok || !data.account) throw new Error(data.error || 'Unable to save your profile.');
      setAccount(data.account);
      setMessage('Profile updated successfully.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Unable to sign out.');
      setAccount(null);
      setPassword('');
      setMessage('You have signed out.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="account-shell">
      <div className="account-container">
        <header className="account-header">
          <Link className="brand" href="/"><span className="brand-mark"><Signal size={20}/></span><span>Lightworld <span>Connect</span></span></Link>
          <Link className="account-back" href="/"><ArrowLeft size={16}/> Back to storefront</Link>
        </header>

        <section className="account-layout" aria-labelledby="account-title">
          <div className="account-aside">
            <span className="account-kicker"><ShieldCheck size={16}/> Customer identity foundation</span>
            <h1 id="account-title">Your connection.<br/><span>Your account.</span></h1>
            <p>A single profile for future Wi-Fi passes, eSIM purchases and device management—without merging the underlying network entitlements.</p>
            <div className="account-benefits">
              <div><UserRound size={19}/><span>Keep your personal details in one place</span></div>
              <div><LockKeyhole size={19}/><span>Protected sign-in and revocable sessions</span></div>
              <div><ShieldCheck size={19}/><span>Identity checks before regulated services launch</span></div>
            </div>
            <div className="account-safety"><CircleAlert size={18}/> Development environment. Registering an account does not buy data, activate an eSIM or grant Wi-Fi access.</div>
          </div>

          <div className="account-panel">
            {loading ? (
              <div className="account-loading" role="status"><Loader2 className="animate-spin" size={22}/> Checking account service…</div>
            ) : unavailable ? (
              <div className="account-empty" role="status">
                <CircleAlert size={30}/>
                <h2>Accounts not configured here</h2>
                <p>The account service requires an isolated PostgreSQL database. This demonstration storefront remains available without one.</p>
                <Link className="btn btn-outline" href="/">Explore demo plans</Link>
              </div>
            ) : account ? (
              <div>
                <div className="account-panel-top"><div className="account-avatar"><UserRound size={25}/></div><span className="account-status">{account.identityStatus === 'verified' ? 'Verified' : 'Identity not verified'}</span></div>
                <h2>Welcome, {account.displayName}.</h2>
                <p className="account-panel-lead">Manage the details associated with your Lightworld Connect profile.</p>
                <div className="account-readonly"><span>Email address</span><strong>{account.email}</strong><small>Email changes will require a verified confirmation process in a later release.</small></div>
                <form onSubmit={saveProfile} className="account-form">
                  <label htmlFor="profile-name">Full name</label>
                  <input id="profile-name" name="displayName" value={profileName} onChange={e => setProfileName(e.target.value)} minLength={2} maxLength={80} required autoComplete="name"/>
                  <button type="submit" className="btn btn-primary btn-full" disabled={busy}>{busy && <Loader2 size={15} className="animate-spin"/>} Save profile</button>
                </form>
                <button className="account-logout" disabled={busy} onClick={() => void logout()}><LogOut size={16}/> Sign out securely</button>
              </div>
            ) : (
              <div>
                <div className="account-switch" role="group" aria-label="Account action">
                  <button type="button" className={mode === 'register' ? 'selected' : ''} aria-pressed={mode === 'register'} onClick={() => { setMode('register'); setError(''); setMessage(''); }}>Create account</button>
                  <button type="button" className={mode === 'login' ? 'selected' : ''} aria-pressed={mode === 'login'} onClick={() => { setMode('login'); setError(''); setMessage(''); }}>Sign in</button>
                </div>
                <h2>{mode === 'register' ? 'Get started' : 'Welcome back'}</h2>
                <p className="account-panel-lead">{mode === 'register' ? 'Create a development-stage customer profile.' : 'Access your customer profile securely.'}</p>
                <form onSubmit={submitAuth} className="account-form">
                  {mode === 'register' && (
                    <><label htmlFor="account-name">Full name</label><input id="account-name" value={displayName} onChange={e => setDisplayName(e.target.value)} minLength={2} maxLength={80} required autoComplete="name" placeholder="Your full name"/></>
                  )}
                  <label htmlFor="account-email">Email address</label>
                  <input id="account-email" type="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={254} autoComplete="email" required placeholder="you@example.com"/>
                  <label htmlFor="account-password">Password</label>
                  <div className="account-password">
                    <input id="account-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={128} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required placeholder="At least 12 characters"/>
                    <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                  </div>
                  {mode === 'register' && <small className="account-hint">Use a unique password of at least 12 characters. Account verification and password recovery are planned separately.</small>}
                  <button type="submit" className="btn btn-primary btn-full" disabled={busy}>{busy && <Loader2 size={16} className="animate-spin"/>}{mode === 'register' ? 'Create customer account' : 'Sign in securely'}</button>
                </form>
              </div>
            )}
            {error && <p className="account-message account-error" role="alert"><CircleAlert size={17}/>{error}</p>}
            {message && <p className="account-message account-success" role="status"><CheckCircle2 size={17}/>{message}</p>}
          </div>
        </section>
        <footer className="account-footer">© 2026 Lightworld Technologies Ltd. · No real telecom or payment services connected.</footer>
      </div>
    </main>
  );
}
