/**
 * Serves the production build the way GitHub Pages serves a project site: only under a sub-path
 * (default /yarong-balance-lab/), static files with their content types, no history fallback, 404 elsewhere.
 *
 *   npm run build
 *   node e2e/serve-pages.mjs                     # http://127.0.0.1:4173/yarong-balance-lab/
 *   BASE=http://127.0.0.1:4173/yarong-balance-lab/ node e2e/verify.mjs
 *
 * PORT and PAGES_PATH change the port and the sub-path. Requests are logged to stdout when LOG=1.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const PORT = Number(process.env.PORT ?? 4173);
const PREFIX = process.env.PAGES_PATH ?? '/yarong-balance-lab/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

if (!existsSync(join(ROOT, 'index.html'))) {
  console.error('dist/index.html not found: run `npm run build` first');
  process.exit(1);
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (process.env.LOG) console.log(req.method, path);
  if (path === PREFIX.slice(0, -1)) {
    res.writeHead(301, { location: PREFIX }).end();
    return;
  }
  if (!path.startsWith(PREFIX)) {
    res.writeHead(404).end('not found (outside the Pages sub-path)');
    return;
  }
  let file = normalize(join(ROOT, path.slice(PREFIX.length)));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`serving dist/ at http://127.0.0.1:${PORT}${PREFIX}`));
