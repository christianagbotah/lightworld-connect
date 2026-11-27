'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft, CheckCircle2, CircleAlert, Eye, EyeOff, KeyRound, Loader2,
  LockKeyhole, LogOut, MailCheck, ShieldCheck, Signal, UserRound,
} from 'lucide-react';
import './account.css';

type CustomerOrderDetails = {
  order:CustomerOrderRecord;
  entitlement:{id:string;recordedStatus:string;createdAt:string}|null;
  progress:{
    key:'order'|'payment'|'fulfilment'|'access';
    title:string;
    state:'recorded'|'unverified'|'waiting'|'attention';
    detail:string;
  }[];
  nextAction:string;
  externalPaymentVerified:false;
  providerActivationVerified:false;
  readOnly:true;
};

type CustomerOrderRecord = {
  id: string; planName: string; channel: 'esim' | 'wifi';
  status: 'awaiting_payment' | 'paid' | 'provisioning' | 'fulfilled'
    | 'cancelled' | 'failed' | 'refunded';
  quantity: number; totalPesewas: string; currency: 'GHS';
  createdAt: string; markedPaidAt: string | null; recordedFulfilledAt: string | null;
  paymentIndependentlyVerified: false; liveActivationConfirmed: false;
};

function formatPesewas(raw: string): string {
  const value = BigInt(raw);
  return '₵' + (value / 100n).toLocaleString('en-GH') +
    '.' + (value % 100n).toString().padStart(2,'0');
}

const orderStatusLabels: Record<CustomerOrderRecord['status'],string> = {
  awaiting_payment:'Awaiting payment verification',
  paid:'Marked paid — not independently verified',
  provisioning:'Provisioning recorded — activation unconfirmed',
  fulfilled:'Fulfilment recorded — activation unconfirmed',
  cancelled:'Cancelled',
  failed:'Failed',
  refunded:'Marked refunded — external refund unconfirmed',
};

type CustomerEntitlement = {
  id: string; orderId: string; channel: 'wifi' | 'esim';
  status: 'pending' | 'active' | 'exhausted' | 'expired' | 'revoked' | 'failed';
  allocatedBytes: string | null; usedBytes: string;
  startsAt: string | null; expiresAt: string | null; createdAt: string;
};

function formatTraffic(bytesRaw: string): string {
  const bytes = BigInt(bytesRaw);
  const units = [
    { name: 'TiB', factor: 1099511627776n },
    { name: 'GiB', factor: 1073741824n },
    { name: 'MiB', factor: 1048576n },
    { name: 'KiB', factor: 1024n },
  ];
  for (const unit of units) {
    if (bytes >= unit.factor) {
      const hundredths = bytes * 100n / unit.factor;
      return (hundredths / 100n).toLocaleString('en-GH') + '.' +
        (hundredths % 100n).toString().padStart(2, '0') + ' ' + unit.name;
    }
  }
  return bytes.toLocaleString('en-GH') + ' B';
}


type Account = { id: string; email: string; displayName: string; identityStatus: string; emailVerified: boolean; mfaEnabled: boolean };
type AccountSession = {
  id: string; current: boolean; createdAt: string; expiresAt: string; mfaVerified: boolean;
};
type DemoQuote = {
  id: string; planLabel: string; channel: 'wifi' | 'esim'; quantity: number;
  totalFormatted: string; status: 'simulated_only'; createdAt: string; paid: false; provisioned: false;
};
type SandboxCheckout = {
  id: string; quoteId: string; amountPesewas: number; currency: 'GHS';
  status: 'awaiting_test_confirmation' | 'test_confirmed' | 'test_rejected';
  reference: string | null; realPayment: false; entitlementIssued: false;
  testReversed: boolean; testReversedAt: string | null;
};
type AccountResponse = {
  account?: Account | null;
  error?: string;
  message?: string;
  verificationEmailStatus?: 'sent' | 'not_configured' | 'failed';
};
type Mode = 'register' | 'login' | 'forgot' | 'reset';

export default function AccountPage() {
  const verificationAttempted = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [quotes, setQuotes] = useState<DemoQuote[]>([]);
  const [entitlements, setEntitlements] = useState<CustomerEntitlement[]>([]);
  const [entitlementsAvailable, setEntitlementsAvailable] = useState(false);
  const [orders, setOrders] = useState<CustomerOrderRecord[]>([]);
  const [ordersAvailable, setOrdersAvailable] = useState(false);
  const [ordersNextCursor, setOrdersNextCursor] = useState<string | null>(null);
  const [ordersLoadingMore, setOrdersLoadingMore] = useState(false);
  const [ordersMoreError, setOrdersMoreError] = useState('');
  const orderPageRequest = useRef<AbortController | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [orderDetails, setOrderDetails] = useState<CustomerOrderDetails | null>(null);
  const [orderDetailsBusy, setOrderDetailsBusy] = useState(false);
  const [orderDetailsError, setOrderDetailsError] = useState('');
  const orderDetailRequest = useRef<AbortController | null>(null);
  const [sandboxCheckouts, setSandboxCheckouts] = useState<SandboxCheckout[]>([]);
  const [sandboxEnabled, setSandboxEnabled] = useState(false);
  const [sandboxSaving, setSandboxSaving] = useState<string | null>(null);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [mode, setMode] = useState<Mode>('register');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [secondFactor, setSecondFactor] = useState('');
  const [mfaSetupPassword, setMfaSetupPassword] = useState('');
  const [mfaSetupCode, setMfaSetupCode] = useState('');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; provisioningUri: string } | null>(null);
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[]>([]);
  const [mfaAvailable, setMfaAvailable] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [profileName, setProfileName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function viewOrderDetails(orderId:string) {
    if (selectedOrderId === orderId) {
      orderDetailRequest.current?.abort();
      orderDetailRequest.current = null;
      setSelectedOrderId(null);
      setOrderDetails(null);
      setOrderDetailsBusy(false);
      setOrderDetailsError('');
      return;
    }
    orderDetailRequest.current?.abort();
    const controller = new AbortController();
    orderDetailRequest.current = controller;
    setSelectedOrderId(orderId);
    setOrderDetails(null);
    setOrderDetailsBusy(true);
    setOrderDetailsError('');
    try {
      const response = await fetch(
        '/api/account/orders/' + encodeURIComponent(orderId),
        {cache:'no-store',signal:controller.signal},
      );
      const data = await response.json() as CustomerOrderDetails & {error?:string};
      if(!response.ok) throw new Error(data.error || 'Unable to load order details.');
      if(data.order?.id !== orderId || data.readOnly !== true ||
         data.externalPaymentVerified !== false ||
         data.providerActivationVerified !== false) {
        throw new Error('Unexpected order status response.');
      }
      if(!controller.signal.aborted) setOrderDetails(data);
    } catch(cause) {
      if(!controller.signal.aborted) {
        setOrderDetailsError(cause instanceof Error ? cause.message : 'Unable to load order details.');
      }
    } finally {
      if(orderDetailRequest.current === controller) {
        orderDetailRequest.current = null;
        setOrderDetailsBusy(false);
      }
    }
  }

  async function loadOlderOrders() {
    if (!ordersNextCursor || ordersLoadingMore || orderPageRequest.current) return;
    const cursor=ordersNextCursor;
    const controller=new AbortController();
    orderPageRequest.current=controller;
    setOrdersLoadingMore(true);
    setOrdersMoreError('');
    try {
      const response=await fetch(
        '/api/account/orders?cursor='+encodeURIComponent(cursor),
        {cache:'no-store',signal:controller.signal},
      );
      const data=await response.json() as {
        orders?:CustomerOrderRecord[];
        nextCursor?:string|null;
        readOnly?:boolean;
        merchantEvidenceVerified?:boolean;
        liveProvisioningAvailable?:boolean;
        error?:string;
      };
      if(!response.ok)throw new Error(data.error||'Older order records are unavailable.');
      if(data.readOnly!==true || data.merchantEvidenceVerified!==false ||
        data.liveProvisioningAvailable!==false ||
        !Array.isArray(data.orders) || data.orders.length===0 ||
        data.orders.length>20 ||
        !(data.nextCursor===null||typeof data.nextCursor==='string') ||
        data.nextCursor===cursor) {
        throw new Error('Unexpected secure order history response.');
      }
      if(controller.signal.aborted)return;
      setOrders(existing=>{
        const known=new Set(existing.map(order=>order.id));
        const additional=data.orders!.filter(order=>!known.has(order.id));
        return [...existing,...additional];
      });
      setOrdersNextCursor(data.nextCursor??null);
    } catch(cause) {
      if(!controller.signal.aborted) {
        setOrdersMoreError(cause instanceof Error
          ? cause.message : 'Older order records are temporarily unavailable.');
      }
    } finally {
      if(orderPageRequest.current===controller) {
        orderPageRequest.current=null;
        setOrdersLoadingMore(false);
      }
    }
  }

  const reload = useCallback(async () => {
    orderPageRequest.current?.abort();
    orderPageRequest.current=null;
    setOrdersNextCursor(null);
    setOrdersMoreError('');
    setOrdersLoadingMore(false);
    orderDetailRequest.current?.abort();
    orderDetailRequest.current = null;
    setSelectedOrderId(null);
    setOrderDetails(null);
    setOrderDetailsError('');
    setOrderDetailsBusy(false);
    try {
      const response = await fetch('/api/account', { cache: 'no-store' });
      if (response.status === 503) {
        setUnavailable(true);
        return;
      }
      if (response.status === 401) {
        setAccount(null);
        setQuotes([]);
        setEntitlements([]);
        setEntitlementsAvailable(false);
        setOrders([]);
        setOrdersNextCursor(null);
        setOrdersMoreError('');
        setOrdersAvailable(false);
        setSessions([]);
        setSandboxCheckouts([]);
        return;
      }
      if (!response.ok) throw new Error('The account service could not be reached.');
      const data = await response.json() as AccountResponse;
      if (data.account) {
        setAccount(data.account);
        setProfileName(data.account.displayName);
        setQuotes([]);
        setEntitlements([]);
        setEntitlementsAvailable(false);
        setOrders([]);
        setOrdersNextCursor(null);
        setOrdersMoreError('');
        setOrdersAvailable(false);
        setSandboxCheckouts([]);
        try {
          const statusResponse = await fetch('/api/auth/mfa/status', { cache: 'no-store' });
          if (statusResponse.ok) {
            const payload = await statusResponse.json() as { mfa?: { configured: boolean } };
            setMfaAvailable(Boolean(payload.mfa?.configured));
          }
        } catch { /* Account remains usable if the optional security service is down. */ }
        try {
          const sessionsResponse = await fetch('/api/account/sessions', { cache: 'no-store' });
          if (sessionsResponse.ok) {
            const payload = await sessionsResponse.json() as { sessions?: AccountSession[] };
            setSessions(Array.isArray(payload.sessions) ? payload.sessions : []);
          }
        } catch { /* Active sessions can be refreshed separately. */ }
        try {
          const sandboxResponse = await fetch('/api/account/sandbox-checkouts', { cache: 'no-store' });
          setSandboxEnabled(sandboxResponse.ok);
          if (sandboxResponse.ok) {
            const result = await sandboxResponse.json() as { checkouts?: SandboxCheckout[] };
            setSandboxCheckouts(result.checkouts ?? []);
          }
        } catch {
          setSandboxEnabled(false);
        }
        try {
          const entitlementResponse = await fetch('/api/account/entitlements', { cache: 'no-store' });
          setEntitlementsAvailable(entitlementResponse.ok);
          if (entitlementResponse.ok) {
            const details = await entitlementResponse.json() as { entitlements?: CustomerEntitlement[] };
            setEntitlements(Array.isArray(details.entitlements) ? details.entitlements : []);
          }
        } catch {
          setEntitlementsAvailable(false);
        }
        try {
          const orderResponse=await fetch('/api/account/orders',{cache:'no-store'});
          setOrdersAvailable(orderResponse.ok);
          if(orderResponse.ok) {
            const orderData=await orderResponse.json() as {
              orders?:CustomerOrderRecord[];
              nextCursor?:string|null;
              readOnly:boolean;
              merchantEvidenceVerified:boolean;
              liveProvisioningAvailable:boolean;
            };
            if(orderData.readOnly!==true ||
               orderData.merchantEvidenceVerified!==false ||
               orderData.liveProvisioningAvailable!==false ||
               !Array.isArray(orderData.orders) ||
               !(orderData.nextCursor===null || typeof orderData.nextCursor==='string')) {
              throw new Error('Unexpected order history response.');
            }
            setOrders(orderData.orders);
            setOrdersNextCursor(orderData.nextCursor??null);
          }
        } catch {
          setOrdersAvailable(false);
        }
        try {
          const quoteResponse = await fetch('/api/account/quotes', { cache: 'no-store' });
          if (quoteResponse.ok) {
            const quoteData = await quoteResponse.json() as { quotes?: DemoQuote[] };
            setQuotes(Array.isArray(quoteData.quotes) ? quoteData.quotes : []);
          }
        } catch {
          // Saved demo quotes never block access to the customer account.
        }
      }
    } catch {
      setError('Unable to reach the account service.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => () => {
    orderPageRequest.current?.abort();
    orderDetailRequest.current?.abort();
  }, []);

  useEffect(() => {
    const match = /^#(verify|reset)=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
    if (!match) return;
    // Fragment tokens are never sent in HTTP requests/referrers. Remove them from the address bar.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    const [, purpose, token] = match;
    if (purpose === 'reset') {
      setRecoveryToken(token);
      setMode('reset');
      setMessage('Enter a new password to complete your recovery request.');
      return;
    }
    if (verificationAttempted.current) return;
    verificationAttempted.current = true;
    void (async () => {
      setBusy(true);
      setError('');
      try {
        const response = await fetch('/api/auth/email/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const result = await response.json() as AccountResponse;
        if (!response.ok) throw new Error(result.error || 'Email verification failed.');
        setMessage('Email address verified. This does not replace regulated identity checks.');
        await reload();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Email verification failed.');
      } finally {
        setBusy(false);
      }
    })();
  }, [reload]);

  function switchMode(next: Mode) {
    setMode(next);
    setError('');
    setMessage('');
    setPassword('');
    setSecondFactor('');
    setNewPassword('');
    setShowPassword(false);
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const response = await fetch('/api/auth/' + (mode === 'register' ? 'register' : 'login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email, password, ...(mode === 'register' ? { displayName } : {}),
          ...(mode === 'login' && secondFactor ? /^\d{6}$/.test(secondFactor)
            ? { otp: secondFactor } : { recoveryCode: secondFactor } : {}),
        }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok || !data.account) throw new Error(data.error || 'Unable to complete this request.');
      setAccount(data.account);
      setQuotes([]);
      setEntitlements([]);
      setEntitlementsAvailable(false);
      orderPageRequest.current?.abort();
      setOrders([]);
      setOrdersNextCursor(null);
      setOrdersMoreError('');
      setOrdersAvailable(false);
      setSessions([]);
      setProfileName(data.account.displayName);
      setPassword('');
      setSecondFactor('');
      await reload();
      setMessage(mode === 'register'
        ? data.verificationEmailStatus === 'sent'
          ? 'Your account was created. Check your inbox to verify your email.'
          : 'Your account was created, but verification email delivery is not currently available.'
        : 'You are signed in.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  }

  async function forgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/password/forgot', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok) throw new Error(data.error || 'Recovery could not be requested.');
      setMessage(data.message || 'If an account exists for this email, instructions will be sent.');
      setMode('login');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recovery is unavailable.');
    } finally {
      setBusy(false);
    }
  }

  async function applyReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/password/reset', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: recoveryToken, password: newPassword }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok) throw new Error(data.error || 'Password reset was not successful.');
      setRecoveryToken('');
      setNewPassword('');
      setAccount(null);
      setQuotes([]);
      setEntitlements([]);
      setEntitlementsAvailable(false);
      orderPageRequest.current?.abort();
      setOrders([]);
      setOrdersNextCursor(null);
      setOrdersMoreError('');
      setOrdersAvailable(false);
      setMode('login');
      setMessage('Password changed. All old sessions are invalid. Sign in with your new password.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reset this password.');
    } finally {
      setBusy(false);
    }
  }

  async function beginAuthenticatorSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    setMfaRecoveryCodes([]);
    try {
      const response = await fetch('/api/auth/mfa/setup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: mfaSetupPassword }),
      });
      const data = await response.json() as {
        setup?: { secret: string; provisioningUri: string };
        error?: string;
      };
      if (!response.ok || !data.setup) throw new Error(data.error || 'Authenticator setup could not start.');
      setMfaSetup(data.setup);
      setMfaSetupCode('');
      setMfaSetupPassword('');
      setMessage('Add this key to your authenticator app and confirm with the current 6-digit code. Setup expires in 10 minutes.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to start setup.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmAuthenticatorSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/mfa/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: mfaSetupCode }),
      });
      const data = await response.json() as {
        enabled?: boolean; recoveryCodes?: string[]; error?: string;
      };
      if (!response.ok || !data.enabled || !data.recoveryCodes) {
        throw new Error(data.error || 'Authenticator code was not accepted.');
      }
      setMfaRecoveryCodes(data.recoveryCodes);
      setMfaSetup(null);
      setMfaSetupCode('');
      setAccount(current => current ? { ...current, mfaEnabled: true } : current);
      setMessage('Authenticator enabled. Save the one-time recovery codes below in a secure offline place.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to confirm setup.');
    } finally {
      setBusy(false);
    }
  }

  async function manageSessions(action: 'revoke' | 'revoke_others' | 'revoke_all', sessionId?: string) {
    if (action === 'revoke_all' && !window.confirm('Sign out every device, including this one?')) return;
    if (action === 'revoke_others' && !window.confirm('Sign out all other devices?')) return;
    if (action === 'revoke' && !window.confirm('Revoke this session now?')) return;
    setSessionBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/account/sessions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(sessionId ? { sessionId } : {}) }),
      });
      const result = await response.json() as { revoked?: number; currentRevoked?: boolean; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to revoke sessions.');
      if (result.currentRevoked) {
        setAccount(null);
        setSessions([]);
        setQuotes([]);
        setEntitlements([]);
        setEntitlementsAvailable(false);
        orderPageRequest.current?.abort();
        setOrders([]);
        setOrdersNextCursor(null);
        setOrdersMoreError('');
        setOrdersAvailable(false);
        setMode('login');
        setMessage('Sessions revoked. Sign in again to continue.');
      } else {
        const refreshed = await fetch('/api/account/sessions', { cache: 'no-store' });
        if (refreshed.ok) {
          const list = await refreshed.json() as { sessions?: AccountSession[] };
          setSessions(list.sessions ?? []);
        }
        setMessage(String(result.revoked ?? 0) + ' session(s) signed out.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to manage sessions.');
    } finally {
      setSessionBusy(false);
    }
  }

  async function saveSandboxCheckout(quoteId: string) {
    setSandboxSaving(quoteId);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/account/sandbox-checkouts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quoteId, idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json() as { error?: string; intent?: SandboxCheckout };
      if (!response.ok || !result.intent) {
        throw new Error(result.error || 'Unable to open internal sandbox checkout.');
      }
      const list = await fetch('/api/account/sandbox-checkouts', { cache: 'no-store' });
      if (list.ok) {
        const updated = await list.json() as { checkouts?: SandboxCheckout[] };
        setSandboxCheckouts(updated.checkouts ?? []);
      }
      setMessage('Internal test checkout saved. This is NOT a charge, payment confirmation or data activation.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sandbox checkout could not be saved.');
    } finally {
      setSandboxSaving(null);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/account', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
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

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/password/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json() as AccountResponse;
      if (!response.ok) throw new Error(data.error || 'Password change failed.');
      setCurrentPassword('');
      setNewPassword('');
      setPassword('');
      setAccount(null);
      setQuotes([]);
      setEntitlements([]);
      setEntitlementsAvailable(false);
      orderPageRequest.current?.abort();
      setOrders([]);
      setOrdersNextCursor(null);
      setOrdersMoreError('');
      setOrdersAvailable(false);
      setMode('login');
      setMessage('Password updated. All sessions have been signed out. Please sign in again.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change your password.');
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/auth/email/resend', { method: 'POST' });
      const data = await response.json() as AccountResponse;
      if (!response.ok) throw new Error(data.error || 'Email could not be sent.');
      setMessage('Verification instructions have been sent. Check your inbox.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to resend verification email.');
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
      setQuotes([]);
      setEntitlements([]);
      setEntitlementsAvailable(false);
      orderPageRequest.current?.abort();
      setOrders([]);
      setOrdersNextCursor(null);
      setOrdersMoreError('');
      setOrdersAvailable(false);
      setMfaSetup(null);
      setMfaRecoveryCodes([]);
      setSecondFactor('');
      setPassword('');
      setMode('login');
      setMessage('You have signed out.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unexpected error.');
    } finally {
      setBusy(false);
    }
  }

  const activeForm = mode === 'register' || mode === 'login';

  return (
    <main className="account-shell">
      <div className="account-container">
        <header className="account-header">
          <Link className="brand" href="/"><span className="brand-mark"><Signal size={20}/></span><span>Lightworld <span>Connect</span></span></Link>
          <Link className="account-back" href="/"><ArrowLeft size={16}/> Back to storefront</Link>
        </header>
        <section className="account-layout" aria-labelledby="account-title">
          <div className="account-aside">
            <span className="account-kicker"><ShieldCheck size={16}/> Secure customer access</span>
            <h1 id="account-title">Your connection.<br/><span>Your account.</span></h1>
            <p>A unified profile for future Wi-Fi passes, eSIM packages and connected devices—without merging separate telecom entitlements.</p>
            <div className="account-benefits">
              <div><UserRound size={19}/><span>Keep your personal details in one place</span></div>
              <div><LockKeyhole size={19}/><span>Protected sign-in, recovery and session revocation</span></div>
              <div><MailCheck size={19}/><span>Email ownership verification, separate from identity checks</span></div>
            </div>
            <div className="account-safety"><CircleAlert size={18}/> Development environment. An account cannot buy data, activate an eSIM or grant Wi-Fi access.</div>
          </div>
          <div className="account-panel">
            {loading ? (
              <div className="account-loading" role="status"><Loader2 className="animate-spin" size={22}/> Checking account service…</div>
            ) : unavailable ? (
              <div className="account-empty" role="status">
                <CircleAlert size={30}/><h2>Customer access is not open yet</h2>
                <p>Our private testing environment is being verified. Public account registration,
                  sign-in, email recovery and order management are temporarily restricted.
                  No payment or mobile data activation is available.</p>
                <p>In the meantime, you can explore plans and run a browser-only
                  checkout preview without registering or paying.</p>
                <Link className="btn btn-outline" href="/">Explore demo plans</Link>
              </div>
            ) : mode === 'reset' ? (
              <div>
                <span className="account-kicker"><KeyRound size={15}/> Secure recovery</span>
                <h2>Choose a new password</h2>
                <p className="account-panel-lead">Resetting your password signs out every existing session. This one-time link expires after 15 minutes.</p>
                <form className="account-form" onSubmit={applyReset}>
                  <label htmlFor="recovery-password">New password</label>
                  <div className="account-password">
                    <input id="recovery-password" type={showPassword ? 'text' : 'password'} value={newPassword}
                      onChange={e => setNewPassword(e.target.value)} minLength={12} maxLength={128}
                      autoComplete="new-password" required placeholder="At least 12 characters"/>
                    <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                  </div>
                  <button className="btn btn-primary btn-full" disabled={busy || !recoveryToken}>{busy && <Loader2 size={16} className="animate-spin"/>} Reset password</button>
                </form>
                <button className="account-link" type="button" onClick={() => switchMode('login')}>Return to sign in</button>
              </div>
            ) : account ? (
              <div>
                <div className="account-panel-top">
                  <div className="account-avatar"><UserRound size={25}/></div>
                  <span className="account-status">{account.emailVerified ? 'Email verified' : 'Email not verified'}</span>
                </div>
                <h2>Welcome, {account.displayName}.</h2>
                <p className="account-panel-lead">Manage the details associated with your Lightworld Connect profile.</p>
                <div className="account-readonly">
                  <span>Email address</span><strong>{account.email}</strong>
                  <small>{account.emailVerified
                    ? 'Email ownership confirmed. Additional identity checks will be required for regulated services.'
                    : 'Email ownership has not yet been confirmed. Look for a verification email.'}</small>
                  {!account.emailVerified && (
                    <button className="account-inline-action" type="button" disabled={busy}
                      onClick={() => void resendVerification()}><MailCheck size={15}/> Resend verification email</button>
                  )}
                </div>
                <form onSubmit={saveProfile} className="account-form">
                  <label htmlFor="profile-name">Full name</label>
                  <input id="profile-name" name="displayName" value={profileName} onChange={e => setProfileName(e.target.value)}
                    minLength={2} maxLength={80} required autoComplete="name"/>
                  <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
                    {busy && <Loader2 size={15} className="animate-spin"/>} Save profile
                  </button>
                </form>
                <div className="account-divider"/>
                <h3 className="account-subheading"><KeyRound size={17}/> Password & security</h3>
                <p className="account-panel-lead">Changing your password securely signs out every device, including this one.</p>
                <form className="account-form" onSubmit={changePassword}>
                  <label htmlFor="current-password">Current password</label>
                  <input id="current-password" type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)}
                    minLength={12} maxLength={128} autoComplete="current-password" required/>
                  <label htmlFor="new-password">New password</label>
                  <input id="new-password" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)}
                    minLength={12} maxLength={128} autoComplete="new-password" required/>
                  <button type="submit" className="btn btn-outline btn-full" disabled={busy}><LockKeyhole size={16}/> Change password and sign out</button>
                </form>
                <div className="account-divider"/>
                <h3 className="account-subheading"><ShieldCheck size={17}/> Authenticator security</h3>
                <p className="account-panel-lead">
                  Two-factor authentication is required for platform and partner operations.
                  Codes come from your authenticator app; email verification alone is insufficient.
                </p>
                {account.mfaEnabled ? (
                  <div className="account-readonly">
                    <strong><CheckCircle2 size={15} style={{ display: 'inline', marginRight: 7 }}/> Authenticator enabled</strong>
                    <small>Use a six-digit authenticator code or one unused recovery code each time you sign in.
                      Keep your recovery codes offline. MFA cannot be disabled from this development portal.</small>
                  </div>
                ) : !account.emailVerified ? (
                  <p className="account-hint">Verify your email before configuring your authenticator.</p>
                ) : !mfaAvailable ? (
                  <p className="account-hint">Authenticator setup is not configured on this server yet.</p>
                ) : !mfaSetup ? (
                  <form onSubmit={beginAuthenticatorSetup} className="account-form">
                    <label htmlFor="mfa-setup-password">Confirm current password</label>
                    <input id="mfa-setup-password" type="password" value={mfaSetupPassword}
                      onChange={event => setMfaSetupPassword(event.target.value)}
                      minLength={12} maxLength={128} required autoComplete="current-password"/>
                    <button className="btn btn-outline btn-full" type="submit" disabled={busy}>
                      <ShieldCheck size={16}/> Set up authenticator
                    </button>
                  </form>
                ) : (
                  <div className="account-mfa-setup">
                    <p>Enter this secret manually in an authenticator app. Never share it.</p>
                    <code className="account-secret">{mfaSetup.secret}</code>
                    <p className="account-hint">Account: {account.email}. Choose a time-based, six-digit SHA-1 code.</p>
                    <form className="account-form" onSubmit={confirmAuthenticatorSetup}>
                      <label htmlFor="mfa-setup-code">Current six-digit code</label>
                      <input id="mfa-setup-code" type="text" inputMode="numeric"
                        autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6}
                        value={mfaSetupCode} onChange={event => setMfaSetupCode(event.target.value)}
                        placeholder="123456" required/>
                      <button className="btn btn-primary btn-full" disabled={busy} type="submit">
                        Confirm and enable MFA
                      </button>
                    </form>
                    <button className="account-link" type="button" onClick={() => {
                      setMfaSetup(null); setMfaSetupCode('');
                    }}>Cancel setup</button>
                  </div>
                )}
                {mfaRecoveryCodes.length > 0 && (
                  <div className="account-mfa-setup" role="status">
                    <strong>Save these recovery codes once</strong>
                    <p>Each code works once. Keep them in a secure password manager or offline.
                      They will not be displayed again.</p>
                    <div className="account-recovery-codes">
                      {mfaRecoveryCodes.map((code) => <code key={code}>{code}</code>)}
                    </div>
                    <button type="button" className="account-inline-action"
                      onClick={() => { void navigator.clipboard.writeText(mfaRecoveryCodes.join('\n')); }}>
                      Copy recovery codes
                    </button>
                    <button type="button" className="account-link" onClick={() => setMfaRecoveryCodes([])}>
                      I've saved these codes
                    </button>
                  </div>
                )}
                <div className="account-readonly"><small><strong>Identity review:</strong> {account.identityStatus}. Email confirmation does not approve regulatory identity or KYC.</small></div>
                <div className="account-divider"/>
                <h3 className="account-subheading"><LockKeyhole size={17}/> Active sign-ins</h3>
                <p className="account-panel-lead">
                  Review your currently active account sessions. Only the account owner can see or revoke these sessions.
                </p>
                <div className="account-session-list">
                  {sessions.length === 0 && <p className="account-hint">No active sessions could be listed.</p>}
                  {sessions.map((session) => (
                    <div className="account-session-row" key={session.id}>
                      <div>
                        <strong>{session.current ? 'This device' : 'Another session'}</strong>
                        <small>Signed in {new Date(session.createdAt).toLocaleString('en-GH')}</small>
                        <small>{session.mfaVerified ? 'MFA-verified session' : 'Password session'}</small>
                      </div>
                      <button className="account-inline-action" type="button" disabled={sessionBusy}
                        onClick={() => { void manageSessions('revoke', session.id); }}>
                        Sign out
                      </button>
                    </div>
                  ))}
                </div>
                <div className="account-session-actions">
                  <button type="button" disabled={sessionBusy || sessions.length < 2}
                    className="account-inline-action" onClick={() => { void manageSessions('revoke_others'); }}>
                    Sign out other devices
                  </button>
                  <button type="button" disabled={sessionBusy}
                    className="account-inline-action account-danger" onClick={() => { void manageSessions('revoke_all'); }}>
                    Sign out all devices
                  </button>
                </div>
                <div className="account-divider"/>
                <h3 className="account-subheading"><Signal size={17}/> Your connectivity plans</h3>
                <p className="account-panel-lead">Read-only plan records from your account. Activation credentials and supplier references are never displayed here.</p>
                {!entitlementsAvailable ? (
                  <p className="account-muted" role="status">Secure plan history is not configured or is temporarily unavailable on this server.</p>
                ) : entitlements.length ? (
                  <div className="account-quote-list">
                    {entitlements.map((item) => (
                      <div className="account-quote-item" key={item.id}>
                        <div>
                          <strong>{item.channel === 'wifi' ? 'Wi-Fi access' : 'Mobile eSIM'} · {item.status.replaceAll('_', ' ')}</strong>
                          <small>Recorded {new Date(item.createdAt).toLocaleDateString('en-GH')}</small>
                          <small>Used: {formatTraffic(item.usedBytes)}
                            {item.allocatedBytes ? ' / ' + formatTraffic(item.allocatedBytes) : ' · No recorded cap'}</small>
                          {item.expiresAt && <small>Expires {new Date(item.expiresAt).toLocaleDateString('en-GH')}</small>}
                        </div>
                        <div className="account-quote-value"><small>Read only</small></div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="account-muted">No connectivity plans have been issued to this account. Saved demo quotes are not active plans.</p>
                )}
                <div className="account-divider"/>
                <h3 className="account-subheading"><Signal size={17}/> Your order records</h3>
                <p className="account-panel-lead">
                  Read-only order history. A recorded payment or fulfilment status does not prove
                  independent merchant settlement or an activated eSIM or Wi-Fi service.
                </p>
                {!ordersAvailable ? (
                  <p className="account-muted" role="status">
                    Secure order history is not configured or is temporarily unavailable.
                  </p>
                ) : orders.length ? (
                  <div className="account-quote-list">
                    {orders.map((order) => (
                      <article className="account-order-block" key={order.id}>
                        <div className="account-quote-item">
                          <div>
                            <strong>{order.planName} × {order.quantity}</strong>
                            <small>{order.channel === 'wifi' ? 'Wi-Fi' : 'eSIM'} ·
                              {' '}Order #{order.id.slice(0,8).toUpperCase()}
                            </small>
                            <small>{orderStatusLabels[order.status]}</small>
                            <small>Recorded {new Date(order.createdAt).toLocaleDateString('en-GH',{
                              year:'numeric',month:'short',day:'numeric',
                            })}</small>
                          </div>
                          <div className="account-quote-value">
                            <strong>{formatPesewas(order.totalPesewas)}</strong>
                            <small>Ghana cedis · read only</small>
                            <small>Activation not verified</small>
                          </div>
                        </div>
                        <button className="account-inline-action account-order-toggle"
                          type="button" aria-expanded={selectedOrderId === order.id}
                          aria-controls={'account-order-detail-'+order.id}
                          onClick={() => { void viewOrderDetails(order.id); }}>
                          {selectedOrderId === order.id ? 'Hide order progress' : 'View order progress'}
                        </button>
                        {selectedOrderId === order.id && (
                          <section id={'account-order-detail-'+order.id}
                            className="account-order-details" aria-label="Recorded order progress">
                            {orderDetailsBusy ? (
                              <p role="status" className="account-muted">Loading recorded order progress…</p>
                            ) : orderDetailsError ? (
                              <p role="alert" className="account-muted">{orderDetailsError}</p>
                            ) : orderDetails?.order.id === order.id ? (
                              <>
                                <p className="account-order-disclaimer">
                                  This is a local order history—not a merchant receipt, supplier confirmation
                                  or evidence that you can use mobile data or Wi-Fi.
                                </p>
                                <ol className="account-order-steps">
                                  {orderDetails.progress.map((step) => (
                                    <li key={step.key} className={'account-order-step state-'+step.state}>
                                      <span className="account-order-step-symbol" aria-hidden="true"/>
                                      <div>
                                        <strong>{step.title}</strong>
                                        <small>{step.state === 'recorded' ? 'Local record'
                                          : step.state === 'attention' ? 'Requires review'
                                            : step.state === 'unverified' ? 'Not independently verified'
                                              : 'Awaiting verification'}</small>
                                        <p>{step.detail}</p>
                                      </div>
                                    </li>
                                  ))}
                                </ol>
                                <p className="account-order-next"><strong>Next step:</strong> {orderDetails.nextAction}</p>
                              </>
                            ) : (
                              <p className="account-muted">Order details are unavailable.</p>
                            )}
                          </section>
                        )}
                      </article>
                    ))}
                    <p className="account-order-page-caption" aria-live="polite">
                      Showing {orders.length.toLocaleString('en-GH')} recorded order{orders.length === 1 ? '' : 's'}.
                    </p>
                    {ordersMoreError && <p className="account-order-page-error" role="alert">
                      {ordersMoreError}
                    </p>}
                    {ordersNextCursor && (
                      <button type="button"
                        className="account-inline-action account-order-load-more"
                        disabled={ordersLoadingMore}
                        onClick={() => { void loadOlderOrders(); }}>
                        {ordersLoadingMore ? <Loader2 size={15} className="animate-spin"/> : null}
                        {ordersLoadingMore ? 'Loading older orders…' : 'Load older orders'}
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="account-muted">
                    No order records are associated with this account.
                    Saved demo quotes and test checkouts are listed separately below.
                  </p>
                )}
                <div className="account-divider"/>
                <h3 className="account-subheading">Saved demo quotes</h3>
                <p className="account-panel-lead">These are example selections only. They are not payments, orders, SIM activations or Wi-Fi access passes.</p>
                {quotes.length ? (
                  <div className="account-quote-list">
                    {quotes.map((quote) => (
                      <div className="account-quote-item" key={quote.id}>
                        <div><strong>{quote.planLabel} × {quote.quantity}</strong>
                          <small>{quote.channel === 'wifi' ? 'Wi-Fi' : 'eSIM'} · {new Date(quote.createdAt).toLocaleDateString('en-GH')}</small></div>
                        <div className="account-quote-value">
                          <strong>{quote.totalFormatted}</strong>
                          <small>Simulation only</small>
                          {sandboxCheckouts.find((item) => item.quoteId === quote.id) ? (
                            <small>
                              {sandboxCheckouts.find((item) => item.quoteId === quote.id)?.testReversed
                                ? 'Test reversal recorded — no real money refunded'
                                : sandboxCheckouts.find((item) => item.quoteId === quote.id)?.status.replaceAll('_', ' ')}
                            </small>
                          ) : sandboxEnabled && account.emailVerified ? (
                            <button className="account-inline-action" type="button"
                              disabled={sandboxSaving !== null}
                              onClick={() => { void saveSandboxCheckout(quote.id); }}>
                              {sandboxSaving === quote.id ? 'Saving…' : 'Internal checkout test'}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : <p className="account-muted">No saved demo quotes yet. Choose a sample plan on the storefront to save one.</p>}
                <button className="account-logout" disabled={busy} onClick={() => void logout()}><LogOut size={16}/> Sign out securely</button>
              </div>
            ) : (
              <div>
                {activeForm && (
                  <div className="account-switch" role="group" aria-label="Account action">
                    <button type="button" className={mode === 'register' ? 'selected' : ''} aria-pressed={mode === 'register'} onClick={() => switchMode('register')}>Create account</button>
                    <button type="button" className={mode === 'login' ? 'selected' : ''} aria-pressed={mode === 'login'} onClick={() => switchMode('login')}>Sign in</button>
                  </div>
                )}
                <h2>{mode === 'register' ? 'Get started' : mode === 'login' ? 'Welcome back' : 'Recover your account'}</h2>
                <p className="account-panel-lead">{mode === 'register' ? 'Create your development-stage customer profile.'
                  : mode === 'login' ? 'Sign in to your customer profile securely.'
                    : 'Enter your registered email. If an account exists, a time-limited recovery link will be emailed.'}</p>
                {mode === 'forgot' ? (
                  <form className="account-form" onSubmit={forgotPassword}>
                    <label htmlFor="forgot-email">Email address</label>
                    <input id="forgot-email" type="email" value={email} onChange={e => setEmail(e.target.value)}
                      maxLength={254} autoComplete="email" required placeholder="you@example.com"/>
                    <button className="btn btn-primary btn-full" disabled={busy}>{busy && <Loader2 size={16} className="animate-spin"/>} Request reset link</button>
                    <button className="account-link" type="button" onClick={() => switchMode('login')}>Back to sign in</button>
                  </form>
                ) : (
                  <form className="account-form" onSubmit={submitAuth}>
                    {mode === 'register' && (
                      <><label htmlFor="account-name">Full name</label>
                        <input id="account-name" value={displayName} onChange={e => setDisplayName(e.target.value)}
                          minLength={2} maxLength={80} required autoComplete="name" placeholder="Your full name"/></>
                    )}
                    <label htmlFor="account-email">Email address</label>
                    <input id="account-email" type="email" value={email} onChange={e => setEmail(e.target.value)}
                      maxLength={254} autoComplete="email" required placeholder="you@example.com"/>
                    <label htmlFor="account-password">Password</label>
                    <div className="account-password">
                      <input id="account-password" type={showPassword ? 'text' : 'password'}
                        value={password} onChange={e => setPassword(e.target.value)}
                        minLength={12} maxLength={128} autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        required placeholder="At least 12 characters"/>
                      <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                    </div>
                    {mode === 'login' && (
                      <>
                        <label htmlFor="second-factor">Authenticator or recovery code (if enabled)</label>
                        <input id="second-factor" type="text" value={secondFactor}
                          onChange={event => setSecondFactor(event.target.value.trim())}
                          maxLength={22} autoComplete="one-time-code" inputMode="text"
                          placeholder="6-digit code or one-time recovery code"/>
                        <small className="account-hint">Required for accounts that have enabled two-factor authentication.</small>
                      </>
                    )}
                    {mode === 'register' && <small className="account-hint">Use a unique password of at least 12 characters. Email verification is separate from required identity checks.</small>}
                    <button type="submit" className="btn btn-primary btn-full" disabled={busy}>{busy && <Loader2 size={16} className="animate-spin"/>}{mode === 'register' ? 'Create customer account' : 'Sign in securely'}</button>
                    {mode === 'login' && <button className="account-link" type="button" onClick={() => switchMode('forgot')}>Forgot your password?</button>}
                  </form>
                )}
              </div>
            )}
            {error && <p className="account-message account-error" role="alert"><CircleAlert size={17}/>{error}</p>}
            {message && <p className="account-message account-success" role="status"><CheckCircle2 size={17}/>{message}</p>}
          </div>
        </section>
        <footer className="account-footer">© 2026 Lightworld Technologies Ltd. · No live payments or telecom provisioning.</footer>
      </div>
    </main>
  );
}
