// Prepares a web page for the preview: files from the same folder that it refers
// to are put into the page, since the preview has no access to the user's files.

export function buildPage(html: string, entry: string, files: Record<string, string>): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const folder = entry.split('/').slice(0, -1);
  const find = (url: string | null): string | null => {
    if (!url || /^([a-z][\w+.-]*:|\/\/|#)/i.test(url)) return null; // another website
    const parts = url.startsWith('/') ? [] : [...folder];
    for (const part of decodeURI(url.split(/[?#]/)[0]).split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return files[parts.join('/')] ?? null;
  };

  for (const link of doc.querySelectorAll('link[rel~="stylesheet"]')) {
    const css = find(link.getAttribute('href'));
    if (css === null) continue;
    const style = doc.createElement('style');
    if (link.getAttribute('media')) style.media = link.getAttribute('media')!;
    style.textContent = css;
    link.replaceWith(style);
  }
  for (const script of doc.querySelectorAll('script[src]')) {
    const code = find(script.getAttribute('src'));
    if (code === null) continue;
    // Scripts with defer or type=module run after the page is read; scripts inside the page ignore defer
    if (script.hasAttribute('defer') && !script.getAttribute('type')) doc.body.append(script);
    script.removeAttribute('src');
    script.textContent = code.replace(/<\/(script)/gi, '<\\/$1');
  }
  for (const img of doc.querySelectorAll('img[src]')) {
    const svg = /\.svg$/i.test(img.getAttribute('src')!) ? find(img.getAttribute('src')) : null;
    if (svg !== null) img.setAttribute('src', `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}
