const SEARCH = 'https://html.duckduckgo.com/html/?q=';

/** What was typed in the address bar, as an address: a site, or a search for the words. */
export function toAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return URL.canParse(text) ? text : null;
  // "example.com/page", "sub.example.co.in:8080", "93.184.216.34"
  const looksLikeSite = /^[^\s/?#@]+\.[^\s/?#@.]{2,}(:\d+)?([/?#]\S*)?$/.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#]\S*)?$/.test(text);
  if (looksLikeSite && URL.canParse(`https://${text}`)) return `https://${text}`;
  return SEARCH + encodeURIComponent(text);
}

/** Search results link to a page of the search engine that forwards; this is where they lead. */
export function finalAddress(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  const target = /(^|\.)duckduckgo\.com$/.test(url.hostname) && url.pathname === '/l/' ? url.searchParams.get('uddg') : null;
  const final = target && URL.canParse(target) ? new URL(target) : url;
  return final.protocol === 'http:' || final.protocol === 'https:' ? final.href : null;
}
