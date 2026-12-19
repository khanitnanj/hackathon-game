export const DUCKS = Object.freeze({ width: 1000, height: 600, ammo: 3, flights: 8, flightMs: 5500, readyMs: 900, escapeMs: 650, betweenMs: 1000, perfect: 10000 });
export const DUCK_TYPES = Object.freeze([
  { name: 'BLACK', color: '#283c3d', wing: '#607b69', head: '#27694f', points: 500, speed: 1 },
  { name: 'BLUE', color: '#266dc7', wing: '#73c9eb', head: '#154789', points: 1000, speed: 1.18 },
  { name: 'RED', color: '#b63e3b', wing: '#ee9773', head: '#70283b', points: 1500, speed: 1.35 },
]);

function reflect(start, velocity, low, high, seconds) {
  const span = high - low, phase = ((start - low + velocity * seconds) % (span * 2) + span * 2) % (span * 2);
  return { value: low + (phase < span ? phase : span * 2 - phase), direction: Math.sign(velocity) * (phase < span ? 1 : -1) };
}

export function duckPositionAt(duck, now) {
  const seconds = Math.max(0, now - duck.spawnAt) / 1000;
  const x = reflect(duck.x, duck.vx, .06, .94, seconds), y = reflect(duck.y, duck.vy, .1, .76, seconds);
  return { x: x.value, y: y.value, facing: x.direction, flap: Math.floor(seconds * 8) % 2 };
}

// Original pixel shapes are shared by the painter and hit test, including the moving wings.
export function duckParts(type, flap = 0) {
  const p = DUCK_TYPES[type], parts = [
    [-8, -2, 15, 8, p.color], [-10, 0, 4, 4, p.wing], [4, -7, 7, 8, p.head],
    [5, -1, 6, 2, '#f4efdc'], [10, -4, 5, 3, '#efb548'], [8, -6, 1, 1, '#f9f4dc'],
    [-4, 6, 3, 2, '#df943f'], [1, 6, 3, 2, '#df943f'],
  ];
  parts.push(...(flap ? [[-5, 0, 7, 10, p.wing], [-3, 8, 4, 4, p.color]] : [[-5, -10, 7, 10, p.wing], [-3, -13, 4, 5, p.color]]));
  return parts;
}

export function randomDuckType(random) {
  const roll = random();
  return roll < .5 ? 0 : roll < .82 ? 1 : 2;
}

export function makeDucks(flight, now, random = Math.random, types) {
  const firstEdge = Math.floor(random() * 3), secondEdge = (firstEdge + 1 + Math.floor(random() * 2)) % 3;
  return [0, 1].map(index => {
    const edge = index ? secondEdge : firstEdge, type = types?.[index] ?? randomDuckType(random), speed = DUCK_TYPES[type].speed;
    const along = random(), x = edge === 0 ? .22 + along * .56 : edge === 1 ? .065 : .935, y = edge === 0 ? .7 : .3 + along * .3;
    const vx = (x < .5 ? 1 : -1) * (.12 + random() * .025) * speed, vy = (y < .43 ? 1 : -1) * (.14 + random() * .03) * speed;
    return { id: `duck-${flight}-${index}`, type, x, y, vx, vy, spawnAt: now, status: 'flying' };
  });
}

export function validDuckPoint(point) { return point && [point.x, point.y].every(Number.isFinite) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1; }

export function aimDuck(point, ducks, now) {
  if (!validDuckPoint(point)) return null;
  // Last drawn duck is visually in front if two silhouettes overlap.
  return [...ducks].reverse().find(duck => {
    if (duck.status !== 'flying') return false;
    const p = duckPositionAt(duck, now), x = (point.x - p.x) * DUCKS.width / (3 * p.facing), y = (point.y - p.y) * DUCKS.height / 3;
    return duckParts(duck.type, p.flap).some(([left, top, width, height]) => x >= left && x <= left + width && y >= top && y <= top + height);
  }) || null;
}
