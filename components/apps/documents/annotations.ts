import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import { createRelativePositionFromJSON, relativePositionToJSON } from 'yjs';

// Things shown on top of the text without being part of it: other people's
// cursors, and the places comments are about. Both are stored as Yjs relative
// positions, which stay with the text when something before them changes.

export interface Anchor {
  from: string;
  to: string;
}

export interface RemoteCursor {
  peerId: string;
  name: string;
  color: string;
  anchor: string;
  head: string;
}

interface AnnotationState {
  threads: Array<{ id: string; anchor: Anchor }>;
  active: string | null;
  cursors: RemoteCursor[];
}

const key = new PluginKey<AnnotationState>('annotations');

export function setAnnotations(editor: Editor, change: Partial<AnnotationState>): void {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, change).setMeta('addToHistory', false));
}

function sync(state: EditorState) {
  const y = ySyncPluginKey.getState(state);
  return y?.binding ? { doc: y.doc, type: y.type, mapping: y.binding.mapping } : null;
}

export function toRelative(state: EditorState, position: number): string | null {
  const y = sync(state);
  if (!y) return null;
  return JSON.stringify(relativePositionToJSON(absolutePositionToRelativePosition(position, y.type, y.mapping)));
}

/** Null when the text it pointed to is gone. */
export function toAbsolute(state: EditorState, relative: string): number | null {
  const y = sync(state);
  if (!y) return null;
  try {
    const position = relativePositionToAbsolutePosition(y.doc, y.type, createRelativePositionFromJSON(JSON.parse(relative)), y.mapping);
    return position === null ? null : Math.min(position, state.doc.content.size);
  } catch {
    return null;
  }
}

export function rangeOf(state: EditorState, anchor: Anchor | null | undefined): { from: number; to: number } | null {
  if (!anchor) return null;
  const from = toAbsolute(state, anchor.from);
  const to = toAbsolute(state, anchor.to);
  return from !== null && to !== null && from < to ? { from, to } : null;
}

function caret({ name, color }: RemoteCursor): HTMLElement {
  const el = document.createElement('span');
  el.className = 'doc-caret';
  el.dataset.name = name; // drawn by CSS, so it is never copied with the text
  el.style.setProperty('--peer', color);
  return el;
}

export const Annotations = Extension.create<{ onThreadClick: (id: string) => void }>({
  name: 'annotations',
  addOptions: () => ({ onThreadClick: () => {} }),
  addProseMirrorPlugins() {
    const { onThreadClick } = this.options;
    return [
      new Plugin<AnnotationState>({
        key,
        state: {
          init: () => ({ threads: [], active: null, cursors: [] }),
          apply: (tr, value) => ({ ...value, ...(tr.getMeta(key) as Partial<AnnotationState> | undefined) }),
        },
        props: {
          decorations(state) {
            const { threads, active, cursors } = key.getState(state)!;
            const decorations: Decoration[] = [];
            for (const thread of threads) {
              const range = rangeOf(state, thread.anchor);
              if (!range) continue;
              decorations.push(Decoration.inline(range.from, range.to, {
                class: `doc-comment${thread.id === active ? ' active' : ''}`,
                'data-thread': thread.id,
              }));
            }
            for (const cursor of cursors) {
              const head = toAbsolute(state, cursor.head);
              const anchor = toAbsolute(state, cursor.anchor);
              if (head === null || anchor === null) continue;
              decorations.push(Decoration.widget(head, () => caret(cursor), { key: `${cursor.peerId}:${cursor.name}`, side: 10 }));
              if (anchor !== head) {
                decorations.push(Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), { style: `background:${cursor.color}40` }));
              }
            }
            return DecorationSet.create(state.doc, decorations);
          },
          handleClick(_view, _position, event) {
            const id = (event.target as HTMLElement).closest?.('[data-thread]')?.getAttribute('data-thread');
            if (id) onThreadClick(id);
            return false;
          },
        },
      }),
    ];
  },
});
