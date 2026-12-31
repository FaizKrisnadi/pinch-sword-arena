import { expect, test } from '@playwright/test';

function makeHand({ tipX, tipY, pinchDistance = 0.01, wristX = tipX, wristY = tipY + 0.25 }) {
  const points = Array.from({ length: 21 }, () => ({ x: wristX, y: wristY, z: 0 }));
  points[0] = { x: wristX, y: wristY, z: 0 };
  points[5] = { x: wristX, y: wristY - 0.14, z: 0 };
  points[9] = { x: wristX, y: wristY - 0.15, z: 0 };
  points[4] = { x: tipX - pinchDistance, y: tipY, z: 0 };
  points[8] = { x: tipX, y: tipY, z: 0 };
  return points;
}

async function worldToClient(page, wx, wy) {
  return page.evaluate(({ x, y }) => {
    const rect = document.getElementById('stage').getBoundingClientRect();
    const aspect = rect.width / rect.height;
    return {
      x: rect.left + ((x / aspect + 1) / 2) * rect.width,
      y: rect.top + ((1 - y) / 2) * rect.height,
    };
  }, { x: wx, y: wy });
}

test.describe('Pinch / Cube Sword Arena', () => {
  test('loads cleanly under CSP without errors and exposes __arenaTest', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const state = await page.evaluate(() => window.__arenaTest.state());
    expect(state.targets).toHaveLength(4);
    expect(state.cuts).toBe(0);
    expect(state.selectedId).toBe('cube');
    expect(state.selectionRingVisible).toBe(true);

    // Telemetry HUD must not spam screen readers with aria-live="polite".
    await expect(page.locator('.hud')).not.toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('#statusMessage')).toHaveAttribute('role', 'status');
    await expect(page.locator('#statusMessage')).toHaveAttribute('aria-live', 'polite');
    expect(errors).toEqual([]);
  });

  test('pointer grab and throw moves target with residual velocity', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const initial = await page.evaluate(() => window.__arenaTest.state());
    const prism = initial.targets.find((t) => t.id === 'prism');
    const start = await worldToClient(page, prism.x, prism.y);
    const end = await worldToClient(page, prism.x - 0.35, prism.y + 0.25);

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.waitForTimeout(40);
    const mid = await page.evaluate(() => window.__arenaTest.state());
    expect(mid.grabbed).toBe(true);

    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(60);

    const after = await page.evaluate(() => window.__arenaTest.state());
    expect(after.grabbed).toBe(false);
    const movedPrism = after.targets.find((t) => t.id === 'prism');
    expect(Math.hypot(movedPrism.x - prism.x, movedPrism.y - prism.y)).toBeGreaterThan(0.1);
  });

  test('sword swing slices target and keeps selection state synced even when all sliced', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const before = await page.evaluate(() => window.__arenaTest.state());
    const hiltClient = await worldToClient(page, before.sword.hilt.x, before.sword.hilt.y);
    const cube = before.targets.find((t) => t.id === 'cube');
    const sweepEnd = await worldToClient(page, cube.x - 0.5, cube.y + 0.45);

    await page.mouse.move(hiltClient.x, hiltClient.y);
    await page.mouse.down();
    await page.mouse.move(sweepEnd.x, sweepEnd.y, { steps: 10 });
    await page.waitForTimeout(80);
    await page.mouse.up();

    const afterSlice = await page.evaluate(() => window.__arenaTest.state());
    expect(afterSlice.cuts).toBeGreaterThanOrEqual(1);
    const pressedObj = await page.locator('.object-btn[aria-pressed="true"]').getAttribute('data-object');
    expect(pressedObj).toBe(afterSlice.selectedId);

    // Clicking a sliced object button or pressing keys 1-4 must not throw or desync.
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const slicedTarget = afterSlice.targets.find((t) => t.sliced);
    if (slicedTarget) {
      await page.locator(`.object-btn[data-object="${slicedTarget.id}"]`).click();
      await page.keyboard.press('1');
    }
    expect(errors).toEqual([]);
  });

  test('two-hand pinch zooms Yoru and updates slider output', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    await page.evaluate(() => {
      const make = (tx, ty) => {
        const pts = Array.from({ length: 21 }, () => ({ x: tx, y: ty + 0.25, z: 0 }));
        pts[0] = { x: tx, y: ty + 0.25, z: 0 };
        pts[5] = { x: tx, y: ty + 0.11, z: 0 };
        pts[9] = { x: tx, y: ty + 0.10, z: 0 };
        pts[4] = { x: tx - 0.008, y: ty, z: 0 };
        pts[8] = { x: tx, y: ty, z: 0 };
        return pts;
      };
      window.__arenaTest.sendHands([make(0.35, 0.2), make(0.65, 0.2)], ['Left', 'Right']);
      window.__arenaTest.sendHands([make(0.20, 0.2), make(0.80, 0.2)], ['Left', 'Right']);
    });

    const state = await page.evaluate(() => window.__arenaTest.state());
    expect(state.state).toBe('SWORD ZOOM');
    expect(state.zoom).toBeGreaterThan(1.2);
    await expect(page.locator('#swordScaleValue')).not.toHaveText('1.00×');
  });

  test('zoom slider is named by its visible label', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await expect(page.locator('#swordScale')).toHaveAccessibleName('Yoru zoom · two-hand pinch or scroll over arena');
    await expect(page.getByLabel('Yoru zoom')).toHaveCount(1);
  });

  test('camera permission denial recovers cleanly with error status', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const err = new Error('Permission denied');
            err.name = 'NotAllowedError';
            throw err;
          },
        },
      });
    });

    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    await page.locator('#cameraButton').click();
    await expect(page.locator('#statusMessage')).toHaveAttribute('data-kind', 'error');
    await expect(page.locator('#statusMessage')).toContainText('Camera permission was denied');
    await expect(page.locator('#cameraButton')).toBeEnabled();
    await expect(page.locator('#buttonText')).toHaveText('Start camera');
    await expect(page.locator('#liveText')).toHaveText('Camera offline');
  });

  test('2D canvas fallback renders slice effects and respects reduced motion', async ({ page }) => {
    await page.addInitScript(() => {
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2') return null;
        return originalGetContext.call(this, type, ...args);
      };
    });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const first = await page.evaluate(() => window.__arenaTest.state());
    expect(first.rendererMode).toBe('canvas2d');

    await page.waitForTimeout(160);
    const second = await page.evaluate(() => window.__arenaTest.state());
    // Reduced motion suppresses idle target rotation.
    expect(second.targets[0].rotationX).toBe(first.targets[0].rotationX);
    expect(second.targets[0].rotationY).toBe(first.targets[0].rotationY);

    // Trigger a slice in 2D mode and verify shards + slashEffects are active without errors.
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const hiltClient = await worldToClient(page, second.sword.hilt.x, second.sword.hilt.y);
    const cube = second.targets.find((t) => t.id === 'cube');
    const sweepEnd = await worldToClient(page, cube.x - 0.5, cube.y + 0.45);
    await page.mouse.move(hiltClient.x, hiltClient.y);
    await page.mouse.down();
    const cutPromise = page.waitForFunction(() => {
      const s = window.__arenaTest.state();
      return s.cuts >= 1 && s.renderedShards2d > 0 && s.renderedSlashes2d > 0;
    });
    await page.mouse.move(sweepEnd.x, sweepEnd.y, { steps: 6 });
    await cutPromise;
    const after = await page.evaluate(() => window.__arenaTest.state());
    await page.mouse.up();

    expect(after.cuts).toBeGreaterThanOrEqual(1);
    expect(after.renderedShards2d).toBeGreaterThan(0);
    expect(after.renderedSlashes2d).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('slicing all four targets hides selection ring and clears selected object cleanly', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    const initial = await page.evaluate(() => window.__arenaTest.state());
    const hilt = await worldToClient(page, initial.sword.hilt.x, initial.sword.hilt.y);
    await page.mouse.move(hilt.x, hilt.y);
    await page.mouse.down();

    // Sweep across each target to slice all 4 within their 2.1s respawn window.
    for (const target of initial.targets) {
      const point = await worldToClient(page, target.x - 0.65, target.y);
      await page.mouse.move(point.x, point.y, { steps: 3 });
    }
    await page.mouse.up();

    const state = await page.evaluate(() => window.__arenaTest.state());
    expect(state.targets.every((t) => t.sliced)).toBe(true);
    expect(state.selectedId).toBeNull();
    expect(state.selectionRingVisible).toBe(false);
    await expect(page.locator('.object-btn[aria-pressed="true"]')).toHaveCount(0);
    await page.keyboard.press('1');
    expect(errors).toEqual([]);
  });

  test('keyboard shortcuts ignore modifier combos and form fields', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));
    const selectedId = () => page.evaluate(() => window.__arenaTest.state().selectedId);

    await page.keyboard.press('2');
    expect(await selectedId()).toBe('orb');

    // Ctrl+1 is a browser shortcut, so the arena must leave the selection alone.
    await page.keyboard.press('Control+1');
    expect(await selectedId()).toBe('orb');

    // Keys typed while the zoom slider has focus belong to the slider.
    await page.locator('#swordScale').focus();
    await page.keyboard.press('3');
    expect(await selectedId()).toBe('orb');

    await page.evaluate(() => document.getElementById('swordScale').blur());
    await page.keyboard.press('4');
    expect(await selectedId()).toBe('prism');
    await page.keyboard.press('r');
    expect(await selectedId()).toBe('cube');
  });

  test('reset clears shards, slash lines, and the cut counter', async ({ page }) => {
    await page.goto('/?arenaTest=1');
    await page.waitForFunction(() => Boolean(window.__arenaTest));

    const initial = await page.evaluate(() => window.__arenaTest.state());
    const hilt = await worldToClient(page, initial.sword.hilt.x, initial.sword.hilt.y);
    const cube = initial.targets.find((t) => t.id === 'cube');
    const sweepEnd = await worldToClient(page, cube.x - 0.5, cube.y + 0.45);
    // Watch for the slice and press reset on that same frame, while the shards and slash line are still alive.
    await page.evaluate(() => {
      const arena = window.__arenaTest;
      window.__resetOutcome = new Promise((resolve) => {
        const poll = () => {
          const state = arena.state();
          if (state.cuts >= 1 && state.shardsCount + state.slashEffectsCount > 0) {
            document.getElementById('resetButton').click();
            resolve({ sliced: state, after: arena.state() });
          } else {
            requestAnimationFrame(poll);
          }
        };
        poll();
      });
    });
    await page.mouse.move(hilt.x, hilt.y);
    await page.mouse.down();
    await page.mouse.move(sweepEnd.x, sweepEnd.y, { steps: 10 });
    const outcome = await page.evaluate(() => window.__resetOutcome);
    await page.mouse.up();

    expect(outcome.sliced.cuts).toBeGreaterThanOrEqual(1);
    expect(outcome.sliced.shardsCount + outcome.sliced.slashEffectsCount).toBeGreaterThan(0);

    const { after } = outcome;
    expect(after.cuts).toBe(0);
    expect(after.shardsCount).toBe(0);
    expect(after.slashEffectsCount).toBe(0);
    expect(after.targets.every((target) => !target.sliced)).toBe(true);
    expect(after.selectedId).toBe('cube');
  });
});
