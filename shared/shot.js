import { positionAt, raySphere } from './game.js';
import { PEEK_COVERS, peekPositionAt, rayCover } from './peek.js';

export function shotEnd(mode, origin, direction, target, now) {
  let distance = 35;
  if (mode === 'peek') {
    const covers = PEEK_COVERS.map(c => rayCover(origin, direction, c)).filter(d => d !== null);
    const floor = direction.y < -1e-9 ? -origin.y / direction.y : Infinity;
    distance = Math.min(distance, ...covers, floor);
    if (target) distance = Math.min(distance, (peekPositionAt(target, now).z - origin.z) / direction.z);
  } else if (target) distance = raySphere(origin, direction, positionAt(target, now)) ?? distance;
  return { x: origin.x + direction.x * distance, y: origin.y + direction.y * distance, z: origin.z + direction.z * distance };
}
