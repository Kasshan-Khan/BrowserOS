'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Field, FormError } from '@/components/auth/Field';

type Step = 'request' | 'sent' | 'reset' | 'done';

const TITLES: Record<Step, string> = {
  request: 'Reset your password', sent: 'Check your email', reset: 'Choose a new password', done: 'Your password is changed',
};

function ResetPasswordForm() {
  const token = useSearchParams().get('token');
  const [step, setStep] = useState<Step>(token ? 'reset' : 'request');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  async function send(e: React.FormEvent, body: Record<string, string | null>, next: Step) {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) setStep(next);
      else setError(data.details?.password?.[0] ?? data.error ?? 'That did not work. Try again.');
    } catch {
      setError('No connection. Check your internet and try again.');
    }
    setIsLoading(false);
  }

  return (
    <div className="auth-form">
      <h1>{TITLES[step]}</h1>
      <FormError>{error}</FormError>

      {step === 'request' && (
        <form onSubmit={(e) => send(e, { email }, 'sent')} className="space-y-5">
          <Field label="Email" type="email" required autoComplete="email" value={email} onChange={setEmail} hint="We will send you a link to choose a new one" />
          <button type="submit" disabled={isLoading} className="auth-button">{isLoading ? 'Sending…' : 'Send the link'}</button>
        </form>
      )}
      {step === 'sent' && <p role="status">If <strong>{email}</strong> has an account, a link is on its way. It works for one hour. If you do not see it, look in your spam folder.</p>}
      {step === 'reset' && (
        <form onSubmit={(e) => send(e, { token, password }, 'done')} className="space-y-5">
          <Field label="New password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters" />
          <button type="submit" disabled={isLoading} className="auth-button">{isLoading ? 'Saving…' : 'Change password'}</button>
        </form>
      )}
      {step === 'done'
        ? <Link href="/login" className="auth-button">Sign in</Link>
        : <p className="auth-more"><Link href="/login" className="auth-link">Back to sign in</Link></p>}
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-form"><h1>{TITLES.request}</h1></div>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
