'use client';

import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { tags as t } from '@lezer/highlight';

function languageFor(name: string): Extension {
  const ext = name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'py': return [python(), indentUnit.of('    ')];
    case 'js': case 'mjs': case 'cjs': return javascript();
    case 'jsx': return javascript({ jsx: true });
    case 'ts': return javascript({ typescript: true });
    case 'tsx': return javascript({ jsx: true, typescript: true });
    case 'html': case 'htm': case 'svg': case 'xml': return html();
    case 'css': return css();
    case 'json': return json();
    case 'md': return markdown();
    default: return [];
  }
}

const theme = EditorView.theme({
  '&': { height: '100%', color: '#cdd6f4', backgroundColor: '#1e1e2e', fontSize: '13.5px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: "ui-monospace, 'Cascadia Code', Consolas, Menlo, monospace", lineHeight: '1.55' },
  '.cm-content': { caretColor: '#89b4fa', userSelect: 'text', WebkitUserSelect: 'text' },
  '.cm-cursor': { borderLeftColor: '#89b4fa' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#45475a' },
  '.cm-gutters': { backgroundColor: '#1a1a28', color: '#6c7086', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.03)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(255,255,255,0.05)', color: '#cdd6f4' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'rgba(137,180,250,0.25)', outline: 'none' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(249,226,175,0.18)' },
  '.cm-panels': { backgroundColor: '#181825', color: '#cdd6f4' },
  '.cm-textfield': { backgroundColor: '#11111b', border: '1px solid #45475a' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: '#313244', border: '1px solid #45475a' },
  '.cm-tooltip': { backgroundColor: '#181825', border: '1px solid #45475a', color: '#cdd6f4' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#45475a', color: '#cdd6f4' },
  '.cm-foldPlaceholder': { backgroundColor: '#313244', border: 'none', color: '#a6adc8' },
}, { dark: true });

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: '#cba6f7' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#a6e3a1' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#fab387' },
  { tag: [t.comment, t.meta], color: '#7f849c', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#89b4fa' },
  { tag: [t.className, t.typeName, t.namespace], color: '#f9e2af' },
  { tag: [t.tagName, t.angleBracket], color: '#89b4fa' },
  { tag: [t.attributeName, t.propertyName], color: '#94e2d5' },
  { tag: [t.operator, t.punctuation, t.bracket], color: '#bac2de' },
  { tag: t.heading, color: '#89b4fa', fontWeight: 'bold' },
  { tag: t.link, color: '#89dceb', textDecoration: 'underline' },
  { tag: t.invalid, color: '#f38ba8' },
]);

/** The text editor of the Code app. `text` is what it starts with, and replaces what is shown when it changes. */
export default function CodeEditor({ name, text, version, readOnly, onChange, onRun, onSave }: {
  name: string;
  text: string;
  /** Changes whenever `text` has to be shown, even if it is the same as before */
  version: number;
  readOnly: boolean;
  onChange: (text: string) => void;
  onRun: () => void;
  onSave: () => void;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const editable = useRef(new Compartment());
  const handlers = useRef({ onChange, onRun, onSave });
  handlers.current = { onChange, onRun, onSave };
  const loading = useRef(false);

  useEffect(() => {
    const created = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        extensions: [
          Prec.highest(keymap.of([
            { key: 'Mod-Enter', run: () => { handlers.current.onRun(); return true; } },
            { key: 'Mod-s', preventDefault: true, run: () => { handlers.current.onSave(); return true; } },
          ])),
          basicSetup,
          keymap.of([indentWithTab]),
          language.current.of([]),
          editable.current.of([]),
          EditorView.contentAttributes.of({ 'aria-label': 'Code' }),
          theme,
          syntaxHighlighting(colors),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !loading.current) handlers.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = created;
    return () => created.destroy();
  }, []);

  useEffect(() => { view.current?.dispatch({ effects: language.current.reconfigure(languageFor(name)) }); }, [name]);
  useEffect(() => { view.current?.dispatch({ effects: editable.current.reconfigure(EditorState.readOnly.of(readOnly)) }); }, [readOnly]);

  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    loading.current = true;
    const { anchor } = v.state.selection.main;
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: text },
      selection: { anchor: Math.min(anchor, text.length) },
    });
    loading.current = false;
  }, [text, version]);

  return <div ref={parent} className="h-full min-w-0 overflow-hidden" />;
}
