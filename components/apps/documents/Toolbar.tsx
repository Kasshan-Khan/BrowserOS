'use client';

import { useEditorState, type Editor } from '@tiptap/react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Code, CodeXml, Columns3, Highlighter, Italic, Link, List, ListChecks, ListOrdered,
  MessageSquarePlus, Minus, Quote, Redo2, Rows3, Strikethrough, Table, Trash2, Underline, Undo2, type LucideIcon,
} from 'lucide-react';

export function ToolButton({ icon: Icon, label, active, disabled, onClick }: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} // keeps the selection in the text
      onClick={onClick}
      className="flex-shrink-0 w-7 h-7 rounded flex items-center justify-center hover:bg-white/10 disabled:opacity-30"
      style={{ background: active ? 'rgba(137,180,250,0.25)' : undefined, color: active ? '#89b4fa' : '#cdd6f4' }}
    >
      <Icon size={15} />
    </button>
  );
}

const Divider = () => <span className="flex-shrink-0 w-px h-5 mx-1" style={{ background: 'rgba(255,255,255,0.1)' }} />;

const STYLES = [
  { value: 'p', label: 'Text' },
  { value: '1', label: 'Title' },
  { value: '2', label: 'Heading' },
  { value: '3', label: 'Subheading' },
];

export function Toolbar({ editor, canEdit, onComment }: { editor: Editor | null; canEdit: boolean; onComment: () => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => e && !e.isDestroyed ? {
      style: [1, 2, 3].find((level) => e.isActive('heading', { level }))?.toString() ?? 'p',
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'),
      code: e.isActive('code'), highlight: e.isActive('highlight'), link: e.isActive('link'),
      bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList'), tasks: e.isActive('taskList'),
      quote: e.isActive('blockquote'), codeBlock: e.isActive('codeBlock'), table: e.isActive('table'),
      center: e.isActive({ textAlign: 'center' }), right: e.isActive({ textAlign: 'right' }),
      canUndo: e.can().undo(), canRedo: e.can().redo(),
    } : null,
  });
  if (!editor || !s) return null;
  const run = () => editor.chain().focus();

  function setLink() {
    const current = editor!.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link to (empty to remove it):', current ?? 'https://');
    if (url === null) return;
    if (!url.trim() || url.trim() === 'https://') run().extendMarkRange('link').unsetLink().run();
    else run().extendMarkRange('link').setLink({ href: /^(https?:|mailto:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}` }).run();
  }

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex items-center gap-0.5 px-2 py-1 flex-shrink-0 overflow-x-auto"
      style={{ background: 'rgba(0,0,0,0.2)', borderBottom: '1px solid rgba(255,255,255,0.06)', scrollbarWidth: 'none' }}
    >
      {canEdit && (
        <>
          <ToolButton icon={Undo2} label="Undo" disabled={!s.canUndo} onClick={() => run().undo().run()} />
          <ToolButton icon={Redo2} label="Redo" disabled={!s.canRedo} onClick={() => run().redo().run()} />
          <Divider />
          <select
            aria-label="Text style"
            value={s.style}
            onChange={(e) => {
              const level = Number(e.target.value);
              if (level) run().setHeading({ level: level as 1 | 2 | 3 }).run();
              else run().setParagraph().run();
            }}
            className="flex-shrink-0 h-7 px-1.5 rounded text-xs outline-none"
            style={{ background: '#313244', color: '#cdd6f4' }}
          >
            {STYLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <Divider />
          <ToolButton icon={Bold} label="Bold" active={s.bold} onClick={() => run().toggleBold().run()} />
          <ToolButton icon={Italic} label="Italic" active={s.italic} onClick={() => run().toggleItalic().run()} />
          <ToolButton icon={Underline} label="Underline" active={s.underline} onClick={() => run().toggleUnderline().run()} />
          <ToolButton icon={Strikethrough} label="Strikethrough" active={s.strike} onClick={() => run().toggleStrike().run()} />
          <ToolButton icon={Highlighter} label="Highlight" active={s.highlight} onClick={() => run().toggleHighlight().run()} />
          <ToolButton icon={Code} label="Code" active={s.code} onClick={() => run().toggleCode().run()} />
          <ToolButton icon={Link} label="Link" active={s.link} onClick={setLink} />
          <Divider />
          <ToolButton icon={List} label="Bullet list" active={s.bullets} onClick={() => run().toggleBulletList().run()} />
          <ToolButton icon={ListOrdered} label="Numbered list" active={s.numbers} onClick={() => run().toggleOrderedList().run()} />
          <ToolButton icon={ListChecks} label="Checklist" active={s.tasks} onClick={() => run().toggleTaskList().run()} />
          <ToolButton icon={Quote} label="Quote" active={s.quote} onClick={() => run().toggleBlockquote().run()} />
          <ToolButton icon={CodeXml} label="Code block" active={s.codeBlock} onClick={() => run().toggleCodeBlock().run()} />
          <ToolButton icon={Minus} label="Divider" onClick={() => run().setHorizontalRule().run()} />
          <Divider />
          <ToolButton icon={AlignLeft} label="Align left" active={!s.center && !s.right} onClick={() => run().unsetTextAlign().run()} />
          <ToolButton icon={AlignCenter} label="Center" active={s.center} onClick={() => run().setTextAlign('center').run()} />
          <ToolButton icon={AlignRight} label="Align right" active={s.right} onClick={() => run().setTextAlign('right').run()} />
          <Divider />
          {s.table ? (
            <>
              <ToolButton icon={Rows3} label="Add row" onClick={() => run().addRowAfter().run()} />
              <ToolButton icon={Columns3} label="Add column" onClick={() => run().addColumnAfter().run()} />
              <ToolButton icon={Trash2} label="Delete table" onClick={() => run().deleteTable().run()} />
            </>
          ) : (
            <ToolButton icon={Table} label="Insert table" onClick={() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
          )}
          <Divider />
        </>
      )}
      <ToolButton icon={MessageSquarePlus} label="Add comment" onClick={onComment} />
    </div>
  );
}
