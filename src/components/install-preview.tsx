'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, MonitorSmartphone, ShieldCheck, X } from 'lucide-react';
import './install-preview.css';

type BrowserInstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

// Installation is an OS/browser action; never impersonate a native APK prompt.
export default function InstallPreview() {
  const pending = useRef<BrowserInstallPrompt | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const triggerButton = useRef<HTMLButtonElement>(null);
  const [installed, setInstalled] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [platform, setPlatform] = useState<'android' | 'ios' | 'desktop'>('desktop');

  useEffect(() => {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setInstalled(isStandalone);
    const ua = navigator.userAgent;
    setPlatform(/iPad|iPhone|iPod/i.test(ua) ? 'ios'
      : /Android/i.test(ua) ? 'android' : 'desktop');

    const onPrompt = (event: Event) => {
      // Show the install prompt only after a user chooses to install.
      event.preventDefault();
      pending.current = event as BrowserInstallPrompt;
    };
    const onInstalled = () => {
      pending.current = null;
      setInstalled(true);
      setInstructionsOpen(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (window.isSecureContext && 'serviceWorker' in navigator) {
      // The worker stores ONLY the generic public offline.html page;
      // no customer, login, API, payment or provisioned content is cached.
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Browsers without service-worker support can still use the web preview.
      });
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!instructionsOpen) return;
    const trigger = triggerButton.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setInstructionsOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const first = closeButton.current;
      const last = doneButton.current;
      if (!first || !last) return;
      const active = document.activeElement;
      if (active !== first && active !== last ||
        (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    closeButton.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [instructionsOpen]);

  async function requestInstall() {
    const prompt = pending.current;
    if (!prompt) {
      setInstructionsOpen(true);
      return;
    }
    pending.current = null;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstalled(true);
        return;
      }
    } catch {
      // Browser declined a programmatic prompt. Offer manual installation steps.
    }
    setInstructionsOpen(true);
  }

  if (installed) return (
    <span className="install-preview-installed" aria-label="Development preview is installed">
      <CheckCircle2 size={16} /> Installed web preview
    </span>
  );

  return (
    <>
      <button type="button" className="btn btn-outline install-preview-trigger" ref={triggerButton}
        onClick={() => void requestInstall()}>
        <Download size={16} /> Install web preview
      </button>
      {instructionsOpen && (
        <div className="install-preview-backdrop" role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setInstructionsOpen(false);
          }}>
          <section className="install-preview-dialog" role="dialog" aria-modal="true"
            aria-labelledby="install-preview-title" aria-describedby="install-preview-description">
            <div className="install-preview-heading">
              <span className="install-preview-icon"><MonitorSmartphone size={24} /></span>
              <button type="button" ref={closeButton} aria-label="Close installation instructions"
                className="install-preview-close" onClick={() => setInstructionsOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <p className="install-preview-overline">LIGHTWORLD CONNECT · DEVELOPMENT</p>
            <h2 id="install-preview-title">Add the preview to your home screen</h2>
            <p id="install-preview-description" className="install-preview-description">
              This installs a shortcut to the web preview with an app-like layout. It is not
              an Android APK or a native iPhone application.
            </p>
            <div className="install-preview-steps">
              {platform === 'ios' ? (
                <p>Open this website in <strong>Safari</strong>, tap <strong>Share</strong>,
                  then <strong>Add to Home Screen</strong> and confirm.</p>
              ) : platform === 'android' ? (
                <p>Open this website in <strong>Chrome</strong>. Tap the browser&apos;s
                  <strong> ⋮ menu</strong>, choose <strong>Install app</strong>
                  (or <strong>Add to Home screen</strong>) and confirm.</p>
              ) : (
                <p>Open the site in <strong>Chrome or Edge</strong>, then use the
                  browser menu and choose <strong>Install Lightworld Connect</strong>,
                  if available.</p>
              )}
            </div>
            <div className="install-preview-caution">
              <ShieldCheck size={19} />
              <span>Preview only. No real payments, mobile data, eSIM activation or Wi-Fi
                access. Account and payment details are never stored offline.</span>
            </div>
            <button type="button" className="btn btn-primary install-preview-done" ref={doneButton}
              onClick={() => setInstructionsOpen(false)}>
              Understood
            </button>
          </section>
        </div>
      )}
    </>
  );
}
