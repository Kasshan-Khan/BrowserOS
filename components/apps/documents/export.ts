// Getting a document out of BrowserOS: as a web page, or printed (every
// browser can also save a print as PDF).

const STYLE = `
  body { font: 16px/1.6 system-ui, sans-serif; color: #1b1b1f; max-width: 720px; margin: 40px auto; padding: 0 20px; }
  h1, h2, h3 { line-height: 1.25; margin: 1.4em 0 .5em; }
  blockquote { border-left: 3px solid #c3c6d0; margin-left: 0; padding-left: 16px; color: #45464f; }
  pre { background: #f2f3f8; padding: 12px; border-radius: 6px; white-space: pre-wrap; }
  code { background: #f2f3f8; padding: 1px 4px; border-radius: 4px; } pre code { padding: 0; }
  table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid #c3c6d0; padding: 6px 10px; text-align: left; }
  td p, th p, li p { margin: 0; }
  ul[data-type=taskList] { list-style: none; padding-left: 0; } ul[data-type=taskList] li { display: flex; gap: 8px; }
  @media print { body { margin: 0 auto; } }`;

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const page = (title: string, html: string) =>
  `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title><style>${STYLE}</style></head><body>${html}</body></html>`;

export function downloadAsHtml(title: string, html: string): void {
  const url = URL.createObjectURL(new Blob([page(title, html)], { type: 'text/html' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.replace(/[\\/:*?"<>|]/g, '_')}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function printDocument(title: string, html: string): void {
  const frame = document.createElement('iframe');
  // No scripts: only this page may start the print
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = page(title, html);
  frame.onload = () => {
    const win = frame.contentWindow!;
    win.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 100));
    win.focus();
    win.print();
  };
  document.body.append(frame);
}
