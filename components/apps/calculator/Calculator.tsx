'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { workOut } from '@/lib/search/calculate';
import type { AppWindowProps } from '@/registry/app-registry';

interface Entry { sum: string; answer: string }

const MAX_HISTORY = 30;

// What each button types; the ones without text do something else
const BUTTONS: Array<{ label: string; types?: string; name?: string; look: 'number' | 'sign' | 'more' | 'equals' }> = [
  { label: 'C', name: 'Clear', look: 'more' }, { label: '(', types: '(', look: 'more' }, { label: ')', types: ')', look: 'more' }, { label: '⌫', name: 'Delete the last character', look: 'more' },
  { label: '√', types: '√(', name: 'Square root', look: 'more' }, { label: 'xʸ', types: '^', name: 'To the power of', look: 'more' }, { label: '%', types: '%', name: 'Percent', look: 'more' }, { label: '÷', types: '÷', name: 'Divided by', look: 'sign' },
  { label: '7', types: '7', look: 'number' }, { label: '8', types: '8', look: 'number' }, { label: '9', types: '9', look: 'number' }, { label: '×', types: '×', name: 'Times', look: 'sign' },
  { label: '4', types: '4', look: 'number' }, { label: '5', types: '5', look: 'number' }, { label: '6', types: '6', look: 'number' }, { label: '−', types: '−', name: 'Minus', look: 'sign' },
  { label: '1', types: '1', look: 'number' }, { label: '2', types: '2', look: 'number' }, { label: '3', types: '3', look: 'number' }, { label: '+', types: '+', name: 'Plus', look: 'sign' },
  { label: 'π', types: 'π', name: 'Pi', look: 'more' }, { label: '0', types: '0', look: 'number' }, { label: '.', types: '.', name: 'Point', look: 'number' }, { label: '=', name: 'Equals', look: 'equals' },
];

const LOOK = {
  number: { background: 'rgba(255,255,255,0.08)', color: '#cdd6f4' },
  more: { background: 'rgba(255,255,255,0.15)', color: '#cdd6f4' },
  sign: { background: 'rgba(137,180,250,0.25)', color: '#b4d0fb' },
  equals: { background: '#89b4fa', color: '#1e1e2e' },
};

/** 1234567.5 as 1,234,567.5; very large and small numbers stay as they are. */
const readable = (value: string) => value.replace(/^(-?)(\d+)(?=\.|$)/, (_, sign: string, digits: string) => sign + digits.replace(/\B(?=(\d{3})+$)/g, ','));

export default function Calculator({ appState, onStateChange }: AppWindowProps) {
  const [sum, setSum] = useState('');
  const [error, setError] = useState('');
  const [answered, setAnswered] = useState(false); // the sum is the answer to the one before
  const input = useRef<HTMLInputElement>(null);
  // Where the cursor goes after a button; set together with the text, so fast typing stays in order
  const cursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (cursor.current !== null) input.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [sum]);
  const history = (appState.history as Entry[] | undefined) ?? [];

  // The answer so far, while there is something to work out
  const soFar = useMemo(() => {
    if (answered || !/\d.*[-+×÷*/^%−]|[√(π]/.test(sum)) return '';
    const answer = workOut(sum);
    return 'value' in answer ? answer.value : '';
  }, [answered, sum]);

  function change(next: string) {
    setSum(next);
    setError('');
    setAnswered(false);
  }

  /** Types at the cursor. After an answer, a number starts over and a sign goes on with it. */
  function type(text: string) {
    const field = input.current;
    if (answered && /[\d.√π(]/.test(text[0])) change(text);
    else {
      const from = answered ? sum.length : field?.selectionStart ?? sum.length;
      const to = answered ? sum.length : field?.selectionEnd ?? sum.length;
      cursor.current = from + text.length;
      change(sum.slice(0, from) + text + sum.slice(to));
    }
    // On a phone this would open the keyboard over the buttons
    if (!window.matchMedia('(pointer: coarse)').matches) field?.focus();
  }

  function equals() {
    if (!sum.trim() || answered) return;
    const answer = workOut(sum);
    if ('error' in answer) return setError(answer.error);
    if (answer.value !== sum.trim()) {
      onStateChange({ ...appState, history: [{ sum: sum.trim(), answer: answer.value }, ...history].slice(0, MAX_HISTORY) });
    }
    setSum(answer.value);
    setError('');
    setAnswered(true);
  }

  function press(button: (typeof BUTTONS)[number]) {
    if (button.types) type(button.types);
    else if (button.label === 'C') change('');
    else if (button.label === '=') equals();
    else if (answered) change('');
    else {
      const at = input.current?.selectionStart ?? sum.length;
      const to = input.current?.selectionEnd ?? at;
      const from = at === to ? Math.max(0, at - 1) : at;
      cursor.current = from;
      change(sum.slice(0, from) + sum.slice(to));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typed = ({ '*': '×', '/': '÷', '-': '−' } as Record<string, string>)[e.key];
    if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); equals(); }
    else if (e.key === 'Escape') { e.preventDefault(); change(''); }
    else if (typed) { e.preventDefault(); type(typed); }
    else if (answered && /^[\d.(]$/.test(e.key)) { e.preventDefault(); type(e.key); }
  }

  return (
    <div className="flex flex-col h-full" style={{ background: '#11111b', color: '#cdd6f4' }}>
      <ul aria-label="Earlier sums" className="flex-1 min-h-0 flex flex-col-reverse overflow-y-auto px-2 pt-2 text-sm">
        {history.map((entry, i) => (
          <li key={history.length - i}>
            <button onClick={() => { change(entry.sum); input.current?.focus(); }} title="Use this sum again" className="w-full px-2 py-0.5 rounded text-right break-words hover:bg-white/10" style={{ color: '#a6adc8' }}>
              {entry.sum} = <span style={{ color: '#cdd6f4' }}>{readable(entry.answer)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="px-4 py-2 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
        <input
          ref={input} value={sum} onChange={(e) => change(e.target.value)} onKeyDown={handleKeyDown} maxLength={300}
          autoFocus={typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches}
          inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0" aria-label="Sum" aria-invalid={!!error}
          className="w-full bg-transparent text-right text-3xl font-light outline-none tabular-nums"
        />
        <div role="status" className="h-5 text-sm text-right truncate tabular-nums" style={{ color: error ? '#f38ba8' : '#a6adc8' }}>
          {error || (answered ? readable(sum) !== sum && readable(sum) : soFar && `= ${readable(soFar)}`)}
        </div>
      </div>
      <div className="p-3 grid grid-cols-4 gap-2 flex-shrink-0">
        {BUTTONS.map((button) => (
          <button
            key={button.label} aria-label={button.name} onClick={() => press(button)} onPointerDown={(e) => e.preventDefault() /* the cursor stays */}
            className="h-11 rounded-xl text-lg font-medium hover:brightness-125 active:scale-95 transition"
            style={LOOK[button.look]}
          >
            {button.label}
          </button>
        ))}
      </div>
    </div>
  );
}
