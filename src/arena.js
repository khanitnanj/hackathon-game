import { t } from './i18n.js';
import * as THREE from 'three';
import { CHAMBER, COLORS, SEATS, aimTarget, positionAt, RULES } from '../shared/game.js';
import { PEEK_ORIGIN, aimPeekTarget, peekPositionAt, peekAppearance } from '../shared/peek.js';
import { shotEnd } from '../shared/shot.js';
import { createPeekStage } from './peek-stage.js';
import { createPeekFigure, peekSightAt } from './peek-actors.js';

export function createArena(canvas, onShoot, onEmpty, { observer = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#e8edf5'); scene.fog = new THREE.Fog('#e8edf5', 28, 65);
  const camera = new THREE.PerspectiveCamera(62, 1, .1, 100); camera.rotation.order = 'YXZ';
  const sky = new THREE.HemisphereLight(0xe7f0ff, 0xb8bcc7, 2.1); scene.add(sky);
  const key = new THREE.DirectionalLight(0xfff5e7, 2.7); key.position.set(-6, 16, 9); scene.add(key);
  const fill = new THREE.DirectionalLight(0xbccaff, 1.3); fill.position.set(10, 8, -5); scene.add(fill);
  renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -.0002; key.shadow.normalBias = .025;
  Object.assign(key.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 55 }); key.shadow.camera.updateProjectionMatrix();
  const boxGeo = new THREE.BoxGeometry(1, 1, 1), sphereGeo = new THREE.SphereGeometry(1, 20, 14);
  const materials = new Map();
  const mat = color => { if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .65 })); return materials.get(color); };
  function box(w, h, d, x, y, z, color) { const m = new THREE.Mesh(boxGeo, mat(color)); m.scale.set(w, h, d); m.position.set(x, y, z); scene.add(m); return m; }
  function line(a, b, color, radius = .035) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), delta = to.clone().sub(from);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 8), mat(color));
    mesh.position.copy(from.add(to).multiplyScalar(.5)); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); scene.add(mesh);
  }
  box(100, .1, 100, 0, -.65, 0, '#dce3ef');
  box(18.8, .7, 18.8, 0, -.25, 0, '#24334e');
  box(18, .12, 18, 0, .15, 0, '#b5c6df');
  const grid = new THREE.GridHelper(17.6, 16, '#b0c0d9', '#c2cee1'); grid.position.y = .22; scene.add(grid);
  for (const n of [-8.4, 8.4]) { box(.035, .02, 16.8, n, .225, 0, '#f6f8fc'); box(16.8, .02, .035, 0, .225, n, '#f6f8fc'); }
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2, x = Math.sin(angle) * 8.85, z = Math.cos(angle) * 8.85;
    const stripe = box(3.1, .025, .4, x, .235, z, COLORS[i]); stripe.rotation.y = angle;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, .15, 40), mat(COLORS[i])); base.position.set(SEATS[i].x * .88, -.48, SEATS[i].z * .88); scene.add(base);
  }
  const { x: wallX, z: wallZ, floor, ceiling } = CHAMBER;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(wallX * 2, ceiling - floor, wallZ * 2),
    new THREE.MeshPhongMaterial({ color: '#b9dff5', transparent: true, opacity: .065, shininess: 70, side: THREE.DoubleSide, depthWrite: false }));
  glass.material.forceSinglePass = true;
  glass.position.y = (floor + ceiling) / 2; scene.add(glass);
  box(wallX * 2, .1, wallZ * 2, 0, floor - .05, 0, '#d6e5ef');
  const chamberGrid = new THREE.GridHelper(wallX * 2, 12, '#9ebacf', '#c4d7e5'); chamberGrid.position.y = floor + .01; scene.add(chamberGrid);
  for (const x of [-wallX, wallX]) for (const z of [-wallZ, wallZ]) line([x, floor, z], [x, ceiling, z], '#8eaec3', .045);
  for (const y of [floor, ceiling]) {
    for (const z of [-wallZ, wallZ]) line([-wallX, y, z], [wallX, y, z], '#adc9db', .04);
    for (const x of [-wallX, wallX]) line([x, y, -wallZ], [x, y, wallZ], '#adc9db', .04);
  }
  for (const z of [-wallZ, wallZ]) {
    line([-wallX + .3, ceiling - 1.5, z], [-wallX + 1.3, ceiling - .3, z], '#eaf8ff', .025);
    line([-wallX + .65, ceiling - 1.5, z], [-wallX + 1.65, ceiling - .3, z], '#eaf8ff', .012);
  }
  for (const side of [-1, 1]) for (let row = 0; row < 3; row++) {
    box(13, .28, 1.3, 0, row * .43 - .2, side * (18 + row * 1.7), '#b7c4da');
    for (let i = -5; i <= 5; i += 2) box(1.1, .09, .75, i, row * .43, side * (18 + row * 1.7), COLORS[(i + 5 + row) % 4]);
  }
  function textTexture(text, color = '#25344f', background = null, width = 1024, height = 256) {
    const c = document.createElement('canvas'); c.width = width; c.height = height; const ctx = c.getContext('2d');
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, width, height); }
    ctx.fillStyle = color; ctx.font = `800 ${height * .52}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, width / 2, height / 2, width - 24);
    const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace; return texture;
  }
  const floorLogo = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), new THREE.MeshBasicMaterial({ map: textTexture('BALLOON BRAWL', '#8fa6cb'), transparent: true, depthWrite: false }));
  floorLogo.rotation.x = -Math.PI / 2; floorLogo.position.set(0, floor + .025, 1.5); scene.add(floorLogo);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(11, 1.8), new THREE.MeshBasicMaterial({ map: textTexture('HACK. PLAY. REPEAT.', '#536b9a', '#d7e0ee') }));
  banner.position.set(0, 6.5, -19); scene.add(banner);
  for (const x of [-6, 6]) { box(.12, 7.5, .12, x, 3.1, -19, '#9baecb'); }
  const brawlStage = new THREE.Group();
  for (const child of [...scene.children]) if (!child.isLight) brawlStage.add(child);
  scene.add(brawlStage);
  const peekStage = createPeekStage(textTexture); peekStage.visible = false; scene.add(peekStage);

  const ballColors = COLORS.map(color => new THREE.Color(color));
  const badgeMaterials = COLORS.map((_, index) => new THREE.SpriteMaterial({ map: textTexture(String(index + 1), '#ffffff', null, 128, 128), transparent: true }));
  const seamGeo = new THREE.TorusGeometry(.99, .025, 6, 32), seamMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .3 });
  const haloGeo = new THREE.TorusGeometry(1.15, .035, 6, 40);
  const haloMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .9 });
  function batch(geometry, material, limit = RULES.initial * RULES.maxPlayers) {
    const mesh = new THREE.InstancedMesh(geometry, material, limit);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    scene.add(mesh);
    return mesh;
  }
  const balls = batch(sphereGeo, new THREE.MeshStandardMaterial({ roughness: .25, metalness: .02 }));
  const seams = batch(seamGeo, seamMat), halos = batch(haloGeo, haloMat);
  const sparks = batch(boxGeo, new THREE.MeshStandardMaterial({ roughness: .65 }), 256);
  const batches = [balls, seams, halos, sparks], transform = new THREE.Matrix4(), spin = new THREE.Quaternion(), angles = new THREE.Euler();
  let lastBallFrame, slowFrames = 0, quality = 1;
  const peekFigures = Object.fromEntries(['bandit', 'princess', 'disguised', 'revealed', 'captive'].map(look => [look, createPeekFigure(look)]));
  const sightGeo = new THREE.RingGeometry(.94, 1, 48);
  const sightMaterials = ['#43e8ad', '#ffd364', '#ff6853'].map(color => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  const reticle = document.createElement('div'); reticle.className = 'peek-reticle'; reticle.hidden = true; reticle.setAttribute('aria-hidden', 'true');
  reticle.innerHTML = '<span><i></i></span>'; document.body.append(reticle);
  const meshes = new Map(), avatars = new Map(), particles = [], tracers = [], reveals = [], impacts = [];
  let players = [], myId, targets = [], offset = 0, active = false, seat = 0, mode = 'brawl', freeAim = true, sensitivity = .0022, fov = 62, lastShot = 0;
  let ammo = 0, ammoWave = -1, firedAt = -Infinity;
  const pointer = new THREE.Vector2();
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionPreference.matches;
  const motionChanged = () => { reducedMotion = motionPreference.matches; };
  motionPreference.addEventListener('change', motionChanged);

  function setPlayers(next, id) {
    players = next; myId = id;
    const ids = new Set(next.map(p => p.id));
    for (const [key, avatar] of avatars) if (!ids.has(key)) { scene.remove(avatar); avatar.userData.label.material.map.dispose(); avatar.userData.label.material.dispose(); avatars.delete(key); }
    for (const player of next) {
      if (!avatars.has(player.id)) {
        const group = new THREE.Group(), color = COLORS[player.seat];
        const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.3, .55, 4, 10), mat(color)); torso.position.y = 1.2; group.add(torso);
        const head = new THREE.Mesh(sphereGeo, mat('#f2d5bc')); head.scale.setScalar(.23); head.position.y = 1.96; group.add(head);
        for (const side of [-1, 1]) {
          const leg = new THREE.Mesh(boxGeo, mat('#334361')); leg.scale.set(.2, .7, .22); leg.position.set(side * .17, .4, 0); group.add(leg);
          const arm = new THREE.Mesh(boxGeo, mat(color)); arm.scale.set(.18, .18, .55); arm.position.set(side * .3, 1.35, -.3); group.add(arm);
        }
        const blaster = new THREE.Mesh(boxGeo, mat('#f8faff')); blaster.scale.set(.17, .2, .6); blaster.position.set(.25, 1.4, -.65); group.add(blaster);
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(`${player.seat + 1}  ${player.teamName ?? player.name}`, color, '#f9fbff'), transparent: true }));
        label.position.y = 2.65; label.scale.set(2.4, .6, 1); group.add(label); group.userData.label = label;
        group.position.set(SEATS[player.seat].x * .88, -.1, SEATS[player.seat].z * .88); group.rotation.y = SEATS[player.seat].yaw;
        scene.add(group); avatars.set(player.id, group);
      }
      avatars.get(player.id).visible = mode !== 'peek' && (!active || player.id !== myId);
    }
  }
  function sync(next, serverNow = Date.now()) {
    offset = serverNow - Date.now(); targets = next;
    const ids = new Set(next.map(t => t.id));
    for (const [id, group] of meshes) if (!ids.has(id)) { scene.remove(group); meshes.delete(id); }
    for (const t of next) if (!meshes.has(t.id)) {
      const index = players.find(p => p.id === t.owner)?.seat ?? 0;
      const group = new THREE.Group(); group.scale.setScalar(t.radius);
      if (t.kind === 'peek') {
        group.add(peekFigures[peekAppearance(t)].clone());
        const sight = new THREE.Mesh(sightGeo, sightMaterials[0]); sight.position.set(0, .3, -.015); sight.visible = false; group.add(sight); group.userData.sight = sight;
        group.userData.peek = true; scene.add(group); meshes.set(t.id, group); continue;
      }
      const badge = new THREE.Sprite(badgeMaterials[index]); badge.scale.set(.85, .85, 1); group.add(badge);
      group.userData = { badge, color: ballColors[index] }; scene.add(group); meshes.set(t.id, group);
    }
  }
  function setActive(value, nextSeat = 0) {
    active = value; seat = nextSeat;
    lastBallFrame = undefined;
    reticle.hidden = true;
    if (!value) { ammo = 0; ammoWave = -1; firedAt = -Infinity; pointer.set(0, 0); clearEffects(); }
    const origin = mode === 'peek' ? PEEK_ORIGIN : SEATS[seat];
    if (observer && mode === 'brawl') {
      // A fixed diagonal view keeps all four firing positions around the glass.
      camera.position.set(18, 14, 20);
      camera.lookAt(0, 0, 0);
    } else if (active) { camera.position.copy(origin); camera.rotation.set(origin.pitch ?? .12, origin.yaw, 0); }
    for (const [id, avatar] of avatars) avatar.visible = mode !== 'peek' && (!active || id !== myId);
    resize();
  }
  function setMode(value) {
    if (mode === value) return;
    canvas.setAttribute('aria-label', value === 'peek' ? t('peekCanvas') : t('brawlCanvas'));
    mode = value; sync([]); brawlStage.visible = mode !== 'peek'; peekStage.visible = mode === 'peek';
    const peek = mode === 'peek', background = peek ? '#b8cecc' : '#e8edf5';
    scene.background.set(background); scene.fog.color.set(background);
    sky.color.set(peek ? '#d6e6e7' : '#e7f0ff'); sky.groundColor.set(peek ? '#696653' : '#b8bcc7'); sky.intensity = peek ? 1.15 : 2.1;
    key.color.set(peek ? '#ffe5bd' : '#fff5e7'); key.intensity = peek ? 3.1 : 2.7;
    key.position.set(peek ? -10 : -6, 16, 9); key.castShadow = peek;
    fill.color.set(peek ? '#b6d6e3' : '#bccaff'); fill.intensity = peek ? .6 : 1.3;
    renderer.toneMappingExposure = peek ? 1 : 1.1;
    renderer.shadowMap.enabled = peek; renderer.shadowMap.needsUpdate = true;
    particles.length = 0;
    clearEffects();
    for (const avatar of avatars.values()) avatar.visible = false;
  }
  function resize() {
    const width = observer ? canvas.clientWidth : innerWidth, height = observer ? canvas.clientHeight : innerHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    const overview = observer && mode === 'brawl';
    const halfWidth = overview ? 27 : mode === 'peek' ? 38 : 35;
    camera.fov = Math.max(overview ? 42 : fov, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(halfWidth)) / camera.aspect)));
    const ratio = mode === 'brawl' ? Math.min(devicePixelRatio, 1.5, Math.sqrt(1800000 / (width * height))) * quality : Math.min(devicePixelRatio, 1.5);
    camera.updateProjectionMatrix();
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, !observer);
  }
  resize(); window.addEventListener('resize', resize);
  function look(event) {
    if (!active) return;
    if (mode === 'peek') {
      reticle.hidden = event.target !== canvas;
      reticle.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
      return;
    }
    if (freeAim || document.pointerLockElement !== canvas) return;
    const yaw = SEATS[seat].yaw;
    camera.rotation.y = THREE.MathUtils.clamp(camera.rotation.y - event.movementX * sensitivity, yaw - .85, yaw + .85);
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - event.movementY * sensitivity, -.3, .7);
  }
  if (!observer) document.addEventListener('mousemove', look);
  const raycaster = new THREE.Raycaster(), direction = new THREE.Vector3();
  function shoot(event) {
    if (!active || event.button !== 0 || (mode !== 'peek' && !freeAim && document.pointerLockElement !== canvas) || performance.now() - lastShot < RULES.shotMs) return;
    lastShot = performance.now();
    if (mode === 'peek' && ammo <= 0) { onEmpty?.(); return; }
    if (mode === 'peek' || freeAim) {
      const r = canvas.getBoundingClientRect(); pointer.set((event.clientX - r.left) / r.width * 2 - 1, 1 - (event.clientY - r.top) / r.height * 2);
      camera.updateMatrixWorld(true); raycaster.setFromCamera(pointer, camera); direction.copy(raycaster.ray.direction);
    } else camera.getWorldDirection(direction);
    const now = mode === 'brawl' && lastBallFrame != null ? lastBallFrame : Date.now() + offset;
    const target = mode === 'peek' ? aimPeekTarget(direction, targets, now) : aimTarget(direction, targets, SEATS[seat], now);
    if (mode === 'peek') ammo--;
    if (onShoot({ direction: { x: direction.x, y: direction.y, z: direction.z }, targetId: target?.id ?? null, shotAt: now }) === false) { if (mode === 'peek') ammo++; return; }
    const end = shotEnd(mode, mode === 'peek' ? PEEK_ORIGIN : SEATS[seat], direction, target, now);
    if (mode === 'peek') {
      firedAt = performance.now();
      const mark = new THREE.Mesh(new THREE.RingGeometry(.7, 1, 24), new THREE.MeshBasicMaterial({ color: '#ffedaa', transparent: true, depthWrite: false, toneMapped: false }));
      mark.position.set(end.x, end.y, end.z).addScaledVector(direction, -.02); mark.quaternion.copy(camera.quaternion);
      const size = mark.position.distanceTo(camera.position) * .004;
      mark.scale.setScalar(size); scene.add(mark); impacts.push({ mark, size, at: firedAt });
      look(event); reticle.classList.toggle('is-empty', ammo === 0);
    }
    tracer({ player: myId, end, at: mode === 'peek' ? firedAt : performance.now() });
  }
  if (!observer) canvas.addEventListener('pointerdown', shoot);
  function burst(target, color) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < (reducedMotion ? 4 : 14) && particles.length < sparks.instanceMatrix.count; i++) {
      const mesh = new THREE.Object3D(); mesh.position.copy(target); mesh.scale.set(.045, .09, .02);
      particles.push({ mesh, tint, life: .65, velocity: new THREE.Vector3((Math.random() - .5) * 3, Math.random() * 3, (Math.random() - .5) * 3) });
    }
  }
  function clearEffects() {
    for (const t of tracers) { scene.remove(t.line); t.line.geometry.dispose(); t.line.material.dispose(); }
    for (const r of reveals) { scene.remove(r.group); r.label.material.map.dispose(); r.label.material.dispose(); }
    for (const i of impacts) { scene.remove(i.mark); i.mark.geometry.dispose(); i.mark.material.dispose(); }
    tracers.length = reveals.length = impacts.length = 0;
  }
  function tracer(event) {
    if (!active || !event.end) return;
    const player = players.find(p => p.id === event.player); if (!player) return;
    let from;
    if (event.player === myId) {
      if (mode === 'peek') {
        from = new THREE.Vector3(.8, -1.15, .4).unproject(camera);
      } else from = new THREE.Vector3(.55, -.6, .4).unproject(camera);
    } else {
      const avatar = avatars.get(player.id); avatar.updateMatrixWorld(true);
      from = avatar.localToWorld(new THREE.Vector3(.25, 1.4, -.95));
    }
    const to = new THREE.Vector3(event.end.x, event.end.y, event.end.z), delta = to.clone().sub(from);
    // Taper by camera distance to keep the trail readable without a huge muzzle end.
    const line = new THREE.Mesh(new THREE.CylinderGeometry(to.distanceTo(camera.position) * .0014, from.distanceTo(camera.position) * .0014, delta.length(), 6),
      new THREE.MeshBasicMaterial({ color: player.color, transparent: true, opacity: .9, depthWrite: false, toneMapped: false }));
    line.position.copy(from).add(to).multiplyScalar(.5); line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    const duration = mode === 'peek' ? .065 : .2;
    const life = reducedMotion ? Math.min(duration, .08) : duration;
    scene.add(line); tracers.push({ line, from, to, travel: mode === 'peek' && !reducedMotion, duration: life, at: event.at ?? performance.now() });
  }
  function reveal(target) {
    const group = new THREE.Group(), figure = peekFigures.revealed.clone(); figure.scale.setScalar(target.radius); group.add(figure);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(t('disguised'), '#8b294b', '#fff0f5', 768, 160), depthTest: false }));
    label.position.y = 1.65; label.scale.set(2.2, .46, 1); group.add(label);
    group.position.set(target.x, target.y, target.z + .01); scene.add(group); reveals.push({ group, label, life: .9 });
  }
  const timer = new THREE.Timer(); timer.connect(document);
  const front = new THREE.Vector3();
  function frame() {
    timer.update(); const dt = Math.min(Math.max(timer.getDelta(), 0), .1), elapsed = timer.getElapsed(), visualNow = performance.now();
    if (!active && !observer) {
      if (mode === 'peek') { camera.position.set(0, 4.4, 17); camera.lookAt(0, 1.6, -1); }
      else { const angle = reducedMotion ? .55 : .55 + Math.sin(elapsed * .08) * .06; camera.position.set(24 * Math.sin(angle), 11.5, 24 * Math.cos(angle)); camera.lookAt(0, 2.4, 0); }
    }
    const now = Date.now() + offset;
    if (active && mode === 'brawl') {
      lastBallFrame = now;
      slowFrames = dt > (observer ? .045 : .025) ? slowFrames + 1 : Math.max(0, slowFrames - 2);
      if (slowFrames >= 24 && quality > .7) {
        quality = Math.max(.7, quality - .15);
        slowFrames = 0;
        resize();
      }
    }
    for (const mesh of batches) mesh.count = 0;
    spin.setFromEuler(angles.set(now * .0003, now * .0004, .25));
    for (const target of targets) {
      const group = meshes.get(target.id), p = target.kind === 'peek' ? peekPositionAt(target, now) : positionAt(target, now); group.position.set(p.x, p.y, p.z);
      if (group.userData.peek) {
        group.visible = now >= target.spawnAt && now < target.expiresAt;
        const cue = peekSightAt(target, now, reducedMotion), sight = group.userData.sight;
        sight.visible = active && cue.visible; sight.scale.setScalar(cue.scale); sight.material = sightMaterials[cue.phase];
        continue;
      }
      front.copy(camera.position).sub(group.position).normalize(); group.userData.badge.position.copy(front.multiplyScalar(1.04));
      balls.setColorAt(balls.count, group.userData.color);
      balls.setMatrixAt(balls.count++, transform.compose(group.position, group.quaternion, group.scale));
      seams.setMatrixAt(seams.count++, transform.compose(group.position, spin, group.scale));
      if (active && target.owner === myId) halos.setMatrixAt(halos.count++, transform.compose(group.position, camera.quaternion, group.scale));
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]; p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.velocity.y -= dt * 5; p.mesh.position.addScaledVector(p.velocity, dt); p.mesh.rotation.x += dt * 4; p.mesh.rotation.y += dt * 3;
      p.mesh.updateMatrix();
      sparks.setColorAt(sparks.count, p.tint);
      sparks.setMatrixAt(sparks.count++, p.mesh.matrix);
    }
    for (const mesh of batches) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i], age = (visualNow - t.at) / 1000;
      t.line.material.opacity = Math.max(0, 1 - age / t.duration) * .9;
      if (age >= t.duration) { scene.remove(t.line); t.line.geometry.dispose(); t.line.material.dispose(); tracers.splice(i, 1); }
      else if (t.travel) {
        const head = Math.min(1, age / .04), tail = Math.max(0, Math.min(1, (age - .016) / .04));
        t.line.scale.y = Math.max(.0001, head - tail); t.line.position.lerpVectors(t.from, t.to, (head + tail) / 2);
      }
    }
    for (let i = reveals.length - 1; i >= 0; i--) {
      const r = reveals[i]; r.life -= dt;
      if (r.life <= 0) { scene.remove(r.group); r.label.material.map.dispose(); r.label.material.dispose(); reveals.splice(i, 1); }
    }
    for (let i = impacts.length - 1; i >= 0; i--) {
      const hit = impacts[i], age = (visualNow - hit.at) / 180;
      if (age >= 1) { scene.remove(hit.mark); hit.mark.geometry.dispose(); hit.mark.material.dispose(); impacts.splice(i, 1); }
      else { hit.mark.material.opacity = 1 - age; hit.mark.scale.setScalar(hit.size * (reducedMotion ? 1 : 1 + age)); }
    }
    reticle.classList.toggle('is-fired', visualNow - firedAt < 100);
    renderer.render(scene, camera);
  }
  if (!observer) renderer.setAnimationLoop(frame);
  return { draw: frame, sync, setPlayers, setActive, setMode, burst, tracer, reveal, get freeAim() { return mode === 'peek' || freeAim; }, setFreeAim(value) { freeAim = value; pointer.set(0, 0); }, setSensitivity(value) { sensitivity = value; },
    setVisible(value) { canvas.hidden = !value; if (!observer) renderer.setAnimationLoop(value ? frame : null); },
    get ammo() { return ammo; }, setAmmo(value, wave) { ammo = wave !== ammoWave ? value : Math.min(ammo, value); ammoWave = wave; reticle.classList.toggle('is-empty', ammo === 0); },
    setFov(value) { fov = value; resize(); }, async lock() { if (mode !== 'peek' && !freeAim) await canvas.requestPointerLock?.(); },
    dispose() { renderer.setAnimationLoop(null); clearEffects(); reticle.remove(); sightGeo.dispose(); sightMaterials.forEach(m => m.dispose()); timer.dispose(); renderer.dispose(); window.removeEventListener('resize', resize); document.removeEventListener('mousemove', look); canvas.removeEventListener('pointerdown', shoot); motionPreference.removeEventListener('change', motionChanged); } };
}
