import { figureBounds, hitsFigure } from './peek-figures.js';

export const PEEK = Object.freeze({ waveMs: 1500, revealMs: 210, ammo: 2, reward: 1, penalty: 2, realColor: '#21aa8d', decoyColor: '#e66c88' });
export const PEEK_ORIGIN = Object.freeze({ x: 0, y: 1.8, z: 12, yaw: 0, pitch: .04 });
export const PEEK_COVERS = Object.freeze([
  { type: 'wall', x: -4.5, y: 2.3, z: 1, w: 3, h: 4.6, d: 1 },
  { type: 'wall', x: 5.5, y: 2.05, z: -3.5, w: 2.8, h: 4.1, d: 1.1 },
  { type: 'wall', x: .4, y: 1.9, z: -8, w: 2.6, h: 3.8, d: 1 },
  { type: 'crate', x: -1.5, y: .55, z: 2.5, w: 2.6, h: 1.1, d: 2.2 },
  { type: 'crate', x: 3.7, y: .525, z: 4, w: 2.4, h: 1.05, d: 2 },
  { type: 'crate', x: -4.2, y: .575, z: -6, w: 2.2, h: 1.15, d: 2 },
]);

export function makePeekWave(owner, wave, startsAt) {
  const targets = ['left', 'right', 'top'].map((edge, index) => {
    const lanes = PEEK_COVERS.map((c, i) => c.type === (edge === 'top' ? 'crate' : 'wall') ? i : -1).filter(i => i >= 0);
    return { id: `peek-${owner}-${wave}-${edge}`, owner, kind: 'peek', cover: lanes[(wave + index) % lanes.length], edge,
      decoy: index === wave % 3, radius: .85, exposure: (wave + index) % 2 ? .55 : 1,
      spawnAt: startsAt + wave * PEEK.waveMs, expiresAt: startsAt + (wave + 1) * PEEK.waveMs };
  });
  if (wave % 4 === 3) targets.find(t => t.decoy).disguised = true;
  if (wave % 3 === 2) {
    const captor = targets[Math.floor(wave / 3) % 2];
    captor.hostage = 'captor'; captor.exposure = 1;
    targets.push({ ...captor, id: `${captor.id}-captive`, decoy: true, hostage: 'captive' });
  }
  return targets;
}
export const peekAppearance = target => target.disguised ? 'disguised' : target.hostage === 'captive' ? 'captive' : target.decoy ? 'princess' : 'bandit';
export function peekPositionAt(target, now) {
  const cover = PEEK_COVERS[target.cover], age = now - target.spawnAt;
  const t = Math.max(0, Math.min(1, age / PEEK.revealMs, (target.expiresAt - now) / PEEK.revealMs));
  const progress = t * t * (3 - 2 * t);
  const bounds = figureBounds(target.hostage ? false : peekAppearance(target));
  const standing = -bounds.bottom * target.radius;
  const p = { ...target, x: cover.x, y: standing, z: cover.z - cover.d / 2 - .15 };
  // Both faces define the silhouette of a thick cover from the player's viewpoint.
  const depth = PEEK_ORIGIN.z - p.z;
  const front = depth / (PEEK_ORIGIN.z - cover.z - cover.d / 2), back = depth / (PEEK_ORIGIN.z - cover.z + cover.d / 2);
  if (target.edge === 'top') {
    const y = cover.h - PEEK_ORIGIN.y;
    const hidden = PEEK_ORIGIN.y + Math.max(y * front, y * back) - bounds.top * target.radius - .06;
    // Stand from a crouch behind waist-high cover; feet never rise above the floor.
    p.y = hidden + (standing - hidden) * progress;
  } else {
    const side = target.edge === 'left' ? -1 : 1;
    const x = cover.x + side * cover.w / 2 - PEEK_ORIGIN.x;
    const width = (side < 0 ? bounds.right : -bounds.left) * target.radius;
    const edge = PEEK_ORIGIN.x + (side < 0 ? Math.min(x * front, x * back) : Math.max(x * front, x * back)) + side * (width * (2 * target.exposure - 1) + .06);
    p.x += (edge - p.x) * progress;
  }
  if (target.hostage === 'captive') {
    p.x += (target.edge === 'left' ? -1 : 1) * .38 * target.radius * progress;
    p.y += (bounds.bottom - figureBounds('captive').bottom) * target.radius;
    p.z += .06;
  }
  return p;
}
export function rayCover(origin, direction, cover) {
  let near = 0, far = Infinity;
  for (const [axis, size] of [['x', 'w'], ['y', 'h'], ['z', 'd']]) {
    const low = cover[axis] - cover[size] / 2, high = cover[axis] + cover[size] / 2;
    if (Math.abs(direction[axis]) < 1e-9) { if (origin[axis] < low || origin[axis] > high) return null; continue; }
    const a = (low - origin[axis]) / direction[axis], b = (high - origin[axis]) / direction[axis];
    near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
    if (near > far) return null;
  }
  return far < 0 ? null : near;
}
export function aimPeekTarget(direction, targets, now) {
  if (direction.z >= -1e-9) return null;
  const wallDistances = PEEK_COVERS.map(c => rayCover(PEEK_ORIGIN, direction, c)).filter(d => d !== null);
  const floor = direction.y < -1e-9 ? -PEEK_ORIGIN.y / direction.y : Infinity;
  const wall = Math.min(...wallDistances, floor);
  let closest = null, distance = Infinity;
  for (const target of targets) {
    if (now < target.spawnAt || now >= target.expiresAt) continue;
    const p = peekPositionAt(target, now), hit = (p.z - PEEK_ORIGIN.z) / direction.z;
    if (hit <= 0 || hit >= wall || hit >= distance) continue;
    const x = PEEK_ORIGIN.x + direction.x * hit - p.x, y = PEEK_ORIGIN.y + direction.y * hit - p.y;
    if (hitsFigure(peekAppearance(target), x / p.radius, y / p.radius)) { closest = target; distance = hit; }
  }
  return closest;
}
