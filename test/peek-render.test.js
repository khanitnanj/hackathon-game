import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPeekFigure } from '../src/peek-actors.js';
import { PEEK_COVERS, PEEK_ORIGIN, makePeekWave, peekPositionAt, peekAppearance, aimPeekTarget } from '../shared/peek.js';

test('rendered figure meshes and covers agree with authoritative rays across all Peek variants and emergence times', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const covers = PEEK_COVERS.map(c => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(c.w, c.h, c.d), material); mesh.position.set(c.x, c.y, c.z); return mesh;
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), material); floor.rotation.x = -Math.PI / 2; covers.push(floor);
  covers.forEach(c => c.updateMatrixWorld(true));
  const prototypes = Object.fromEntries(['bandit', 'princess', 'disguised', 'captive'].map(look => [look, createPeekFigure(look)]));
  const origin = new THREE.Vector3(PEEK_ORIGIN.x, PEEK_ORIGIN.y, PEEK_ORIGIN.z), ray = new THREE.Raycaster();
  let checks = 0;
  for (let wave = 0; wave < 40; wave++) {
    const targets = makePeekWave('test', wave, 1000);
    const figures = targets.map(t => {
      const group = prototypes[peekAppearance(t)].clone(); group.userData.id = t.id; group.scale.setScalar(t.radius); return group;
    });
    for (const age of [0, 90, 210, 600, 1290, 1490, 1500]) {
      const now = targets[0].spawnAt + age;
      figures.forEach((group, i) => { const p = peekPositionAt(targets[i], now); group.position.set(p.x, p.y, p.z); group.updateMatrixWorld(true); });
      const visible = age < 1500 ? figures : [];
      for (const t of targets) for (const dx of [-.5, 0, .5]) for (const dy of [-.8, .2, .8, 1.3]) {
        const p = peekPositionAt(t, now), direction = new THREE.Vector3(p.x + dx * t.radius, p.y + dy * t.radius, p.z).sub(origin).normalize();
        ray.set(origin, direction);
        let object = ray.intersectObjects([...covers, ...visible], true)[0]?.object;
        while (object?.parent) object = object.parent;
        assert.equal(aimPeekTarget(direction, targets, now)?.id, object?.userData.id, `wave ${wave}, age ${age}, ${peekAppearance(t)}, ${dx}/${dy}`);
        checks++;
      }
    }
  }
  assert.ok(checks > 10000);
});
