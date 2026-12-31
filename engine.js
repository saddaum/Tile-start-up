// Pure geometry, mask refinement, lighting and tile compositing engine.
// Runs in the browser and in Node (tests/build scripts); no DOM dependencies.

const TOL_REL = 0.012;
const MAX_PLANE_SAMPLES = 2600;
const PLANE_MIN_FRAC = 0.1;
const RANSAC_ITERS = 520;
const F_FACTOR = 0.85;

// ---------------------------------------------------------------- utilities

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleGray(arr, w, h, u, v) {
  const px = Math.min(Math.max(u * (w - 1), 0), w - 1);
  const py = Math.min(Math.max(v * (h - 1), 0), h - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = px - x0, fy = py - y0;
  return (arr[y0 * w + x0] * (1 - fx) + arr[y0 * w + x1] * fx) * (1 - fy) +
         (arr[y1 * w + x0] * (1 - fx) + arr[y1 * w + x1] * fx) * fy;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function hexToRgb(hex) {
  const h = String(hex || '#8a857d').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Build wall/floor seed masks and an explicit occluder mask from Transformers.js
// semantic-segmentation output. Every non-wall/floor ADE20K class (curtain, AC,
// door, ceiling, furniture, decor...) is cut out rather than merely ignored.
export function seedsFromSegmentOutputs(outputs) {
  const first = outputs && outputs[0];
  if (!first || !first.mask) return null;
  const W = first.mask.width, H = first.mask.height;
  const wall = new Uint8Array(W * H), floor = new Uint8Array(W * H), exclude = new Uint8Array(W * H);
  for (const o of outputs || []) {
    const label = String(o.label ?? '').trim().toLowerCase();
    const target = label === 'wall' ? wall : label === 'floor' ? floor : exclude;
    const d = o.mask.data;
    for (let i = 0; i < d.length; i++) if (d[i] > 127) target[i] = 255;
  }
  return { wallSeed: wall, floorSeed: floor, excludeSeed: exclude, seedW: W, seedH: H };
}

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const LINEAR_LUT_SIZE = 4096;
const LINEAR_TO_SRGB = new Float32Array(LINEAR_LUT_SIZE + 1);
for (let i = 0; i <= LINEAR_LUT_SIZE; i++) {
  const x = i / LINEAR_LUT_SIZE;
  LINEAR_TO_SRGB[i] = (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255;
}

function linearToSrgbByte(v) {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  const f = v * LINEAR_LUT_SIZE;
  const i = f | 0;
  return LINEAR_TO_SRGB[i] + (LINEAR_TO_SRGB[i + 1] - LINEAR_TO_SRGB[i]) * (f - i);
}

function srgbFloatToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// --------------------------------------------------------------- box blur

export function boxBlur(src, W, H, radius) {
  if (radius <= 0) return Float32Array.from(src);
  const r = Math.round(radius);
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const win = r * 2 + 1;
  for (let y = 0; y < H; y++) {
    let sum = 0;
    const row = y * W;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(Math.max(x, 0), W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = sum / win;
      const add = Math.min(x + r + 1, W - 1);
      const sub = Math.max(x - r, 0);
      sum += src[row + add] - src[row + sub];
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(Math.max(y, 0), H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = sum / win;
      const add = Math.min(y + r + 1, H - 1);
      const sub = Math.max(y - r, 0);
      sum += tmp[add * W + x] - tmp[sub * W + x];
    }
  }
  return out;
}

// ----------------------------------------------------------- guided filter

export function computeGuide(baseData, W, H) {
  const guide = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    guide[i] = (0.2126 * baseData[o] + 0.7152 * baseData[o + 1] + 0.0722 * baseData[o + 2]) / 255;
  }
  return guide;
}

// Edge-preserving smoothing guided by `guide` (single channel, 0..1).
export function guidedFilter(guide, src, W, H, r, eps) {
  return guidedFilterMulti(guide, [src], W, H, r, eps)[0];
}

export function guidedFilterMulti(guide, srcs, W, H, r, eps) {
  const N = W * H;
  const meanI = boxBlur(guide, W, H, r);
  const prodI = new Float32Array(N);
  for (let i = 0; i < N; i++) prodI[i] = guide[i] * guide[i];
  const corrI = boxBlur(prodI, W, H, r);
  const varI = new Float32Array(N);
  for (let i = 0; i < N; i++) varI[i] = corrI[i] - meanI[i] * meanI[i];

  const outs = [];
  for (const src of srcs) {
    const meanP = boxBlur(src, W, H, r);
    const prodIP = new Float32Array(N);
    for (let i = 0; i < N; i++) prodIP[i] = guide[i] * src[i];
    const corrIP = boxBlur(prodIP, W, H, r);
    const a = new Float32Array(N);
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const ai = (corrIP[i] - meanI[i] * meanP[i]) / (varI[i] + eps);
      a[i] = ai;
      b[i] = meanP[i] - ai * meanI[i];
    }
    const meanA = boxBlur(a, W, H, r);
    const meanB = boxBlur(b, W, H, r);
    const q = new Float32Array(N);
    for (let i = 0; i < N; i++) q[i] = meanA[i] * guide[i] + meanB[i];
    outs.push(q);
  }
  return outs;
}

// --------------------------------------------------------- mask refinement

function upsampleMask(seed, sw, sh, W, H) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      out[y * W + x] = sampleGray(seed, sw, sh, (x + 0.5) / W, v) > 127 ? 1 : 0;
    }
  }
  return out;
}

export function labelComponents(bin, W, H, target = 1) {
  const N = W * H;
  const labels = new Int32Array(N);
  const comps = [null];
  const stack = new Int32Array(N);
  let next = 1;
  for (let i = 0; i < N; i++) {
    if (labels[i] || bin[i] !== target) continue;
    const id = next++;
    let sp = 0, size = 0, touchesBorder = false;
    stack[sp++] = i;
    labels[i] = id;
    while (sp > 0) {
      const p = stack[--sp];
      size++;
      const x = p % W, y = (p / W) | 0;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touchesBorder = true;
      if (x > 0) { const q = p - 1; if (!labels[q] && bin[q] === target) { labels[q] = id; stack[sp++] = q; } }
      if (x < W - 1) { const q = p + 1; if (!labels[q] && bin[q] === target) { labels[q] = id; stack[sp++] = q; } }
      if (y > 0) { const q = p - W; if (!labels[q] && bin[q] === target) { labels[q] = id; stack[sp++] = q; } }
      if (y < H - 1) { const q = p + W; if (!labels[q] && bin[q] === target) { labels[q] = id; stack[sp++] = q; } }
    }
    comps.push({ id, size, touchesBorder });
  }
  return { labels, comps };
}

// Remove small fragments and fill tiny interior holes in a binary mask.
// Pass holeArea: 0 to keep interior cutouts (AC, curtains, covers) intact.
export function cleanupMask(bin, W, H, opts = {}) {
  const N = W * H;
  const minArea = Math.max(48, Math.round((opts.minArea ?? 0.0012) * N));
  const holeArea = opts.holeArea === 0 ? 0 : Math.max(24, Math.round((opts.holeArea ?? 0.0005) * N));
  const out = new Uint8Array(bin);
  const fg = labelComponents(bin, W, H, 1);
  const keep = new Uint8Array(fg.comps.length);
  for (let i = 1; i < fg.comps.length; i++) if (fg.comps[i].size >= minArea) keep[i] = 1;
  for (let i = 0; i < N; i++) if (bin[i] === 1 && !keep[fg.labels[i]]) out[i] = 0;

  // Fill tiny holes strictly inside the surface.
  const inv = new Uint8Array(N);
  for (let i = 0; i < N; i++) inv[i] = out[i] === 0 ? 1 : 0;
  const bg = labelComponents(inv, W, H, 1);
  const fill = new Uint8Array(bg.comps.length);
  for (let i = 1; i < bg.comps.length; i++) {
    if (!bg.comps[i].touchesBorder && bg.comps[i].size <= holeArea) fill[i] = 1;
  }
  for (let i = 0; i < N; i++) if (out[i] === 0 && fill[bg.labels[i]]) out[i] = 1;
  return out;
}

// Coarse 512px semantic seed -> edge-snapped binary mask at photo resolution.
// excludeSeed marks occluder classes; they are never filled back in.
export function refineSurfaceMask({ guide, seed, seedW, seedH, width: W, height: H, radius, eps = 0.0006, minArea, holeArea = 0, excludeSeed = null }) {
  const r = radius ?? Math.max(3, Math.round(Math.max(W, H) / 160));
  const seedUp = upsampleMask(seed, seedW, seedH, W, H);
  const exclUp = excludeSeed ? upsampleMask(excludeSeed, seedW, seedH, W, H) : null;
  if (exclUp) for (let i = 0; i < seedUp.length; i++) if (exclUp[i]) seedUp[i] = 0;
  const soft = guidedFilter(guide, seedUp, W, H, r, eps);
  const bin = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) bin[i] = soft[i] >= 0.5 && !(exclUp && exclUp[i]) ? 1 : 0;
  return cleanupMask(bin, W, H, { minArea, holeArea });
}

// ------------------------------------------------------------------ geometry

function smallestEigenvector(m) {
  const a = m.slice();
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 12; sweep++) {
    const off = Math.abs(a[1]) + Math.abs(a[2]) + Math.abs(a[5]);
    if (off < 1e-12) break;
    const pairs = [[0, 1, 1], [0, 2, 2], [1, 2, 5]];
    for (const [p, q, idx] of pairs) {
      const apq = a[idx];
      if (Math.abs(apq) < 1e-14) continue;
      const app = a[p * 3 + p], aqq = a[q * 3 + q];
      const theta = 0.5 * Math.atan2(2 * apq, aqq - app);
      const c = Math.cos(theta), s = Math.sin(theta);
      for (let k = 0; k < 3; k++) {
        const akp = a[k * 3 + p], akq = a[k * 3 + q];
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p * 3 + k], aqk = a[q * 3 + k];
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p], vkq = v[k * 3 + q];
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 3; i++) if (a[i * 3 + i] < a[best * 3 + best]) best = i;
  return [v[best], v[3 + best], v[6 + best]];
}

export function fitPlanes({ mask, maskW, maskH, depth, depthW, depthH, width, height, surface, fFactor = F_FACTOR }) {
  const fpx = fFactor * Math.max(width, height);
  const ax = width / fpx;
  const ay = height / fpx;
  const grid = 120;
  const pts = [], rays = [];
  for (let gy = 0; gy < grid; gy++) {
    const vn = (gy + 0.5) / grid;
    for (let gx = 0; gx < grid; gx++) {
      const un = (gx + 0.5) / grid;
      const m = sampleGray(mask, maskW, maskH, un, vn);
      if (m <= 0.5) continue;
      const z = sampleGray(depth, depthW, depthH, un, vn);
      if (!(z > 0.05) || !Number.isFinite(z)) continue;
      const rx = (un - 0.5) * ax, ry = (vn - 0.5) * ay;
      pts.push(rx * z, ry * z, z);
      rays.push(rx, ry, 1);
    }
  }
  const nPts = pts.length / 3;
  if (nPts < 24) return [];
  const rng = mulberry32(7);
  const stride = Math.max(1, Math.ceil(nPts / MAX_PLANE_SAMPLES));
  const P = [], R = [];
  for (let i = 0; i < nPts; i += stride) {
    P.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
    R.push(rays[i * 3], rays[i * 3 + 1], rays[i * 3 + 2]);
  }
  const count = P.length / 3;
  const active = new Uint8Array(count).fill(1);
  const maxPlanes = surface === 'wall' ? 3 : 1;
  const planes = [];

  for (let k = 0; k < maxPlanes; k++) {
    const activeIdx = [];
    for (let i = 0; i < count; i++) if (active[i]) activeIdx.push(i);
    if (activeIdx.length < 24) break;
    let bestCount = 0, bestN = null, bestD = 0, bestInl = null;
    for (let it = 0; it < RANSAC_ITERS; it++) {
      const i0 = activeIdx[(rng() * activeIdx.length) | 0];
      const i1 = activeIdx[(rng() * activeIdx.length) | 0];
      const i2 = activeIdx[(rng() * activeIdx.length) | 0];
      if (i0 === i1 || i1 === i2 || i0 === i2) continue;
      const ax0 = P[i0 * 3], ay0 = P[i0 * 3 + 1], az0 = P[i0 * 3 + 2];
      const ux = P[i1 * 3] - ax0, uy = P[i1 * 3 + 1] - ay0, uz = P[i1 * 3 + 2] - az0;
      const vx = P[i2 * 3] - ax0, vy = P[i2 * 3 + 1] - ay0, vz = P[i2 * 3 + 2] - az0;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-8) continue;
      nx /= len; ny /= len; nz /= len;
      let d = nx * ax0 + ny * ay0 + nz * az0;
      if (d <= 0.05) { nx = -nx; ny = -ny; nz = -nz; d = -d; }
      let cnt = 0;
      const inl = [];
      for (const i of activeIdx) {
        const rd = R[i * 3] * nx + R[i * 3 + 1] * ny + R[i * 3 + 2] * nz;
        const z = P[i * 3 + 2];
        if (rd > 1e-4) {
          const err = Math.abs(d / rd - z) / Math.max(z, 1e-3);
          if (err < TOL_REL) { cnt++; inl.push(i); }
        }
      }
      if (cnt > bestCount) { bestCount = cnt; bestN = [nx, ny, nz]; bestD = d; bestInl = inl; }
    }
    if (!bestN || bestCount < Math.max(12, 0.04 * count)) break;
    let n = bestN, d = bestD, inl = bestInl;
    for (let r = 0; r < 3; r++) {
      let cx = 0, cy = 0, cz = 0;
      for (const i of inl) { cx += P[i * 3]; cy += P[i * 3 + 1]; cz += P[i * 3 + 2]; }
      const inv = 1 / inl.length; cx *= inv; cy *= inv; cz *= inv;
      const cov = new Float64Array(9);
      for (const i of inl) {
        const dx = P[i * 3] - cx, dy = P[i * 3 + 1] - cy, dz = P[i * 3 + 2] - cz;
        cov[0] += dx * dx; cov[1] += dx * dy; cov[2] += dx * dz;
        cov[4] += dy * dy; cov[5] += dy * dz; cov[8] += dz * dz;
      }
      cov[3] = cov[1]; cov[6] = cov[2]; cov[7] = cov[5];
      n = smallestEigenvector(cov);
      d = n[0] * cx + n[1] * cy + n[2] * cz;
      if (d <= 0.05) { n = [-n[0], -n[1], -n[2]]; d = -d; }
      inl = [];
      for (const i of activeIdx) {
        const rd = R[i * 3] * n[0] + R[i * 3 + 1] * n[1] + R[i * 3 + 2] * n[2];
        const z = P[i * 3 + 2];
        if (rd > 1e-4) {
          const err = Math.abs(d / rd - z) / Math.max(z, 1e-3);
          if (err < TOL_REL) inl.push(i);
        }
      }
    }
    let errCount = 0;
    for (const i of activeIdx) {
      const rd = R[i * 3] * n[0] + R[i * 3 + 1] * n[1] + R[i * 3 + 2] * n[2];
      const z = P[i * 3 + 2];
      if (rd > 1e-4 && Math.abs(d / rd - z) / Math.max(z, 1e-3) < TOL_REL) errCount++;
    }
    const frac = errCount / count;
    const activeShare = errCount / activeIdx.length;
    if (frac >= PLANE_MIN_FRAC && activeShare >= 0.12) planes.push({ n: n.slice(), d, frac });
    for (const i of inl) active[i] = 0;
  }

  // Merge only planes that are genuinely the same surface: a shallow wall bend
  // changes predicted depth a lot at the edges even when |d| looks similar.
  planes.sort((a, b) => b.frac - a.frac);
  const merged = [];
  // Merge near-parallel candidates on walls so depth noise does not split one
  // flat wall into two; real room corners are typically >15 degrees apart.
  const COS_MERGE = Math.cos(((surface === 'wall' ? 10 : 3.5) * Math.PI) / 180);
  for (const p of planes) {
    let matched = false;
    for (const m of merged) {
      const dot = p.n[0] * m.n[0] + p.n[1] * m.n[1] + p.n[2] * m.n[2];
      if (dot > COS_MERGE && Math.abs(p.d - m.d) < Math.max(0.06, 0.02 * Math.min(p.d, m.d))) {
        const w1 = p.frac, w2 = m.frac, ws = w1 + w2;
        let nx = p.n[0] * w1 + m.n[0] * w2, ny = p.n[1] * w1 + m.n[1] * w2, nz = p.n[2] * w1 + m.n[2] * w2;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        let d = (p.d * w1 + m.d * w2) / ws;
        if (d < 0) { nx = -nx; ny = -ny; nz = -nz; d = -d; }
        m.n = [nx, ny, nz]; m.d = d; m.frac = Math.min(1, ws);
        matched = true;
        break;
      }
    }
    if (!matched) merged.push({ n: p.n.slice(), d: p.d, frac: p.frac });
  }
  if (surface === 'wall') {
    const f = merged.filter((p) => Math.abs(p.n[1]) < 0.38);
    return (f.length ? f : merged.slice(0, 1)).slice(0, 2);
  }
  const f = merged.filter((p) => p.n[1] > 0.55);
  return f.length ? f.slice(0, 1) : merged.slice(0, 1);
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export function planeBasis(surface, plane, opts = {}) {
  const n = norm(plane.n);
  if (surface === 'floor') {
    let dir = opts.alignDir ? opts.alignDir.slice() : [0, 0, 1];
    const dn = dot(dir, n);
    let et = [dir[0] - dn * n[0], dir[1] - dn * n[1], dir[2] - dn * n[2]];
    if (Math.hypot(et[0], et[1], et[2]) < 1e-4) et = [1, 0, 0];
    et = norm(et);
    if (et[2] < 0 && !opts.alignDir) et = [-et[0], -et[1], -et[2]];
    const es = norm(cross(n, et));
    return { es, et };
  }
  // Wall: project world up (camera y is down) onto the wall plane.
  const up = [0, -1, 0];
  const un = dot(up, n);
  let et = [up[0] - un * n[0], up[1] - un * n[1], up[2] - un * n[2]];
  if (Math.hypot(et[0], et[1], et[2]) < 1e-4) et = [0, 0, -1];
  et = norm(et);
  if (et[1] > 0) et = [-et[0], -et[1], -et[2]];
  const es = norm(cross(n, et));
  return { es, et };
}

export function homographyForPlane(plane, basis, W, H, fFactor = F_FACTOR) {
  const f = fFactor * Math.max(W, H);
  const cx = W / 2, cy = H / 2;
  const n = plane.n, d = plane.d, es = basis.es, et = basis.et;
  return new Float64Array([
    d * es[0], d * es[1], d * (es[2] * f - es[0] * cx - es[1] * cy),
    d * et[0], d * et[1], d * (et[2] * f - et[0] * cx - et[1] * cy),
    n[0], n[1], n[2] * f - n[0] * cx - n[1] * cy
  ]);
}

export function applyHomography(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w, w];
}

// Homography mapping 4 image points -> 4 plane/world points (s, t).
export function homographyFromPoints(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const s = dst[i].s ?? dst[i][0];
    const t = dst[i].t ?? dst[i][1];
    A.push([x, y, 1, 0, 0, 0, -s * x, -s * y]); b.push(s);
    A.push([0, 0, 0, x, y, 1, -t * x, -t * y]); b.push(t);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-10) return null;
    if (piv !== col) { const ta = A[piv]; A[piv] = A[col]; A[col] = ta; const tb = b[piv]; b[piv] = b[col]; b[col] = tb; }
    const div = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= div;
    b[col] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col];
      if (!f) continue;
      for (let j = col; j < n; j++) A[r][j] -= f * A[col][j];
      b[r] -= f * b[col];
    }
  }
  return new Float64Array([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1]);
}

// ------------------------------------------------------------------ lighting

export function computeLighting(baseData, W, H, guide = computeGuide(baseData, W, H)) {
  const N = W * H;
  const r = Math.max(4, Math.round(Math.max(W, H) / 48));
  const ch = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    ch[0][i] = SRGB_TO_LINEAR[baseData[o]];
    ch[1][i] = SRGB_TO_LINEAR[baseData[o + 1]];
    ch[2][i] = SRGB_TO_LINEAR[baseData[o + 2]];
  }
  const [lowR, lowG, lowB] = guidedFilterMulti(guide, ch, W, H, r, 0.012);
  const lowY = new Float32Array(N);
  for (let i = 0; i < N; i++) lowY[i] = 0.2126 * lowR[i] + 0.7152 * lowG[i] + 0.0722 * lowB[i];
  return { guide, lowR, lowG, lowB, lowY };
}

// Build per-surface illumination gains (linear light) from the photo: guided
// exposure shading, local colour-tint variation and a soft contact-shadow ring.
export function refreshSurfaceLighting(surface, lighting, W, H) {
  const N = W * H;
  const { lowR, lowG, lowB, lowY } = lighting;
  const alpha = surface.alpha;
  const ys = [];
  for (let i = 0; i < N; i += 3) if (alpha[i] > 0.5) ys.push(lowY[i]);
  ys.sort((a, b) => a - b);
  const yRef = Math.max(0.015, ys.length ? ys[Math.floor(ys.length * 0.85)] : 0.25);

  let sumW = 0, sumR = 0, sumG = 0, sumB = 0;
  for (let i = 0; i < N; i += 2) {
    const a = alpha[i];
    if (a <= 0.5 || lowY[i] < yRef * 0.25) continue;
    sumW += a;
    sumR += a * (lowR[i] / Math.max(lowY[i], 1e-4));
    sumG += a * (lowG[i] / Math.max(lowY[i], 1e-4));
    sumB += a * (lowB[i] / Math.max(lowY[i], 1e-4));
  }
  const refR = sumW ? sumR / sumW : 3;
  const refG = sumW ? sumG / sumW : 3;
  const refB = sumW ? sumB / sumW : 3;

  const invRef = 1 / yRef;
  let gainR = surface.gainR, gainG = surface.gainG, gainB = surface.gainB;
  if (!gainR || gainR.length !== N) {
    gainR = surface.gainR = new Float32Array(N);
    gainG = surface.gainG = new Float32Array(N);
    gainB = surface.gainB = new Float32Array(N);
  }
  const blurA = boxBlur(alpha, W, H, 5);
  for (let i = 0; i < N; i++) {
    const ly = lowY[i];
    let shade = Math.pow(Math.max(ly, 1e-4) * invRef, 0.9);
    shade = shade < 0.28 ? 0.28 : shade > 1.45 ? 1.45 : shade;
    const invY = 1 / Math.max(ly, 1e-4);
    let tr = (lowR[i] * invY) / refR;
    let tg = (lowG[i] * invY) / refG;
    let tb = (lowB[i] * invY) / refB;
    tr = tr < 0.88 ? 0.88 : tr > 1.12 ? 1.12 : tr;
    tg = tg < 0.88 ? 0.88 : tg > 1.12 ? 1.12 : tg;
    tb = tb < 0.88 ? 0.88 : tb > 1.12 ? 1.12 : tb;
    const edge = clamp((0.97 - blurA[i]) * 2.2, 0, 1);
    const ao = 1 - 0.15 * edge;
    const g = shade * ao;
    gainR[i] = g * tr;
    gainG[i] = g * tg;
    gainB[i] = g * tb;
  }
  surface.yRef = yRef;
}

// ---------------------------------------------------------- surface building

export function refreshSurface(surface, lighting, W, H) {
  refreshSurfaceLighting(surface, lighting, W, H);
}

export function resetSurface(surface, lighting, W, H) {
  surface.alpha.set(surface.baseAlpha);
  surface.H = surface.autoH.slice();
  surface.quad = surface.autoQuad.map((q) => ({ x: q.x, y: q.y }));
  refreshSurfaceLighting(surface, lighting, W, H);
}

function makeSurface({ kind, plane, basis, autoH, alpha, width: W }) {
  const N = alpha.length;
  const baseAlpha = new Float32Array(alpha);
  let minX = W, minY = 1e9, maxX = 0, maxY = 0, area = 0;
  for (let y = 0; y < alpha.length / W; y++) {
    for (let x = 0; x < W; x++) {
      if (alpha[y * W + x] > 0.5) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        area++;
      }
    }
  }
  if (maxX <= minX) maxX = minX + 1;
  if (maxY <= minY) maxY = minY + 1;
  const autoQuad = [
    { x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }
  ];
  const worldQuad = autoQuad.map((q) => {
    const [s, t] = applyHomography(autoH, q.x, q.y);
    return { s, t };
  });
  return {
    kind, plane: { n: plane.n.slice(), d: plane.d }, basis,
    autoH, H: autoH.slice(), autoQuad, worldQuad, quad: autoQuad.map((q) => ({ x: q.x, y: q.y })),
    alpha: new Float32Array(alpha), baseAlpha,
    area, centroidX: (minX + maxX) / 2, gainR: null, gainG: null, gainB: null, yRef: 1
  };
}

function depthGateAlpha({ bin, planes, depth, depthW, depthH, width: W, height: H, fFactor, surface, guide, rMask, eps, exclude = null }) {
  // Returns [{ plane, alpha }] for one surface kind.
  const N = W * H;
  const fpx = fFactor * Math.max(W, H);
  const cx = W / 2, cy = H / 2;
  const K = planes.length;
  if (!K) return [];

  const relErr = (k, x, y, z) => {
    const pl = planes[k];
    const rx = (x + 0.5 - cx) / fpx, ry = (y + 0.5 - cy) / fpx;
    const rd = rx * pl.n[0] + ry * pl.n[1] + pl.n[2];
    if (rd <= 1e-4) return Infinity;
    return Math.abs(pl.d / rd - z) / Math.max(z, 0.1);
  };

  if (K === 1) {
    const clean = new Uint8Array(N);
    for (let y = 0; y < H; y++) {
      const vn = (y + 0.5) / H;
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (!bin[p]) continue;
        const z = sampleGray(depth, depthW, depthH, (x + 0.5) / W, vn);
        const validZ = z > 0.05 && Number.isFinite(z);
        if (validZ) {
          const e = relErr(0, x, y, z);
          if (e > 0.5) continue;
        }
        clean[p] = 1;
      }
    }
    const comps = cleanupMask(clean, W, H, { minArea: 0.001, holeArea: 0 });
    const soft = guidedFilter(guide, Float32Array.from(comps), W, H, rMask, eps);
    const alpha = new Float32Array(N);
    for (let i = 0; i < N; i++) alpha[i] = soft[i] >= 0.5 && !(exclude && exclude[i]) ? 1 : 0;
    return [{ plane: 0, alpha }];
  }

  // Walls meet along vertical corners, so each wall occupies a contiguous
  // range of image columns. Classify robustly per vertical strip, which is
  // far less sensitive to depth noise than per-pixel nearest-plane tests.
  const strips = Math.max(K * 4, Math.min(60, Math.round(W / 14)));
  const stripW = W / strips;
  const stripLabel = new Int8Array(strips).fill(-1);
  const stripBest = new Int8Array(strips).fill(-1);
  const stripMed = new Float32Array(strips * K);
  const stripConfident = new Uint8Array(strips);
  for (let s = 0; s < strips; s++) {
    const x0 = Math.floor(s * stripW), x1 = Math.max(x0 + 1, Math.floor((s + 1) * stripW));
    const cols = [];
    for (let k = 0; k < K; k++) cols.push([]);
    for (let y = 0; y < H; y += 3) {
      const vn = (y + 0.5) / H;
      for (let x = x0; x < x1; x += 2) {
        const p = y * W + x;
        if (!bin[p]) continue;
        const z = sampleGray(depth, depthW, depthH, (x + 0.5) / W, vn);
        if (!(z > 0.05) || !Number.isFinite(z)) continue;
        for (let k = 0; k < K; k++) cols[k].push(relErr(k, x, y, z));
      }
    }
    let best = -1, bestMed = Infinity, secondMed = Infinity;
    for (let k = 0; k < K; k++) {
      if (cols[k].length < 8) { stripMed[s * K + k] = 99; continue; }
      cols[k].sort((a, b) => a - b);
      const m = cols[k][cols[k].length >> 1];
      stripMed[s * K + k] = m;
      if (m < bestMed) { secondMed = bestMed; bestMed = m; best = k; }
      else if (m < secondMed) secondMed = m;
    }
    if (best >= 0) {
      stripBest[s] = best;
      // Only switch planes on strong evidence; depth noise alone makes two
      // walls look almost equally plausible in strips where they overlap.
      if (bestMed < 0.05 && bestMed < secondMed * 0.72 && secondMed - bestMed > 0.012) {
        stripLabel[s] = best;
        stripConfident[s] = 1;
      }
    }
  }
  // A real wall shows up as a contiguous run of confident strips; drop
  // isolated noisy strips and weak candidate planes.
  const minRunConf = Math.max(2, Math.round(strips * 0.04));
  let rs = 0;
  while (rs < strips) {
    let re = rs + 1;
    while (re < strips && stripConfident[re] && stripLabel[re] === stripLabel[rs]) re++;
    if (stripConfident[rs] && re - rs < minRunConf) {
      for (let q = rs; q < re; q++) { stripConfident[q] = 0; stripLabel[q] = -1; }
    }
    rs = re;
  }
  const planeSupport = new Int32Array(K);
  for (let s = 0; s < strips; s++) if (stripConfident[s]) planeSupport[stripLabel[s]]++;
  const minSupport = Math.max(minRunConf, Math.ceil(strips * 0.05));
  for (let s = 0; s < strips; s++) {
    if (stripConfident[s] && planeSupport[stripLabel[s]] < minSupport) {
      stripConfident[s] = 0;
      stripLabel[s] = -1;
    }
  }
  let anyConfident = false;
  for (let s = 0; s < strips; s++) if (stripConfident[s]) anyConfident = true;
  if (!anyConfident) {
    // All candidate planes agree with the depth noise: treat as one wall.
    let bestK = 0, bestAvg = Infinity;
    for (let k = 0; k < K; k++) {
      let sum = 0, cnt = 0;
      for (let s = 0; s < strips; s++) if (stripMed[s * K + k] < 90) { sum += stripMed[s * K + k]; cnt++; }
      const avg = cnt ? sum / cnt : 99;
      if (avg < bestAvg) { bestAvg = avg; bestK = k; }
    }
    stripLabel.fill(bestK);
  } else {
    for (let s = 0; s < strips; s++) {
      if (stripLabel[s] >= 0) continue;
      let l = -1, ld = Infinity, r = -1, rd = Infinity;
      for (let i = s - 1; i >= 0; i--) if (stripConfident[i]) { l = stripLabel[i]; ld = s - i; break; }
      for (let i = s + 1; i < strips; i++) if (stripConfident[i]) { r = stripLabel[i]; rd = i - s; break; }
      if (l >= 0 && r >= 0) stripLabel[s] = ld <= rd ? l : r;
      else stripLabel[s] = l >= 0 ? l : r;
    }
    // Drop short runs that came from a single noisy strip.
    const minRun = Math.max(2, Math.round(strips * 0.035));
    let i = 0;
    while (i < strips) {
      let j = i + 1;
      while (j < strips && stripLabel[j] === stripLabel[i]) j++;
      if (j - i < minRun && j - i < strips) {
        // Replace with whichever neighbouring run has the better fit here.
        const prev = i > 0 ? stripLabel[i - 1] : -1;
        const next = j < strips ? stripLabel[j] : -1;
        let repl = prev >= 0 ? prev : next;
        if (prev >= 0 && next >= 0 && next !== prev) {
          const mid = (i + j) >> 1;
          repl = stripMed[mid * K + next] < stripMed[mid * K + prev] ? next : prev;
        }
        if (repl >= 0) for (let q = i; q < j; q++) stripLabel[q] = repl;
      }
      i = j;
    }
    // Collapse a weak second wall back into the dominant plane: depth noise
    // often creates a plausible-looking split on a single flat wall.
    if (surface === 'wall' && K > 1) {
      const counts = new Int32Array(K);
      for (let s = 0; s < strips; s++) if (stripLabel[s] >= 0) counts[stripLabel[s]]++;
      let dominant = 0;
      for (let k = 1; k < K; k++) if (counts[k] > counts[dominant]) dominant = k;
      for (let k = 0; k < K; k++) {
        if (k !== dominant && counts[k] < Math.max(4, Math.round(strips * 0.18))) {
          for (let s = 0; s < strips; s++) if (stripLabel[s] === k) stripLabel[s] = dominant;
        }
      }
    }
  }


  const out = [];
  for (let k = 0; k < K; k++) {
    const binK = new Float32Array(N);
    let any = false;
    for (let y = 0; y < H; y++) {
      const vn = (y + 0.5) / H;
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (!bin[p]) continue;
        const s = Math.min(strips - 1, Math.floor(x / stripW));
        if (stripLabel[s] !== k) continue;
        const z = sampleGray(depth, depthW, depthH, (x + 0.5) / W, vn);
        if (z > 0.05 && Number.isFinite(z)) {
          const pl = planes[k];
          const rx = (x + 0.5 - cx) / fpx, ry = (y + 0.5 - cy) / fpx;
          const rd = rx * pl.n[0] + ry * pl.n[1] + pl.n[2];
          if (rd <= 1e-4) continue;
          const pred = pl.d / rd;
          if (z < pred * 0.8 || z > pred * 1.45) continue;
        }
        binK[p] = 1;
        any = true;
      }
    }
    if (!any) continue;
    // Split into compact components per plane, drop fragments, snap edges.
    const soft = guidedFilter(guide, binK, W, H, rMask, eps);
    const binClean = new Uint8Array(N);
    for (let i = 0; i < N; i++) binClean[i] = soft[i] >= 0.5 && !(exclude && exclude[i]) ? 1 : 0;
    const clean = cleanupMask(binClean, W, H, { minArea: 0.0012, holeArea: 0 });
    const comps = labelComponents(clean, W, H, 1);
    const keep = new Uint8Array(comps.comps.length);
    let kept = 0;
    for (let id = 1; id < comps.comps.length; id++) {
      if (comps.comps[id].size >= Math.max(60, Math.round(0.0012 * N))) { keep[id] = 1; kept++; }
    }
    if (!kept) continue;
    const binKeep = new Float32Array(N);
    for (let i = 0; i < N; i++) if (clean[i] && keep[comps.labels[i]]) binKeep[i] = 1;
    const finalSoft = guidedFilter(guide, binKeep, W, H, rMask, eps);
    const alpha = new Float32Array(N);
    let areaCount = 0;
    for (let i = 0; i < N; i++) {
      alpha[i] = finalSoft[i] >= 0.5 && !(exclude && exclude[i]) ? 1 : 0;
      if (alpha[i]) areaCount++;
    }
    if (areaCount > 0) out.push({ plane: k, alpha });
  }
  return out;
}

export function buildAutoSurfaces({
  baseData, width: W, height: H, floorSeed, wallSeed, excludeSeed, seedW, seedH,
  depth, depthW, depthH, fFactor = F_FACTOR
}) {
  const N = W * H;
  const guide = computeGuide(baseData, W, H);
  const lighting = computeLighting(baseData, W, H, guide);
  const rMask = Math.max(3, Math.round(Math.max(W, H) / 160));
  const epsMask = 0.0006;
  const MAX_WALLS = 2;
  const exclude = excludeSeed ? upsampleMask(excludeSeed, seedW, seedH, W, H) : null;

  const depthArgs = {
    depth, depthW, depthH, width: W, height: H, fFactor, exclude
  };

  // --- Walls ---
  const wallBin = wallSeed ? refineSurfaceMask({ guide, seed: wallSeed, excludeSeed, seedW, seedH, width: W, height: H, radius: rMask, eps: epsMask }) : null;
  let wallPieces = [];
  let walls = [];
  if (wallBin) {
    const planes = fitPlanes({ mask: wallBin, maskW: W, maskH: H, ...depthArgs, surface: 'wall' }).slice(0, MAX_WALLS);
    if (planes.length) {
      wallPieces = depthGateAlpha({ bin: wallBin, planes, ...depthArgs, surface: 'wall', guide, rMask, eps: epsMask });
      walls = wallPieces.map((piece) => {
        const pl = planes[piece.plane];
        const basis = planeBasis('wall', pl);
        const Hm = homographyForPlane(pl, basis, W, H, fFactor);
        return makeSurface({ kind: 'wall', plane: pl, basis, autoH: Hm, alpha: piece.alpha, width: W });
      }).filter((s) => s.area > W * H * 0.004);
      walls.sort((a, b) => a.centroidX - b.centroidX);
    }
  }

  // --- Floor ---
  let floor = null;
  const floorBin = floorSeed ? refineSurfaceMask({ guide, seed: floorSeed, excludeSeed, seedW, seedH, width: W, height: H, radius: rMask, eps: epsMask }) : null;
  if (floorBin) {
    const planes = fitPlanes({ mask: floorBin, maskW: W, maskH: H, ...depthArgs, surface: 'floor' }).slice(0, 1);
    if (planes.length) {
      const pieces = depthGateAlpha({ bin: floorBin, planes, ...depthArgs, surface: 'floor', guide, rMask, eps: epsMask });
      if (pieces.length) {
        const pl = planes[0];
        // Align plank length with the strongest wall direction when available.
        let alignDir = null;
        if (walls.length) {
          const big = walls.slice().sort((a, b) => b.area - a.area)[0];
          const horiz = big.basis.es;
          alignDir = [horiz[0], 0, horiz[2]];
          if (Math.hypot(alignDir[0], alignDir[1], alignDir[2]) < 1e-4) alignDir = null;
          else if (alignDir[2] < 0) alignDir = [-alignDir[0], -alignDir[1], -alignDir[2]];
        }
        const basis = planeBasis('floor', pl, alignDir ? { alignDir } : {});
        const Hm = homographyForPlane(pl, basis, W, H, fFactor);
        const surf = makeSurface({ kind: 'floor', plane: pl, basis, autoH: Hm, alpha: pieces[0].alpha, width: W });
        if (surf.area > W * H * 0.004) floor = surf;
      }
    }
  }

  for (const s of walls) refreshSurfaceLighting(s, lighting, W, H);
  if (floor) refreshSurfaceLighting(floor, lighting, W, H);
  return { lighting, floor, walls };
}

export function setSurfaceQuad(surface, quad) {
  const Hm = homographyFromPoints(quad, surface.worldQuad);
  if (!Hm) return false;
  surface.H = Hm;
  surface.quad = quad.map((q) => ({ x: q.x, y: q.y }));
  return true;
}

// ------------------------------------------------------ texture & rendering

// Build a mipmap pyramid from RGBA image data (512x512 -> 256 -> ... -> >= 8px).
export function buildTexturePyramid(imageData, w, h) {
  const levels = [];
  let lw = w, lh = h;
  let data = new Uint8ClampedArray(imageData);
  levels.push({ w: lw, h: lh, data });
  while (lw > 8 && lh > 8 && lw % 2 === 0 && lh % 2 === 0) {
    const nw = lw >> 1, nh = lh >> 1;
    const nd = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const i00 = ((y * 2) * lw + x * 2) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + lw * 4;
        const i11 = i01 + 4;
        const o = (y * nw + x) * 4;
        nd[o] = (data[i00] + data[i10] + data[i01] + data[i11] + 2) >> 2;
        nd[o + 1] = (data[i00 + 1] + data[i10 + 1] + data[i01 + 1] + data[i11 + 1] + 2) >> 2;
        nd[o + 2] = (data[i00 + 2] + data[i10 + 2] + data[i01 + 2] + data[i11 + 2] + 2) >> 2;
        nd[o + 3] = 255;
      }
    }
    lw = nw; lh = nh; data = nd;
    levels.push({ w: lw, h: lh, data });
  }
  return { levels, width: w, height: h };
}

export function tileRenderConfig(tile, tex, opts = {}) {
  const groutMm = opts.groutMm ?? tile.groutMm ?? 2;
  const pattern = opts.pattern ?? tile.pattern ?? 'grid';
  const variation = opts.variation ?? 0.35;
  const gc = hexToRgb(opts.groutColor ?? tile.groutColor ?? '#8a857d');
  return {
    tex,
    tw: (opts.widthMm ?? tile.widthMm ?? 600) / 1000,
    th: (opts.heightMm ?? tile.heightMm ?? 600) / 1000,
    grout: groutMm / 1000,
    groutCol: gc,
    groutLin: [srgbFloatToLinear(gc[0]), srgbFloatToLinear(gc[1]), srgbFloatToLinear(gc[2])],
    pattern,
    variation,
    scale: opts.scale ?? 1
  };
}

export function renderSurfaces({ baseData, width: W, height: H, layers }) {
  const out = new Uint8ClampedArray(baseData);

  for (const layer of layers) {
    const surf = layer.surface, cfg = layer.cfg;
    if (!surf || !cfg || !surf.H || !cfg.tex || !cfg.tex.levels) continue;
    const tex = cfg.tex;
    const levels = tex.levels;
    const maxLevel = levels.length - 1;
    const scale = cfg.scale ?? 1;
    const tw = cfg.tw * scale, th = cfg.th * scale;
    if (!(tw > 1e-5) || !(th > 1e-5)) continue;
    const grout = Math.min(cfg.grout, tw * 0.4, th * 0.4);
    const gu = (grout * 0.5) / tw, gt = (grout * 0.5) / th;
    const brick = cfg.pattern === 'brick';
    const varAmt = cfg.variation * 0.09;
    const gr = cfg.groutLin[0], gg = cfg.groutLin[1], gb = cfg.groutLin[2];
    const invTw = 1 / tw, invTh = 1 / th;
    const alpha = surf.alpha, gainR = surf.gainR, gainG = surf.gainG, gainB = surf.gainB;
    const Hm = surf.H;
    const h0 = Hm[0], h1 = Hm[1], h2 = Hm[2], h3 = Hm[3], h4 = Hm[4], h5 = Hm[5], h6 = Hm[6], h7 = Hm[7], h8 = Hm[8];
    const lx0 = levels[0].w, ly0 = levels[0].h;

    for (let y = 0; y < H; y++) {
      const py = y + 0.5;
      let A = h0 * 0.5 + h1 * py + h2;
      let B = h3 * 0.5 + h4 * py + h5;
      let C = h6 * 0.5 + h7 * py + h8;
      for (let x = 0; x < W; x++, A += h0, B += h3, C += h6) {
        const p = y * W + x;
        const a = alpha[p];
        if (a <= 0.01 || C <= 1e-6) continue;
        const invC = 1 / C;
        const s = A * invC, t = B * invC;

        // Screen-space derivatives (pixel -> meters) for AA + mip selection.
        let dS = 0, dT = 0;
        const Cr = C + h6;
        if (x < W - 1 && Cr > 1e-6) {
          const sR = (A + h0) / Cr, tR = (B + h3) / Cr;
          dS = Math.abs(sR - s); dT = Math.abs(tR - t);
        }
        const Cb = C + h7;
        if (y < H - 1 && Cb > 1e-6) {
          const sB = (A + h1) / Cb, tB = (B + h4) / Cb;
          const dsb = Math.abs(sB - s), dtb = Math.abs(tB - t);
          if (dsb > dS) dS = dsb;
          if (dtb > dT) dT = dtb;
        }
        let fU = dS * invTw, fT = dT * invTh;
        if (fU < 0.0005) fU = 0.0005; else if (fU > 0.06) fU = 0.06;
        if (fT < 0.0005) fT = 0.0005; else if (fT > 0.06) fT = 0.06;

        const rowT = t * invTh;
        const row = Math.floor(rowT);
        const ft = rowT - row;
        let u = s;
        if (brick && (row & 1)) u += 0.5 * tw;
        const uT = u * invTw;
        const col = Math.floor(uT);
        const fu = uT - col;

        const cU = gu > 0 ? Math.min(1, Math.max(0, (gu + fU - Math.min(fu, 1 - fu)) / (2 * fU))) : 0;
        const cT = gt > 0 ? Math.min(1, Math.max(0, (gt + fT - Math.min(ft, 1 - ft)) / (2 * fT))) : 0;
        const cG = cU > cT ? cU : cT;

        // Texture LOD from texel footprint.
        const fp = Math.max(fU * lx0, fT * ly0);
        let lod = fp > 1 ? Math.log2(fp) : 0;
        if (lod > maxLevel) lod = maxLevel;
        const level = levels[Math.round(lod)];
        const lw = level.w, lh = level.h, lData = level.data;
        const maxTx = lw - 1, maxTy = lh - 1;

        let tu = (fu - gu) / Math.max(1e-6, 1 - 2 * gu);
        let tv = 1 - (ft - gt) / Math.max(1e-6, 1 - 2 * gt);
        if (tu < 0) tu = 0; else if (tu > 1) tu = 1;
        if (tv < 0) tv = 0; else if (tv > 1) tv = 1;
        const r0 = hash2(row * 1.7 + 3, col * 0.9 + 5);
        const r1 = hash2(row * 0.6 + 11, col * 1.3 + 2);
        if (varAmt > 0.001 && r1 > 0.5) { tu = 1 - tu; tv = 1 - tv; }
        const tx = tu * maxTx, ty = tv * maxTy;
        const x0 = tx | 0, y0 = ty | 0;
        const x1 = x0 < maxTx ? x0 + 1 : x0, y1 = y0 < maxTy ? y0 + 1 : y0;
        const fx = tx - x0, fy = ty - y0;
        const i00 = (y0 * lw + x0) * 4, i10 = (y0 * lw + x1) * 4;
        const i01 = (y1 * lw + x0) * 4, i11 = (y1 * lw + x1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const sr = lData[i00] * w00 + lData[i10] * w10 + lData[i01] * w01 + lData[i11] * w11;
        const sg = lData[i00 + 1] * w00 + lData[i10 + 1] * w10 + lData[i01 + 1] * w01 + lData[i11 + 1] * w11;
        const sb = lData[i00 + 2] * w00 + lData[i10 + 2] * w10 + lData[i01 + 2] * w01 + lData[i11 + 2] * w11;
        let r = SRGB_TO_LINEAR[Math.min(255, Math.max(0, Math.round(sr)))];
        let g = SRGB_TO_LINEAR[Math.min(255, Math.max(0, Math.round(sg)))];
        let b = SRGB_TO_LINEAR[Math.min(255, Math.max(0, Math.round(sb)))];

        // Subtle tile-edge bevel darkening next to grout.
        const edgeD = Math.min(fu - gu, 1 - fu - gu, ft - gt, 1 - ft - gt);
        if (edgeD > 0) {
          const bw = Math.min(0.10, Math.max(0.015, fU * 2 + fT * 2));
          if (edgeD < bw) {
            const bv = 1 - 0.07 * (1 - edgeD / bw);
            r *= bv; g *= bv; b *= bv;
          }
        }
        const vf = 1 + (r0 - 0.5) * 2 * varAmt;
        r *= vf; g *= vf; b *= vf;
        const gR = gainR[p], gG = gainG[p], gB = gainB[p];
        r *= gR; g *= gG; b *= gB;
        if (cG > 0) {
          const ig = 1 - cG;
          r = r * ig + gr * gR * cG;
          g = g * ig + gg * gG * cG;
          b = b * ig + gb * gB * cG;
        }
        const o = p * 4;
        const inv = 1 - a;
        out[o] = out[o] * inv + linearToSrgbByte(r) * a;
        out[o + 1] = out[o + 1] * inv + linearToSrgbByte(g) * a;
        out[o + 2] = out[o + 2] * inv + linearToSrgbByte(b) * a;
      }
    }
  }
  return out;
}

function hash2(a, b) {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}
