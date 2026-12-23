import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mmToFt = (mm) => mm / 304.8;

const sceneEl = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas: sceneEl, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 220);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495;

// Lighting
const hemiLight = new THREE.HemisphereLight(0xfffaf0, 0x3b4252, 0.85);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff6e5, 1.35);
sunLight.position.set(14, 22, 12);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 65;
const d = 22;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

const fillLight = new THREE.PointLight(0xffeedd, 0.65, 45);
fillLight.position.set(0, 8.5, 0);
scene.add(fillLight);

// Groups
const roomG = new THREE.Group();
const outsideG = new THREE.Group();
const openG = new THREE.Group();
const furnG = new THREE.Group();
scene.add(roomG, outsideG, openG, furnG);

// App State
const state = {
  L: 16,
  W: 12,
  H: 10,
  target: 'floor',
  tileW: 600,
  tileH: 1200,
  pattern: 'grid',
  finish: 'satin',
  tileColor: '#dcd3c4',
  groutColor: '#8f877b',
  groutMm: 2,
  tileVar: 35,
  wallColor: '#ece8e0',
  lightMood: 'natural',
  outsideView: 'garden',
  night: false,
  viewMode: 'dollhouse', // 'dollhouse' | 'exterior' | 'top'
  selectMode: false,
  photoImg: null,
  openings: [],
  objects: [],
  selectedId: null,
  undoStack: [],
  redoStack: []
};

let uidCounter = 1;
const nextId = () => 'obj_' + (uidCounter++);

// Furniture Dimensions (w = X width, h = Y height, d = Z depth in ft)
const FURN_SPECS = {
  sofa:    { name: '3-Seater Sofa',  w: 6.8, h: 2.8, d: 2.9, color: '#6b7280' },
  bed:     { name: 'King Bed',       w: 6.5, h: 3.2, d: 7.0, color: '#8b7355' },
  table:   { name: 'Coffee Table',   w: 3.8, h: 1.4, d: 2.2, color: '#5c4033' },
  chair:   { name: 'Lounge Chair',   w: 2.6, h: 2.7, d: 2.6, color: '#9a7b56' },
  plant:   { name: 'Indoor Plant',   w: 1.6, h: 4.2, d: 1.6, color: '#3f6212' },
  cabinet: { name: 'TV / Media Unit',w: 5.5, h: 1.8, d: 1.5, color: '#3b2f2f' }
};

// Rotated half-extents helper so NO furniture ever pokes outside the walls
function getRotatedHalfExtents(w, d, rotRad) {
  const c = Math.abs(Math.cos(rotRad));
  const s = Math.abs(Math.sin(rotRad));
  return {
    hx: (w * c + d * s) * 0.5,
    hz: (w * s + d * c) * 0.5
  };
}

function clampObjectInsideRoom(obj) {
  const { hx, hz } = getRotatedHalfExtents(obj.w, obj.d, obj.rot || 0);
  const pad = 0.08; // slight gap from inner wall face
  const maxX = Math.max(0, state.L * 0.5 - hx - pad);
  const maxZ = Math.max(0, state.W * 0.5 - hz - pad);
  obj.x = clamp(obj.x, -maxX, maxX);
  obj.z = clamp(obj.z, -maxZ, maxZ);
}

// Multi-face procedural & photo tile texture generator (6x6 atlas = 36 distinct faces)
function buildTileTexture() {
  const cells = 6;
  const cellPx = 220;
  const size = cells * cellPx;
  const cvs = document.createElement('canvas');
  cvs.width = size;
  cvs.height = size;
  const ctx = cvs.getContext('2d');

  // Fill background with grout color
  ctx.fillStyle = state.groutColor;
  ctx.fillRect(0, 0, size, size);

  const aspect = state.tileW / state.tileH;
  const groutPx = clamp((state.groutMm / Math.max(state.tileW, state.tileH)) * cellPx * 1.4, 0, 12);
  const varAmt = state.tileVar / 100;

  const baseCol = new THREE.Color(state.tileColor);

  // Deterministic pseudo-random per cell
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
        // Multi-face sub-crop + flip/rotate so every tile looks like a natural V3/V4 face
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

        // Subtle warm/cool tonal shift per tile
        if (varAmt > 0) {
          const shade = (r1 - 0.5) * 0.18 * varAmt;
          ctx.fillStyle = shade >= 0 ? `rgba(255,245,230,${shade})` : `rgba(20,24,32,${-shade})`;
          ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
        }
      } else {
        // Procedural stone/marble/porcelain tile face
        const c = baseCol.clone();
        const delta = (r1 - 0.5) * 0.12 * varAmt;
        c.offsetHSL((r2 - 0.5) * 0.02 * varAmt, (r3 - 0.5) * 0.06 * varAmt, delta);
        ctx.fillStyle = '#' + c.getHexString();
        ctx.fillRect(x0, y0, w, h);

        // Subtle organic veining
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
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { tex, cells, aspect };
}

function getTileMaterial(surfaceW, surfaceH) {
  const { tex, cells } = buildTileTexture();
  const tileWFt = mmToFt(state.tileW);
  const tileHFt = mmToFt(state.tileH);
  tex.repeat.set(
    Math.max(0.25, surfaceW / (tileWFt * cells)),
    Math.max(0.25, surfaceH / (tileHFt * cells))
  );

  const roughMap = { glossy: 0.14, satin: 0.38, matte: 0.72 };
  const clearMap = { glossy: 0.75, satin: 0.25, matte: 0.0 };

  return new THREE.MeshPhysicalMaterial({
    map: tex,
    roughness: roughMap[state.finish] ?? 0.38,
    metalness: 0.02,
    clearcoat: clearMap[state.finish] ?? 0.25,
    clearcoatRoughness: 0.12
  });
}

function getWallPaintMaterial() {
  return new THREE.MeshStandardMaterial({
    color: state.wallColor,
    roughness: 0.85,
    metalness: 0.0
  });
}

// Build Outside Garden & Sky Backdrop
function rebuildOutside() {
  outsideG.clear();

  const skyColors = {
    garden: 0x9ec5e8,
    sky: 0x87ceeb,
    evening: 0x263147
  };
  const bgCol = state.night ? 0x0b101b : (skyColors[state.outsideView] || 0x9ec5e8);
  scene.background = new THREE.Color(bgCol);
  scene.fog = new THREE.FogExp2(bgCol, 0.008);

  // Lawn ground
  const lawnMat = new THREE.MeshStandardMaterial({
    color: state.night ? 0x162419 : 0x4d7c3f,
    roughness: 0.92
  });
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  outsideG.add(lawn);

  // Stone patio apron around the room
  const patioMat = new THREE.MeshStandardMaterial({
    color: state.night ? 0x2b303a : 0xb8b2a6,
    roughness: 0.8
  });
  const patio = new THREE.Mesh(new THREE.BoxGeometry(state.L + 10, 0.08, state.W + 10), patioMat);
  patio.position.y = -0.04;
  patio.receiveShadow = true;
  outsideG.add(patio);

  if (state.outsideView === 'garden') {
    const bushMat = new THREE.MeshStandardMaterial({
      color: state.night ? 0x18301c : 0x36642b,
      roughness: 0.85
    });
    const positions = [
      [-state.L * 0.5 - 4, -state.W * 0.4],
      [state.L * 0.5 + 4, state.W * 0.3],
      [-state.L * 0.3, -state.W * 0.5 - 4],
      [state.L * 0.35, state.W * 0.5 + 4.5]
    ];
    positions.forEach(([bx, bz], idx) => {
      const bush = new THREE.Mesh(new THREE.SphereGeometry(1.4 + (idx % 2) * 0.5, 14, 12), bushMat);
      bush.position.set(bx, 1.1, bz);
      bush.castShadow = true;
      outsideG.add(bush);
    });
  }
}

// Build a single wall with real ExtrudeGeometry cutouts for doors & windows
function createCutoutWall(wallKey, span, height, thickness, isTiled) {
  const shape = new THREE.Shape();
  shape.moveTo(-span * 0.5, 0);
  shape.lineTo(span * 0.5, 0);
  shape.lineTo(span * 0.5, height);
  shape.lineTo(-span * 0.5, height);
  shape.closePath();

  const wallOpenings = state.openings.filter((o) => o.wall === wallKey);
  wallOpenings.forEach((op) => {
    const hw = Math.min(op.w * 0.5, span * 0.5 - 0.3);
    const ox = clamp(op.offset, -span * 0.5 + hw + 0.2, span * 0.5 - hw - 0.2);
    const y0 = op.type === 'door' ? 0.01 : clamp(op.sill, 0.4, height - 1.5);
    const y1 = Math.min(height - 0.2, y0 + op.h);

    const hole = new THREE.Path();
    hole.moveTo(ox - hw, y0);
    hole.lineTo(ox + hw, y0);
    hole.lineTo(ox + hw, y1);
    hole.lineTo(ox - hw, y1);
    hole.closePath();
    shape.holes.push(hole);
  });

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false
  });
  geo.translate(0, 0, -thickness * 0.5);

  // Normalize UVs so tiles scale accurately in feet
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + span * 0.5) / span, pos.getY(i) / height);
  }
  uv.needsUpdate = true;

  const mat = isTiled ? getTileMaterial(span, height) : getWallPaintMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.wallKey = wallKey;
  return mesh;
}

const wallMeshes = {};

function rebuildRoom() {
  roomG.clear();
  const { L, W, H } = state;
  const thick = 0.45;

  // Floor
  const floorTiled = state.target === 'floor' || state.target === 'both';
  const floorMat = floorTiled
    ? getTileMaterial(L, W)
    : new THREE.MeshStandardMaterial({ color: '#cfc7ba', roughness: 0.7 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(L, 0.16, W), floorMat);
  floor.position.y = -0.08;
  floor.receiveShadow = true;
  roomG.add(floor);

  // Ceiling (visible in Dollhouse interior mode, hidden in Exterior cutaway)
  const ceilMat = new THREE.MeshStandardMaterial({
    color: '#f7f5f0',
    roughness: 0.9,
    side: THREE.DoubleSide
  });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(L, W), ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = H;
  ceil.visible = state.viewMode !== 'exterior' && state.viewMode !== 'top';
  roomG.add(ceil);

  // 4 Walls with true door/window holes
  const isWallTiled = (key) =>
    state.target === 'walls' || state.target === 'both' || state.target === key;

  const backWall = createCutoutWall('back', L, H, thick, isWallTiled('back'));
  backWall.position.set(0, 0, -W * 0.5 - thick * 0.5);

  const frontWall = createCutoutWall('front', L, H, thick, isWallTiled('front'));
  frontWall.rotation.y = Math.PI;
  frontWall.position.set(0, 0, W * 0.5 + thick * 0.5);

  const leftWall = createCutoutWall('left', W, H, thick, isWallTiled('left'));
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-L * 0.5 - thick * 0.5, 0, 0);

  const rightWall = createCutoutWall('right', W, H, thick, isWallTiled('right'));
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(L * 0.5 + thick * 0.5, 0, 0);

  wallMeshes.back = backWall;
  wallMeshes.front = frontWall;
  wallMeshes.left = leftWall;
  wallMeshes.right = rightWall;

  roomG.add(backWall, frontWall, leftWall, rightWall);
  rebuildOpenings();
  updateCalculator();
  updateSummaries();
}

// Render Door Frames, Hinged Open Door Leaf & Clear Window Glass inside cutouts
function rebuildOpenings() {
  openG.clear();
  const { L, W, H } = state;
  const frameMat = new THREE.MeshStandardMaterial({ color: '#4a321f', roughness: 0.55 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdff2ff,
    transparent: true,
    opacity: 0.24,
    roughness: 0.08,
    metalness: 0.05
  });

  state.openings.forEach((op) => {
    const span = (op.wall === 'back' || op.wall === 'front') ? L : W;
    const hw = Math.min(op.w * 0.5, span * 0.5 - 0.3);
    const ox = clamp(op.offset, -span * 0.5 + hw + 0.2, span * 0.5 - hw - 0.2);
    const y0 = op.type === 'door' ? 0 : clamp(op.sill, 0.4, H - 1.5);
    const oh = Math.min(H - 0.2 - y0, op.h);

    const g = new THREE.Group();
    const jambT = 0.14;
    const depth = 0.48;

    // Left & right jambs + top header
    const leftJ = new THREE.Mesh(new THREE.BoxGeometry(jambT, oh, depth), frameMat);
    leftJ.position.set(-hw + jambT * 0.5, y0 + oh * 0.5, 0);

    const rightJ = new THREE.Mesh(new THREE.BoxGeometry(jambT, oh, depth), frameMat);
    rightJ.position.set(hw - jambT * 0.5, y0 + oh * 0.5, 0);

    const topJ = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, jambT, depth), frameMat);
    topJ.position.set(0, y0 + oh - jambT * 0.5, 0);

    g.add(leftJ, rightJ, topJ);

    if (op.type === 'window') {
      const sillJ = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.15, jambT, depth + 0.12), frameMat);
      sillJ.position.set(0, y0 + jambT * 0.5, 0);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 - jambT * 2, oh - jambT * 2), glassMat);
      glass.position.set(0, y0 + oh * 0.5, 0);
      g.add(sillJ, glass);
    } else {
      // Hinged open door leaf so doorway is clearly open
      const leafPivot = new THREE.Group();
      leafPivot.position.set(-hw + jambT, y0, 0.1);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 - jambT * 2, oh - jambT, 0.12), frameMat);
      leaf.position.set((hw * 2 - jambT * 2) * 0.5, (oh - jambT) * 0.5, 0);
      leafPivot.add(leaf);
      leafPivot.rotation.y = -Math.PI * 0.34;
      g.add(leafPivot);
    }

    if (op.wall === 'back') g.position.set(ox, 0, -W * 0.5 - 0.22);
    else if (op.wall === 'front') { g.rotation.y = Math.PI; g.position.set(-ox, 0, W * 0.5 + 0.22); }
    else if (op.wall === 'left') { g.rotation.y = Math.PI / 2; g.position.set(-L * 0.5 - 0.22, 0, -ox); }
    else if (op.wall === 'right') { g.rotation.y = -Math.PI / 2; g.position.set(L * 0.5 + 0.22, 0, ox); }

    openG.add(g);
  });
}

// Build 3D Furniture Meshes
function createFurnitureMesh(obj) {
  const g = new THREE.Group();
  g.userData.objId = obj.id;
  const { w, h, d, color } = obj;
  const mainMat = new THREE.MeshStandardMaterial({ color, roughness: 0.68 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#2b2623', roughness: 0.5 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: '#d8d2c7', roughness: 0.75 });

  if (obj.type === 'sofa') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.42, d), mainMat);
    base.position.y = h * 0.21;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.58, d * 0.26), mainMat);
    back.position.set(0, h * 0.68, -d * 0.37);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(w * 0.11, h * 0.62, d * 0.94), mainMat);
    armL.position.set(-w * 0.445, h * 0.31, 0);
    const armR = armL.clone();
    armR.position.x = w * 0.445;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, h * 0.16, d * 0.68), cushionMat);
    seat.position.set(0, h * 0.46, d * 0.08);
    g.add(base, back, armL, armR, seat);
  } else if (obj.type === 'bed') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.32, d), darkMat);
    frame.position.y = h * 0.16;
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, h * 0.24, d * 0.92), cushionMat);
    mattress.position.set(0, h * 0.42, d * 0.02);
    const head = new THREE.Mesh(new THREE.BoxGeometry(w, h, d * 0.08), mainMat);
    head.position.set(0, h * 0.5, -d * 0.46);
    g.add(frame, mattress, head);
  } else if (obj.type === 'table') {
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.16, d), mainMat);
    top.position.y = h - 0.08;
    g.add(top);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, h - 0.16, 0.16), darkMat);
      leg.position.set(sx * (w * 0.42), (h - 0.16) * 0.5, sz * (d * 0.42));
      g.add(leg);
    });
  } else if (obj.type === 'chair') {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.42, d), mainMat);
    seat.position.y = h * 0.21;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.58, d * 0.24), mainMat);
    back.position.set(0, h * 0.68, -d * 0.38);
    g.add(seat, back);
  } else if (obj.type === 'plant') {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.34, w * 0.26, h * 0.32, 16), cushionMat);
    pot.position.y = h * 0.16;
    const foliage = new THREE.Mesh(new THREE.SphereGeometry(w * 0.48, 16, 14), mainMat);
    foliage.scale.y = 1.45;
    foliage.position.y = h * 0.64;
    g.add(pot, foliage);
  } else {
    const unit = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mainMat);
    unit.position.y = h * 0.5;
    g.add(unit);
  }

  g.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  // Selection highlight ring
  if (obj.id === state.selectedId) {
    const ringGeo = new THREE.RingGeometry(Math.max(w, d) * 0.52, Math.max(w, d) * 0.56, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xd6b25e, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.03;
    g.add(ring);
  }

  clampObjectInsideRoom(obj);
  g.position.set(obj.x, 0, obj.z);
  g.rotation.y = obj.rot || 0;
  return g;
}

function rebuildFurniture() {
  furnG.clear();
  state.objects.forEach((obj) => {
    furnG.add(createFurnitureMesh(obj));
  });
  renderObjectList();
  updateSummaries();
}

function renderObjectList() {
  const list = $('objList');
  const selCtrl = $('selectedControls');
  if (!list) return;
  list.innerHTML = '';

  state.objects.forEach((obj) => {
    const row = document.createElement('div');
    row.className = 'obj-item' + (obj.id === state.selectedId ? ' selected' : '');
    row.innerHTML = `<span>${obj.name}</span><span style="color:var(--muted);">${Math.round(((obj.rot || 0) * 180) / Math.PI)}°</span>`;
    row.addEventListener('click', () => {
      state.selectedId = obj.id;
      rebuildFurniture();
    });
    list.appendChild(row);
  });

  if (selCtrl) {
    selCtrl.style.display = state.selectedId ? 'flex' : 'none';
  }
}

// Tile Calculator
function updateCalculator() {
  const area = state.L * state.W;
  const wasteArea = area * 1.1;
  const oneTileSqft = mmToFt(state.tileW) * mmToFt(state.tileH);
  const count = Math.ceil(wasteArea / Math.max(0.05, oneTileSqft));

  if ($('calcFloorArea')) $('calcFloorArea').textContent = `${area.toFixed(1)} sq.ft`;
  if ($('calcWastageArea')) $('calcWastageArea').textContent = `${wasteArea.toFixed(1)} sq.ft`;
  if ($('calcTileCount')) $('calcTileCount').textContent = `${count} pcs`;
}

function updateSummaries() {
  if ($('sumSpace')) $('sumSpace').innerHTML = `${state.L}×${state.W}×${state.H} ft &#9662;`;
  if ($('sumTiles')) $('sumTiles').innerHTML = `${state.tileW}×${state.tileH} mm &#9662;`;
  if ($('sumStyle')) $('sumStyle').innerHTML = `${state.lightMood} &#9662;`;
  if ($('sumObjects')) $('sumObjects').innerHTML = `${state.objects.length} items &#9662;`;
}

// Lighting Moods
function applyLighting() {
  const moods = {
    daylight: { sunCol: 0xf4f9ff, sunInt: 1.45, hemiInt: 0.95, exp: 1.08 },
    natural:  { sunCol: 0xfff6e5, sunInt: 1.35, hemiInt: 0.85, exp: 1.05 },
    warm:     { sunCol: 0xffd6a5, sunInt: 1.25, hemiInt: 0.78, exp: 1.02 },
    bright:   { sunCol: 0xffffff, sunInt: 1.65, hemiInt: 1.05, exp: 1.15 }
  };
  const m = moods[state.lightMood] || moods.natural;

  if (state.night) {
    sunLight.intensity = 0.15;
    hemiLight.intensity = 0.25;
    fillLight.intensity = 1.4;
    fillLight.color.setHex(0xffd29d);
    renderer.toneMappingExposure = 0.88;
  } else {
    sunLight.color.setHex(m.sunCol);
    sunLight.intensity = m.sunInt;
    hemiLight.intensity = m.hemiInt;
    fillLight.intensity = 0.55;
    fillLight.color.setHex(0xfff2df);
    renderer.toneMappingExposure = m.exp;
  }

  rebuildOutside();
  updateSummaries();
}

// Camera Modes: Center-Locked Dollhouse vs Separate Exterior Cutaway vs Top View
function applyCameraMode(mode) {
  state.viewMode = mode;
  if ($('dollhouseBtn')) $('dollhouseBtn').classList.toggle('active', mode === 'dollhouse');
  if ($('exteriorBtn')) $('exteriorBtn').classList.toggle('active', mode === 'exterior');
  if ($('topViewBtn')) $('topViewBtn').classList.toggle('active', mode === 'top');

  const { L, W, H } = state;

  if (mode === 'dollhouse') {
    // Center-locked interior orbit so camera NEVER touches or shivers against walls
    controls.enablePan = false;
    controls.minDistance = 0.5;
    controls.maxDistance = Math.max(1.2, Math.min(L, W) * 0.5 - 1.9);
    controls.target.set(0, Math.min(4.8, H * 0.48), 0);
    camera.position.set(0.1, Math.min(5.2, H * 0.52), controls.maxDistance * 0.85);
    Object.values(wallMeshes).forEach((m) => { if (m) m.visible = true; });
  } else if (mode === 'exterior') {
    // Free exterior cutaway orbit
    controls.enablePan = true;
    controls.minDistance = 4;
    controls.maxDistance = 85;
    controls.target.set(0, H * 0.35, 0);
    camera.position.set(L * 1.15, H * 1.45, W * 1.25);
  } else if (mode === 'top') {
    controls.enablePan = true;
    controls.minDistance = 4;
    controls.maxDistance = 85;
    controls.target.set(0, 0, 0);
    camera.position.set(0, Math.max(L, W) * 1.35, 0.01);
  }

  rebuildRoom();
  controls.update();
}

// Auto-hide only front-facing walls when in Exterior mode
function updateExteriorCutaway() {
  if (state.viewMode !== 'exterior') {
    Object.values(wallMeshes).forEach((m) => { if (m) m.visible = true; });
    return;
  }
  if (wallMeshes.back) wallMeshes.back.visible = camera.position.z > -state.W * 0.35;
  if (wallMeshes.front) wallMeshes.front.visible = camera.position.z < state.W * 0.35;
  if (wallMeshes.left) wallMeshes.left.visible = camera.position.x > -state.L * 0.35;
  if (wallMeshes.right) wallMeshes.right.visible = camera.position.x < state.L * 0.35;
}

// Undo / Redo Snapshot
function pushHistory() {
  state.undoStack.push(JSON.stringify({
    L: state.L, W: state.W, H: state.H,
    openings: state.openings,
    objects: state.objects
  }));
  if (state.undoStack.length > 25) state.undoStack.shift();
  state.redoStack = [];
}

// Sample Room Setup (With Wall-Safe Clamping)
function loadSampleSetup() {
  pushHistory();
  state.openings = [
    { id: nextId(), type: 'door', wall: 'back', w: 3.5, h: 7.0, sill: 0, offset: -state.L * 0.22 },
    { id: nextId(), type: 'window', wall: 'left', w: 4.5, h: 4.2, sill: 3.0, offset: 0 }
  ];

  const makeObj = (type, x, z, rot = 0) => {
    const sp = FURN_SPECS[type];
    const obj = { id: nextId(), type, name: sp.name, w: sp.w, h: sp.h, d: sp.d, color: sp.color, x, z, rot };
    clampObjectInsideRoom(obj);
    return obj;
  };

  state.objects = [
    makeObj('sofa', 0, state.W * 0.24, Math.PI),
    makeObj('table', 0, 0, 0),
    makeObj('cabinet', 0, -state.W * 0.38, 0),
    makeObj('plant', state.L * 0.38, -state.W * 0.38, 0)
  ];
  state.selectedId = null;
  rebuildRoom();
  rebuildFurniture();
}

// Pointer Dragging for Furniture in Select Mode
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let draggingObj = null;
const dragOffset = new THREE.Vector3();

function setPointerFromEvent(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!state.selectMode) return;
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointer, camera);

  const hits = raycaster.intersectObjects(furnG.children, true);
  if (hits.length > 0) {
    let node = hits[0].object;
    while (node && !node.userData.objId) node = node.parent;
    if (node && node.userData.objId) {
      pushHistory();
      state.selectedId = node.userData.objId;
      draggingObj = state.objects.find((o) => o.id === state.selectedId) || null;
      controls.enabled = false;

      const hitPt = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(dragPlane, hitPt) && draggingObj) {
        dragOffset.set(draggingObj.x - hitPt.x, 0, draggingObj.z - hitPt.z);
      }
      rebuildFurniture();
    }
  } else {
    state.selectedId = null;
    rebuildFurniture();
  }
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (!draggingObj || !state.selectMode) return;
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointer, camera);
  const hitPt = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(dragPlane, hitPt)) {
    draggingObj.x = hitPt.x + dragOffset.x;
    draggingObj.z = hitPt.z + dragOffset.z;
    clampObjectInsideRoom(draggingObj);
    rebuildFurniture();
  }
});

window.addEventListener('pointerup', () => {
  if (draggingObj) {
    draggingObj = null;
    controls.enabled = true;
  }
});

// UI Event Bindings
if ($('roomPreset')) {
  $('roomPreset').addEventListener('change', (e) => {
    const presets = {
      living: [16, 12, 10],
      bedroom: [14, 12, 10],
      bathroom: [9, 7, 9],
      kitchen: [12, 10, 10],
      office: [15, 12, 10],
      garage: [18, 12, 10]
    };
    const [L, W, H] = presets[e.target.value] || [16, 12, 10];
    state.L = L; state.W = W; state.H = H;
    if ($('roomL')) $('roomL').value = L;
    if ($('roomW')) $('roomW').value = W;
    if ($('roomH')) $('roomH').value = H;
    state.objects.forEach(clampObjectInsideRoom);
    applyCameraMode(state.viewMode);
    rebuildFurniture();
  });
}

['roomL', 'roomW', 'roomH'].forEach((id) => {
  if ($(id)) {
    $(id).addEventListener('change', () => {
      state.L = clamp(parseFloat($('roomL').value) || 16, 6, 60);
      state.W = clamp(parseFloat($('roomW').value) || 12, 6, 60);
      state.H = clamp(parseFloat($('roomH').value) || 10, 7, 24);
      state.objects.forEach(clampObjectInsideRoom);
      applyCameraMode(state.viewMode);
      rebuildFurniture();
    });
  }
});

if ($('loadSample')) $('loadSample').addEventListener('click', loadSampleSetup);

if ($('applyTarget')) $('applyTarget').addEventListener('change', (e) => { state.target = e.target.value; rebuildRoom(); });
if ($('tileSize')) {
  $('tileSize').addEventListener('change', (e) => {
    const [tw, th] = e.target.value.split('x').map(Number);
    if (tw && th) { state.tileW = tw; state.tileH = th; rebuildRoom(); }
  });
}
if ($('tilePattern')) $('tilePattern').addEventListener('change', (e) => { state.pattern = e.target.value; rebuildRoom(); });
if ($('tileFinish')) $('tileFinish').addEventListener('change', (e) => { state.finish = e.target.value; rebuildRoom(); });
if ($('tileColor')) $('tileColor').addEventListener('input', (e) => { state.tileColor = e.target.value; rebuildRoom(); });
if ($('groutColor')) $('groutColor').addEventListener('input', (e) => { state.groutColor = e.target.value; rebuildRoom(); });

if ($('groutWidth')) {
  $('groutWidth').addEventListener('input', (e) => {
    state.groutMm = parseFloat(e.target.value) || 0;
    if ($('groutVal')) $('groutVal').textContent = state.groutMm;
    rebuildRoom();
  });
}

if ($('tileVar')) {
  $('tileVar').addEventListener('input', (e) => {
    state.tileVar = parseInt(e.target.value, 10) || 0;
    if ($('varVal')) $('varVal').textContent = state.tileVar;
    rebuildRoom();
  });
}

if ($('tilePhoto')) {
  $('tilePhoto').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        state.photoImg = img;
        rebuildRoom();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

if ($('clearPhoto')) {
  $('clearPhoto').addEventListener('click', () => {
    state.photoImg = null;
    if ($('tilePhoto')) $('tilePhoto').value = '';
    rebuildRoom();
  });
}

// Style & Light Controls
document.querySelectorAll('#lightChips button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#lightChips button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.lightMood = btn.dataset.light;
    applyLighting();
  });
});

if ($('wallColor')) $('wallColor').addEventListener('input', (e) => { state.wallColor = e.target.value; rebuildRoom(); });
if ($('outsideView')) $('outsideView').addEventListener('change', (e) => { state.outsideView = e.target.value; rebuildOutside(); });

// Openings & Decor Controls
if ($('addDoor')) {
  $('addDoor').addEventListener('click', () => {
    pushHistory();
    const walls = ['back', 'left', 'right', 'front'];
    const wall = walls[state.openings.length % walls.length];
    state.openings.push({ id: nextId(), type: 'door', wall, w: 3.4, h: 7.0, sill: 0, offset: 0 });
    rebuildRoom();
  });
}

if ($('addWindow')) {
  $('addWindow').addEventListener('click', () => {
    pushHistory();
    const walls = ['left', 'back', 'right', 'front'];
    const wall = walls[state.openings.length % walls.length];
    state.openings.push({ id: nextId(), type: 'window', wall, w: 4.5, h: 4.0, sill: 3.0, offset: 0 });
    rebuildRoom();
  });
}

document.querySelectorAll('[data-add]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.add;
    const sp = FURN_SPECS[type];
    if (!sp) return;
    pushHistory();
    const obj = { id: nextId(), type, name: sp.name, w: sp.w, h: sp.h, d: sp.d, color: sp.color, x: 0, z: 0, rot: 0 };
    clampObjectInsideRoom(obj);
    state.objects.push(obj);
    state.selectedId = obj.id;
    rebuildFurniture();
  });
});

if ($('rotLeft')) {
  $('rotLeft').addEventListener('click', () => {
    const obj = state.objects.find((o) => o.id === state.selectedId);
    if (!obj) return;
    pushHistory();
    obj.rot = (obj.rot || 0) - Math.PI / 4;
    clampObjectInsideRoom(obj);
    rebuildFurniture();
  });
}

if ($('rotRight')) {
  $('rotRight').addEventListener('click', () => {
    const obj = state.objects.find((o) => o.id === state.selectedId);
    if (!obj) return;
    pushHistory();
    obj.rot = (obj.rot || 0) + Math.PI / 4;
    clampObjectInsideRoom(obj);
    rebuildFurniture();
  });
}

if ($('delObj')) {
  $('delObj').addEventListener('click', () => {
    if (!state.selectedId) return;
    pushHistory();
    state.objects = state.objects.filter((o) => o.id !== state.selectedId);
    state.selectedId = null;
    rebuildFurniture();
  });
}

// Top HUD Buttons
if ($('selectModeBtn')) {
  $('selectModeBtn').addEventListener('click', () => {
    state.selectMode = !state.selectMode;
    $('selectModeBtn').classList.toggle('active', state.selectMode);
  });
}

if ($('dollhouseBtn')) $('dollhouseBtn').addEventListener('click', () => applyCameraMode('dollhouse'));
if ($('exteriorBtn')) $('exteriorBtn').addEventListener('click', () => applyCameraMode('exterior'));
if ($('topViewBtn')) $('topViewBtn').addEventListener('click', () => applyCameraMode('top'));

if ($('nightBtn')) {
  $('nightBtn').addEventListener('click', () => {
    state.night = !state.night;
    $('nightBtn').classList.toggle('active', state.night);
    applyLighting();
  });
}

if ($('snapshotBtn')) {
  $('snapshotBtn').addEventListener('click', () => {
    renderer.render(scene, camera);
    const link = document.createElement('a');
    link.download = 'mizaaj-3d-room.png';
    link.href = renderer.domElement.toDataURL('image/png');
    link.click();
  });
}

// Undo / Redo / Save / Load
if ($('undoBtn')) {
  $('undoBtn').addEventListener('click', () => {
    if (!state.undoStack.length) return;
    state.redoStack.push(JSON.stringify({ L: state.L, W: state.W, H: state.H, openings: state.openings, objects: state.objects }));
    const prev = JSON.parse(state.undoStack.pop());
    Object.assign(state, prev);
    state.objects.forEach(clampObjectInsideRoom);
    rebuildRoom();
    rebuildFurniture();
  });
}

if ($('redoBtn')) {
  $('redoBtn').addEventListener('click', () => {
    if (!state.redoStack.length) return;
    state.undoStack.push(JSON.stringify({ L: state.L, W: state.W, H: state.H, openings: state.openings, objects: state.objects }));
    const next = JSON.parse(state.redoStack.pop());
    Object.assign(state, next);
    state.objects.forEach(clampObjectInsideRoom);
    rebuildRoom();
    rebuildFurniture();
  });
}

if ($('saveBtn')) {
  $('saveBtn').addEventListener('click', () => {
    localStorage.setItem('mizaaj_studio_save', JSON.stringify({
      L: state.L, W: state.W, H: state.H,
      target: state.target, tileW: state.tileW, tileH: state.tileH,
      pattern: state.pattern, finish: state.finish,
      tileColor: state.tileColor, groutColor: state.groutColor,
      groutMm: state.groutMm, tileVar: state.tileVar,
      wallColor: state.wallColor, openings: state.openings, objects: state.objects
    }));
    alert('Room design saved on this device!');
  });
}

if ($('loadBtn')) {
  $('loadBtn').addEventListener('click', () => {
    const raw = localStorage.getItem('mizaaj_studio_save');
    if (!raw) { alert('No saved room found.'); return; }
    const saved = JSON.parse(raw);
    Object.assign(state, saved);
    state.objects.forEach(clampObjectInsideRoom);
    rebuildRoom();
    rebuildFurniture();
  });
}

// Resize & Render Loop
function handleResize() {
  const rect = renderer.domElement.parentElement.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

window.addEventListener('resize', handleResize);

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  updateExteriorCutaway();
  renderer.render(scene, camera);
}

// Initialize
handleResize();
applyLighting();
loadSampleSetup();
applyCameraMode('dollhouse');
animate();
