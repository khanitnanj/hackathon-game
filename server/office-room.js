import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { connectArena } from './game-server.js';
import { TournamentStore } from './tournament.js';

// Only publish the game entry point and the JS/CSS it references. The regular
// production build also contains the submission documents and presentation.
export async function startOfficeRoom(dist, results, { onTournamentComplete } = {}) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const assets = new Map();
  for (const [, url, ext] of html.matchAll(/(?:href|src)="(\/assets\/[\w-]+\.(css|js))"/g)) {
    assets.set(url, { type: ext === 'js' ? 'text/javascript' : 'text/css', body: readFileSync(join(dist, url)) });
  }
  if (!assets.size) throw new Error('Missing AIM PARTY build assets');

  const page = html.replace('</head>', '<meta name="aim-office" content="' + (onTournamentComplete ? 'github' : 'local') + '"></head>');
  const ticket = '/invite/' + randomUUID();
  const cookie = 'aim_party_room=' + randomUUID();
  const observerTicket = '/observe/' + randomUUID();
  const observerCookie = 'aim_party_observer=' + randomUUID();
  const observerPage = html.replace('</head>', '<meta name="aim-observer" content="true"></head>');
  const allowed = (req, credential) => (req.headers.cookie || '').split(/;\s*/).includes(credential);
  const isObserver = req => new URLSearchParams(req.url.split('?')[1]).get('observer') === '1';
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    const path = req.url.split('?')[0];
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === ticket || path === observerTicket) {
        const observer = path === observerTicket;
        const active = ticket + '?room=' + arena.inviteCode;
        if (!observer && req.url !== active) {
          res.writeHead(302, { Location: active });
          return res.end();
        }
        const local = req.headers.host === '127.0.0.1:' + server.address().port;
        res.setHeader('Set-Cookie', (observer ? observerCookie : cookie) + '; HttpOnly; SameSite=Lax; Path=/' + (local ? '' : '; Secure'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(observer ? observerPage : page);
      }
      const asset = assets.get(path);
      if (asset && (allowed(req, cookie) || allowed(req, observerCookie))) {
        res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
        return res.end(asset.body);
      }
    }
    res.writeHead(404);
    res.end('Use the complete AIM PARTY invitation link.');
  });
  const { arena, wss } = connectArena(server, {
    singleTournament: true,
    onTournamentComplete,
    tournamentStore: new TournamentStore(results),
    maxClients: 16,
    isObserver,
    verifyClient: ({ req }) => allowed(req, isObserver(req) ? observerCookie : cookie),
  });
  server.listen(0, '127.0.0.1');
  try { await once(server, 'listening'); }
  catch (error) { wss.close(); throw error; }
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    invitation: ticket,
    observer: observerTicket,
    get code() { return arena.inviteCode; },
    close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close();
    },
  };
}
