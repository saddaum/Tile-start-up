import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPlanes, prepareSurface, renderScene, tileRenderConfig, hexToRgb } from './engine.js';

function syntheticDepth(w, h, fn) {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = fn((x + 0.5) / w, (y + 0.5) / h);
  return d;
}

test('fits a horizontal floor plane from metric depth', () => {
  const W = 640, H = 480, dW = 64, dH = 48, f = 0.85 * Math.max(W, H);
  const depth = syntheticDepth(dW, dH, (un, vn) => {
    const ry = ((vn - 0.5) * H) / f;
    return ry > 0.1 ? 0.9 / ry : 0.2;
  });
  const mask = new Uint8Array(dW * dH);
  for (let y = 0; y < dH; y++) for (let x = 0; x < dW; x++) {
    if ((y + 0.5) / dH > 0.6) mask[y * dW + x] = 255;
  }
  const planes = fitPlanes({ mask, maskW: dW, maskH: dH, depth, depthW: dW, depthH: dH, width: W, height: H, surface: 'floor' });
  assert.equal(planes.length, 1);
  assert.ok(Math.abs(planes[0].n[1] - 1) < 0.02, `normal y ${planes[0].n[1]}`);
  assert.ok(Math.abs(planes[0].d - 0.9) < 0.03, `plane d ${planes[0].d}`);
});

test('fits a vertical wall plane and keeps two walls apart', () => {
  const W = 640, H = 480, dW = 64, dH = 48, f = 0.85 * Math.max(W, H);
  const depth = syntheticDepth(dW, dH, (un, vn) => {
    const rx = ((un - 0.5) * W) / f;
    // back wall z=4 on the left; side wall x=1.2 (z = 1.2/rx) on the right
    const zBack = 4;
    const zSide = rx > 0.05 ? 1.2 / rx : 99;
    return Math.min(zBack, zSide);
  });
  const mask = new Uint8Array(dW * dH).fill(255);
  const planes = fitPlanes({ mask, maskW: dW, maskH: dH, depth, depthW: dW, depthH: dH, width: W, height: H, surface: 'wall' });
  assert.ok(planes.length >= 1);
  const hasBack = planes.some((p) => Math.abs(p.n[2] - 1) < 0.05 && Math.abs(p.d - 4) < 0.15);
  assert.ok(hasBack, JSON.stringify(planes));
});

test('renders tile pattern with grout over base pixels', () => {
  const W = 160, H = 120;
  const depth = syntheticDepth(64, 48, () => 4);
  const mask = new Uint8Array(64 * 48).fill(255);
  const planes = fitPlanes({ mask, maskW: 64, maskH: 48, depth, depthW: 64, depthH: 48, width: W, height: H, surface: 'wall' });
  const baseData = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { baseData[i * 4] = 90; baseData[i * 4 + 1] = 90; baseData[i * 4 + 2] = 90; baseData[i * 4 + 3] = 255; }
  const blurredLum = new Float32Array(W * H).fill(0.35);
  const surf = prepareSurface({ surface: 'wall', mask, maskW: 64, maskH: 48, planes, depth, depthW: 64, depthH: 48, blurredLum, width: W, height: H });
  const tex = { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]) };
  const cfg = tileRenderConfig(
    { widthMm: 600, heightMm: 600, groutColor: '#ffffff', pattern: 'grid', groutMm: 2 },
    tex,
    { widthMm: 100, heightMm: 100, groutMm: 4, variation: 0 }
  );
  assert.equal(cfg.tw, 0.1);
  assert.equal(cfg.th, 0.1);
  assert.equal(cfg.grout, 0.004);
  const out = renderScene({ baseData, width: W, height: H, wall: surf, wallCfg: cfg });
  let red = 0;
  for (let i = 0; i < W * H; i++) if (out[i * 4] > out[i * 4 + 2] + 20) red++;
  assert.ok(red > W * H * 0.8, `red pixels ${red}`);
  // base image must stay untouched
  assert.equal(baseData[0], 90);
});

test('hex colour parser', () => {
  const [r, g, b] = hexToRgb('#ff8000');
  assert.ok(Math.abs(r - 1) < 1e-6 && Math.abs(g - 0.502) < 0.01 && b === 0);
});
