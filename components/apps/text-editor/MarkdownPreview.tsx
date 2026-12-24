'use client';

import { memo, useMemo } from 'react';
import { parseMarkdown, type Block, type Inline } from '@/lib/markdown/parse';

/** A Markdown file as it is meant to be read. */
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <article aria-label="Preview" className="markdown-preview h-full overflow-auto px-6 py-4 text-sm leading-6 break-words">
      {blocks.length > 0 ? <Blocks of={blocks} /> : <p style={{ color: '#a6adc8' }}>Nothing to show yet</p>}
    </article>
  );
});

const HEADING_SIZE = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-sm', 'text-sm'];

function Blocks({ of }: { of: Block[] }) {
  return of.map((block, i) => <BlockView key={i} block={block} />);
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'heading': {
      const Tag = `h${block.level}` as const;
      return <Tag className={`${HEADING_SIZE[block.level - 1]} font-semibold mt-4 mb-2 first:mt-0`}><Inlines of={block.of} /></Tag>;
    }
    case 'paragraph': return <p className="my-2"><Inlines of={block.of} /></p>;
    case 'rule': return <hr className="my-4 border-white/15" />;
    case 'code': return <pre className="my-3 p-3 rounded-lg overflow-x-auto text-xs leading-5" style={{ background: 'rgba(0,0,0,0.3)' }}><code>{block.text}</code></pre>;
    case 'quote': return <blockquote className="my-3 pl-4" style={{ borderLeft: '3px solid rgba(137,180,250,0.5)', color: '#bac2de' }}><Blocks of={block.of} /></blockquote>;
    case 'list': {
      const items = block.items.map((item, i) => (
        <li key={i} className={`my-1 [&>p]:my-0 ${item.done === undefined ? '' : 'list-none flex gap-2 -ml-5'}`}>
          {item.done === undefined ? <Blocks of={item.of} /> : (
            <>
              <input type="checkbox" checked={item.done} readOnly disabled aria-label={item.done ? 'Done' : 'To do'} className="mt-1.5 self-start flex-shrink-0" />
              <div className="flex-1 min-w-0 [&>p]:my-0"><Blocks of={item.of} /></div>
            </>
          )}
        </li>
      ));
      return block.ordered ? <ol start={block.start} className="my-2 pl-6 list-decimal">{items}</ol> : <ul className="my-2 pl-6 list-disc">{items}</ul>;
    }
    case 'table': return (
      <div className="my-3 overflow-x-auto">
        <table className="border-collapse">
          <thead><tr>{block.head.map((cell, i) => <th key={i} className="px-3 py-1.5 border border-white/15 font-semibold" style={{ textAlign: block.align[i] ?? 'left', background: 'rgba(255,255,255,0.05)' }}><Inlines of={cell} /></th>)}</tr></thead>
          <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} className="px-3 py-1.5 border border-white/15" style={{ textAlign: block.align[i] }}><Inlines of={cell} /></td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
}

function Inlines({ of }: { of: Inline[] }) {
  return of.map((part, i) => {
    switch (part.kind) {
      case 'text': return part.text;
      case 'break': return <br key={i} />;
      case 'code': return <code key={i} className="px-1 py-0.5 rounded text-xs" style={{ background: 'rgba(255,255,255,0.1)' }}>{part.text}</code>;
      case 'strong': return <strong key={i}><Inlines of={part.of} /></strong>;
      case 'em': return <em key={i}><Inlines of={part.of} /></em>;
      case 'del': return <del key={i}><Inlines of={part.of} /></del>;
      case 'link': return part.href
        ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow" className="underline" style={{ color: '#89b4fa' }}><Inlines of={part.of} /></a>
        : <span key={i}><Inlines of={part.of} /></span>;
    }
  });
}
