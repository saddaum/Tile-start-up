import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitPlanes, buildAutoSurfaces, setSurfaceQuad, resetSurface, refreshSurfaceLighting,
  renderSurfaces, tileRenderConfig, buildTexturePyramid, hexToRgb,
  guidedFilter, labelComponents, cleanupMask, refineSurfaceMask,
  homographyForPlane, homographyFromPoints, applyHomography, planeBasis,
  computeGuide, computeLighting, seedsFromSegmentOutputs
} from './engine.js';

function syntheticDepth(w, h, fn) {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = fn((x + 0.5) / w, (y + 0.5) / h);
  return d;
}

function flatImage(W, H, rgb = [120, 120, 120]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = rgb[0]; data[i * 4 + 1] = rgb[1]; data[i * 4 + 2] = rgb[2]; data[i * 4 + 3] = 255;
  }
  return data;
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

test('seedsFromSegmentOutputs only uses wall and floor classes', () => {
  const out = seedsFromSegmentOutputs([
    { label: 'wall', mask: { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 255, 0]) } },
    { label: 'floor', mask: { width: 2, height: 2, data: new Uint8ClampedArray([0, 255, 0, 255]) } },
    { label: 'painting', mask: { width: 2, height: 2, data: new Uint8ClampedArray([255, 255, 255, 255]) } },
    { label: 'curtain', mask: { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 255, 0]) } }
  ]);
  assert.deepEqual(Array.from(out.wallSeed), [255, 0, 255, 0]);
  assert.deepEqual(Array.from(out.floorSeed), [0, 255, 0, 255]);
  assert.deepEqual(Array.from(out.excludeSeed), [255, 255, 255, 255]);
  assert.equal(out.seedW, 2);
  assert.equal(out.seedH, 2);
});

test('occluder seeds cut sharp holes and alpha is binary', () => {
  const W = 240, H = 180, sw = 60, sh = 45;
  const wallSeed = new Uint8Array(sw * sh).fill(255);
  const excludeSeed = new Uint8Array(sw * sh);
  for (let y = 20; y < 25; y++) for (let x = 26; x < 34; x++) excludeSeed[y * sw + x] = 255;
  const depth = new Float32Array(24 * 18).fill(3);
  const baseData = flatImage(W, H, [180, 170, 160]);
  const built = buildAutoSurfaces({
    baseData, width: W, height: H, wallSeed, excludeSeed, seedW: sw, seedH: sh,
    depth, depthW: 24, depthH: 18
  });
  assert.equal(built.walls.length, 1);
  const alpha = built.walls[0].alpha;
  let soft = 0;
  for (let i = 0; i < alpha.length; i++) if (alpha[i] !== 0 && alpha[i] !== 1) soft++;
  assert.equal(soft, 0, 'alpha must be crisp 0/1');
  assert.equal(alpha[22 * (W / sw) * W + 30 * (W / sw)], 0, 'occluder cutout stays empty');
  assert.equal(alpha[10 * W + 30], 1, 'bare wall fully covered');
});

test('guided filter preserves a luminance edge', () => {
  const W = 64, H = 16;
  const guide = new Float32Array(W * H);
  const src = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const right = x >= 32;
    guide[y * W + x] = right ? 0.9 : 0.1;
    src[y * W + x] = (right ? 0.8 : 0.2);
  }
  const out = guidedFilter(guide, src, W, H, 5, 0.001);
  // Well inside each side values stay distinct; edge transition narrow.
  assert.ok(out[8 * W + 10] < 0.25, `left ${out[8 * W + 10]}`);
  assert.ok(out[8 * W + 54] > 0.75, `right ${out[8 * W + 54]}`);
  let transition = 0;
  for (let x = 0; x < W; x++) {
    const v = out[8 * W + x];
    if (v > 0.3 && v < 0.7) transition++;
  }
  assert.ok(transition <= 3, `edge width ${transition}`);
});

test('connected components and cleanup remove fragments, keep holes logic', () => {
  const W = 40, H = 30, N = W * H;
  const bin = new Uint8Array(N);
  // large block 20x18
  for (let y = 4; y < 22; y++) for (let x = 4; x < 24; x++) bin[y * W + x] = 1;
  // single-pixel hole inside block
  bin[10 * W + 10] = 0;
  // small 2x2 island
  for (let y = 26; y < 28; y++) for (let x = 34; x < 36; x++) bin[y * W + x] = 1;
  const { comps } = labelComponents(bin, W, H, 1);
  assert.equal(comps.length - 1, 2);
  const clean = cleanupMask(bin, W, H, { minArea: 0.01, holeArea: 0.005 });
  assert.equal(clean[10 * W + 10], 1, 'small hole filled');
  assert.equal(clean[26 * W + 34], 0, 'small island removed');
  assert.equal(clean[5 * W + 5], 1, 'main component kept');
});

test('refineSurfaceMask snaps coarse seed to guide edges', () => {
  const W = 120, H = 80;
  const guide = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    guide[y * W + x] = x >= 70 ? 0.9 : 0.1; // real object edge at x=70
  }
  const sw = 30, sh = 20;
  const seed = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    // coarse seed says wall starts around x = 17/30 * 120 = 68 (off by 2px)
    if (x >= 17) seed[y * sw + x] = 255;
  }
  const bin = refineSurfaceMask({ guide, seed, seedW: sw, seedH: sh, width: W, height: H, radius: 4, eps: 0.0006 });
  // guided filter should pull the boundary to x=70.
  let left = 0, right = 0;
  for (let y = 20; y < 60; y++) {
    if (bin[y * W + 64]) left++;
    if (bin[y * W + 76]) right++;
    assert.equal(bin[y * W + 82], 1, 'right side kept');
  }
  assert.equal(left, 0, 'boundary before guide edge excluded');
  assert.equal(right, 40, 'boundary after guide edge included');
});

test('plane homography round-trips to metric plane coordinates', () => {
  const W = 800, H = 600;
  const floorPlane = { n: [0, 1, 0], d: 1.2 };
  const fb = planeBasis('floor', floorPlane);
  const FH = homographyForPlane(floorPlane, fb, W, H);
  const f = 0.85 * Math.max(W, H);
  const x = 520, y = 470;
  const [s, t] = applyHomography(FH, x, y);
  const rx = (x - W / 2) / f, ry = (y - H / 2) / f;
  const z = floorPlane.d / (floorPlane.n[0] * rx + floorPlane.n[1] * ry + floorPlane.n[2]);
  const P = [rx * z, ry * z, z];
  assert.ok(Math.abs(s - (P[0] * fb.es[0] + P[1] * fb.es[1] + P[2] * fb.es[2])) < 1e-6);
  assert.ok(Math.abs(t - (P[0] * fb.et[0] + P[1] * fb.et[1] + P[2] * fb.et[2])) < 1e-6);

  const wallPlane = { n: [-0.2, 0.02, 0.98], d: 4.1 };
  const wb = planeBasis('wall', wallPlane);
  assert.ok(Math.abs(wb.et[0] * wallPlane.n[0] + wb.et[1] * wallPlane.n[1] + wb.et[2] * wallPlane.n[2]) < 1e-6, 'wall basis tangent');
  assert.ok(wb.et[1] < -0.9, 'wall basis points up');
  const WH = homographyForPlane(wallPlane, wb, W, H);
  for (const [px, py] of [[240, 180], [600, 420], [300, 500]]) {
    const [us, ut] = applyHomography(WH, px, py);
    const r2x = (px - W / 2) / f, r2y = (py - H / 2) / f;
    const z2 = wallPlane.d / (wallPlane.n[0] * r2x + wallPlane.n[1] * r2y + wallPlane.n[2]);
    const P2 = [r2x * z2, r2y * z2, z2];
    assert.ok(Math.abs(us - (P2[0] * wb.es[0] + P2[1] * wb.es[1] + P2[2] * wb.es[2])) < 1e-6);
    assert.ok(Math.abs(ut - (P2[0] * wb.et[0] + P2[1] * wb.et[1] + P2[2] * wb.et[2])) < 1e-6);
  }
});

test('homographyFromPoints maps 4 image corners onto 4 plane points', () => {
  const src = [{ x: 100, y: 100 }, { x: 500, y: 110 }, { x: 520, y: 460 }, { x: 80, y: 450 }];
  const dst = [{ s: 0, t: 0 }, { s: 2.4, t: 0 }, { s: 2.4, t: 1.8 }, { s: 0, t: 1.8 }];
  const Hm = homographyFromPoints(src, dst);
  assert.ok(Hm);
  for (let i = 0; i < 4; i++) {
    const [s, t] = applyHomography(Hm, src[i].x, src[i].y);
    assert.ok(Math.abs(s - dst[i].s) < 1e-6);
    assert.ok(Math.abs(t - dst[i].t) < 1e-6);
  }
});

test('buildAutoSurfaces separates floor and two walls meeting at a corner', () => {
  const W = 640, H = 480, f = 0.85 * Math.max(W, H);
  const dW = 96, dH = 72;
  const fpx = f;
  const theta = 20 * Math.PI / 180, sinT = Math.sin(theta), cosT = Math.cos(theta);
  const zLeft = 4.0;
  const rxCorner = 0.36;
  const xCorner = rxCorner * zLeft;
  const dRight = cosT * zLeft - sinT * xCorner; // right wall meets left wall at corner
  const hCam = 1.2;

  const depth = syntheticDepth(dW, dH, (un, vn) => {
    const rx = ((un - 0.5) * W) / fpx;
    const ry = ((vn - 0.5) * H) / fpx;
    if (vn > 0.72) return ry > 0.05 ? hCam / ry : 8;
    if (un > 0.82) return dRight / (cosT - sinT * rx);
    return zLeft;
  });
  // Coarse 64x48 semantic seed masks.
  const sw = 64, sh = 48;
  const wallSeed = new Uint8Array(sw * sh), floorSeed = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const u = (x + 0.5) / sw, v = (y + 0.5) / sh;
    if (v > 0.76 && v < 0.96 && u > 0.12 && u < 0.88) floorSeed[y * sw + x] = 255;
    if (v > 0.08 && v < 0.62) {
      if (u > 0.22 && u < 0.78) wallSeed[y * sw + x] = 255;
      else if (u > 0.85 && u < 0.97) wallSeed[y * sw + x] = 255;
    }
  }
  const baseData = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = (y + 0.5) / H;
    const o = (y * W + x) * 4;
    let c = [150, 140, 130];
    if (v > 0.68) c = [85, 78, 70];
    else if (u > 0.8) c = [205, 190, 175];
    else if (u > 0.2) c = [165, 150, 138];
    baseData[o] = c[0]; baseData[o + 1] = c[1]; baseData[o + 2] = c[2]; baseData[o + 3] = 255;
  }
  const built = buildAutoSurfaces({
    baseData, width: W, height: H, wallSeed, floorSeed, seedW: sw, seedH: sh,
    depth, depthW: dW, depthH: dH
  });
  assert.ok(built.floor, 'floor built');
  assert.equal(built.walls.length, 2, `expected 2 walls, got ${built.walls.length}`);
  assert.ok(Math.abs(built.floor.plane.d - hCam) < 0.06, `floor d ${built.floor.plane.d}`);
  const [w0, w1] = built.walls;
  assert.ok(Math.abs(w0.plane.d - zLeft) < 0.2 || Math.abs(w1.plane.d - zLeft) < 0.2);
  // Left wall surface should lie left of the right wall surface.
  let cx0 = 0, cx1 = 0, a0 = 0, a1 = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const aL = w0.alpha[y * W + x], aR = w1.alpha[y * W + x];
    if (aL > 0.5) { cx0 += x; a0++; }
    if (aR > 0.5) { cx1 += x; a1++; }
  }
  assert.ok(a0 > 5000 && a1 > 2000, `areas ${a0}, ${a1}`);
  assert.ok(cx0 / a0 < W * 0.6, `left wall centroid ${cx0 / a0}`);
  assert.ok(cx1 / a1 > W * 0.8, `right wall centroid ${cx1 / a1}`);
  // No wall pixels rendered on the non-wall bottom strip.
  assert.ok(w0.alpha[Math.floor(H * 0.9) * W + Math.floor(W * 0.5)] < 0.2);
});

test('manual corners override homography and reset restores auto surface', () => {
  const W = 360, H = 270, dW = 48, dH = 36, f = 0.85 * Math.max(W, H);
  const depth = syntheticDepth(dW, dH, (un, vn) => {
    const ry = ((vn - 0.5) * H) / f;
    return ry > 0.08 ? 1.1 / ry : 6;
  });
  const sw = 48, sh = 36;
  const floorSeed = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if ((y + 0.5) / sh > 0.62) floorSeed[y * sw + x] = 255;
  const baseData = flatImage(W, H);
  const built = buildAutoSurfaces({
    baseData, width: W, height: H, floorSeed, wallSeed: null, seedW: sw, seedH: sh,
    depth, depthW: dW, depthH: dH
  });
  const surf = built.floor;
  assert.ok(surf);
  const autoH = surf.autoH.slice();
  const quad = surf.quad.map((q, i) => ({ x: q.x + (i === 0 || i === 3 ? -20 : 10), y: q.y + (i < 2 ? 8 : 0) }));
  assert.equal(setSurfaceQuad(surf, quad), true);
  assert.notDeepEqual(Array.from(surf.H), Array.from(autoH));
  // World coords of dragged corners must match original world coords of auto quad.
  for (let i = 0; i < 4; i++) {
    const [s, t] = applyHomography(surf.H, surf.quad[i].x, surf.quad[i].y);
    assert.ok(Math.abs(s - surf.worldQuad[i].s) < 1e-5);
    assert.ok(Math.abs(t - surf.worldQuad[i].t) < 1e-5);
  }
  resetSurface(surf, built.lighting, W, H);
  assert.deepEqual(Array.from(surf.H), Array.from(autoH));
  assert.equal(surf.quad[0].x, surf.autoQuad[0].x);
  assert.ok(surf.gainR && surf.gainR.length === W * H);
});

test('tile size and custom scale change rendered output', () => {
  const W = 300, H = 220, f = 0.85 * Math.max(W, H);
  const dW = 48, dH = 36;
  const depth = syntheticDepth(dW, dH, (un, vn) => {
    const ry = ((vn - 0.5) * H) / f;
    return ry > 0.08 ? 1.2 / ry : 6;
  });
  const sw = 48, sh = 36;
  const floorSeed = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if ((y + 0.5) / sh > 0.62) floorSeed[y * sw + x] = 255;
  const baseData = flatImage(W, H, [100, 100, 100]);
  const built = buildAutoSurfaces({
    baseData, width: W, height: H, floorSeed, wallSeed: null, seedW: sw, seedH: sh,
    depth, depthW: dW, depthH: dH
  });
  const surf = built.floor;
  assert.ok(surf);
  // Checker texture 32x32 (bright/dim quarters) for visible pattern changes.
  const texW = 32;
  const texData = new Uint8ClampedArray(texW * texW * 4);
  for (let y = 0; y < texW; y++) for (let x = 0; x < texW; x++) {
    const bright = ((x >> 4) ^ (y >> 4)) & 1;
    const o = (y * texW + x) * 4;
    texData[o] = bright ? 230 : 70; texData[o + 1] = bright ? 225 : 75; texData[o + 2] = bright ? 215 : 85; texData[o + 3] = 255;
  }
  const tex = buildTexturePyramid(texData, texW, texW);
  const tile = { widthMm: 600, heightMm: 600, groutMm: 2, groutColor: '#8a857d', pattern: 'grid' };
  const renderWith = (opts) => {
    const cfg = tileRenderConfig(tile, tex, opts);
    return renderSurfaces({ baseData, width: W, height: H, layers: [{ surface: surf, cfg }] });
  };
  const out600 = renderWith({ widthMm: 600, heightMm: 600, variation: 0.2 });
  const out1200 = renderWith({ widthMm: 1200, heightMm: 1200, variation: 0.2 });
  const outScaled = renderWith({ widthMm: 600, heightMm: 600, variation: 0.2, scale: 1.3 });
  let diffSize = 0, diffScale = 0, nonFlat = 0;
  for (let i = 0; i < out600.length; i += 4) {
    if (Math.abs(out600[i] - out1200[i]) > 20) diffSize++;
    if (Math.abs(out600[i] - outScaled[i]) > 20) diffScale++;
    if (Math.abs(out600[i] - baseData[i]) > 10) nonFlat++;
  }
  assert.ok(nonFlat > 1000, `floor should be rendered (${nonFlat})`);
  assert.ok(diffSize > 200, `size should change pattern (${diffSize})`);
  assert.ok(diffScale > 200, `scale should change pattern (${diffScale})`);
  const cfg = tileRenderConfig(tile, tex, { widthMm: 300, heightMm: 600, scale: 1.25 });
  assert.ok(Math.abs(cfg.tw - 0.3) < 1e-9);
  assert.ok(Math.abs(cfg.th - 0.6) < 1e-9);
  assert.equal(cfg.scale, 1.25);
  assert.equal(cfg.grout, 0.002);
  assert.deepEqual(hexToRgb('#ffffff'), [1, 1, 1]);
});

test('photo lighting varies tile brightness with original room shading', () => {
  const W = 80, H = 60;
  const base = flatImage(W, H, [20, 20, 20]);
  // bright gradient left -> right
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.round(30 + (x / (W - 1)) * 200);
    const o = (y * W + x) * 4;
    base[o] = v; base[o + 1] = v; base[o + 2] = v;
  }
  const guide = computeGuide(base, W, H);
  const lighting = computeLighting(base, W, H, guide);
  const alpha = new Float32Array(W * H).fill(1);
  const surf = { kind: 'floor', alpha, gainR: null, gainG: null, gainB: null };
  refreshSurfaceLighting(surf, lighting, W, H);
  const left = surf.gainR[30 * W + 10];
  const right = surf.gainR[30 * W + 70];
  assert.ok(right > left * 1.5, `right gain ${right} should be brighter than left ${left}`);
  assert.ok(right > 0.9 && right < 1.5 && left > 0.2, `gains in range ${left}..${right}`);
});
