'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Field, FormError } from '@/components/auth/Field';
import { TryButton } from '@/components/guest/TryButton';
import { safePath } from '@/lib/safe-path';
import { useAuthStore } from '@/store/auth.store';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setUser = useAuthStore((s) => s.setUser);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        credentials: 'include',
      });
      const data = await res.json();
      if (res.ok) {
        setUser(data.data.user);
        router.push(safePath(searchParams.get('from'), window.location.origin));
        return; // the button stays busy until the desktop is there
      }
      setError(data.error ?? 'You could not be signed in');
    } catch {
      setError('No connection. Check your internet and try again.');
    }
    setIsLoading(false);
  }

  return (
    <>
      <div className="auth-form">
        <h1>Sign in</h1>
        {searchParams.has('session_expired') && !error && <p role="status" className="auth-note">You were signed out. Sign in again to go on.</p>}
        {searchParams.has('deleted') && !error && <p role="status" className="auth-note">Your desktop and everything on it was deleted.</p>}
        <FormError>{error}</FormError>
        <form onSubmit={handleSubmit} className="space-y-5">
          <Field label="Email" type="email" required autoComplete="email" value={email} onChange={setEmail} />
          <Field
            label="Password" type="password" required autoComplete="current-password" value={password} onChange={setPassword}
            aside={<Link href="/reset-password" className="auth-link text-sm">Forgot it?</Link>}
          />
          <button type="submit" disabled={isLoading} className="auth-button">{isLoading ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p className="auth-more">New here? <Link href="/signup" className="auth-link">Create an account</Link></p>
      </div>
      <TryButton onError={setError} />
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-form"><h1>Sign in</h1></div>}>
      <LoginForm />
    </Suspense>
  );
}
