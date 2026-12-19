import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { RULES, COLORS, SEATS, aimTarget, canSabotage, makeBall, positionAt, validDirection, remainingBalls, brawlSpeed, setBallSpeed } from '../shared/game.js';
import { PEEK, PEEK_ORIGIN, aimPeekTarget, makePeekWave, peekPositionAt } from '../shared/peek.js';
import { duckMode } from './ducks-mode.js';
import { memoryMode } from './memory-mode.js';
import { shotEnd } from '../shared/shot.js';

const arcadeModes = { ducks: duckMode, memory: memoryMode };

const cleanName = name => typeof name === 'string' ? name.replace(/[\p{C}<>]/gu, '').trim().slice(0, 20) || 'Player' : 'Player';
function reset(player) { Object.assign(player, { score: 0, shots: 0, ammo: 0, hits: 0, decoyHits: 0, penalties: 0, sabotaged: 0, denied: 0, spawned: 0, refilling: false, nextRefill: 0, lastShot: -Infinity }); }

export class Arena {
  constructor({ now = Date.now, random = Math.random, seconds = RULES.seconds, countdown = RULES.countdown } = {}) {
    Object.assign(this, { now, random, seconds, countdown, rooms: new Map() });
  }
  error(client, message) { client.send({ type: 'error', message }); }
  snapshot(room, viewerId) {
    return { type: 'state', mode: room.mode, wave: room.wave, code: room.code, host: room.host, phase: room.phase, startsAt: room.startsAt, endsAt: room.endsAt, now: this.now(), duration: this.seconds,
      targets: room.mode === 'peek' ? room.targets.filter(t => t.owner === viewerId) : room.targets,
      arcade: arcadeModes[room.mode]?.snapshot(room, viewerId, this.now()) ?? null,
      brawlSpeed: room.mode === 'brawl' ? brawlSpeed(remainingBalls(room.players)) : null,
      players: room.players.map(({ client, lastShot, nextBot, nextRefill, refilling, ...player }) => player) };
  }
  broadcast(room, event) {
    for (const player of room.players) if (player.client) {
      if (event && (room.mode !== 'peek' || event.owner === player.id)) player.client.send(event);
      player.client.send(this.snapshot(room, player.id));
    }
  }
  shot(room, player, direction, target, now) {
    const origin = room.mode === 'peek' ? PEEK_ORIGIN : SEATS[player.seat];
    const event = { type: 'shot', mode: room.mode, player: player.id, end: shotEnd(room.mode, origin, direction, target, now) };
    for (const p of room.players) if (p.client && (room.mode !== 'peek' || p.id === player.id)) p.client.send(event);
  }
  addPlayer(room, client, name) {
    const seat = SEATS.findIndex((_, index) => !room.players.some(p => p.seat === index));
    const player = { id: client.id, name: cleanName(name), seat, color: COLORS[seat], bot: false, connected: true, client };
    reset(player); room.players.push(player); client.room = room.code;
    client.send({ type: 'joined', id: client.id, code: room.code }); this.broadcast(room);
  }
  create(client, name, mode = 'brawl') {
    if (!['brawl', 'peek', 'ducks', 'memory'].includes(mode)) return this.error(client, 'ไม่พบโหมดนี้');
    if (this.rooms.size >= 200) return this.error(client, 'ห้องเต็มชั่วคราว ลองใหม่อีกครั้ง');
    this.leave(client);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do { code = Array.from({ length: 5 }, () => alphabet[Math.floor(this.random() * alphabet.length)]).join(''); } while (this.rooms.has(code));
    const room = { code, mode, wave: -1, host: client.id, phase: 'lobby', players: [], targets: [], nextTarget: 0, startsAt: 0, endsAt: 0 };
    this.rooms.set(code, room); this.addPlayer(room, client, name);
  }
  join(client, code, name) {
    const room = this.rooms.get(typeof code === 'string' ? code.toUpperCase().trim() : '');
    if (!room) return this.error(client, 'ไม่พบห้องนี้ ตรวจสอบรหัสอีกครั้ง');
    if (room.code === client.room) return;
    if (room.phase !== 'lobby') return this.error(client, 'รอบนี้เริ่มแล้ว รอเพื่อนกลับห้องรอก่อน');
    if (room.players.length >= RULES.maxPlayers) return this.error(client, 'ครบ 4 คนแล้ว ห้องนี้เต็ม');
    this.leave(client); this.addPlayer(room, client, name);
  }
  leave(client) {
    const room = this.rooms.get(client.room); client.room = null;
    if (!room) return;
    const player = room.players.find(p => p.id === client.id);
    if (player) { player.client = null; player.connected = false; }
    if (room.phase === 'lobby') room.players = room.players.filter(p => p.id !== client.id);
    const humans = room.players.filter(p => p.client);
    if (!humans.length) { this.rooms.delete(room.code); return; }
    if (room.host === client.id) room.host = humans[0].id;
    this.broadcast(room);
  }
  start(client) {
    const room = this.rooms.get(client.room);
    if (!room || room.host !== client.id || room.phase !== 'lobby') return;
    // shortcut: empty sides use bots; replace with a ready check if the event requires four humans.
    for (let seat = 0; seat < 4; seat++) if (!room.players.some(p => p.seat === seat)) {
      room.players.push({ id: `bot-${seat}`, name: ['BYTE', 'PIXEL', 'BUG', 'MERGE'][seat], seat, color: COLORS[seat], bot: true, connected: true });
    }
    room.players.forEach(reset);
    room.phase = 'briefing'; room.targets = []; room.wave = -1; room.arcade = null;
    room.startsAt = this.now() + RULES.briefing + this.countdown; room.endsAt = arcadeModes[room.mode] ? 0 : room.startsAt + this.seconds * 1000;
    this.broadcast(room);
  }
  rematch(client) {
    const room = this.rooms.get(client.room);
    if (!room || room.host !== client.id || room.phase !== 'results') return;
    room.players = room.players.filter(p => p.client); room.players.forEach(reset);
    room.phase = 'lobby'; room.targets = []; room.wave = -1; room.arcade = null; this.broadcast(room);
  }
  spawn(room, player, count, now) {
    for (let i = 0; i < count && player.spawned < RULES.quota; i++) {
      const target = makeBall(room.nextTarget++, player.id, room.targets, now, this.random);
      setBallSpeed(target, brawlSpeed(remainingBalls(room.players)), now);
      room.targets.push(target); player.spawned++;
    }
  }
  refill(room, player) {
    if (!player.refilling && player.spawned < RULES.quota && room.targets.filter(t => t.owner === player.id).length <= RULES.refillAt) {
      player.refilling = true; player.nextRefill = this.now() + RULES.refillMs;
    }
  }
  claim(room, player, target) {
    if (room.mode === 'peek') {
      const now = this.now();
      if (room.phase !== 'playing' || now >= room.endsAt || target.owner !== player.id || !room.targets.includes(target) || now < target.spawnAt || now >= target.expiresAt) return false;
      room.targets = room.targets.filter(t => t.id !== target.id);
      const before = player.score;
      if (target.decoy) { player.decoyHits++; player.score = Math.max(0, player.score - PEEK.penalty); player.penalties += before - player.score; }
      else { player.hits++; player.score += PEEK.reward; }
      this.broadcast(room, { type: 'hit', mode: 'peek', player: player.id, owner: player.id, penalty: target.decoy, delta: player.score - before, target: peekPositionAt(target, now) });
      return true;
    }
    const own = target.owner === player.id, now = this.now();
    if (room.phase !== 'playing' || now >= room.endsAt || !room.targets.includes(target) || (!own && !canSabotage(player))) return false;
    const owner = room.players.find(p => p.id === target.owner);
    room.targets = room.targets.filter(t => t.id !== target.id);
    if (own) player.score++;
    else { player.sabotaged++; owner.denied++; }
    const speed = brawlSpeed(remainingBalls(room.players));
    for (const ball of room.targets) setBallSpeed(ball, speed, now);
    this.refill(room, owner);
    if (room.players.every(canSabotage)) { room.phase = 'results'; room.endsAt = now; }
    this.broadcast(room, { type: 'hit', player: player.id, owner: owner.id, sabotage: !own, target: positionAt(target, now) });
    return true;
  }
  shoot(client, message) {
    const room = this.rooms.get(client.room), now = this.now();
    if (room && arcadeModes[room.mode]) {
      if (room.phase !== 'playing' || !message.point || !['x', 'y'].every(k => typeof message.point[k] === 'number' && Number.isFinite(message.point[k]) && message.point[k] >= 0 && message.point[k] <= 1)) return;
      const player = room.players.find(p => p.id === client.id);
      if (!player || now - player.lastShot < RULES.shotMs) return;
      this.tickArcade(room, now);
      if (room.phase !== 'playing') return;
      const event = arcadeModes[room.mode].shoot(room, player, message.point, now);
      if (event) {
        if (!['empty', 'blocked'].includes(event.type)) player.lastShot = now;
        this.arcadeEvents(room, [event]);
      }
      return;
    }
    if (!room || room.phase !== 'playing' || now >= room.endsAt || !validDirection(message.direction)) return;
    const player = room.players.find(p => p.id === client.id);
    if (!player || now - player.lastShot < RULES.shotMs) return;
    if (room.mode === 'peek') {
      if (Math.floor((now - room.startsAt) / PEEK.waveMs) !== room.wave) { this.peekWave(room, now); this.broadcast(room); }
      if (player.ammo <= 0) { client.send({ type: 'empty' }); client.send(this.snapshot(room, player.id)); return; }
      player.ammo--;
    }
    player.lastShot = now; player.shots++;
    const target = room.mode === 'peek' ? aimPeekTarget(message.direction, room.targets.filter(t => t.owner === player.id), now) : aimTarget(message.direction, room.targets, SEATS[player.seat], now);
    this.shot(room, player, message.direction, target, now);
    if (target?.id === message.targetId && target) {
      if (this.claim(room, player, target)) return;
      client.send({ type: 'blocked', message: 'ยิงลูกของตัวเองที่เหลืออยู่ให้หมดก่อน!' });
    } else client.send({ type: 'miss', stolen: message.targetId !== null && !room.targets.some(t => t.id === message.targetId) });
    this.broadcast(room);
  }
  handle(client, message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'create': this.create(client, message.name, message.mode); break;
      case 'join': this.join(client, message.code, message.name); break;
      case 'start': this.start(client); break;
      case 'rematch': this.rematch(client); break;
      case 'shoot': this.shoot(client, message); break;
      case 'leave': this.leave(client); client.send({ type: 'left' }); break;
      case 'ping': client.send({ type: 'pong', sent: message.sent, now: this.now() }); break;
    }
  }
  peekWave(room, now) {
    room.wave = Math.floor((now - room.startsAt) / PEEK.waveMs);
    room.targets = room.players.flatMap(p => makePeekWave(p.id, room.wave, room.startsAt));
    for (const p of room.players) { p.ammo = PEEK.ammo; if (p.bot) p.nextBot = now + 350 + this.random() * 200; }
  }
  arcadeEvents(room, events) {
    for (const p of room.players) if (p.client) for (const event of events) {
      if (room.mode === 'memory' && ['hit', 'miss'].includes(event.type)) p.client.send({ type: 'shot', mode: 'memory', player: event.player, point: event.point });
      if (!event.private || event.player === p.id) p.client.send(event);
    }
    this.broadcast(room);
  }
  tickArcade(room, now) {
    const result = arcadeModes[room.mode].tick(room, now, this.random);
    if (result.changed || result.events?.length) this.arcadeEvents(room, result.events || []);
  }
  tickPeek(room, now) {
    if (Math.floor((now - room.startsAt) / PEEK.waveMs) !== room.wave) { this.peekWave(room, now); this.broadcast(room); }
    for (const bot of room.players.filter(p => p.bot && p.ammo > 0 && now >= p.nextBot)) {
      bot.nextBot = now + 450 + this.random() * 200;
      const mistake = this.random() < .12, own = room.targets.filter(t => t.owner === bot.id);
      for (const target of own.filter(t => t.decoy === mistake)) {
        const p = peekPositionAt(target, now), dx = p.x - PEEK_ORIGIN.x, dy = p.y + .8 * target.radius - PEEK_ORIGIN.y, dz = p.z - PEEK_ORIGIN.z, n = Math.hypot(dx, dy, dz);
        const hit = aimPeekTarget({ x: dx / n, y: dy / n, z: dz / n }, own, now);
        if (hit?.id !== target.id) continue;
        bot.shots++; bot.ammo--; this.claim(room, bot, target); break;
      }
    }
  }
  tick() {
    const now = this.now();
    for (const room of this.rooms.values()) {
      if (room.phase === 'briefing' && now >= room.startsAt - this.countdown) {
        room.phase = 'countdown'; this.broadcast(room);
      }
      if (room.phase === 'countdown' && now >= room.startsAt) {
        room.phase = 'playing';
        if (arcadeModes[room.mode]) arcadeModes[room.mode].init(room, now, this.random);
        else if (room.mode === 'peek') this.peekWave(room, now);
        else for (const player of room.players) {
          this.spawn(room, player, RULES.initial, now);
          if (player.bot) player.nextBot = now + 1000 + this.random() * 1400;
        }
        this.broadcast(room);
      }
      if (room.phase !== 'playing') continue;
      if (arcadeModes[room.mode]) { this.tickArcade(room, now); continue; }
      if (now >= room.endsAt) { room.phase = 'results'; this.broadcast(room); continue; }
      if (room.mode === 'peek') { this.tickPeek(room, now); continue; }
      let spawned = false;
      for (const player of room.players) if (player.refilling && now >= player.nextRefill) {
        if (room.targets.filter(t => t.owner === player.id).length < RULES.initial) { this.spawn(room, player, 1, now); spawned = true; }
        player.nextRefill = now + RULES.refillMs;
        if (player.spawned === RULES.quota || room.targets.filter(t => t.owner === player.id).length >= RULES.initial) player.refilling = false;
      }
      if (spawned) this.broadcast(room);
      for (const bot of room.players.filter(p => p.bot)) {
        if (room.phase !== 'playing') break;
        if (now < bot.nextBot) continue;
        bot.nextBot = now + 800 + this.random() * 1200;
        const candidates = room.targets.filter(t => canSabotage(bot) ? t.owner !== bot.id : t.owner === bot.id);
        if (!candidates.length) continue;
        bot.shots++;
        const target = candidates[Math.floor(this.random() * candidates.length)], origin = SEATS[bot.seat], p = positionAt(target, now);
        const length = Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z);
        const direction = { x: (p.x - origin.x) / length, y: (p.y - origin.y) / length, z: (p.z - origin.z) / length };
        const hit = aimTarget(direction, room.targets, origin, now);
        const accurate = this.random() < .83;
        if (!accurate) {
          direction.y += .12; const length = Math.hypot(direction.x, direction.y, direction.z);
          for (const axis of ['x', 'y', 'z']) direction[axis] /= length;
        }
        this.shot(room, bot, direction, accurate ? hit : null, now);
        if (accurate && hit && this.claim(room, bot, hit)) continue;
        this.broadcast(room);
      }
    }
  }
}

export function connectArena(server, options) {
  const arena = new Arena(options);
  const wss = new WebSocketServer({ server, path: '/play', maxPayload: 2048 });
  wss.on('connection', (ws, request) => {
    const origin = request.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== request.headers.host) { ws.close(1008, 'Origin rejected'); return; } }
      catch { ws.close(1008, 'Invalid origin'); return; }
    }
    if (wss.clients.size > 1000) { ws.close(1013, 'Server full'); return; }
    const client = { id: randomUUID(), send: data => { if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 256_000) ws.send(JSON.stringify(data)); } };
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    let windowStart = Date.now(), count = 0;
    ws.on('message', raw => {
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > 50) { ws.close(1008, 'Too many requests'); return; }
      try { arena.handle(client, JSON.parse(raw.toString())); }
      catch { client.send({ type: 'error', message: 'ข้อความไม่ถูกต้อง' }); }
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => arena.leave(client));
    client.send({ type: 'hello', id: client.id, now: Date.now() });
  });
  const tick = setInterval(() => arena.tick(), 50);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);
  wss.on('close', () => { clearInterval(tick); clearInterval(heartbeat); });
  return { arena, wss };
}
