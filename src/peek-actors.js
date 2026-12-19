import * as THREE from 'three';
import { PEEK, peekAppearance } from '../shared/peek.js';
import { figureParts } from '../shared/peek-figures.js';

export function createPeekFigure(decoy) {
  const group = new THREE.Group();
  for (const [index, part] of figureParts(decoy).entries()) {
    let geometry;
    if (part.points) {
      const shape = new THREE.Shape(part.points.map(([x, y]) => new THREE.Vector2(x, y)));
      geometry = new THREE.ShapeGeometry(shape);
    } else geometry = new THREE.CircleGeometry(part.r, 32).translate(part.x, part.y, 0);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: part.color, side: THREE.DoubleSide }));
    mesh.position.z = index * .0002; group.add(mesh);
  }
  return group;
}

export function peekFigureSvg(decoy) {
  return `<svg viewBox="-.85 -1.55 1.7 2.85" aria-hidden="true"><g transform="scale(1,-1)">${figureParts(decoy).map(p => p.points ? `<polygon fill="${p.color}" points="${p.points.map(point => point.join(',')).join(' ')}"/>` : `<circle fill="${p.color}" cx="${p.x}" cy="${p.y}" r="${p.r}"/>`).join('')}</g></svg>`;
}

// Use the visible disguise too: a warning must never give away the hidden princess.
export function peekSightAt(target, now, reducedMotion = false) {
  const look = peekAppearance(target), age = now - target.spawnAt;
  const progress = Math.max(0, Math.min(1, age / (target.expiresAt - target.spawnAt)));
  return {
    visible: (look === 'bandit' || look === 'disguised') && age >= PEEK.revealMs && now < target.expiresAt - PEEK.revealMs,
    phase: progress < .45 ? 0 : progress < .75 ? 1 : 2,
    scale: reducedMotion ? 1 : 1.6 - progress * .6,
  };
}
