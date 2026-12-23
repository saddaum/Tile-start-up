import * as THREE from 'three';
import { state, clamp, mmToFt } from './state.js';

// Multi-face procedural & photo tile texture generator (6x6 atlas = 36 distinct faces)
export function buildTileTexture(renderer) {
  const cells = 6;
  const cellPx = 220;
  const size = cells * cellPx;
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d');

  ctx.fillStyle = state.groutColor;
  ctx.fillRect(0, 0, size, size);

  const groutPx = clamp((state.groutMm / Math.max(state.tileW, state.tileH)) * cellPx * 1.4, 0, 12);
  const varAmt = state.tileVar / 100;
  const baseCol = new THREE.Color(state.tileColor);

  const rand = (seed) => {
    const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let row = 0; row < cells; row++) {
    let offsetFrac = 0;
    if (state.pattern === 'brick') offsetFrac = (row % 2) * 0.5;
    else if (state.pattern === 'third') offsetFrac = ((row % 3) / 3);

    for (let col = -1; col <= cells; col++) {
      const seed = row * 31 + col * 17 + 7;
      const r1 = rand(seed);
      const r2 = rand(seed + 3);
      const r3 = rand(seed + 9);

      const x0 = (col + offsetFrac) * cellPx + groutPx * 0.5;
      const y0 = row * cellPx + groutPx * 0.5;
      const w = cellPx - groutPx;
      const h = cellPx - groutPx;

      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, w, h);
      ctx.clip();

      if (state.photoImg) {
        ctx.translate(x0 + w * 0.5, y0 + h * 0.5);
        if (varAmt > 0.05) {
          const flipX = r1 > 0.5 ? -1 : 1;
          const flipY = r2 > 0.5 ? -1 : 1;
          const rot180 = r3 > 0.5 ? Math.PI : 0;
          ctx.rotate(rot180);
          ctx.scale(flipX, flipY);
        }
        const zoom = 1 + varAmt * (0.08 + r1 * 0.16);
        const shiftX = (r2 - 0.5) * w * 0.14 * varAmt;
        const shiftY = (r3 - 0.5) * h * 0.14 * varAmt;
        ctx.drawImage(state.photoImg, -w * 0.5 * zoom + shiftX, -h * 0.5 * zoom + shiftY, w * zoom, h * zoom);

        if (varAmt > 0) {
          const shade = (r1 - 0.5) * 0.18 * varAmt;
          ctx.fillStyle = shade >= 0 ? `rgba(255,245,230,${shade})` : `rgba(20,24,32,${-shade})`;
          ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
        }
      } else {
        const c = baseCol.clone();
        const delta = (r1 - 0.5) * 0.12 * varAmt;
        c.offsetHSL((r2 - 0.5) * 0.02 * varAmt, (r3 - 0.5) * 0.06 * varAmt, delta);
        ctx.fillStyle = '#' + c.getHexString();
        ctx.fillRect(x0, y0, w, h);

        // Subtle stone/marble veining
        ctx.strokeStyle = delta >= 0 ? 'rgba(255,255,255,0.14)' : 'rgba(30,25,20,0.10)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x0 + r1 * w, y0);
        ctx.bezierCurveTo(
          x0 + r2 * w, y0 + h * 0.35,
          x0 + r3 * w, y0 + h * 0.65,
          x0 + (1 - r1) * w, y0 + h
        );
        ctx.stroke();
      }

      if (state.pattern === 'herringbone') {
        ctx.strokeStyle = state.groutColor;
        ctx.lineWidth = Math.max(1, groutPx);
        ctx.beginPath();
        ctx.moveTo(x0, y0 + h);
        ctx.lineTo(x0 + w, y0);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(cvs);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (renderer) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { tex, cells };
}

export function getTileMaterial(surfaceW, surfaceH, renderer) {
  const { tex, cells } = buildTileTexture(renderer);
  const tileWFt = mmToFt(state.tileW);
  const tileHFt = mmToFt(state.tileH);
  tex.repeat.set(
    Math.max(0.25, surfaceW / (tileWFt * cells)),
    Math.max(0.25, surfaceH / (tileHFt * cells))
  );

  const roughMap = { glossy: 0.12, satin: 0.36, matte: 0.72 };
  const clearMap = { glossy: 0.85, satin: 0.3, matte: 0.0 };

  return new THREE.MeshPhysicalMaterial({
    map: tex,
    roughness: roughMap[state.finish] ?? 0.36,
    metalness: 0.02,
    clearcoat: clearMap[state.finish] ?? 0.3,
    clearcoatRoughness: 0.12,
    envMapIntensity: state.finish === 'glossy' ? 1.2 : 0.75
  });
}

// Micro-textured plaster bump map so painted walls look real instead of flat plastic
let wallBumpTex = null;
function getWallBumpTexture() {
  if (wallBumpTex) return wallBumpTex;
  const cvs = document.createElement('canvas');
  cvs.width = 128;
  cvs.height = 128;
  const ctx = cvs.getContext('2d');
  const imgData = ctx.createImageData(128, 128);
  for (let i = 0; i < imgData.data.length; i += 4) {
    const v = 120 + Math.floor(Math.random() * 18);
    imgData.data[i] = v;
    imgData.data[i + 1] = v;
    imgData.data[i + 2] = v;
    imgData.data[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  wallBumpTex = new THREE.CanvasTexture(cvs);
  wallBumpTex.wrapS = THREE.RepeatWrapping;
  wallBumpTex.wrapT = THREE.RepeatWrapping;
  wallBumpTex.repeat.set(6, 4);
  return wallBumpTex;
}

export function getWallPaintMaterial() {
  return new THREE.MeshStandardMaterial({
    color: state.wallColor,
    roughness: 0.88,
    metalness: 0.0,
    bumpMap: getWallBumpTexture(),
    bumpScale: 0.012
  });
}
