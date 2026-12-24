'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Field, FormError } from '@/components/auth/Field';
import { TryButton } from '@/components/guest/TryButton';
import { useAuthStore } from '@/store/auth.store';

export default function SignupPage() {
  const router = useRouter();
  const setUser = useAuthStore((s) => s.setUser);

  const [form, setForm] = useState({ displayName: '', username: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [globalError, setGlobalError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setGlobalError('');
    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
        credentials: 'include',
      });
      const data = await res.json();
      if (res.ok) {
        setUser(data.data.user);
        router.push('/desktop');
        return; // the button stays busy until the desktop is there
      }
      if (data.details) setErrors(data.details);
      else setGlobalError(data.error ?? 'Your account could not be created');
    } catch {
      setGlobalError('No connection. Check your internet and try again.');
    }
    setIsLoading(false);
  }

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (value: string) => setForm((now) => ({ ...now, [key]: value })),
    error: errors[key]?.[0],
    required: true,
  });

  return (
    <>
      <div className="auth-form">
        <h1>Create an account</h1>
        <FormError>{globalError}</FormError>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Your name" autoComplete="name" {...field('displayName')} />
          <Field label="Username" autoComplete="username" autoCapitalize="none" spellCheck={false} hint="Friends use it to find you" {...field('username')} />
          <Field label="Email" type="email" autoComplete="email" {...field('email')} />
          <Field label="Password" type="password" autoComplete="new-password" hint="At least 8 characters" {...field('password')} />
          <button type="submit" disabled={isLoading} className="auth-button">{isLoading ? 'Creating your account…' : 'Create account'}</button>
        </form>
        <p className="auth-more">Already have one? <Link href="/login" className="auth-link">Sign in</Link></p>
      </div>
      <TryButton onError={setGlobalError} />
    </>
  );
}
