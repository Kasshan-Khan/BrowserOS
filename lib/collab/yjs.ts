import type * as YModule from 'yjs';

// Load Yjs through Node's own module cache. The custom server (tsx) and the
// Next.js route bundle would otherwise each load their own copy, and Yjs
// logs an error when it is loaded twice in one process.
// `webpackIgnore` leaves this as Node's own require inside the bundle too.
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const Y: typeof YModule = require(/* webpackIgnore: true */ 'yjs');
