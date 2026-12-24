import './env';
import nodeModule from 'node:module';
import { createServer } from 'http';
import next from 'next';
import { initSocketIO } from './lib/socket/server';
import { scheduleCleanup } from './lib/cleanup';
import { savePendingDocuments } from './lib/docs/store';
import { CLIENT_IP_HEADER, clientIpFrom, isPrivateAddress } from './lib/client-ip';
import { serveStaticFile } from './lib/static-files';

const dev = process.env.NODE_ENV !== 'production';
const hostname: string = 'localhost';
const port = parseInt(process.env.PORT || '3000', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
let warnedNoClientIp = false;

app.prepare().then(() => {
  // Only at build time (scripts/build-server.mjs): everything the start needs is
  // loaded and compiled now, so remember that and leave
  if (process.argv.includes('--warm-up')) {
    (nodeModule as { flushCompileCache?: () => void }).flushCompileCache?.(); // Node.js 22.10 and later
    process.exit(0);
  }

  const server = createServer((req, res) => {
    try {
      if (!dev && serveStaticFile(req, res)) return;
      // The only client IP the app trusts; any value the client sent is replaced.
      const clientIp = clientIpFrom(req.socket.remoteAddress, req.headers['cf-connecting-ip']);
      req.headers[CLIENT_IP_HEADER] = clientIp;
      if (!dev && !warnedNoClientIp && !req.headers['cf-connecting-ip'] && isPrivateAddress(clientIp) && !clientIp.startsWith('127.') && clientIp !== '::1') {
        warnedNoClientIp = true;
        console.warn('[client-ip] Requests come through a proxy without CF-Connecting-IP: all clients share one rate limit');
      }
      // Next parses the URL itself (url.parse() is deprecated)
      handle(req, res);
    } catch (err) {
      console.error('Error occurred handling', req.url, err);
      res.statusCode = 500;
      res.end('internal server error');
    }
  });

  // Attach Socket.IO
  initSocketIO(server);

  server.listen(port, () => {
    console.log(`> Local:   http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${port}`);
    
    const { networkInterfaces } = require('os');
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]!) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`> Network: http://${net.address}:${port}`);
        }
      }
    }

    console.log(`> Socket.IO attached`);
    scheduleCleanup();
  });

  // Render stops the old server with SIGTERM on every deploy: first put the
  // latest document edits into their files
  const stop = () => {
    setTimeout(() => process.exit(0), 8000).unref();
    void savePendingDocuments().finally(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
