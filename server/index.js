import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { networkInterfaces } from 'node:os';
import { connectArena } from './game-server.js';
import { TournamentStore } from './tournament.js';

const production = process.argv.includes('--production');
const port = Number(process.env.PORT || 3001);
const root = resolve(import.meta.dirname, '..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const vite = production ? null : await (await import('vite')).createServer({
  root,
  server: {
    middlewareMode: true,
    watch: { ignored: ['**/results/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/results/**'] },
  },
  appType: 'spa',
});
const server = createServer(async (req, res) => {
  if (vite) { vite.middlewares(req, res); return; }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, 'dist', `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(resolve(root, 'dist') + sep)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(body);
  } catch { res.writeHead(404).end('Not found'); }
});
const { wss } = connectArena(server, { tournamentStore: new TournamentStore(resolve(root, 'results/tournaments')) });
server.listen(port, '0.0.0.0', () => {
  console.log(`AIM PARTY ready: http://localhost:${port}`);
  for (const addresses of Object.values(networkInterfaces())) for (const address of addresses || []) {
    if (address.family === 'IPv4' && !address.internal) console.log(`LAN: http://${address.address}:${port}`);
  }
});
async function stop() { for (const ws of wss.clients) ws.terminate(); wss.close(); server.close(); await vite?.close(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
