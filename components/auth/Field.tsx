'use client';

import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'id'> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  /** Next to the label, such as a link */
  aside?: ReactNode;
}

/** A labelled field of the sign-in pages. Passwords can be shown. */
export function Field({ label, value, onChange, hint, error, aside, type = 'text', ...input }: Props) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';
  const note = error ?? hint;

  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label htmlFor={id} className="text-sm">{label}</label>
        {aside}
      </div>
      <div className="relative">
        <input
          {...input} id={id} type={isPassword && shown ? 'text' : type} value={value} onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined}
          className="auth-input" style={isPassword ? { paddingRight: 64 } : undefined}
        />
        {isPassword && (
          <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Hide what was typed' : 'Show what was typed'} className="auth-reveal">
            {shown ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      {note && <p id={`${id}-note`} className="mt-1.5 text-[13px]" style={{ color: error ? 'var(--auth-error)' : 'var(--auth-muted)' }}>{note}</p>}
    </div>
  );
}

/** What went wrong, read out by screen readers when it appears. */
export function FormError({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="auth-error">{children}</p> : null;
}
