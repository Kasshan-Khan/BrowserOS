// Shows a web page sent by the Code app, and sends back what it logs.
(() => {
  const app = window.parent;
  const show = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack || String(value);
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  };
  const send = (stream, text) => app.postMessage({ type: 'output', stream, text: `${text}\n` }, '*');

  for (const [method, stream] of [['log', 'out'], ['info', 'out'], ['debug', 'out'], ['warn', 'err'], ['error', 'err']]) {
    const original = console[method].bind(console);
    console[method] = (...args) => { original(...args); send(stream, args.map(show).join(' ')); };
  }
  window.addEventListener('error', (e) => send('err', e.message));
  window.addEventListener('unhandledrejection', (e) => send('err', `Unhandled rejection: ${show(e.reason)}`));

  window.addEventListener('message', (e) => {
    if (e.source !== app || e.data?.type !== 'show') return;
    document.open(); // keeps this window, and with it the listeners above
    document.write(e.data.html);
    document.close();
  }, { once: true });
  app.postMessage({ type: 'ready' }, '*');
})();
