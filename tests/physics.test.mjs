import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  angleDelta,
  clamp,
  keepInsideStage,
  pointSegmentDistance,
  resolveCollisions,
  sweptBladeHit,
} from '../src/physics.js';
import {
  computeGestureLabel,
  createCameraController,
  handOpenness,
  landmarkToWorld,
  pinchRatio,
} from '../src/tracking.js';
import { drawCanvasScene } from '../src/render2d.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('clamp and angleDelta handle bounds and wraparound', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-2, 0, 3), 0);
  assert.ok(Math.abs(angleDelta(Math.PI - 0.1, -Math.PI + 0.1) - 0.2) < 1e-6);
  assert.ok(Math.abs(angleDelta(-Math.PI + 0.1, Math.PI - 0.1) + 0.2) < 1e-6);
});

test('sweptBladeHit detects targets inside swept quad and near edges', () => {
  const before = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
  const after = { start: { x: 0, y: 1 }, end: { x: 1, y: 1 } };
  assert.equal(sweptBladeHit({ x: 0.5, y: 0.5 }, before, after, 0.1), true);
  assert.equal(sweptBladeHit({ x: 1.05, y: 0.5 }, before, after, 0.1), true);
  assert.equal(sweptBladeHit({ x: 2.0, y: 0.5 }, before, after, 0.1), false);
  assert.ok(Math.abs(pointSegmentDistance({ x: 0.5, y: 0.2 }, before.start, before.end) - 0.2) < 1e-6);
});

test('keepInsideStage and resolveCollisions bounce targets off walls and each other', () => {
  const a = { size: 0.3, scale: 1, sliced: false, target: { x: 2.0, y: 0 }, velocity: { x: 1, y: 0 }, impact: 0 };
  keepInsideStage(a, 16 / 9);
  assert.ok(a.target.x <= 16 / 9 - 0.3 + 1e-9);
  assert.ok(a.velocity.x < 0);

  const left = { size: 0.3, scale: 1, sliced: false, target: { x: -0.1, y: 0 }, velocity: { x: 1, y: 0 }, impact: 0 };
  const right = { size: 0.3, scale: 1, sliced: false, target: { x: 0.1, y: 0 }, velocity: { x: -1, y: 0 }, impact: 0 };
  resolveCollisions([left, right], { grabbed: false, grabbedEntity: null, aspect: 16 / 9 });
  assert.ok(left.velocity.x < 0);
  assert.ok(right.velocity.x > 0);
  assert.ok(right.target.x - left.target.x >= 0.6);
});

test('tracking math computes pinchRatio, openness, world coords, and gesture labels', () => {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  points[0] = { x: 0.5, y: 0.8 };
  points[5] = { x: 0.5, y: 0.6 };
  points[4] = { x: 0.5, y: 0.5 };
  points[8] = { x: 0.51, y: 0.5 };
  assert.ok(pinchRatio(points) < 0.1);

  points[12] = { x: 0.5, y: 0.3 };
  points[16] = { x: 0.5, y: 0.3 };
  points[20] = { x: 0.5, y: 0.3 };
  assert.ok(handOpenness(points) > 1.72);

  const world = landmarkToWorld({ x: 0.25, y: 0.25 }, 2);
  assert.deepEqual(world, { x: 1, y: 0.5, z: 0.25 });
  assert.equal(computeGestureLabel([{ pinching: true }, { pinching: true }], true), 'TWO-HAND SCULPT');
  assert.equal(computeGestureLabel([{ pinching: false, open: true }], false), 'PALM PUSH');
});

test('createCameraController aborts mid-startup on handlePageHide and stops tracks on external ended', async () => {
  let trackStopped = 0;
  let trackEndedHandler = null;
  const fakeTrack = {
    stop() { trackStopped++; },
    addEventListener(type, fn) {
      if (type === 'ended') trackEndedHandler = fn;
    },
  };
  const fakeStream = {
    getTracks: () => [fakeTrack],
    getVideoTracks: () => [fakeTrack],
  };

  let resolveGetUserMedia;
  let landmarkerClosed = 0;
  let stoppedCalls = 0;
  const video = { srcObject: null, style: { display: 'none' }, play: async () => {} };

  const controller = createCameraController({
    video,
    mediaDevices: {
      getUserMedia: () => new Promise((resolve) => { resolveGetUserMedia = resolve; }),
    },
    loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      HandLandmarker: { createFromOptions: async () => ({ close: () => { landmarkerClosed++; } }) },
    }),
    onStopped: () => { stoppedCalls++; },
  });

  // 1. Mid-startup pagehide cancels pending getUserMedia and stops leaked stream.
  const pending = controller.start();
  controller.handlePageHide();
  resolveGetUserMedia(fakeStream);
  await pending;
  assert.equal(trackStopped, 1);
  assert.equal(controller.isActive(), false);
  assert.equal(controller.hasStream(), false);

  // 2. Normal startup attaches ended listener; external track end stops camera cleanly.
  trackStopped = 0;
  trackEndedHandler = null;
  const controller2 = createCameraController({
    video,
    mediaDevices: { getUserMedia: async () => fakeStream },
    loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      HandLandmarker: { createFromOptions: async () => ({ close: () => { landmarkerClosed++; } }) },
    }),
    onStopped: () => { stoppedCalls++; },
  });

  await controller2.start();
  assert.equal(controller2.isActive(), true);
  assert.equal(typeof trackEndedHandler, 'function');
  trackEndedHandler();
  assert.equal(controller2.isActive(), false);
  assert.equal(trackStopped, 1);
  assert.equal(landmarkerClosed, 1);
  assert.ok(stoppedCalls >= 1);
});

test('drawCanvasScene renders slashEffects and shards in 2D fallback mode', () => {
  const ops = [];
  const gradientStub = { addColorStop() {} };
  const ctx = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() { ops.push('beginPath'); },
    moveTo(x, y) { ops.push(['moveTo', x, y]); },
    lineTo(x, y) { ops.push(['lineTo', x, y]); },
    closePath() {},
    stroke() { ops.push('stroke'); },
    fill() { ops.push('fill'); },
    arc() {},
    ellipse() {},
    roundRect() {},
    translate() {},
    rotate() {},
    scale() {},
    createLinearGradient: () => gradientStub,
    createRadialGradient: () => gradientStub,
  };

  drawCanvasScene({
    canvas2d: ctx,
    stage: { clientWidth: 800, clientHeight: 450 },
    world: { aspect: 16 / 9 },
    elapsed: 1,
    reducedMotion: true,
    particleSeeds: [],
    particlePositions: new Float32Array(),
    entities: [],
    selectedEntity: null,
    grabbed: false,
    trailsEnabled: true,
    swordEnabled: false,
    swordGroup: null,
    latestCandidates: [],
    shards: [
      {
        mesh: { position: { x: 0, y: 0 }, rotation: { x: 0, z: 0 }, material: { color: { getHexString: () => '48a5ff' } } },
        age: 0.1,
        life: 0.78,
      },
    ],
    slashEffects: [
      {
        age: 0.05,
        line: {
          geometry: {
            attributes: {
              position: { count: 2, getX: (i) => (i ? 0.4 : -0.4), getY: (i) => (i ? 0.4 : -0.4) },
            },
          },
        },
      },
    ],
  });

  // Grid draws lines too, plus shard fill+stroke and slash line stroke.
  assert.ok(ops.includes('fill'));
  assert.ok(ops.some((op) => Array.isArray(op) && op[0] === 'lineTo' && op[1] > 400));
});

test('index.html CSP SHA-256 hash matches importmap body', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, 'importmap script tag should exist');
  const expected = 'sha256-' + crypto.createHash('sha256').update(match[1]).digest('base64');
  assert.ok(html.includes(expected), `CSP must include ${expected}`);
  assert.ok(!html.includes('innerHTML'), 'index.html should not contain innerHTML');
});
