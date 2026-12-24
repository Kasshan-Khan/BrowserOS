// Runs inside the sandboxed frame made by lib/run/program.ts. The program itself
// runs in a worker, so that an endless loop cannot freeze the page; closing the
// frame ends it. This page only passes messages on.
(() => {
  const app = window.parent;
  let worker = null;

  window.addEventListener('message', (e) => {
    if (e.source !== app) return;
    if (worker) return worker.postMessage(e.data);
    // A worker can only be made from this page's own origin, which is unique
    const url = URL.createObjectURL(new Blob([`importScripts(${JSON.stringify(`${location.origin}/sandbox/worker.js`)})`], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = (message) => app.postMessage(message.data, '*');
    worker.onerror = (error) => {
      error.preventDefault();
      app.postMessage({ type: 'failed', message: error.message || 'The program runner could not be loaded' }, '*');
    };
    worker.postMessage(e.data);
  });
  app.postMessage({ type: 'ready' }, '*');
})();
