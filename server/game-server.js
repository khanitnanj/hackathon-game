import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { RULES, COLORS, SEATS, aimTarget, canSabotage, makeBall, positionAt, validDirection, remainingBalls, brawlSpeed, setBallSpeed } from '../shared/game.js';
import { PEEK, PEEK_ORIGIN, aimPeekTarget, makePeekWave, peekPositionAt } from '../shared/peek.js';
import { duckMode } from './ducks-mode.js';
import { memoryMode } from './memory-mode.js';
import { shotEnd } from '../shared/shot.js';
import { brawlEncoder } from '../shared/brawl-sync.js';
import { createObserverBatch, OBSERVER_INTERVAL_MS } from './observer-batch.js';
import { createTournament, finishTournamentStage, prepareTournamentStage, resumeHash, scoreTournamentHit, tournamentSnapshot, TOURNAMENT_READY } from './tournament.js';

const arcadeModes = { ducks: duckMode, memory: memoryMode };

const cleanName = name => typeof name === 'string' ? name.replace(/[\p{C}<>]/gu, '').trim().slice(0, 20) || 'Player' : 'Player';
function reset(player) { Object.assign(player, { score: 0, shots: 0, ammo: 0, hits: 0, decoyHits: 0, penalties: 0, sabotaged: 0, denied: 0, spawned: 0, refilling: false, nextRefill: 0, lastShot: -Infinity }); }
const allTeams = room => room.players.length === RULES.maxPlayers && room.players.every(player => player.connected);

export class Arena {
  constructor({ now = Date.now, random = Math.random, seconds = RULES.seconds, countdown = RULES.countdown, tournamentStore, singleTournament = false, onTournamentComplete } = {}) {
    Object.assign(this, { now, random, seconds, countdown, tournamentStore, rooms: new Map() });
    if (singleTournament) {
      this.inviteCode = this.newRoom('tournament').code;
      this.displayCode = this.inviteCode;
      this.observers = new Set();
      this.onTournamentComplete = onTournamentComplete;
    }
  }
  // The office display follows the current tournament, never a player session.
  // Peek has private lanes, so only seat 1's view and effects go to the display.
  observerState(room) {
    const lane = room.mode === 'peek' ? room.players.find(p => p.seat === 0)?.id : undefined;
    const state = this.snapshot(room, lane);
    const { stageIndex, totals, interrupted } = state.tournament;
    return { ...state, lane, tournament: { stageIndex, totals, interrupted },
      players: state.players.map(({ id, seat, color, teamName, connected, ready, score, denied }) =>
        ({ id, seat, color, teamName, connected, ready, score, denied })) };
  }
  observe(client) {
    this.observers.add(client);
    if (this.podium) return client.send(this.podium);
    const room = this.rooms.get(this.displayCode) ?? this.findRoom(this.inviteCode);
    if (room) client.send(this.observerState(room));
  }
  display(room, event) {
    if (!this.observers?.size || room.code !== this.displayCode) return;
    if (event && room.mode === 'peek' && event.player !== room.players.find(p => p.seat === 0)?.id) return;
    const message = event ?? this.observerState(room);
    for (const viewer of this.observers) viewer.send(message);
  }
  error(client, message) { client.send({ type: 'error', message }); }
  snapshot(room, viewerId) {
    return { type: 'state', mode: room.mode, wave: room.wave, code: room.code, host: room.host, phase: room.phase, startsAt: room.startsAt, endsAt: room.endsAt, now: this.now(), duration: this.seconds,
      targets: room.mode === 'peek' ? room.targets.filter(t => t.owner === viewerId) : room.targets,
      arcade: arcadeModes[room.mode]?.snapshot(room, viewerId, this.now()) ?? null,
      brawlSpeed: room.mode === 'brawl' ? brawlSpeed(remainingBalls(room.players)) : null,
      players: room.players.map(({ client, lastShot, nextBot, nextRefill, refilling, tokenHash, ...player }) => player),
      ...(room.tournament ? { tournament: tournamentSnapshot(room) } : {}) };
  }
  broadcast(room, event) {
    if (event) {
      for (const player of room.players) if (room.mode !== 'peek' || event.owner === player.id) player.client?.send(event);
      this.display(room, event);
    }
    if (room.tournament && room.phase === 'results') {
      finishTournamentStage(room);
      if (room.phase === TOURNAMENT_READY) room.players.forEach(reset);
      this.saveTournament(room);
    }
    for (const player of room.players) player.client?.send(this.snapshot(room, player.id));
    // Retain the podium until the first team of the next tournament joins.
    if (room.code === this.inviteCode && room.players.length) {
      this.displayCode = room.code;
      this.podium = null;
    }
    this.display(room);
  }
  shot(room, player, direction, target, now) {
    const origin = room.mode === 'peek' ? PEEK_ORIGIN : SEATS[player.seat];
    const event = { type: 'shot', mode: room.mode, player: player.id, shots: player.shots, end: shotEnd(room.mode, origin, direction, target, now) };
    for (const p of room.players) if (p.client && (room.mode !== 'peek' || p.id === player.id)) p.client.send(event);
    this.display(room, event);
  }
  addPlayer(room, client, name) {
    room.host ??= client.id;
    const seat = SEATS.findIndex((_, index) => !room.players.some(p => p.seat === index));
    const player = { id: client.id, name: cleanName(name), seat, color: COLORS[seat], bot: false, connected: true, client };
    reset(player); room.players.push(player); client.room = room.code;
    const joined = { type: 'joined', id: player.id, code: room.code };
    if (room.tournament) {
      const token = randomUUID();
      Object.assign(player, { teamName: player.name, ready: false, tokenHash: resumeHash(token) });
      joined.resume = { id: room.tournament.id, token };
      this.saveTournament(room);
    }
    client.send(joined); this.broadcast(room);
  }
  create(client, name, mode = 'brawl') {
    if (this.inviteCode) return this.error(client, 'ใช้ลิงก์เชิญเพื่อเข้าห้อง Tournament นี้');
    if (!['brawl', 'peek', 'ducks', 'memory', 'tournament'].includes(mode)) return this.error(client, 'ไม่พบโหมดนี้');
    if (this.rooms.size >= 200) return this.error(client, 'ห้องเต็มชั่วคราว ลองใหม่อีกครั้ง');
    this.leave(client);
    this.addPlayer(this.newRoom(mode), client, name);
  }
  newRoom(mode) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do { code = Array.from({ length: 5 }, () => alphabet[Math.floor(this.random() * alphabet.length)]).join(''); } while (this.rooms.has(code) || this.tournamentStore?.codes.has(code));
    const room = { code, mode, wave: -1, host: null, phase: 'lobby', players: [], targets: [], nextTarget: 0, startsAt: 0, endsAt: 0 };
    if (mode === 'tournament') createTournament(room);
    this.rooms.set(code, room);
    return room;
  }
  join(client, code, name) {
    const room = this.findRoom(code);
    if (!room) return this.error(client, 'ไม่พบห้องนี้ ตรวจสอบรหัสอีกครั้ง');
    if (room.code === client.room) return;
    if (room.phase !== 'lobby' && !(room.phase === TOURNAMENT_READY && room.tournament.startedAt === null)) return this.error(client, 'รอบนี้เริ่มแล้ว รอเพื่อนกลับห้องรอก่อน');
    if (room.players.length >= RULES.maxPlayers) return this.error(client, 'ครบ 4 คนแล้ว ห้องนี้เต็ม');
    if (!this.rooms.has(room.code) && this.rooms.size >= 200) return this.error(client, 'ห้องเต็มชั่วคราว ลองใหม่อีกครั้ง');
    if (room.tournament && room.players.some(p => p.id === client.id)) return this.error(client, 'ใช้ข้อมูลของทีมเดิมเพื่อกลับเข้าห้อง');
    this.leave(client); this.rooms.set(room.code, room); this.addPlayer(room, client, name);
  }
  leave(client) {
    const room = this.rooms.get(client.room); client.room = null;
    if (!room) return;
    const player = room.players.find(p => p.client === client);
    if (room.tournament) {
      if (!player) return;
      this.detachTournamentTeam(room, player);
      if (this.tournamentStore && room.tournament.retryAt === null && !room.players.some(p => p.connected)) {
        this.display(room);
        this.rooms.delete(room.code);
      }
      else this.broadcast(room);
      return;
    }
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
    // Standalone matches fill empty seats with practice bots.
    for (let seat = 0; seat < 4; seat++) if (!room.players.some(p => p.seat === seat)) {
      room.players.push({ id: `bot-${seat}`, name: ['BYTE', 'PIXEL', 'BUG', 'MERGE'][seat], seat, color: COLORS[seat], bot: true, connected: true });
    }
    this.launchRound(room);
  }
  launchRound(room) {
    room.players.forEach(reset);
    room.phase = 'briefing'; room.targets = []; room.wave = -1; room.arcade = null;
    room.startsAt = this.now() + RULES.briefing + this.countdown; room.endsAt = arcadeModes[room.mode] ? 0 : room.startsAt + this.seconds * 1000;
    this.broadcast(room);
  }
  findRoom(code) {
    const key = typeof code === 'string' ? code.toUpperCase().trim() : '';
    if (this.inviteCode && key !== this.inviteCode) return null;
    const active = this.rooms.get(key);
    if (active) return active;
    const restored = this.tournamentStore?.load(key);
    restored?.players.forEach(reset);
    return restored;
  }
  saveTournament(room) {
    try {
      this.tournamentStore?.save(room);
      room.tournament.retryAt = null;
    } catch (error) {
      if (room.tournament.retryAt === null) console.error(`Cannot save tournament ${room.code}`, error);
      room.tournament.retryAt = this.now() + 5000;
      return false;
    }
    // Keep the finished scoreboard on connected screens. Only new arrivals
    // use the next room, and only after the previous export is safely saved.
    if (this.inviteCode === room.code && room.tournament.endedAt !== null) {
      this.podium = this.observerState(room);
      this.inviteCode = this.newRoom('tournament').code;
      this.onTournamentComplete?.(room.code, room.tournament.id);
    }
    return true;
  }
  detachTournamentTeam(room, player) {
    player.client = null;
    player.connected = false;
    player.ready = false;
    if (['briefing', 'countdown', 'playing'].includes(room.phase)) {
      prepareTournamentStage(room, true);
      room.players.forEach(reset);
      this.saveTournament(room);
    }
  }
  resumeTournament(client, { code, id, token }) {
    const room = this.findRoom(code);
    if (!room?.tournament || id !== room.tournament.id || typeof token !== 'string' || token.length !== 36) return this.error(client, 'กลับเข้าทีมเดิมไม่ได้ ตรวจสอบห้องและเบราว์เซอร์ที่ใช้');
    const hash = resumeHash(token);
    const player = room.players.find(p => p.tokenHash === hash);
    if (!player) return this.error(client, 'กลับเข้าทีมเดิมไม่ได้ ตรวจสอบห้องและเบราว์เซอร์ที่ใช้');
    if (player.client === client) return;
    if (!this.rooms.has(room.code) && this.rooms.size >= 200) return this.error(client, 'ห้องเต็มชั่วคราว ลองใหม่อีกครั้ง');
    this.leave(client);
    if (player.client) {
      player.client.room = null;
      player.client.send({ type: 'session-replaced' });
      this.detachTournamentTeam(room, player);
    }
    Object.assign(player, { client, connected: true });
    client.room = room.code;
    this.rooms.set(room.code, room);
    client.send({ type: 'joined', id: player.id, code: room.code });
    this.broadcast(room);
  }
  tryStartTournament(room) {
    const tournament = room.tournament;
    if (room.phase !== TOURNAMENT_READY || tournament.interrupted || tournament.retryAt !== null || !allTeams(room) || !room.players.every(p => p.ready)) return false;
    tournament.startedAt ??= this.now();
    if (!this.saveTournament(room)) return false;
    this.launchRound(room);
    return true;
  }
  tournamentReady(client, { attempt, ready, name }) {
    const room = this.rooms.get(client.room);
    if (room?.phase !== TOURNAMENT_READY || room.tournament.interrupted || attempt !== room.tournament.attempt || typeof ready !== 'boolean') return;
    const player = room.players.find(p => p.client === client);
    if (!player || player.ready === ready) return;
    player.ready = ready;
    if (ready) player.name = cleanName(name);
    if (!this.tryStartTournament(room)) this.broadcast(room);
  }
  restartTournamentStage(client, { attempt }) {
    const room = this.rooms.get(client.room);
    if (room?.phase !== TOURNAMENT_READY || !room.tournament.interrupted || attempt !== room.tournament.attempt || !allTeams(room)) return;
    if (!room.players.some(p => p.id === room.host && p.client === client)) return;
    prepareTournamentStage(room);
    this.saveTournament(room);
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
  hit(room, event) {
    scoreTournamentHit(room, event);
    this.broadcast(room, event);
  }
  claim(room, player, target) {
    if (room.mode === 'peek') {
      const now = this.now();
      if (room.phase !== 'playing' || now >= room.endsAt || target.owner !== player.id || !room.targets.includes(target) || now < target.spawnAt || now >= target.expiresAt) return false;
      room.targets = room.targets.filter(t => t.id !== target.id);
      const before = player.score;
      if (target.decoy) { player.decoyHits++; player.score = Math.max(0, player.score - PEEK.penalty); player.penalties += before - player.score; }
      else { player.hits++; player.score += PEEK.reward; }
      this.hit(room, { type: 'hit', mode: 'peek', player: player.id, owner: player.id, penalty: target.decoy, delta: player.score - before, target: peekPositionAt(target, now) });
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
    this.hit(room, { type: 'hit', player: player.id, owner: owner.id, sabotage: !own, target: positionAt(target, now) });
    return true;
  }
  shoot(client, message) {
    const room = this.rooms.get(client.room), now = this.now();
    if (room?.tournament && message.attempt !== room.tournament.attempt) return;
    if (room && arcadeModes[room.mode]) {
      if (room.phase !== 'playing' || !message.point || !['x', 'y'].every(k => typeof message.point[k] === 'number' && Number.isFinite(message.point[k]) && message.point[k] >= 0 && message.point[k] <= 1)) return;
      const player = room.players.find(p => p.client === client);
      if (!player || now - player.lastShot < RULES.shotMs) return;
      this.tickArcade(room, now);
      if (room.phase !== 'playing') return;
      const event = arcadeModes[room.mode].shoot(room, player, message.point, now);
      if (event) {
        if (!['empty', 'blocked'].includes(event.type)) player.lastShot = now;
        scoreTournamentHit(room, event);
        this.arcadeEvents(room, [event]);
      }
      return;
    }
    if (!room || room.phase !== 'playing' || now >= room.endsAt || !validDirection(message.direction)) return;
    const player = room.players.find(p => p.client === client);
    if (!player || now - player.lastShot < RULES.shotMs) return;
    if (room.mode === 'peek') {
      if (Math.floor((now - room.startsAt) / PEEK.waveMs) !== room.wave) { this.peekWave(room, now); this.broadcast(room); }
      if (player.ammo <= 0) { client.send({ type: 'empty' }); client.send(this.snapshot(room, player.id)); return; }
      player.ammo--;
    }
    player.lastShot = now; player.shots++;
    // Check the ray against the frame the player saw, bounded by server time.
    // Claimed balls stay gone. Cooldowns, scores and round deadlines use now.
    const shotAt = room.mode === 'brawl' && Number.isFinite(message.shotAt)
      ? Math.min(now, Math.max(room.startsAt, now - 150, message.shotAt)) : now;
    const target = room.mode === 'peek' ? aimPeekTarget(message.direction, room.targets.filter(t => t.owner === player.id), now)
      : aimTarget(message.direction, room.targets.filter(t => t.spawnAt <= shotAt), SEATS[player.seat], shotAt);
    this.shot(room, player, message.direction, target, shotAt);
    if (target?.id === message.targetId && target) {
      if (this.claim(room, player, target)) return;
      client.send({ type: 'blocked', message: 'ยิงลูกของตัวเองที่เหลืออยู่ให้หมดก่อน!' });
    } else client.send({ type: 'miss', stolen: message.targetId !== null && !room.targets.some(t => t.id === message.targetId) });
    // A Brawl miss only changes the shot counter, already included in 'shot'.
    if (room.mode === 'peek') this.broadcast(room);
  }
  handle(client, message) {
    if (!message || typeof message !== 'object') return;
    if (this.observers?.has(client) && message.type !== 'ping') return;
    switch (message.type) {
      case 'create': this.create(client, message.name, message.mode); break;
      case 'join': this.join(client, message.code, message.name); break;
      case 'resume-tournament': this.resumeTournament(client, message); break;
      case 'tournament-ready': this.tournamentReady(client, message); break;
      case 'restart-tournament-stage': this.restartTournamentStage(client, message); break;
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
    for (const event of events) {
      const shot = room.mode === 'memory' && ['hit', 'miss'].includes(event.type)
        ? { type: 'shot', mode: 'memory', player: event.player, point: event.point } : null;
      for (const p of room.players) if (p.client) {
        if (shot) p.client.send(shot);
        if (!event.private || event.player === p.id) p.client.send(event);
      }
      if (shot) this.display(room, shot);
      if (!event.private) this.display(room, event);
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
      if (room.tournament?.retryAt != null && now >= room.tournament.retryAt && this.saveTournament(room)) {
        if (!room.players.some(p => p.connected)) { this.rooms.delete(room.code); continue; }
        if (!this.tryStartTournament(room)) this.broadcast(room);
      }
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
        if (accurate && hit) this.claim(room, bot, hit);
      }
    }
  }
}

export function connectArena(server, { verifyClient, isObserver, maxClients = 1000, ...options } = {}) {
  const arena = new Arena(options);
  const wss = new WebSocketServer({ server, path: '/play', maxPayload: 2048, verifyClient });
  wss.on('connection', (ws, request) => {
    const origin = request.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== request.headers.host) { ws.close(1008, 'Origin rejected'); return; } }
      catch { ws.close(1008, 'Invalid origin'); return; }
    }
    const watching = isObserver?.(request);
    // Reserve enough connections for four teams even if the screen link is shared.
    if (wss.clients.size > maxClients || (watching && arena.observers.size >= maxClients - RULES.maxPlayers)) {
      ws.close(1013, 'Server full'); return;
    }
    const compact = new URLSearchParams(request.url.split('?')[1]).get('brawl') === '1';
    const batch = watching && createObserverBatch(compact);
    let encode = !watching && compact && brawlEncoder();
    const client = { id: randomUUID(), send(data) {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (batch && data.type !== 'hello' && data.type !== 'pong') return batch.add(data);
      if (ws.bufferedAmount >= 256_000) {
        if (encode) encode = brawlEncoder();
        return;
      }
      ws.send(JSON.stringify(encode ? encode(data) : data));
    } };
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
    ws.on('close', () => {
      if (!arena.observers?.delete(client)) arena.leave(client);
    });
    client.send({ type: 'hello', id: client.id, now: Date.now() });
    if (watching) {
      client.flush = now => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const frame = batch.flush(now, ws.bufferedAmount >= 256_000);
        if (frame) ws.send(JSON.stringify(frame));
      };
      arena.observe(client);
    }
  });
  const tick = setInterval(() => arena.tick(), 50);
  const display = isObserver && setInterval(() => {
    const now = arena.now();
    for (const viewer of arena.observers) viewer.flush(now);
  }, OBSERVER_INTERVAL_MS);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);
  wss.on('close', () => { clearInterval(tick); clearInterval(display); clearInterval(heartbeat); });
  return { arena, wss };
}
