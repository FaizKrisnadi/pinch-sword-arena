import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  bladeEndpoints,
  createSwordMesh,
  isSwordHiltPoint,
  smoothSwordPose,
  spawnSliceEffects,
  stepSliceEffects,
  swordPointToLocal,
} from '../src/sword.js';

test('hilt grab zone follows the sword position, rotation, and scale', () => {
  const group = new THREE.Group();
  group.position.set(0.2, -0.1, 0.5);
  group.rotation.z = Math.PI / 2;
  group.scale.setScalar(1.5);

  const hiltLocal = new THREE.Vector3(-0.4, 0, 0);
  const hiltWorld = hiltLocal.clone().multiplyScalar(1.5).applyAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2).add(group.position);

  assert.equal(isSwordHiltPoint(group, true, 1.5, hiltWorld), true);
  assert.ok(swordPointToLocal(group, 1.5, hiltWorld).distanceTo(hiltLocal) < 1e-9);

  // The same offset from the handle, but ignoring the rotation, misses the hilt.
  const unrotated = hiltLocal.clone().multiplyScalar(1.5).add(group.position);
  assert.equal(isSwordHiltPoint(group, true, 1.5, unrotated), false);

  // Too far along the blade, or too far to the side.
  assert.equal(isSwordHiltPoint(group, true, 1.5, new THREE.Vector3(0.2, -0.1 + 0.5 * 1.5, 0.5)), false);
  assert.equal(isSwordHiltPoint(group, true, 1.5, new THREE.Vector3(0.2 - 0.6, -0.1 + 0.4 * 1.5, 0.5)), false);

  assert.equal(isSwordHiltPoint(group, false, 1.5, hiltWorld), false, 'a hidden sword cannot be grabbed');
  assert.equal(isSwordHiltPoint(null, true, 1.5, hiltWorld), false, 'no sword, no grab zone');
});

test('smoothSwordPose starts a filter per hand, clamps jumps, and wraps angles', () => {
  const now = 1000;
  const first = smoothSwordPose(null, new THREE.Vector3(0, 0, 0), 0.2, now, 'hand:Left');
  assert.equal(first.filter.label, 'hand:Left');
  assert.equal(first.position.x, 0);
  assert.equal(first.angle, 0.2);

  // A jump of 5 units in 50 ms is capped at 0.36 + 3.4 * dt before smoothing.
  const dt = 0.05;
  const jumped = smoothSwordPose(first.filter, new THREE.Vector3(5, 0, 0), 0.2, now + dt * 1000, 'hand:Left');
  assert.ok(Math.abs(jumped.filter.raw.x - (0.36 + 3.4 * dt)) < 1e-9, `raw should stop at the jump cap, got ${jumped.filter.raw.x}`);
  assert.ok(jumped.position.x > 0 && jumped.position.x < 0.53, 'filtered position lags the clamped target');
  const jumpedX = jumped.position.x;

  // Small steady motion still moves the filtered position.
  const settled = smoothSwordPose(jumped.filter, new THREE.Vector3(0.01, 0, 0), 0.2, now + dt * 2000, 'hand:Left');
  assert.ok(settled.position.x < jumpedX, 'a corrected hand pulls the sword back');

  // Another hand label resets the filter instead of blending two hands together.
  const swapped = smoothSwordPose(settled.filter, new THREE.Vector3(-1, 0, 0), 0.4, now + dt * 3000, 'hand:Right');
  assert.equal(swapped.filter.label, 'hand:Right');
  assert.equal(swapped.position.x, -1);

  // Crossing the +/-pi seam must turn a little, not spin almost a full circle.
  const seamFilter = { ...first.filter, angle: Math.PI - 0.02, rawAngle: Math.PI - 0.02, angleVelocity: 0 };
  const seam = smoothSwordPose(seamFilter, new THREE.Vector3(0, 0, 0), -Math.PI + 0.02, now + dt * 4000, 'hand:Left');
  assert.ok(seam.angle > Math.PI - 0.02 && seam.angle < Math.PI + 0.04, `angle should ease across the seam, got ${seam.angle}`);
  assert.ok(Math.abs(seam.angle) <= Math.PI + 0.04);
});

test('createSwordMesh builds the sword and bladeEndpoints tracks its transform', () => {
  const base = new THREE.Vector3(-0.28, 0.1, 0.5);
  const angle = 0.25;
  const scale = 1.2;
  const sword = createSwordMesh(base, angle, scale);

  assert.equal(sword.renderOrder, 5);
  assert.ok(sword.children.length > 10, 'sword is assembled from blade, guard, grip, and gems');
  assert.equal(sword.scale.x, scale);
  assert.ok(Math.abs(sword.rotation.z - angle) < 1e-9);
  assert.ok(sword.position.distanceTo(base) < 1e-9);

  const world = (localX, localY) => ({
    x: base.x + localX * scale * Math.cos(angle) - localY * scale * Math.sin(angle),
    y: base.y + localX * scale * Math.sin(angle) + localY * scale * Math.cos(angle),
  });
  const ends = bladeEndpoints(sword);
  const start = world(0.13, 0);
  const tip = world(1.98, 0.03);

  assert.ok(Math.abs(ends.start.x - start.x) < 1e-6 && Math.abs(ends.start.y - start.y) < 1e-6);
  assert.ok(Math.abs(ends.end.x - tip.x) < 1e-6 && Math.abs(ends.end.y - tip.y) < 1e-6);
  assert.ok(ends.end.distanceTo(ends.start) > 1.5, 'blade reaches across the arena');
});

test('spawnSliceEffects adds two shards and a slash line that fade and clean up', () => {
  const added = [];
  const removed = [];
  const scene = { add: (object) => added.push(object), remove: (object) => removed.push(object) };
  const shards = [];
  const slashEffects = [];
  const entity = {
    material: { color: new THREE.Color(0x48a5ff) },
    mesh: new THREE.Object3D(),
  };
  entity.mesh.position.set(0.4, -0.2, 0.15);

  spawnSliceEffects({ scene, entity, angle: 0.3, shards, slashEffects });

  assert.equal(shards.length, 2);
  assert.equal(slashEffects.length, 1);
  assert.equal(added.length, 3);
  assert.ok(shards.every((piece) => Math.abs(piece.mesh.position.x - 0.4) < 0.2 && Math.abs(piece.mesh.position.y + 0.2) < 0.2));
  assert.ok(slashEffects[0].line.geometry.attributes.position.count >= 2, 'slash line has two endpoints');
  assert.equal(slashEffects[0].age, 0);

  stepSliceEffects({ scene, shards, slashEffects, dt: 0.1 });
  assert.ok(shards[0].mesh.material.opacity < 0.95, 'shards fade as they age');
  assert.ok(slashEffects[0].line.material.opacity < 0.96, 'the slash line fades');

  let ticks = 0;
  while ((shards.length || slashEffects.length) && ticks < 20) {
    stepSliceEffects({ scene, shards, slashEffects, dt: 0.1 });
    ticks++;
  }
  assert.equal(shards.length, 0);
  assert.equal(slashEffects.length, 0);
  assert.equal(removed.length, 3, 'every spawned object is taken off the scene');
  assert.ok(ticks <= 10, 'effects finish within their lifetime');
});
