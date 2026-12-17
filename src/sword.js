import * as THREE from 'three';
import { angleDelta, clamp } from './physics.js';

const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * Convert a world-space point into the sword's unscaled local coordinate space.
 */
export function swordPointToLocal(swordGroup, swordScale, point) {
  return point.clone()
    .sub(swordGroup.position)
    .applyAxisAngle(Z_AXIS, -swordGroup.rotation.z)
    .multiplyScalar(1 / swordScale);
}

/**
 * Return true if the world-space point lies on Yoru's hilt grab zone.
 */
export function isSwordHiltPoint(swordGroup, swordEnabled, swordScale, point) {
  if (!swordGroup || !swordEnabled) return false;
  const local = swordPointToLocal(swordGroup, swordScale, point);
  return local.x >= -0.84 && local.x <= -0.045 && Math.abs(local.y) <= 0.20;
}

/**
 * One-Euro-style adaptive filter that smooths hand-tracked sword position and angle.
 */
export function smoothSwordPose(filter, base, angle, now, label) {
  if (!filter || filter.label !== label) {
    const nextFilter = {
      label,
      position: base.clone(),
      raw: base.clone(),
      velocity: new THREE.Vector2(),
      angle,
      rawAngle: angle,
      angleVelocity: 0,
      lastAt: now,
    };
    return { filter: nextFilter, position: base, angle };
  }

  const dt = clamp((now - filter.lastAt) / 1000, 0.008, 0.12);
  const raw = base.clone();
  const jump = raw.distanceTo(filter.raw);
  const maxJump = 0.36 + 3.4 * dt;
  if (jump > maxJump && jump > 0) {
    const delta = raw.clone().sub(filter.raw);
    raw.copy(filter.raw).addScaledVector(delta, maxJump / jump);
  }

  const rawVx = (raw.x - filter.raw.x) / dt;
  const rawVy = (raw.y - filter.raw.y) / dt;
  const derivativeAlpha = 1 / (1 + 1 / (2 * Math.PI * 2.4 * dt));
  filter.velocity.x += (rawVx - filter.velocity.x) * derivativeAlpha;
  filter.velocity.y += (rawVy - filter.velocity.y) * derivativeAlpha;

  const speed = Math.hypot(filter.velocity.x, filter.velocity.y);
  const cutoff = 4.0 + 0.7 * speed;
  const alpha = 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
  if (raw.distanceTo(filter.position) >= 0.014) {
    filter.position.lerp(raw, alpha);
  }

  const da = angleDelta(filter.rawAngle, angle);
  const angularSpeed = da / dt;
  filter.angleVelocity += (angularSpeed - filter.angleVelocity) * derivativeAlpha;
  const angleAlpha = 1 / (1 + 1 / (2 * Math.PI * (3.6 + 0.38 * Math.abs(filter.angleVelocity)) * dt));
  const filteredDelta = angleDelta(filter.angle, angle);
  if (Math.abs(filteredDelta) >= 0.018) {
    filter.angle += filteredDelta * angleAlpha;
  }

  filter.raw.copy(raw);
  filter.rawAngle = angle;
  filter.lastAt = now;
  return { filter, position: filter.position, angle: filter.angle };
}

/**
 * Construct the 3D Yoru sword mesh group.
 */
export function createSwordMesh(targetBase, targetAngle, swordScale) {
  const swordGroup = new THREE.Group();
  const bladeMat = new THREE.MeshPhysicalMaterial({
    color: 0x17151d, metalness: 0.88, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.12,
    emissive: 0x17060e, emissiveIntensity: 0.24,
  });
  const bladeEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x778092, metalness: 0.93, roughness: 0.16, emissive: 0x111827, emissiveIntensity: 0.18,
  });
  const goldMat = new THREE.MeshPhysicalMaterial({
    color: 0xc89a4f, metalness: 0.86, roughness: 0.22, clearcoat: 1, emissive: 0x281004, emissiveIntensity: 0.12,
  });
  const goldLightMat = new THREE.MeshStandardMaterial({ color: 0xf0d397, metalness: 0.88, roughness: 0.2 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x21172d, metalness: 0.48, roughness: 0.31 });
  const wrapMat = new THREE.MeshStandardMaterial({ color: 0x8b2033, metalness: 0.48, roughness: 0.28 });
  const rubyMat = new THREE.MeshPhysicalMaterial({
    color: 0xb3223b, metalness: 0.35, roughness: 0.15, clearcoat: 1, emissive: 0x480813, emissiveIntensity: 0.42,
  });
  const redInlayMat = new THREE.MeshBasicMaterial({ color: 0xa51e37, transparent: true, opacity: 0.94 });

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0.1, 0.22);
  bladeShape.quadraticCurveTo(0.75, 0.25, 1.25, 0.22);
  bladeShape.quadraticCurveTo(1.72, 0.17, 2.02, 0.03);
  bladeShape.quadraticCurveTo(1.77, -0.06, 1.49, -0.16);
  bladeShape.quadraticCurveTo(0.88, -0.27, 0.1, -0.17);
  bladeShape.quadraticCurveTo(0.24, -0.09, 0.22, 0);
  bladeShape.quadraticCurveTo(0.22, 0.12, 0.1, 0.22);
  const blade = new THREE.Mesh(
    new THREE.ExtrudeGeometry(bladeShape, { depth: 0.075, bevelEnabled: true, bevelSegments: 4, steps: 1, bevelSize: 0.018, bevelThickness: 0.018 }),
    bladeMat
  );
  blade.position.z = 0.025;
  swordGroup.add(blade);

  const addInlay = (coords, radius, material) => {
    const curve = new THREE.CatmullRomCurve3(coords.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    swordGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, radius, 7, false), material));
  };
  addInlay([[0.22, 0.174, 0.112], [0.58, 0.19, 0.114], [0.92, 0.15, 0.114], [1.29, 0.12, 0.114], [1.72, 0.07, 0.114]], 0.009, bladeEdgeMat);
  addInlay([[0.34, 0.09, 0.118], [0.56, 0.12, 0.12], [0.75, 0.04, 0.12], [1.02, 0.075, 0.12], [1.34, 0.025, 0.12], [1.68, 0.045, 0.12]], 0.014, redInlayMat);
  addInlay([[0.68, 0.09, 0.121], [0.84, -0.015, 0.122], [1.08, -0.075, 0.12], [1.32, -0.08, 0.118]], 0.011, redInlayMat);
  addInlay([[0.48, -0.155, 0.112], [0.91, -0.19, 0.114], [1.33, -0.15, 0.114], [1.62, -0.085, 0.113]], 0.007, bladeEdgeMat);

  const guardShape = new THREE.Shape();
  guardShape.moveTo(-0.18, 0.27);
  guardShape.quadraticCurveTo(-0.09, 0.39, 0.07, 0.36);
  guardShape.quadraticCurveTo(0.25, 0.33, 0.24, 0.20);
  guardShape.lineTo(0.12, 0.055);
  guardShape.lineTo(0.12, -0.055);
  guardShape.lineTo(0.24, -0.20);
  guardShape.quadraticCurveTo(0.25, -0.33, 0.07, -0.36);
  guardShape.quadraticCurveTo(-0.09, -0.39, -0.18, -0.27);
  guardShape.lineTo(-0.065, -0.13);
  guardShape.lineTo(-0.085, -0.055);
  guardShape.lineTo(-0.085, 0.055);
  guardShape.lineTo(-0.065, 0.13);
  guardShape.closePath();
  const guard = new THREE.Mesh(
    new THREE.ExtrudeGeometry(guardShape, { depth: 0.075, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: 0.018, bevelThickness: 0.018 }),
    goldMat
  );
  guard.position.z = 0.135;
  swordGroup.add(guard);

  const guardRidge = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.012, 8, 36), goldLightMat);
  guardRidge.position.set(0.06, 0, 0.225);
  swordGroup.add(guardRidge);

  for (const side of [-1, 1]) {
    const jewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.063, 1), rubyMat);
    jewel.position.set(0.08, side * 0.285, 0.225);
    jewel.rotation.z = Math.PI / 4;
    swordGroup.add(jewel);

    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), goldLightMat);
    bead.position.set(0.21, side * 0.205, 0.225);
    swordGroup.add(bead);
  }

  const centerGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.115, 1), rubyMat);
  centerGem.position.set(0.055, 0, 0.25);
  centerGem.scale.y = 1.25;
  centerGem.rotation.z = Math.PI / 4;
  swordGroup.add(centerGem);

  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.56, 14), gripMat);
  grip.rotation.z = Math.PI / 2;
  grip.position.set(-0.39, 0, 0.145);
  swordGroup.add(grip);

  for (let i = 0; i < 7; i++) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.008, 6, 18), i % 2 ? goldLightMat : wrapMat);
    band.rotation.y = Math.PI / 2;
    band.position.set(-0.62 + i * 0.073, 0, 0.15);
    swordGroup.add(band);
  }

  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), goldMat);
  pommel.position.set(-0.73, 0, 0.15);
  pommel.scale.set(0.78, 1.18, 0.82);
  swordGroup.add(pommel);

  const pommelGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 1), rubyMat);
  pommelGem.position.set(-0.73, 0, 0.22);
  pommelGem.rotation.z = Math.PI / 4;
  swordGroup.add(pommelGem);

  swordGroup.position.copy(targetBase);
  swordGroup.rotation.z = targetAngle;
  swordGroup.scale.setScalar(swordScale);
  swordGroup.renderOrder = 5;
  swordGroup.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = false;
      node.receiveShadow = false;
    }
  });
  return swordGroup;
}

/**
 * Compute world-space start and tip coordinates for the sword blade.
 */
export function bladeEndpoints(swordGroup) {
  swordGroup.updateMatrixWorld(true);
  return {
    start: new THREE.Vector3(0.13, 0, 0.12).applyMatrix4(swordGroup.matrixWorld),
    end: new THREE.Vector3(1.98, 0.03, 0.12).applyMatrix4(swordGroup.matrixWorld),
  };
}

/**
 * Spawn visual slash line and split shards for a sliced target.
 */
export function spawnSliceEffects({ scene, entity, angle, shards, slashEffects }) {
  const color = entity.material.color.getHex();
  const normal = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0);

  for (const side of [-1, 1]) {
    const mat = new THREE.MeshPhysicalMaterial({
      color, metalness: 0.55, roughness: 0.23, emissive: color, emissiveIntensity: 0.45, transparent: true, opacity: 0.95,
    });
    const shard = new THREE.Mesh(new THREE.IcosahedronGeometry(0.105, 0), mat);
    shard.position.copy(entity.mesh.position).addScaledVector(normal, side * 0.08);
    shard.position.z = 0.72;
    shard.rotation.set(Math.random() * 2, Math.random() * 2, Math.random() * 2);
    scene.add(shard);
    shards.push({
      mesh: shard,
      velocity: new THREE.Vector3(
        normal.x * side * (1.15 + Math.random() * 0.65) + Math.cos(angle) * 0.25,
        normal.y * side * (1.15 + Math.random() * 0.65) + Math.sin(angle) * 0.25,
        0.1
      ),
      spin: (Math.random() - 0.5) * 9,
      age: 0,
      life: 0.78,
    });
  }

  const center = entity.mesh.position.clone();
  center.z = 0.86;
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(center.x - nx * 0.42, center.y - ny * 0.42, center.z),
    new THREE.Vector3(center.x + nx * 0.42, center.y + ny * 0.42, center.z),
  ]);
  const mat = new THREE.LineBasicMaterial({
    color: 0xbaf9ff, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  scene.add(line);
  slashEffects.push({ line, age: 0 });
}

/**
 * Advance and prune shard and slash-line animations.
 */
export function stepSliceEffects({ scene, shards, slashEffects, dt }) {
  for (let i = shards.length - 1; i >= 0; i--) {
    const piece = shards[i];
    piece.age += dt;
    piece.mesh.position.addScaledVector(piece.velocity, dt);
    piece.velocity.multiplyScalar(Math.pow(0.985, dt * 60));
    piece.mesh.rotation.x += dt * piece.spin;
    piece.mesh.rotation.y += dt * piece.spin * 0.73;
    piece.mesh.material.opacity = Math.max(0, 1 - piece.age / piece.life);
    if (piece.age >= piece.life) {
      scene.remove(piece.mesh);
      piece.mesh.geometry.dispose();
      piece.mesh.material.dispose();
      shards.splice(i, 1);
    }
  }
  for (let i = slashEffects.length - 1; i >= 0; i--) {
    const effect = slashEffects[i];
    effect.age += dt;
    effect.line.material.opacity = Math.max(0, 1 - effect.age / 0.22);
    if (effect.age > 0.22) {
      scene.remove(effect.line);
      effect.line.geometry.dispose();
      effect.line.material.dispose();
      slashEffects.splice(i, 1);
    }
  }
}
