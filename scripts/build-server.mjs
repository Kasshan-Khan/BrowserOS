// The second half of `npm run build`, for a fast start and less work per visitor:
//  1. server.ts and what it imports become one JavaScript file, dist/server.js
//  2. the app's scripts and styles are compressed once (see lib/static-files.ts)
//  3. the server is loaded once, so that Node.js can keep the compiled code
import { spawnSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { build } from 'esbuild';

const COMPILE_CACHE = '.next/compile-cache';

await build({
  entryPoints: ['server.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  packages: 'external', // node_modules stay where they are
  sourcemap: 'linked',
  banner: {
    js: `require('node:module').enableCompileCache?.(require('node:path').join(process.cwd(), ${JSON.stringify(COMPILE_CACHE)}));`,
  },
});

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const root = path.join('.next', 'static');
const names = (await readdir(root, { recursive: true })).filter((name) => /\.(js|css)$/.test(name));
let before = 0;
let after = 0;
await Promise.all(names.map(async (name) => {
  const file = path.join(root, name);
  const content = await readFile(file);
  const [br, gz] = await Promise.all([
    brotli(content, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.length } }),
    gzip(content, { level: 9 }),
  ]);
  await Promise.all([writeFile(`${file}.br`, br), writeFile(`${file}.gz`, gz)]);
  before += content.length;
  after += br.length;
}));
console.log(`Compressed ${names.length} files: ${Math.round(before / 1024)} KB to ${Math.round(after / 1024)} KB`);

// Only saves time later, so a failure here is not a failed build
const warmUp = spawnSync(process.execPath, ['--conditions', 'react-server', 'dist/server.js', '--warm-up'], {
  env: { ...process.env, NODE_ENV: 'production' },
  stdio: 'inherit',
  timeout: 60_000,
});
console.log(warmUp.status === 0 ? 'Server compiled and ready' : 'Server built (it could not be loaded ahead of time)');
