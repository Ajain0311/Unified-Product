import React, { useState } from 'react';
import { zupifyConfig } from '../config';

export const DeleteAccountPage: React.FC = () => {
  const [phone, setPhone] = useState('');
  const [state, setState] = useState<'idle' | 'invalid' | 'sending' | 'received' | 'error'>('idle');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (state === 'sending') return;
    const normalized = phone.replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(normalized)) {
      setState('invalid');
      return;
    }
    setState('sending');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('https://api.rj09sewasuperapp.in/api/deletion-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: normalized }),
        signal: controller.signal,
      });
      if (response.status !== 202 || (await response.json()).received !== true) {
        throw new Error('Request not acknowledged');
      }
      setPhone('');
      setState('received');
    } catch {
      setState('error');
    } finally {
      clearTimeout(timer);
    }
  }

  return (
    <section className="container" style={{ maxWidth: 680, paddingBlock: 48, lineHeight: 1.6 }}>
      <h1>Request account deletion</h1>
      <p style={{ marginBlock: 16 }}>
        Enter the mobile number registered with {zupifyConfig.appName}. Support must verify
        account ownership before deleting any data. Sending this request alone will not close your account.
      </p>
      <div className="card">
        {state === 'received' ? (
          <p role="status">Request received. If the number matches an account, support will review the request and verify ownership before proceeding.</p>
        ) : (
          <form onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
            <label htmlFor="mobile">Registered Indian mobile number</label>
            <input id="mobile" type="tel" autoComplete="tel" required maxLength={20}
              value={phone} disabled={state === 'sending'} onChange={event => setPhone(event.target.value)}
              style={{ width: '100%', padding: 14, borderRadius: 8, fontSize: '1rem' }} />
            {state === 'invalid' && <p role="alert">Enter a valid 10-digit Indian mobile number.</p>}
            {state === 'error' && <p role="alert">We could not confirm your request. Please try again later or email support below.</p>}
            <button className="btn btn-primary" type="submit" disabled={state === 'sending'}>
              {state === 'sending' ? 'Sending…' : 'Request account deletion'}
            </button>
          </form>
        )}
      </div>
      <h2 style={{ marginTop: 32 }}>What happens to your data?</h2>
      <p>Your request covers your profile, saved addresses, device registrations and active listings.
        Some transaction records may need to be retained for accounting or dispute resolution.</p>
      <p style={{ marginTop: 16 }}>For help, email <a href={`mailto:${zupifyConfig.supportEmail}`}>{zupifyConfig.supportEmail}</a>.
        Never share your OTP or password.</p>
    </section>
  );
};
