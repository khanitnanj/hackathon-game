import * as THREE from 'three';
import { PEEK_COVERS } from '../shared/peek.js';

export function createPeekStage(textTexture) {
  const group = new THREE.Group(), geometry = new THREE.BoxGeometry(1, 1, 1);
  const concrete = new THREE.MeshStandardMaterial({ color: '#b6ab91', roughness: .96 });
  const pale = new THREE.MeshStandardMaterial({ color: '#d4c9ac', roughness: .94 });
  const floor = new THREE.MeshStandardMaterial({ color: '#777c73', roughness: .96 });
  const steel = new THREE.MeshStandardMaterial({ color: '#30454a', roughness: .58, metalness: .35 });
  const paint = new THREE.MeshStandardMaterial({ color: '#526e69', roughness: .82 });
  const inset = new THREE.MeshStandardMaterial({ color: '#839d8d', roughness: .65, metalness: .12 });
  const orange = new THREE.MeshStandardMaterial({ color: '#b75d42', roughness: .9 });
  const marking = new THREE.MeshStandardMaterial({ color: '#dfca8d', roughness: .85 });
  function box(w, h, d, x, y, z, material) {
    const mesh = new THREE.Mesh(geometry, material); mesh.scale.set(w, h, d); mesh.position.set(x, y, z);
    mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh); return mesh;
  }
  function beam(a, b, width, depth, material) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), delta = to.clone().sub(from);
    const mesh = box(width, delta.length(), depth, ...from.add(to).multiplyScalar(.5).toArray(), material);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return mesh;
  }
  function sign(text, w, h, x, y, z, color = '#ddd7bd', background = '#30454a') {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: textTexture(text, color, background) }));
    mesh.position.set(x, y, z); group.add(mesh); return mesh;
  }

  const ground = box(34, .3, 42, 0, -.15, -2, floor); ground.castShadow = false;
  for (const x of [-9, -3, 3, 9]) box(.025, .008, 32, x, .006, -1, steel);
  for (const z of [-9, -3, 3, 9]) box(27, .008, .025, 0, .006, z, steel);
  for (const x of [-6.7, 6.7]) {
    box(.07, .012, 19, x, .008, -1.5, marking);
    for (let z = -8; z <= 6; z += 2) box(.35, .014, .07, x, .01, z, marking);
  }
  box(13.4, .014, .12, 0, .01, 8, marking);
  const rangeLabel = sign('07  /  PEEK RANGE', 4.5, 1, 0, .02, 9.2, '#d9cc9e', '#777c73'); rangeLabel.rotation.x = -Math.PI / 2;

  // Architecture stays behind the targets or outside the firing lanes.
  box(27, 7.8, .6, 0, 3.8, -11, concrete);
  box(27, 1.7, .12, 0, .8, -10.63, paint);
  box(27.5, .35, 1.1, 0, 7.85, -11, pale);
  box(9.8, .32, .25, 0, 6.6, -10.54, steel);
  for (const x of [-10, -6.5, 6.5, 10]) {
    box(.38, 7.5, .6, x, 3.7, -10.5, pale);
    box(.7, .28, .95, x, 7.2, -10.45, pale);
  }
  box(3, 4.1, .18, 0, 2, -10.55, steel);
  for (let y = .35; y < 3.9; y += .32) box(2.8, .035, .04, 0, y, -10.43, paint);
  sign('SECTOR  /  07', 4.4, .65, 0, 5.4, -10.28);
  sign('REACTION TRAINING', 4.8, .35, 0, 4.65, -10.25, '#425650', '#b6ab91');
  sign('A', 1.35, 1.35, -8.1, 4.1, -10.35, '#c66349', '#b6ab91');
  sign('B', 1.35, 1.35, 8.1, 4.1, -10.35, '#c66349', '#b6ab91');

  for (const side of [-1, 1]) {
    const x = side * 12.3;
    box(.65, 8.8, 29, x, 4.3, 1, pale);
    box(.18, 1.8, 29, x - side * .38, .8, 1, paint);
    for (const z of [-8, 0, 8]) {
      box(.65, 9.7, .65, x - side * .25, 4.75, z, steel);
      beam([x - side * .35, 8, z], [x - side * 2.3, 9.7, z], .22, .2, steel);
    }
    box(3.2, .22, 25, x - side * 1.4, 9.65, 1, orange);
    box(.12, .18, 29, x - side * .44, 2.3, 1, orange);
    box(.28, .28, 25, x - side * .7, 7.6, 1, steel);
    box(2.8, 1.7, 3.2, side * 10.7, .8, 1, steel);
    box(2.5, 1.4, 2.9, side * 10.7, 2.35, -.5, paint);
    box(2.25, 1.1, .05, side * 10.7, 2.35, 1, inset);
    beam([side * 10.7 - 1.05, 1.85, 1.04], [side * 10.7 + 1.05, 2.85, 1.04], .1, .06, steel);
    box(2.3, 5.3, 4, side * 10.6, 2.6, -8.5, orange);
    box(2.6, .25, 4.3, side * 10.6, 5.35, -8.5, pale);
    for (let y = 1.2; y < 4.9; y += 1.15) box(1.3, .12, .1, side * 10.6, y, -6.44, steel);
  }
  for (const z of [-8, 5]) {
    box(24.7, .34, .3, 0, 9.65, z, steel);
    beam([-11.7, 9.45, z], [-8, 8.55, z], .18, .2, steel);
    beam([11.7, 9.45, z], [8, 8.55, z], .18, .2, steel);
  }
  // Rear skyline and service ducts add depth without crossing an aim ray.
  for (const [x, w, h] of [[-14, 5, 12], [-7, 4, 10], [7, 5, 11], [14, 6, 14]]) {
    box(w, h, 5, x, h / 2 - .2, -18, x < 0 ? pale : concrete);
    box(w + .4, .25, 5.4, x, h - .1, -18, orange);
    box(w * .6, .6, .08, x, h - 1.6, -15.45, paint);
  }
  box(6, .5, .5, -6.5, 8.7, -12, steel);
  box(.5, 2.1, .5, -9.3, 7.65, -12, steel);

  for (const c of PEEK_COVERS) {
    if (c.type === 'wall') {
      box(c.w, .85, c.d, c.x, .425, c.z, paint);
      box(c.w, c.h - 1.03, c.d, c.x, .85 + (c.h - 1.03) / 2, c.z, c.x < 0 ? pale : concrete);
      box(c.w, .18, c.d, c.x, c.h - .09, c.z, pale);
      continue;
    }
    // The crate frame and panels fill the same grounded volume used by server hitscan.
    box(c.w - .02, c.h - .02, c.d - .06, c.x, c.y, c.z, steel);
    box(c.w - .2, c.h - .2, .025, c.x, c.y, c.z + c.d / 2 - .03, inset);
    for (const side of [-1, 1]) {
      box(.12, c.h, c.d, c.x + side * (c.w / 2 - .06), c.y, c.z, paint);
      box(c.w, .1, c.d, c.x, c.y + side * (c.h / 2 - .05), c.z, pale);
      box(.025, c.h - .2, c.d - .2, c.x + side * (c.w / 2 - .03), c.y, c.z, inset);
      beam([c.x - c.w * .38, c.y + side * c.h * .32, c.z + c.d / 2 - .015], [c.x + c.w * .38, c.y - side * c.h * .32, c.z + c.d / 2 - .015], .09, .025, steel);
    }
    box(c.w - .2, .025, c.d - .2, c.x, c.h - .03, c.z, inset);
    sign('CARGO  /  07', .8, .17, c.x, .26, c.z + c.d / 2 - .002);
  }
  return group;
}
