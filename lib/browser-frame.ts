// Inside the Browser app, link clicks and searches are handed to the parent window, which
// loads the next page through the proxy. Opened directly (not framed), links
// behave normally.
export const LINK_INTERCEPT_SCRIPT = `<script>
document.addEventListener('click', function (e) {
  if (window.parent === window) return;
  var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!link) return;
  var raw = link.getAttribute('href') || '';
  if (raw.charAt(0) === '#') return;
  var href = link.href;
  if (!/^https?:/i.test(href)) return;
  e.preventDefault();
  window.parent.postMessage({ type: 'BROWSER_NAVIGATE', url: href }, '*');
});
// Searching on a site is a form, not a link
document.addEventListener('submit', function (e) {
  var form = e.target;
  if (window.parent === window || e.defaultPrevented || !form || form.nodeName !== 'FORM') return;
  var by = e.submitter;
  var method = (by && by.getAttribute('formmethod')) || form.getAttribute('method') || 'get';
  var url;
  try { url = new URL((by && by.getAttribute('formaction')) || form.getAttribute('action') || '', document.baseURI); } catch (_) { return; }
  if (!/^https?:$/.test(url.protocol)) return;
  // Only searches can be passed on; the search engine takes them both ways
  if (method.toLowerCase() !== 'get' && url.hostname !== 'html.duckduckgo.com') return;
  var data = new FormData(form);
  if (by && by.name) data.append(by.name, by.value);
  var query = new URLSearchParams();
  data.forEach(function (value, key) { if (typeof value === 'string') query.append(key, value); });
  url.search = query.toString();
  e.preventDefault();
  window.parent.postMessage({ type: 'BROWSER_NAVIGATE', url: url.href }, '*');
});
</script>`;
