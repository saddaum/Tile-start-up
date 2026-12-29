// Pure geometry + compositing engine for the MIZAAJ room visualizer.
// Runs in the browser and in Node (tests/build scripts); no DOM dependencies.

const TOL_REL = 0.035;
const MAX_PLANE_SAMPLES = 2400;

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

function sampleGray(arr, w, h, x, y) {
  const px = Math.min(Math.max(x * (w - 1), 0), w - 1);
  const py = Math.min(Math.max(y * (h - 1), 0), h - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = px - x0, fy = py - y0;
  return (arr[y0 * w + x0] * (1 - fx) + arr[y0 * w + x1] * fx) * (1 - fy) +
         (arr[y1 * w + x0] * (1 - fx) + arr[y1 * w + x1] * fx) * fy;
}

function sampleDepth(arr, w, h, x, y) {
  return sampleGray(arr, w, h, x, y);
}

function smallestEigenvector(m) {
  // m: flat 3x3 symmetric array. Jacobi rotations.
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

export function fitPlanes({ mask, maskW, maskH, depth, depthW, depthH, width, height, surface, fFactor = 0.85 }) {
  const fpx = fFactor * Math.max(width, height);
  const ax = width / fpx;
  const ay = height / fpx;
  const grid = 96;
  const pts = [], rays = [];
  for (let gy = 0; gy < grid; gy++) {
    const vn = (gy + 0.5) / grid;
    for (let gx = 0; gx < grid; gx++) {
      const un = (gx + 0.5) / grid;
      const m = sampleGray(mask, maskW, maskH, un, vn) / 255;
      if (m <= 0.5) continue;
      const z = sampleDepth(depth, depthW, depthH, un, vn);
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
    let activeIdx = [];
    for (let i = 0; i < count; i++) if (active[i]) activeIdx.push(i);
    if (activeIdx.length < 24) break;
    let bestCount = 0, bestN = null, bestD = 0, bestInl = null;
    for (let it = 0; it < 420; it++) {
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
    if (!bestN || bestCount < Math.max(12, 0.045 * count)) break;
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
    for (let i = 0; i < count; i++) {
      const rd = R[i * 3] * n[0] + R[i * 3 + 1] * n[1] + R[i * 3 + 2] * n[2];
      const z = P[i * 3 + 2];
      if (rd > 1e-4 && Math.abs(d / rd - z) / Math.max(z, 1e-3) < TOL_REL) errCount++;
    }
    const frac = errCount / count;
    if (frac >= 0.10) planes.push({ n: n.slice(), d, frac });
    for (const i of inl) active[i] = 0;
  }

  // Merge near-identical planes (same wall seen as two depth patches).
  planes.sort((a, b) => b.frac - a.frac);
  const merged = [];
  for (const p of planes) {
    let matched = false;
    for (const m of merged) {
      const dot = Math.abs(p.n[0] * m.n[0] + p.n[1] * m.n[1] + p.n[2] * m.n[2]);
      const ang = Math.acos(Math.min(1, dot));
      if (ang < (10 * Math.PI) / 180 && Math.abs(p.d - m.d) / Math.max(p.d, m.d) < 0.22) {
        const w1 = p.frac, w2 = m.frac;
        let nx = p.n[0] * w1 + m.n[0] * w2, ny = p.n[1] * w1 + m.n[1] * w2, nz = p.n[2] * w1 + m.n[2] * w2;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        let d = p.d * w1 + m.d * w2;
        if (d < 0) { nx = -nx; ny = -ny; nz = -nz; d = -d; }
        m.n = [nx, ny, nz]; m.d = d; m.frac = Math.min(1, w1 + w2);
        matched = true;
        break;
      }
    }
    if (!matched) merged.push({ n: p.n.slice(), d: p.d, frac: p.frac });
  }
  if (surface === 'wall') {
    const f = merged.filter((p) => Math.abs(p.n[1]) < 0.45);
    return f.length ? f : merged.slice(0, 1);
  }
  const f = merged.filter((p) => p.n[1] > 0.5);
  return f.length ? f : merged.slice(0, 1);
}

export function planeBasis(surface, plane) {
  const n = plane.n;
  if (surface === 'floor') {
    // Camera forward (0,0,1) projected onto the floor plane = tile height direction.
    const dot = n[2];
    let ex = -n[0] * dot, ey = -n[1] * dot, ez = 1 - n[2] * dot;
    let len = Math.hypot(ex, ey, ez);
    ex /= len; ey /= len; ez /= len;
    if (ez < 0) { ex = -ex; ey = -ey; ez = -ez; }
    // s = cross(n, e_t) points right.
    let sx = n[1] * ez - n[2] * ey;
    let sy = n[2] * ex - n[0] * ez;
    let sz = n[0] * ey - n[1] * ex;
    len = Math.hypot(sx, sy, sz);
    sx /= len; sy /= len; sz /= len;
    return { es: [sx, sy, sz], et: [ex, ey, ez] };
  }
  // Wall: vertical up = camera X cross wall normal (camera assumed roughly level).
  let tx = 0 * n[2] - 0 * n[1];
  let ty = 0 * n[0] - 1 * n[2];
  let tz = 1 * n[1] - 0 * n[0];
  let len = Math.hypot(tx, ty, tz);
  tx /= len; ty /= len; tz /= len;
  if (ty > 0) { tx = -tx; ty = -ty; tz = -tz; }
  let sx = n[1] * tz - n[2] * ty;
  let sy = n[2] * tx - n[0] * tz;
  let sz = n[0] * ty - n[1] * tx;
  len = Math.hypot(sx, sy, sz);
  sx /= len; sy /= len; sz /= len;
  return { es: [sx, sy, sz], et: [tx, ty, tz] };
}

function boxBlur(src, W, H, radius) {
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const win = radius * 2 + 1;
  for (let y = 0; y < H; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += src[y * W + Math.min(Math.max(x, 0), W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = sum / win;
      const add = Math.min(x + radius + 1, W - 1);
      const sub = Math.max(x - radius, 0);
      sum += src[y * W + add] - src[y * W + sub];
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += tmp[Math.min(Math.max(y, 0), H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = sum / win;
      const add = Math.min(y + radius + 1, H - 1);
      const sub = Math.max(y - radius, 0);
      sum += tmp[add * W + x] - tmp[sub * W + x];
    }
  }
  return out;
}

export function computeLuminanceBlur(baseData, W, H) {
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    lum[i] = (0.2126 * baseData[o] + 0.7152 * baseData[o + 1] + 0.0722 * baseData[o + 2]) / 255;
  }
  const radius = Math.max(6, Math.round(Math.max(W, H) / 45));
  let blurred = boxBlur(lum, W, H, radius);
  blurred = boxBlur(blurred, W, H, Math.max(3, Math.round(radius * 0.6)));
  return blurred;
}

export function prepareSurface({
  surface, mask, maskW, maskH, planes, planeMap, planeMapW = maskW, planeMapH = maskH,
  depth, depthW, depthH, blurredLum, width: W, height: H, fFactor = 0.85
}) {
  const N = W * H;
  const alpha = new Float32Array(N);
  const sArr = new Float32Array(N);
  const tArr = new Float32Array(N);
  const planeIdx = new Uint8Array(N).fill(255);
  if (!planes || !planes.length) return { surface, alpha, s: sArr, t: tArr, planeIdx, shade: new Float32Array(N), planes: [] };

  const bases = planes.map((p) => planeBasis(surface, p));
  const fpx = fFactor * Math.max(W, H);
  const ax = W / fpx, ay = H / fpx;
  let sumA = 0, sumLum = 0;

  for (let y = 0; y < H; y++) {
    const vn = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const un = (x + 0.5) / W;
      const m = sampleGray(mask, maskW, maskH, un, vn) / 255;
      const a = Math.min(1, Math.max(0, (m - 0.15) / 0.7));
      if (a <= 0.01) continue;
      alpha[p] = a;
      const rx = (un - 0.5) * ax, ry = (vn - 0.5) * ay;
      let pi = 0;
      if (planes.length > 1) {
        if (planeMap) {
          const mx = Math.min(planeMapW - 1, Math.max(0, Math.round(un * (planeMapW - 1))));
          const my = Math.min(planeMapH - 1, Math.max(0, Math.round(vn * (planeMapH - 1))));
          pi = Math.min(planes.length - 1, Math.round(planeMap[my * planeMapW + mx] / 85));
        } else {
          const z = sampleDepth(depth, depthW, depthH, un, vn);
          let bestErr = Infinity;
          for (let k = 0; k < planes.length; k++) {
            const n = planes[k].n;
            const rd = rx * n[0] + ry * n[1] + n[2];
            if (rd <= 1e-4) continue;
            const pred = planes[k].d / rd;
            const err = Math.abs(pred - z) / Math.max(z, 0.1);
            if (err < bestErr) { bestErr = err; pi = k; }
          }
        }
      }
      planeIdx[p] = pi;
      const pl = planes[pi];
      const n = pl.n;
      const rd = rx * n[0] + ry * n[1] + n[2];
      const tr = rd > 1e-4 ? pl.d / rd : 0;
      const X = rx * tr, Y = ry * tr, Z = tr;
      const P0x = n[0] * pl.d, P0y = n[1] * pl.d, P0z = n[2] * pl.d;
      const b = bases[pi];
      const dx = X - P0x, dy = Y - P0y, dz = Z - P0z;
      sArr[p] = dx * b.es[0] + dy * b.es[1] + dz * b.es[2];
      tArr[p] = dx * b.et[0] + dy * b.et[1] + dz * b.et[2];
      sumA += a;
      sumLum += (blurredLum ? blurredLum[p] : 0.5) * a;
    }
  }

  const shade = new Float32Array(N);
  const meanLum = Math.max(0.05, sumLum / Math.max(sumA, 1e-6));
  for (let i = 0; i < N; i++) {
    if (alpha[i] <= 0.01) continue;
    const ratio = (blurredLum ? blurredLum[i] : 0.5) / meanLum;
    shade[i] = Math.min(1.38, Math.max(0.38, Math.pow(ratio, 0.85)));
  }
  return { surface, alpha, s: sArr, t: tArr, planeIdx, shade, planes };
}

function hash2(a, b) {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

export function hexToRgb(hex) {
  const h = String(hex || '#8a857d').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function tileRenderConfig(tile, tex, opts = {}) {
  const groutMm = opts.groutMm ?? tile.groutMm ?? 2;
  const pattern = opts.pattern ?? tile.pattern ?? 'grid';
  const variation = opts.variation ?? 0.35;
  return {
    tex,
    tw: (opts.widthMm ?? tile.widthMm ?? 600) / 1000,
    th: (opts.heightMm ?? tile.heightMm ?? 600) / 1000,
    grout: groutMm / 1000,
    groutCol: hexToRgb(opts.groutColor ?? tile.groutColor ?? '#8a857d'),
    pattern,
    variation
  };
}

export function renderScene({ base, baseData, width: W, height: H, floor, floorCfg, wall, wallCfg }) {
  const src = baseData || base.data;
  const out = new Uint8ClampedArray(src); // copy

  function paint(surf, cfg) {
    if (!surf || !cfg || !surf.planes || !surf.planes.length) return;
    const tex = cfg.tex;
    if (!tex || !tex.data) return;
    const tW = tex.width, tH = tex.height, tData = tex.data;
    const tw = cfg.tw, th = cfg.th;
    const grout = Math.min(cfg.grout, tw * 0.4, th * 0.4);
    const gu = (grout * 0.5) / tw, gt = (grout * 0.5) / th;
    const brick = cfg.pattern === 'brick';
    const varAmt = cfg.variation * 0.09;
    const gr = cfg.groutCol[0], gg = cfg.groutCol[1], gb = cfg.groutCol[2];
    const alpha = surf.alpha, sArr = surf.s, tArr = surf.t, shade = surf.shade, planeIdx = surf.planeIdx;
    const maxTx = tW - 1, maxTy = tH - 1;
    const invTw = 1 / tw, invTh = 1 / th;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        const a = alpha[p];
        if (a <= 0.01) continue;
        const s = sArr[p], t = tArr[p];
        const rowT = t * invTh;
        const row = Math.floor(rowT);
        const u = brick && (row & 1) ? s + 0.5 * tw : s;
        const uT = u * invTw;
        const col = Math.floor(uT);
        const fu = uT - col;
        const ft = rowT - row;

        // Screen-space footprint (in tile units) for anti-aliased grout lines.
        let pU = 0, pT = 0;
        const pi = planeIdx[p];
        if (x > 0 && x < W - 1 && planeIdx[p - 1] === pi && planeIdx[p + 1] === pi) {
          pU = Math.max(pU, Math.abs(sArr[p + 1] - sArr[p - 1]) * 0.5 * invTw);
          pT = Math.max(pT, Math.abs(tArr[p + 1] - tArr[p - 1]) * 0.5 * invTh);
        }
        if (y > 0 && y < H - 1 && planeIdx[p - W] === pi && planeIdx[p + W] === pi) {
          pU = Math.max(pU, Math.abs(sArr[p + W] - sArr[p - W]) * 0.5 * invTw);
          pT = Math.max(pT, Math.abs(tArr[p + W] - tArr[p - W]) * 0.5 * invTh);
        }
        pU = Math.min(0.06, Math.max(0.0005, pU));
        pT = Math.min(0.06, Math.max(0.0005, pT));
        const cU = gu > 0 ? Math.min(1, Math.max(0, (gu + pU - Math.min(fu, 1 - fu)) / (2 * pU))) : 0;
        const cT = gt > 0 ? Math.min(1, Math.max(0, (gt + pT - Math.min(ft, 1 - ft)) / (2 * pT))) : 0;
        const cG = Math.max(cU, cT);

        let tu = Math.min(1, Math.max(0, (fu - gu) / Math.max(1e-6, 1 - 2 * gu)));
        let tv = 1 - Math.min(1, Math.max(0, (ft - gt) / Math.max(1e-6, 1 - 2 * gt)));
        const r0 = hash2(row * 1.7 + 3, col * 0.9 + 5);
        const r1 = hash2(row * 0.6 + 11, col * 1.3 + 2);
        if (varAmt > 0.001 && r1 > 0.5) { tu = 1 - tu; tv = 1 - tv; }
        const tx = tu * maxTx, ty = tv * maxTy;
        const x0 = tx | 0, y0 = ty | 0;
        const x1 = x0 < maxTx ? x0 + 1 : x0, y1 = y0 < maxTy ? y0 + 1 : y0;
        const fx = tx - x0, fy = ty - y0;
        const i00 = (y0 * tW + x0) * 4, i10 = (y0 * tW + x1) * 4;
        const i01 = (y1 * tW + x0) * 4, i11 = (y1 * tW + x1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const sh = shade[p];
        const vf = sh * (1 + (r0 - 0.5) * 2 * varAmt);
        let r = ((tData[i00] * w00 + tData[i10] * w10 + tData[i01] * w01 + tData[i11] * w11) / 255) * vf;
        let g = ((tData[i00 + 1] * w00 + tData[i10 + 1] * w10 + tData[i01 + 1] * w01 + tData[i11 + 1] * w11) / 255) * vf;
        let b = ((tData[i00 + 2] * w00 + tData[i10 + 2] * w10 + tData[i01 + 2] * w01 + tData[i11 + 2] * w11) / 255) * vf;
        if (cG > 0) {
          const ig = 1 - cG;
          r = r * ig + gr * sh * cG;
          g = g * ig + gg * sh * cG;
          b = b * ig + gb * sh * cG;
        }
        const o = p * 4;
        const inv = 1 - a;
        out[o] = out[o] * inv + r * 255 * a;
        out[o + 1] = out[o + 1] * inv + g * 255 * a;
        out[o + 2] = out[o + 2] * inv + b * 255 * a;
      }
    }
  }

  paint(floor, floorCfg);
  paint(wall, wallCfg);
  return out;
}
