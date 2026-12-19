export const RULES = Object.freeze({ maxPlayers: 4, seconds: 60, briefing: 2500, countdown: 3000, quota: 20, initial: 10, refillAt: 7, refillMs: 350, shotMs: 125 });
export const CHAMBER = Object.freeze({ x: 5.3, z: 5.3, floor: .45, ceiling: 7.6 });
export const COLORS = ['#4a75ed', '#ee775c', '#d8ad36', '#a47bdd'];
export const SEATS = [
  { x: 0, y: 2.7, z: 12, yaw: 0, name: 'ฝั่งน้ำเงิน' },
  { x: 12, y: 2.7, z: 0, yaw: Math.PI / 2, name: 'ฝั่งส้ม' },
  { x: 0, y: 2.7, z: -12, yaw: Math.PI, name: 'ฝั่งเหลือง' },
  { x: -12, y: 2.7, z: 0, yaw: -Math.PI / 2, name: 'ฝั่งม่วง' },
];

export function canSabotage(player) { return player.score + player.denied >= RULES.quota; }
export function remainingBalls(players) { return players.reduce((total, p) => total + Math.max(0, RULES.quota - p.score - p.denied), 0); }
export function brawlSpeed(remaining) { return 1 + (20 - Math.max(1, Math.min(20, remaining))) * 1.5 / 19; }
export function setBallSpeed(target, speed, now) {
  if ((target.speed ?? 1) === speed) return;
  // Keep the same unwrapped bounce phase, including its direction after wall reflections.
  target.motionAt = now - Math.max(0, now - (target.motionAt ?? target.spawnAt)) * (target.speed ?? 1) / speed;
  target.speed = speed;
}
function bounce(start, velocity, low, high, seconds) {
  const span = high - low, period = span * 2;
  const phase = ((start - low + velocity * seconds) % period + period) % period;
  return low + (phase <= span ? phase : period - phase);
}
export function positionAt(target, now) {
  const seconds = Math.max(0, now - (target.motionAt ?? target.spawnAt)) * (target.speed ?? 1) / 1000, r = target.radius;
  return { ...target,
    x: bounce(target.x, target.vx, -CHAMBER.x + r, CHAMBER.x - r, seconds),
    y: bounce(target.y, target.vy, CHAMBER.floor + r, CHAMBER.ceiling - r, seconds),
    z: bounce(target.z, target.vz, -CHAMBER.z + r, CHAMBER.z - r, seconds),
  };
}
export function raySphere(origin, direction, target) {
  const x = origin.x - target.x, y = origin.y - target.y, z = origin.z - target.z;
  const b = x * direction.x + y * direction.y + z * direction.z;
  const c = x * x + y * y + z * z - target.radius ** 2;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const near = -b - Math.sqrt(discriminant), far = -b + Math.sqrt(discriminant);
  return near >= 0 ? near : far >= 0 ? far : null;
}
export function aimTarget(direction, targets, origin, now) {
  let closest = null, distance = Infinity;
  for (const target of targets) {
    const hit = raySphere(origin, direction, positionAt(target, now));
    if (hit !== null && hit < distance) { closest = target; distance = hit; }
  }
  return closest;
}
export function validDirection(d) { return d && [d.x, d.y, d.z].every(Number.isFinite) && Math.abs(Math.hypot(d.x, d.y, d.z) - 1) < 0.001; }
export function ranking(players) { return [...players].sort((a, b) => b.score - a.score || a.seat - b.seat); }

export function makeBall(id, owner, targets, now, random = Math.random) {
  let best, bestGap = -Infinity;
  const occupied = targets.map(t => positionAt(t, now)), radius = .3;
  // Spread new balls across all four views using the current positions of moving balls.
  for (let attempt = 0; attempt < 120; attempt++) {
    const candidate = { id, owner, x: (random() - .5) * (CHAMBER.x - radius) * 2, y: CHAMBER.floor + radius + random() * (CHAMBER.ceiling - CHAMBER.floor - radius * 2), z: (random() - .5) * (CHAMBER.z - radius) * 2, radius, spawnAt: now };
    let gap = Infinity;
    for (const origin of SEATS) for (const t of occupied) {
      const ax = candidate.x - origin.x, ay = candidate.y - origin.y, az = candidate.z - origin.z;
      const bx = t.x - origin.x, by = t.y - origin.y, bz = t.z - origin.z;
      const a = Math.hypot(ax, ay, az), b = Math.hypot(bx, by, bz);
      const angle = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (a * b))));
      gap = Math.min(gap, angle - Math.asin(candidate.radius / a) - Math.asin(t.radius / b));
    }
    if (gap > bestGap) { best = candidate; bestGap = gap; }
    if (gap > .012) break;
  }
  const velocity = () => (random() < .5 ? -1 : 1) * (1 + random() * .7);
  return { ...best, vx: velocity(), vy: velocity() * .8, vz: velocity() };
}
