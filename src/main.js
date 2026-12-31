import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

import { angleDelta, clamp, entityRadius, keepInsideStage, resolveCollisions, sweptBladeHit } from './physics.js';
import { bladeEndpoints, createSwordMesh, isSwordHiltPoint, smoothSwordPose, spawnSliceEffects, stepSliceEffects, swordPointToLocal } from './sword.js';
import { computeGestureLabel, createCameraController, handOpenness, landmarkToWorld, pinchRatio } from './tracking.js';
import { drawCanvasScene } from './render2d.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const video = $('cameraFeed');
const layer = $('threeLayer');
const button = $('cameraButton');
const buttonText = $('buttonText');
const buttonGlyph = button.querySelector('.btn-glyph');
const statusEl = $('statusMessage');
const liveLabel = $('liveLabel');
const liveText = $('liveText');
const idlePrompt = $('idlePrompt');
const hud = {
  fps: $('hudFps'),
  hands: $('hudHands'),
  gesture: $('hudGesture'),
  pinch: $('hudPinch'),
  state: $('hudState'),
  cuts: $('hudCuts'),
};

const definitions = [
  { id: 'cube', label: 'Cube', x: -1.12, y: 0.12, color: 0x48a5ff, size: 0.29, geometry: () => new RoundedBoxGeometry(0.34, 0.34, 0.34, 5, 0.055) },
  { id: 'orb', label: 'Orb', x: -0.38, y: -0.12, color: 0xa17aff, size: 0.29, geometry: () => new THREE.IcosahedronGeometry(0.23, 2) },
  { id: 'ring', label: 'Ring', x: 0.38, y: 0.16, color: 0x42dac4, size: 0.31, geometry: () => new THREE.TorusKnotGeometry(0.16, 0.064, 100, 12, 2, 3) },
  { id: 'prism', label: 'Prism', x: 1.12, y: -0.10, color: 0xffae68, size: 0.30, geometry: () => new THREE.OctahedronGeometry(0.27, 1) },
];

const reducedMotionQuery = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

let renderer;
let composer;
let camera;
let scene;
let selectionRing;
let particleCloud;
let particlePositions;
let particleSeeds = [];
let canvas2d = null;
let rafId = 0;
let lastDetectAt = 0;
let fpsWindowAt = performance.now();
let detectionsInWindow = 0;
let detectedFps = 0;
let entities = [];
let selectedEntity = null;
let grabbed = false;
let grabbedHand = '';
let grabbedEntity = null;
let pointerId = null;
const pointerOffset = new THREE.Vector3();
let latestCandidates = [];
const activePinches = new Map();
let twoHandState = null;
let sceneMode = 'sculpt';
let trailsEnabled = true;
let fieldRings;
const fieldMaterials = [];
let swordGroup = null;
let swordEnabled = true;
let swordControlActive = false;
let swordControlSource = 'idle';
const swordTargetBase = new THREE.Vector3(-0.28, 0.10, 0.5);
let swordTargetAngle = 0.25;
let swordLastInputAt = 0;
let pointerSwordPrevious = null;
let swordScale = 1;
let swordScaleGesture = null;
let swordPoseFilter = null;
let swordGripHand = '';
let swordGripPointerId = null;
const swordGripLocalAnchor = new THREE.Vector3(-0.39, 0, 0);
let swordGripAngleOffset = 0;
let swordPreviousBlade = null;
let swordMoveAmount = 0;
let cutCount = 0;
const shards = [];
const slashEffects = [];
let renderedShards2d = 0;
let renderedSlashes2d = 0;
let previousFrameAt = performance.now();
let elapsed = 0;
const world = { aspect: 16 / 9 };
const Z_AXIS = new THREE.Vector3(0, 0, 1);

function setStatus(message, kind = 'normal') {
  statusEl.textContent = message;
  statusEl.dataset.kind = kind;
}

function setState(value) {
  hud.state.textContent = value;
  hud.state.style.color = value === 'GRABBED' ? '#8af5c5' : value === 'FIELD' ? '#d7a8ff' : '#79dcff';
}

function setHintLines(line1, line2) {
  $('stageHint').replaceChildren(
    document.createTextNode(line1),
    document.createElement('br'),
    document.createTextNode(line2)
  );
}

function coordsFor(landmark) {
  const point = landmarkToWorld(landmark, world.aspect);
  return new THREE.Vector3(point.x, point.y, point.z);
}

function setSwordFromGripPoint(point, angle, source, now) {
  const offset = swordGripLocalAnchor.clone().multiplyScalar(swordScale).applyAxisAngle(Z_AXIS, angle);
  swordTargetBase.copy(point).sub(offset);
  swordTargetBase.z = 0.52;
  swordTargetAngle = angle;
  swordControlSource = source;
  swordControlActive = true;
  swordLastInputAt = now;
}

function releaseSwordGrip(message = 'Yoru released. It is parked where you let go.') {
  const wasHeld = swordControlActive || swordGripHand || swordGripPointerId !== null;
  swordGripHand = '';
  swordGripPointerId = null;
  swordControlActive = false;
  swordControlSource = 'idle';
  pointerSwordPrevious = null;
  swordPoseFilter = null;
  swordPreviousBlade = null;
  if (swordGroup) {
    swordTargetBase.copy(swordGroup.position);
    swordTargetAngle = swordGroup.rotation.z;
  }
  if (message && wasHeld) {
    setState('SWORD RELEASED');
    setStatus(message);
  }
}

function setSwordScale(value, announce = false) {
  swordScale = Number(clamp(Number(value) || 1, 0.55, 1.8).toFixed(2));
  if (swordGroup) swordGroup.scale.setScalar(swordScale);
  const slider = $('swordScale');
  const output = $('swordScaleValue');
  if (slider) slider.value = String(swordScale);
  if (output) output.textContent = `${swordScale.toFixed(2)}×`;
  if (announce) setStatus(`Yoru zoom set to ${swordScale.toFixed(2)}×.`);
}

function updateSwordFromHands(candidates, now, allowBegin) {
  if (swordGripPointerId !== null) return false;
  if (swordGripHand) {
    const held = candidates.find((item) => item.label === swordGripHand);
    if (!held || !held.pinching) {
      releaseSwordGrip(
        held
          ? 'Yoru released. The hilt stays parked where you let go.'
          : 'Yoru released. The tracked hand left the frame, so the hilt stays parked.'
      );
      return true;
    }
    const filtered = smoothSwordPose(swordPoseFilter, held.pinchPoint, held.angle + swordGripAngleOffset, now, `hand:${held.label}`);
    swordPoseFilter = filtered.filter;
    setSwordFromGripPoint(filtered.position, filtered.angle, 'hand', now);
    return true;
  }
  if (!allowBegin) return false;
  const hand = candidates.find((item) => item.pinching && isSwordHiltPoint(swordGroup, swordEnabled, swordScale, item.pinchPoint));
  if (!hand) return false;

  const local = swordPointToLocal(swordGroup, swordScale, hand.pinchPoint);
  swordGripLocalAnchor.set(clamp(local.x, -0.82, -0.06), clamp(local.y, -0.16, 0.16), 0);
  swordGripHand = hand.label;
  swordGripAngleOffset = angleDelta(hand.angle, swordGroup.rotation.z);
  const filtered = smoothSwordPose(null, hand.pinchPoint, hand.angle + swordGripAngleOffset, now, `hand:${hand.label}`);
  swordPoseFilter = filtered.filter;
  setSwordFromGripPoint(filtered.position, filtered.angle, 'hand', now);
  return true;
}

function syncObjectButtons() {
  document.querySelectorAll('.object-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.object === selectedEntity?.id));
  });
  const hex = selectedEntity?.material.color.getHexString();
  document.querySelectorAll('.swatch').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.color === hex));
  });
}

function applySelection(nextEntity) {
  if (selectedEntity && selectedEntity !== nextEntity) {
    selectedEntity.material.emissiveIntensity = 0.25;
  }
  selectedEntity = nextEntity || null;
  if (selectedEntity) {
    selectedEntity.material.emissiveIntensity = 0.54;
    if (selectionRing) selectionRing.material.color.set(selectedEntity.color);
  }
  if (selectionRing) {
    selectionRing.visible = Boolean(selectedEntity && !selectedEntity.sliced);
  }
  syncObjectButtons();
}

function selectEntity(id) {
  const found = entities.find((entity) => entity.id === id);
  if (!found || found.sliced) return false;
  applySelection(found);
  return true;
}

function sliceEntity(entity, angle) {
  if (entity.sliced) return;
  entity.sliced = true;
  entity.respawnAt = elapsed + 2.1;
  entity.mesh.visible = false;
  entity.trail.visible = false;
  entity.velocity.set(0, 0, 0);
  entity.target.copy(entity.mesh.position);

  spawnSliceEffects({ scene, entity, angle, shards, slashEffects });
  cutCount++;
  hud.cuts.textContent = String(cutCount);

  if (selectedEntity === entity) {
    applySelection(entities.find((item) => item !== entity && !item.sliced) || null);
  }
  setState('SLICED');
  setStatus(`${entity.label} sliced. The target will bounce back into the arena shortly.`);
}

function clearSliceEffects() {
  for (const piece of shards) {
    scene.remove(piece.mesh);
    piece.mesh.geometry.dispose();
    piece.mesh.material.dispose();
  }
  shards.length = 0;
  for (const effect of slashEffects) {
    scene.remove(effect.line);
    effect.line.geometry.dispose();
    effect.line.material.dispose();
  }
  slashEffects.length = 0;
}

const cameraController = createCameraController({
  video,
  onStarting: () => {
    button.disabled = true;
    buttonText.textContent = 'Starting…';
  },
  onStatus: (message) => setStatus(message),
  onLive: () => {
    lastDetectAt = 0;
    fpsWindowAt = performance.now();
    detectionsInWindow = 0;
    liveLabel.classList.add('is-live');
    liveText.textContent = 'Camera live';
    idlePrompt.hidden = true;
    button.disabled = false;
    buttonText.textContent = 'Stop camera';
    buttonGlyph?.classList.add('is-active');
    setState('NO HAND');
    setStatus('Camera is live. Pinch Yoru by the hilt to swing, or pinch a target to pick it up. Video stays on this device.');
  },
  onStopped: () => {
    releaseSwordGrip(null);
    pointerId = null;
    stage.classList.remove('is-dragging');
    liveLabel.classList.remove('is-live');
    liveText.textContent = 'Camera offline';
    idlePrompt.hidden = false;
    grabbed = false;
    grabbedHand = '';
    grabbedEntity = null;
    twoHandState = null;
    latestCandidates = [];
    activePinches.clear();
    swordScaleGesture = null;
    swordPoseFilter = null;
    hud.fps.textContent = '—';
    hud.hands.textContent = '0 / 2';
    hud.gesture.textContent = '—';
    hud.pinch.textContent = '—';
    setState('STANDBY');
    button.disabled = false;
    buttonText.textContent = 'Start camera';
    buttonGlyph?.classList.remove('is-active');
    setStatus('Camera is off. The studio still works with the controls below.');
  },
  onError: (message) => {
    button.disabled = false;
    buttonText.textContent = 'Start camera';
    buttonGlyph?.classList.remove('is-active');
    liveLabel.classList.remove('is-live');
    liveText.textContent = 'Camera offline';
    setStatus(message, 'error');
  },
});

function updateSwordAndCollisions(dt, now) {
  if (!swordGroup) return;
  const trackingActive = cameraController.isActive();
  if (swordControlActive && swordControlSource === 'hand' && (!trackingActive || now - swordLastInputAt > 280)) {
    releaseSwordGrip('Yoru released. Tracking paused, so the hilt is parked where it was.');
  }
  const sourceFresh = swordControlActive && now - swordLastInputAt < 280 && (swordControlSource !== 'hand' || trackingActive);
  const oldX = swordGroup.position.x;
  const oldY = swordGroup.position.y;
  const oldA = swordGroup.rotation.z;
  if (sourceFresh) {
    swordGroup.position.copy(swordTargetBase);
    swordGroup.rotation.z = swordTargetAngle;
  }
  swordGroup.visible = swordEnabled;
  swordMoveAmount = sourceFresh
    ? Math.hypot(swordGroup.position.x - oldX, swordGroup.position.y - oldY) +
      Math.abs(angleDelta(oldA, swordGroup.rotation.z)) * 0.55
    : 0;

  const current = bladeEndpoints(swordGroup);
  if (swordPreviousBlade && swordEnabled && sourceFresh && swordMoveAmount > 0.008) {
    for (const entity of entities) {
      if (entity.sliced || (grabbed && grabbedEntity === entity)) continue;
      const p = entity.mesh.position;
      const radius = entityRadius(entity) + 0.105;
      if (sweptBladeHit(p, swordPreviousBlade, current, radius) && now - (entity.lastCutAt || 0) > 520) {
        entity.lastCutAt = now;
        sliceEntity(entity, swordGroup.rotation.z);
      }
    }
  }
  swordPreviousBlade = current;

  stepSliceEffects({ scene, shards, slashEffects, dt });

  for (const entity of entities) {
    if (entity.sliced && elapsed >= entity.respawnAt) {
      entity.sliced = false;
      entity.mesh.visible = true;
      entity.trail.visible = trailsEnabled;
      entity.scale = 1;
      entity.mesh.scale.setScalar(1);
      const x = (Math.random() * 2 - 1) * Math.min(0.82, world.aspect * 0.52);
      const y = (Math.random() * 2 - 1) * 0.57;
      entity.home.set(x, y, 0.15 + entities.indexOf(entity) * 0.035);
      entity.target.copy(entity.home);
      entity.mesh.position.copy(entity.home);
      entity.velocity.set((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.7, 0);
      entity.trailPositions.length = 0;
      entity.lastTrailPosition = null;
    }
  }
}

function makeEntity(def) {
  const geometry = def.geometry();
  const material = new THREE.MeshPhysicalMaterial({
    color: def.color, metalness: 0.48, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.14,
    emissive: def.color, emissiveIntensity: 0.34,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(def.x, def.y, 0.15 + entities.length * 0.035);
  mesh.rotation.set(0.22 + entities.length * 0.17, 0.38 + entities.length * 0.3, entities.length * 0.16);
  mesh.scale.setScalar(1);
  mesh.userData.objectId = def.id;
  scene.add(mesh);

  const trailPositions = new Float32Array(26 * 3);
  const trailGeometry = new THREE.BufferGeometry();
  trailGeometry.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
  trailGeometry.setDrawRange(0, 0);
  const trailMaterial = new THREE.LineBasicMaterial({
    color: def.color, transparent: true, opacity: 0.46, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const trail = new THREE.Line(trailGeometry, trailMaterial);
  trail.frustumCulled = false;
  scene.add(trail);

  const entity = {
    ...def,
    mesh,
    material,
    home: new THREE.Vector3(def.x, def.y, mesh.position.z),
    target: mesh.position.clone(),
    velocity: new THREE.Vector3(),
    throwVelocity: new THREE.Vector3(),
    scale: 1,
    impact: 0,
    baseRotation: mesh.rotation.z,
    trail,
    trailPositions: [],
    lastTrailAt: 0,
    lastTrailPosition: null,
  };
  entities.push(entity);
  return entity;
}

function makeParticles() {
  const count = 240;
  particlePositions = new Float32Array(count * 3);
  particleSeeds = [];
  for (let i = 0; i < count; i++) {
    const x = (Math.random() * 2 - 1) * 2.5;
    const y = (Math.random() * 2 - 1) * 1.65;
    const z = -1.15 - Math.random() * 0.45;
    particlePositions[i * 3] = x;
    particlePositions[i * 3 + 1] = y;
    particlePositions[i * 3 + 2] = z;
    particleSeeds.push({ x, y, z, phase: Math.random() * Math.PI * 2, speed: 0.25 + Math.random() * 0.6 });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x7dbfff, size: 0.018, sizeAttenuation: true, transparent: true, opacity: 0.56,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  particleCloud = new THREE.Points(geometry, material);
  scene.add(particleCloud);
}

function resizeScene() {
  if (!camera) return;
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  world.aspect = width / height;
  camera.left = -world.aspect;
  camera.right = world.aspect;
  camera.top = 1;
  camera.bottom = -1;
  camera.updateProjectionMatrix();
  if (renderer) {
    renderer.setSize(width, height, false);
    composer?.setSize(width, height);
  } else if (canvas2d) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    layer.width = Math.round(width * dpr);
    layer.height = Math.round(height * dpr);
    canvas2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function initScene() {
  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  camera.position.set(0, 0, 12);
  camera.lookAt(0, 0, 0);

  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') || probe.getContext('webgl');
  if (gl) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    renderer = new THREE.WebGLRenderer({ canvas: layer, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.92, 0.72, 0.2);
    bloom.threshold = 0.18;
    bloom.strength = 0.82;
    bloom.radius = 0.78;
    composer.addPass(bloom);
  } else {
    canvas2d = layer.getContext('2d');
    if (!canvas2d) throw new Error('Neither WebGL nor 2D canvas is available.');
    console.info('WebGL unavailable; using the lightweight 2D studio renderer.');
  }

  scene.add(new THREE.AmbientLight(0xc5d9ff, 1.35));
  const key = new THREE.DirectionalLight(0xffffff, 3.2);
  key.position.set(-3, 4, 6);
  scene.add(key);
  const rim = new THREE.PointLight(0x1d6dff, 12, 8);
  rim.position.set(2.1, -1.4, 3);
  scene.add(rim);
  const fill = new THREE.PointLight(0x48dcff, 7, 7);
  fill.position.set(-2, 1.4, 2);
  scene.add(fill);

  swordGroup = createSwordMesh(swordTargetBase, swordTargetAngle, swordScale);
  scene.add(swordGroup);

  const wire1 = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(world.aspect * 1.7, 1.78, 0.015)),
    new THREE.LineBasicMaterial({ color: 0x9acbff, transparent: true, opacity: 0.105, depthWrite: false })
  );
  wire1.position.z = -1.05;
  wire1.rotation.z = -0.018;
  scene.add(wire1);

  const wire2 = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(world.aspect * 1.28, 1.27, 0.015)),
    new THREE.LineBasicMaterial({ color: 0x9acbff, transparent: true, opacity: 0.075, depthWrite: false })
  );
  wire2.position.z = -1.04;
  wire2.rotation.z = 0.018;
  scene.add(wire2);

  const ringGeo = new THREE.TorusGeometry(0.38, 0.008, 6, 80);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x72c7ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.rotation.x = 0.1;
  selectionRing.position.z = -0.02;
  scene.add(selectionRing);

  makeParticles();
  for (const def of definitions) makeEntity(def);
  selectEntity('cube');

  fieldRings = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x70e7ff, transparent: true, opacity: 0.42 - i * 0.09,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    fieldMaterials.push(mat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28 + i * 0.11, 0.005, 5, 64), mat);
    ring.rotation.x = 0.32 + i * 0.2;
    ring.rotation.y = i * 0.35;
    fieldRings.add(ring);
  }
  fieldRings.visible = false;
  scene.add(fieldRings);

  resizeScene();
  window.addEventListener('resize', resizeScene, { passive: true });
  animate();
}

function applyFields(candidates) {
  for (const hand of candidates) {
    if (!hand.open && !hand.fist) continue;
    const force = hand.open ? 1 : -1;
    const strength = sceneMode === 'field' ? 0.042 : 0.018;
    for (const entity of entities) {
      if (entity.sliced) continue;
      const dx = entity.mesh.position.x - hand.palm.x;
      const dy = entity.mesh.position.y - hand.palm.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 1.05 && distance > 0.045) {
        const falloff = 1 - distance / 1.05;
        entity.velocity.x += (dx / distance) * force * strength * falloff;
        entity.velocity.y += (dy / distance) * force * strength * falloff;
      }
    }
  }
}

function updateFieldVisual(candidates) {
  const hand = candidates.find((item) => item.open || item.fist);
  if (!hand || !fieldRings) {
    if (fieldRings) fieldRings.visible = false;
    return;
  }
  fieldRings.visible = true;
  fieldRings.position.copy(hand.palm);
  fieldRings.position.z = 0.01;
  const open = hand.open;
  const pulse = reducedMotionQuery.matches ? 1 : 1 + 0.07 * Math.sin(elapsed * 5);
  fieldRings.scale.setScalar((open ? 1.24 : 0.82) * pulse);
  fieldMaterials.forEach((mat, index) => {
    mat.color.set(open ? 0x70e7ff : 0xff8dc6);
    mat.opacity = (open ? 0.42 : 0.32) - index * 0.08;
  });
}

function grab(entity, hand) {
  grabbed = true;
  grabbedHand = hand.label;
  grabbedEntity = entity;
  twoHandState = null;
  entity.target.copy(hand.tip);
  entity.velocity.set(0, 0, 0);
  entity.throwVelocity = new THREE.Vector3();
  applySelection(entity);
  setState('GRABBED');
  setStatus(
    hand.label === 'POINTER'
      ? `Holding the ${entity.label.toLowerCase()}. Flick and release to throw it.`
      : `Holding the ${entity.label.toLowerCase()}. Add a second pinch to scale and twist.`
  );
}

function release(message = 'Released. Flick your hand for a little throw.') {
  if (grabbedEntity) {
    grabbedEntity.velocity.copy(grabbedEntity.throwVelocity || new THREE.Vector3()).multiplyScalar(0.92);
    if (grabbedEntity.velocity.length() > 6) grabbedEntity.velocity.setLength(6);
  }
  grabbed = false;
  grabbedHand = '';
  grabbedEntity = null;
  twoHandState = null;
  setState('RELEASED');
  setStatus(message);
}

function moveTarget(entity, x, y) {
  const now = performance.now();
  const dt = Math.max(0.012, Math.min(0.09, (now - (entity.lastMoveAt || now - 34)) / 1000));
  const next = new THREE.Vector3(clamp(x, -world.aspect + 0.18, world.aspect - 0.18), clamp(y, -0.82, 0.82), entity.home.z);
  const velocity = next.clone().sub(entity.target).multiplyScalar(1 / dt);
  if (velocity.length() > 6.5) velocity.setLength(6.5);
  entity.throwVelocity = velocity.lerp(entity.throwVelocity || new THREE.Vector3(), 0.24);
  if (grabbedEntity === entity) entity.velocity.copy(entity.throwVelocity);
  entity.target.copy(next);
  entity.lastMoveAt = now;
}

function consumeResult(result, now = performance.now()) {
  const landmarks = result.landmarks || [];
  const handedness = result.handedness || result.handednesses || [];
  const candidates = landmarks.map((points, index) => {
    const label = handedness[index]?.[0]?.categoryName || handedness[index]?.[0]?.displayName || `HAND ${index + 1}`;
    const ratio = pinchRatio(points);
    const wasPinching = activePinches.get(label) || false;
    const pinching = wasPinching ? ratio < 0.43 : ratio < 0.32;
    activePinches.set(label, pinching);
    const openness = handOpenness(points);
    const pinchA = coordsFor(points[4]);
    const pinchB = coordsFor(points[8]);
    const pinchPoint = pinchA.add(pinchB).multiplyScalar(0.5);
    const wrist = coordsFor(points[0]);
    const direction = coordsFor(points[9]).sub(wrist);
    return {
      label,
      ratio,
      pinching,
      openness,
      open: !pinching && openness > 1.72,
      fist: !pinching && openness < 1.22,
      tip: coordsFor(points[8]),
      palm: coordsFor(points[9]),
      pinchPoint,
      angle: Math.atan2(direction.y, direction.x),
    };
  });

  for (const label of activePinches.keys()) {
    if (!candidates.some((item) => item.label === label)) activePinches.delete(label);
  }
  latestCandidates = candidates;
  hud.hands.textContent = `${candidates.length} / 2`;
  const pinching = candidates.filter((item) => item.pinching);
  const swordHandled = updateSwordFromHands(candidates, now, !grabbed && pinching.length === 1);
  const preferred = candidates.find((item) => item.label === grabbedHand) || candidates[0];
  hud.pinch.textContent = preferred ? preferred.ratio.toFixed(2) : '—';
  hud.gesture.textContent = computeGestureLabel(candidates, grabbed);
  applyFields(candidates);

  if (grabbedHand === 'POINTER') {
    updateFieldVisual(candidates);
    idlePrompt.hidden = true;
    return;
  }

  if (!grabbed && pinching.length >= 2) {
    const pair = pinching.slice(0, 2);
    const distance = Math.max(0.08, Math.hypot(pair[1].tip.x - pair[0].tip.x, pair[1].tip.y - pair[0].tip.y));
    if (!swordScaleGesture) swordScaleGesture = { distance, scale: swordScale };
    else setSwordScale(swordScaleGesture.scale * distance / swordScaleGesture.distance);
    hud.gesture.textContent = 'SWORD ZOOM';
    setState('SWORD ZOOM');
    setStatus(`Yoru zoom · ${swordScale.toFixed(2)}×. Move both pinched hands apart or together.`);
    updateFieldVisual(candidates);
    idlePrompt.hidden = true;
    return;
  }
  swordScaleGesture = null;

  if (swordHandled) {
    updateFieldVisual(candidates);
    idlePrompt.hidden = true;
    if (swordGripHand) {
      setState('SWORD HELD');
      setStatus('Yoru is locked to your pinch. Swing to slice; open your fingers to park it.');
    }
    return;
  }

  if (grabbed) {
    const held = candidates.find((item) => item.label === grabbedHand);
    if (!held || !held.pinching) {
      release(held ? 'Open your fingers to release.' : 'Hand lost. The object is free again.');
    } else if (grabbedEntity) {
      if (pinching.length >= 2) {
        const pair = pinching.slice(0, 2);
        const dx = pair[1].tip.x - pair[0].tip.x;
        const dy = pair[1].tip.y - pair[0].tip.y;
        const distance = Math.max(0.08, Math.hypot(dx, dy));
        const angle = Math.atan2(dy, dx);
        if (!twoHandState) {
          twoHandState = { distance, angle, scale: grabbedEntity.scale, rotation: grabbedEntity.mesh.rotation.z };
        }
        const midX = (pair[0].tip.x + pair[1].tip.x) / 2;
        const midY = (pair[0].tip.y + pair[1].tip.y) / 2;
        moveTarget(grabbedEntity, midX, midY);
        grabbedEntity.scale = clamp(twoHandState.scale * distance / twoHandState.distance, 0.58, 2.35);
        grabbedEntity.mesh.scale.setScalar(grabbedEntity.scale);
        grabbedEntity.mesh.rotation.z = twoHandState.rotation + (angle - twoHandState.angle);
        setState('GRABBED');
        setStatus(`Two-hand sculpt · ${grabbedEntity.scale.toFixed(1)}× scale. Move apart or twist.`);
      } else {
        twoHandState = null;
        moveTarget(grabbedEntity, held.tip.x, held.tip.y);
        setState('GRABBED');
        setStatus(`Holding the ${grabbedEntity.label.toLowerCase()}. Open your fingers to toss it.`);
      }
    }
  } else {
    twoHandState = null;
    const candidate = pinching[0];
    if (candidate) {
      let nearest = null;
      let distance = Infinity;
      for (const entity of entities) {
        if (entity.sliced) continue;
        const d = Math.hypot(entity.mesh.position.x - candidate.tip.x, entity.mesh.position.y - candidate.tip.y);
        if (d < distance) {
          distance = d;
          nearest = entity;
        }
      }
      if (nearest && distance < Math.max(0.34, world.aspect * 0.105)) {
        grab(nearest, candidate);
      } else {
        setState('MOVE TO OBJECT');
        setStatus('Move your pinched index fingertip closer to an object to grab it.');
      }
    } else if (candidates.some((item) => item.open)) {
      setState('FIELD');
      setStatus(
        sceneMode === 'field'
          ? 'Open palm pushes objects away. Close your hand to pull them inward.'
          : 'Open palm detected. Switch to Force field for a stronger push-and-pull.'
      );
    } else if (candidates.some((item) => item.fist)) {
      setState('FIELD');
      setStatus('Fist field active. In Force field mode, a closed hand pulls objects inward.');
    } else if (candidates.length) {
      setState('OPEN HAND');
      setStatus('Pinch near a shape to grab it. Open your palm for a field ripple.');
    } else {
      setState('NO HAND');
      setStatus('No hand detected. Bring one or both hands into the camera view.');
    }
  }
  updateFieldVisual(candidates);
  idlePrompt.hidden = true;
}

function stagePoint(event) {
  const rect = stage.getBoundingClientRect();
  return new THREE.Vector3(
    ((event.clientX - rect.left) / rect.width * 2 - 1) * world.aspect,
    1 - (event.clientY - rect.top) / rect.height * 2,
    0.25
  );
}

function beginPointerGrab(event) {
  if (pointerId !== null || swordGripPointerId !== null || grabbed) return;
  const point = stagePoint(event);
  if (!cameraController.isActive() && swordEnabled && isSwordHiltPoint(swordGroup, swordEnabled, swordScale, point)) {
    event.preventDefault();
    const local = swordPointToLocal(swordGroup, swordScale, point);
    swordGripLocalAnchor.set(clamp(local.x, -0.82, -0.06), clamp(local.y, -0.16, 0.16), 0);
    swordGripPointerId = event.pointerId;
    stage.classList.add('is-dragging');
    pointerSwordPrevious = point.clone();
    idlePrompt.hidden = true;
    setState('SWORD HELD');
    setStatus('Holding Yoru by the hilt. Drag to swing, then release to park it.');
    swordPoseFilter = null;
    setSwordFromGripPoint(point, swordGroup.rotation.z, 'pointer', performance.now());
    swordPreviousBlade = null;
    try { stage.setPointerCapture(event.pointerId); } catch {}
    return;
  }

  let nearest = null;
  let distance = Infinity;
  for (const entity of entities) {
    if (entity.sliced) continue;
    const d = Math.hypot(entity.mesh.position.x - point.x, entity.mesh.position.y - point.y);
    if (d < distance) {
      distance = d;
      nearest = entity;
    }
  }
  if (!nearest || distance > Math.max(0.2, nearest.size * nearest.scale * 1.12)) return;
  event.preventDefault();
  pointerId = event.pointerId;
  stage.classList.add('is-dragging');
  const original = nearest.mesh.position.clone();
  grab(nearest, { label: 'POINTER', tip: point });
  nearest.target.copy(original);
  pointerOffset.copy(original).sub(point);
  try { stage.setPointerCapture(event.pointerId); } catch {}
}

function movePointerGrab(event) {
  if (pointerId !== event.pointerId || !grabbedEntity || grabbedHand !== 'POINTER') return;
  event.preventDefault();
  const point = stagePoint(event);
  moveTarget(grabbedEntity, point.x + pointerOffset.x, point.y + pointerOffset.y);
}

function moveSwordPointer(event) {
  if (swordGripPointerId !== event.pointerId || !swordEnabled) return;
  if (window.__arenaTest) window.__arenaTest.lastPointerMove = { id: event.pointerId, x: event.clientX, y: event.clientY };
  event.preventDefault();
  const point = stagePoint(event);
  const now = performance.now();
  const dx = point.x - pointerSwordPrevious.x;
  const dy = point.y - pointerSwordPrevious.y;
  const angle = Math.hypot(dx, dy) > 0.012 ? Math.atan2(dy, dx) : swordTargetAngle;
  setSwordFromGripPoint(point, angle, 'pointer', now);
  pointerSwordPrevious.copy(point);
}

function endPointerGrab(event) {
  if (swordGripPointerId === event.pointerId) {
    stage.classList.remove('is-dragging');
    releaseSwordGrip('Yoru released. The hilt stays parked where you let go.');
    return;
  }
  if (pointerId !== event.pointerId) return;
  pointerId = null;
  stage.classList.remove('is-dragging');
  if (grabbedHand === 'POINTER') release('Thrown. Watch it bounce off the other objects.');
}

function setMode(mode) {
  sceneMode = mode;
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  });
  const name = { sculpt: 'Sculpt', orbit: 'Orbit', field: 'Force field' }[mode];
  $('sceneLabel').textContent = `${name} · Yoru`;
  if (mode === 'field') {
    setHintLines('Pinch hilt · swing to slice', 'Open palm · push / fist · pull');
    setStatus('Force field ready. Pinch Yoru by the hilt to swing; open palm pushes and a fist pulls.');
  } else if (mode === 'orbit') {
    setHintLines('Pinch hilt · swing to slice', 'Targets orbit · pinch to catch');
    setStatus('Orbit mode ready. Pinch Yoru by the hilt to swing, or pinch a target to catch and throw it.');
  } else {
    setHintLines('Pinch hilt · swing to slice', 'Pinch target · grab + throw');
    setStatus('Yoru ready. Pinch the hilt to swing; pinch a target to grab and throw it.');
  }
}

function resetScene() {
  grabbed = false;
  grabbedHand = '';
  grabbedEntity = null;
  twoHandState = null;
  pointerId = null;
  stage.classList.remove('is-dragging');
  releaseSwordGrip(null);
  cutCount = 0;
  hud.cuts.textContent = '0';
  swordPreviousBlade = null;
  swordScaleGesture = null;
  swordPoseFilter = null;
  swordGripLocalAnchor.set(-0.39, 0, 0);
  swordGripAngleOffset = 0;
  clearSliceEffects();
  setSwordScale(1);
  swordTargetBase.set(-0.28, 0.10, 0.5);
  swordTargetAngle = 0.25;
  if (swordGroup) {
    swordGroup.position.copy(swordTargetBase);
    swordGroup.rotation.z = swordTargetAngle;
  }
  for (const entity of entities) {
    entity.sliced = false;
    entity.mesh.visible = true;
    entity.trail.visible = trailsEnabled;
    entity.target.copy(entity.home);
    entity.velocity.set(0, 0, 0);
    entity.throwVelocity = new THREE.Vector3();
    entity.mesh.position.copy(entity.home);
    entity.mesh.scale.setScalar(1);
    entity.scale = 1;
    entity.impact = 0;
    entity.lastCutAt = 0;
    const idx = entities.indexOf(entity);
    entity.mesh.rotation.set(0.22 + idx * 0.17, 0.38 + idx * 0.3, entity.baseRotation);
    entity.trailPositions.length = 0;
    entity.trail.geometry.setDrawRange(0, 0);
    entity.lastTrailPosition = null;
  }
  selectEntity('cube');
  setState(cameraController.isActive() ? 'READY' : 'STANDBY');
  setStatus('Arena reset. Pinch the hilt to swing Yoru, or pinch a target to move it.');
}

function scatterScene() {
  for (const entity of entities) {
    if (entity.sliced) continue;
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.8 + Math.random() * 1.5;
    entity.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed, 0);
  }
  setStatus('Scattered. Swing to slice, or catch a target with a pinch.');
  setState('SCATTER');
}

function updateTrails(now) {
  for (const entity of entities) {
    if (entity.sliced) continue;
    if (
      trailsEnabled &&
      now - entity.lastTrailAt > 42 &&
      (!entity.lastTrailPosition || entity.mesh.position.distanceTo(entity.lastTrailPosition) > 0.008)
    ) {
      entity.trailPositions.push(entity.mesh.position.clone());
      if (entity.trailPositions.length > 26) entity.trailPositions.shift();
      entity.lastTrailAt = now;
      entity.lastTrailPosition = entity.mesh.position.clone();
    }
    const positions = entity.trail.geometry.attributes.position.array;
    for (let i = 0; i < entity.trailPositions.length; i++) {
      positions[i * 3] = entity.trailPositions[i].x;
      positions[i * 3 + 1] = entity.trailPositions[i].y;
      positions[i * 3 + 2] = entity.trailPositions[i].z - 0.06;
    }
    entity.trail.geometry.attributes.position.needsUpdate = true;
    entity.trail.geometry.setDrawRange(0, trailsEnabled ? entity.trailPositions.length : 0);
    entity.trail.visible = trailsEnabled;
  }
}

function animate(now = performance.now()) {
  rafId = requestAnimationFrame(animate);
  if (!entities.length) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - previousFrameAt) / 1000));
  previousFrameAt = now;
  elapsed += dt;
  const reducedMotion = reducedMotionQuery.matches;

  const landmarker = cameraController.getLandmarker();
  if (cameraController.isActive() && landmarker && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && now - lastDetectAt >= 34) {
    lastDetectAt = now;
    try {
      const result = landmarker.detectForVideo(video, now);
      consumeResult(result, now);
      detectionsInWindow++;
      if (now - fpsWindowAt >= 700) {
        detectedFps = Math.round(detectionsInWindow * 1000 / (now - fpsWindowAt));
        detectionsInWindow = 0;
        fpsWindowAt = now;
        hud.fps.textContent = String(detectedFps);
      }
    } catch (error) {
      console.error('Hand tracking frame failed:', error);
      setStatus('Hand tracking stopped unexpectedly. Stop and start the camera to try again.', 'error');
      setState('TRACKING ERROR');
      cameraController.setActive(false);
    }
  }

  const hand = latestCandidates.find((item) => item.open || item.fist);
  if (fieldRings?.visible && !reducedMotion) {
    fieldRings.rotation.z += dt * (hand?.fist ? -1 : 1) * 0.28;
    fieldRings.children.forEach((ring, index) => {
      ring.rotation.z += dt * (index + 1) * 0.06;
    });
  }

  for (let i = 0; i < particleSeeds.length; i++) {
    const seed = particleSeeds[i];
    const at = i * 3;
    let x = reducedMotion ? seed.x : seed.x + Math.sin(elapsed * seed.speed + seed.phase) * 0.022;
    let y = reducedMotion ? seed.y : seed.y + Math.cos(elapsed * seed.speed * 0.8 + seed.phase) * 0.018;
    if (hand && (hand.open || hand.fist)) {
      const dx = x - hand.palm.x;
      const dy = y - hand.palm.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.9 && d > 0.02) {
        const push = (hand.open ? 1 : -1) * (0.9 - d) * 0.12;
        x += (dx / d) * push;
        y += (dy / d) * push;
      }
    }
    particlePositions[at] = x;
    particlePositions[at + 1] = y;
  }
  particleCloud.geometry.attributes.position.needsUpdate = true;

  for (const entity of entities) {
    if (entity.sliced) continue;
    const isHeld = grabbed && grabbedEntity === entity;
    if (!isHeld) {
      if (sceneMode === 'orbit') {
        const phase = entities.indexOf(entity) * 1.57 + elapsed * 0.72;
        entity.velocity.x += -Math.sin(phase) * 0.12 * dt;
        entity.velocity.y += Math.cos(phase * 0.82) * 0.09 * dt;
        if (!reducedMotion) entity.mesh.rotation.y += dt * 0.34;
      }
      entity.target.addScaledVector(entity.velocity, dt);
      keepInsideStage(entity, world.aspect);
      entity.velocity.multiplyScalar(Math.pow(0.986, dt * 60));
      if (entity.velocity.lengthSq() < 0.0004) entity.velocity.set(0, 0, 0);
    }
  }

  resolveCollisions(entities, { grabbed, grabbedEntity, aspect: world.aspect });

  for (const entity of entities) {
    if (entity.sliced) continue;
    const isHeld = grabbed && grabbedEntity === entity;
    if (isHeld) entity.mesh.position.lerp(entity.target, 0.42);
    else entity.mesh.position.copy(entity.target);
    entity.impact *= Math.pow(0.84, dt * 60);
    entity.mesh.scale.setScalar(entity.scale * (1 + entity.impact * 0.075));
    entity.material.emissiveIntensity = (entity === selectedEntity ? 0.54 : 0.25) + entity.impact * 0.28;
    if (!reducedMotion || isHeld) {
      entity.mesh.rotation.x += dt * (isHeld ? 0.42 : 0.16);
      entity.mesh.rotation.y += dt * (isHeld ? 0.56 : 0.25);
    }
    if (entity.velocity.lengthSq() > 0.025) entity.mesh.rotation.z += dt * entity.velocity.x * 0.12;
    if (isHeld && entity.throwVelocity) entity.mesh.rotation.z += dt * entity.throwVelocity.x * 0.12;
  }

  if (!selectedEntity || selectedEntity.sliced) {
    const next = entities.find((entity) => !entity.sliced) || null;
    if (next !== selectedEntity) applySelection(next);
  }
  if (selectionRing) {
    selectionRing.visible = Boolean(selectedEntity && !selectedEntity.sliced);
    if (selectionRing.visible) {
      selectionRing.position.x = selectedEntity.mesh.position.x;
      selectionRing.position.y = selectedEntity.mesh.position.y;
      selectionRing.position.z = selectedEntity.mesh.position.z - 0.16;
      selectionRing.scale.setScalar(
        selectedEntity.scale * (reducedMotion ? 1 : 1 + 0.035 * Math.sin(elapsed * 2.2))
      );
      if (!reducedMotion) selectionRing.rotation.z += dt * 0.16;
      selectionRing.material.opacity = grabbed && grabbedEntity === selectedEntity ? 0.78 : 0.42;
    }
  }

  updateTrails(now);
  updateSwordAndCollisions(dt, now);
  if (renderer) {
    composer.render();
  } else {
    renderedShards2d += shards.length;
    renderedSlashes2d += slashEffects.length;
    drawCanvasScene({
      canvas2d,
      stage,
      world,
      elapsed,
      reducedMotion,
      particleSeeds,
      particlePositions,
      entities,
      selectedEntity,
      grabbed,
      trailsEnabled,
      swordEnabled,
      swordGroup,
      latestCandidates,
      shards,
      slashEffects,
    });
  }
}

stage.addEventListener('pointerdown', beginPointerGrab);
stage.addEventListener('pointermove', movePointerGrab);
stage.addEventListener('pointermove', moveSwordPointer);
stage.addEventListener('wheel', (event) => {
  event.preventDefault();
  setSwordScale(swordScale * (event.deltaY < 0 ? 1.08 : 0.92), true);
}, { passive: false });
stage.addEventListener('pointerup', endPointerGrab);
stage.addEventListener('pointercancel', endPointerGrab);
stage.addEventListener('lostpointercapture', endPointerGrab);

button.addEventListener('click', () => {
  if (cameraController.isActive() || cameraController.hasStream()) cameraController.stop();
  else cameraController.start();
});

document.querySelectorAll('.object-btn').forEach((btn) => btn.addEventListener('click', () => {
  const id = btn.dataset.object;
  if (selectEntity(id) && selectedEntity) {
    setStatus(`${selectedEntity.label} selected. Pinch it to move, or change its material color.`);
  } else {
    const found = entities.find((entity) => entity.id === id);
    if (found?.sliced) setStatus(`${found.label} is sliced and will bounce back shortly.`);
  }
}));

document.querySelectorAll('.swatch').forEach((btn) => btn.addEventListener('click', () => {
  if (!selectedEntity) return;
  const color = parseInt(btn.dataset.color, 16);
  selectedEntity.color = color;
  selectedEntity.material.color.setHex(color);
  selectedEntity.material.emissive.setHex(color);
  selectedEntity.trail.material.color.setHex(color);
  if (selectionRing) selectionRing.material.color.setHex(color);
  syncObjectButtons();
  setStatus(`${selectedEntity.label} material updated.`);
}));

document.querySelectorAll('.seg-btn').forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));
$('resetButton').addEventListener('click', resetScene);
$('scatterButton').addEventListener('click', scatterScene);
$('swordScale').addEventListener('input', (event) => setSwordScale(event.currentTarget.value));
$('zoomOut').addEventListener('click', () => setSwordScale(swordScale - 0.1, true));
$('zoomIn').addEventListener('click', () => setSwordScale(swordScale + 0.1, true));

$('swordButton').addEventListener('click', (event) => {
  swordEnabled = !swordEnabled;
  const target = event.currentTarget;
  target.setAttribute('aria-pressed', String(swordEnabled));
  const label = target.querySelector('.tool-label');
  if (label) label.textContent = `Yoru ${swordEnabled ? 'on' : 'off'}`;
  if (!swordEnabled) {
    releaseSwordGrip(null);
    swordPreviousBlade = null;
  }
  setStatus(
    swordEnabled
      ? 'Yoru is ready. Pinch or click-drag the hilt to swing it.'
      : 'Yoru is hidden. Grab, throw, bounce, and sculpt controls are unchanged.'
  );
});

$('trailButton').addEventListener('click', (event) => {
  trailsEnabled = !trailsEnabled;
  const target = event.currentTarget;
  target.setAttribute('aria-pressed', String(trailsEnabled));
  const label = target.querySelector('.tool-label');
  if (label) label.textContent = `Trails ${trailsEnabled ? 'on' : 'off'}`;
  if (!trailsEnabled) {
    entities.forEach((entity) => {
      entity.trailPositions.length = 0;
      entity.trail.geometry.setDrawRange(0, 0);
    });
  }
});

window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target instanceof HTMLElement && (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName))) return;
  if (event.key.toLowerCase() === 'r') resetScene();
  const n = Number(event.key);
  if (n >= 1 && n <= 4) {
    const def = definitions[n - 1];
    if (selectEntity(def.id) && selectedEntity) {
      setStatus(`${selectedEntity.label} selected.`);
    } else {
      const found = entities.find((entity) => entity.id === def.id);
      if (found?.sliced) setStatus(`${found.label} is sliced and will bounce back shortly.`);
    }
  }
});

window.addEventListener('pagehide', () => {
  cameraController.handlePageHide();
  cancelAnimationFrame(rafId);
});

if (new URLSearchParams(location.search).get('arenaTest') === '1') {
  window.__arenaTest = {
    sendHands: (hands, labels = []) => {
      cameraController.setActive(true);
      consumeResult(
        {
          landmarks: hands,
          handedness: hands.map((_, i) => [{ categoryName: labels[i] || `HAND ${i + 1}` }]),
        },
        performance.now()
      );
    },
    sendEmpty: () => consumeResult({ landmarks: [], handedness: [] }, performance.now()),
    stopSynthetic: () => {
      cameraController.setActive(false);
      activePinches.clear();
      latestCandidates = [];
      hud.hands.textContent = '0 / 2';
    },
    state: () => {
      const hilt = swordGripLocalAnchor.clone().multiplyScalar(swordScale).applyAxisAngle(Z_AXIS, swordGroup.rotation.z).add(swordGroup.position);
      return {
        state: hud.state.textContent,
        rendererMode: renderer ? 'webgl' : 'canvas2d',
        gripActive: swordControlActive,
        source: swordControlSource,
        gripHand: swordGripHand,
        pointerId: swordGripPointerId,
        target: { x: swordTargetBase.x, y: swordTargetBase.y, angle: swordTargetAngle },
        zoom: swordScale,
        cuts: cutCount,
        selectedId: selectedEntity?.id || null,
        selectionRingVisible: selectionRing ? selectionRing.visible : false,
        shardsCount: shards.length,
        slashEffectsCount: slashEffects.length,
        renderedShards2d,
        renderedSlashes2d,
        sword: { x: swordGroup.position.x, y: swordGroup.position.y, angle: swordGroup.rotation.z, hilt: { x: hilt.x, y: hilt.y } },
        targets: entities.map((item) => ({
          id: item.id,
          x: item.mesh.position.x,
          y: item.mesh.position.y,
          rotationX: item.mesh.rotation.x,
          rotationY: item.mesh.rotation.y,
          sliced: !!item.sliced,
          velocity: { x: item.velocity.x, y: item.velocity.y },
        })),
        grabbed: !!grabbed,
      };
    },
    reset: () => resetScene(),
  };
}

try {
  initScene();
} catch (error) {
  console.error('3D scene could not initialize:', error);
  button.disabled = true;
  buttonText.textContent = '3D unavailable';
  liveText.textContent = '3D unavailable';
  setState('WEBGL ERROR');
  setStatus('WebGL could not start in this browser. Enable WebGL or try a current browser with hardware acceleration.', 'error');
}
