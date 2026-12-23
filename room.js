import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { state, $, clamp, mmToFt, box } from './state.js';
import { getTileMaterial, getWallPaintMaterial } from './tiles.js';

export const roomG = new THREE.Group();
export const outsideG = new THREE.Group();
export const openG = new THREE.Group();
export const wallMeshes = {};

let hemiLight, sunLight, fillLight, ambientFill;

export function setupEnvironmentAndLights(scene, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8cfc2, 1.25);
  scene.add(hemiLight);

  sunLight = new THREE.DirectionalLight(0xfff6e5, 1.55);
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

  fillLight = new THREE.PointLight(0xfff8ee, 1.65, 50, 1.2);
  fillLight.position.set(0, 8.8, 0);
  scene.add(fillLight);

  ambientFill = new THREE.AmbientLight(0xffffff, 0.48);
  scene.add(ambientFill);
}

export function applyLighting(scene, renderer) {
  const moods = {
    daylight: { sunCol: 0xf4f9ff, sunInt: 1.6,  hemiInt: 1.35, fillInt: 1.75, exp: 1.15 },
    natural:  { sunCol: 0xfff6e5, sunInt: 1.5,  hemiInt: 1.25, fillInt: 1.65, exp: 1.12 },
    warm:     { sunCol: 0xffd6a5, sunInt: 1.4,  hemiInt: 1.15, fillInt: 1.55, exp: 1.10 },
    bright:   { sunCol: 0xffffff, sunInt: 1.8,  hemiInt: 1.45, fillInt: 2.0,  exp: 1.20 }
  };
  const m = moods[state.lightMood] || moods.natural;

  if (state.night) {
    sunLight.intensity = 0.15;
    hemiLight.intensity = 0.35;
    ambientFill.intensity = 0.15;
    fillLight.intensity = 1.65;
    fillLight.color.setHex(0xffd29d);
    scene.environmentIntensity = 0.25;
    renderer.toneMappingExposure = 0.95;
  } else {
    sunLight.color.setHex(m.sunCol);
    sunLight.intensity = m.sunInt;
    hemiLight.intensity = m.hemiInt;
    ambientFill.intensity = 0.48;
    fillLight.intensity = m.fillInt;
    fillLight.color.setHex(0xfff6ea);
    scene.environmentIntensity = 0.55;
    renderer.toneMappingExposure = m.exp;
  }

  rebuildOutside(scene);
  updateSummaries();
}

export function rebuildOutside(scene) {
  outsideG.clear();

  const skyColors = {
    garden: 0xb6d3ea,
    sky: 0x9bd2f0,
    evening: 0x263147
  };
  const bgCol = state.night ? 0x0b101b : (skyColors[state.outsideView] || 0xb6d3ea);
  scene.background = new THREE.Color(bgCol);
  scene.fog = new THREE.FogExp2(bgCol, 0.007);

  // Natural desaturated lawn ground
  const lawnMat = new THREE.MeshStandardMaterial({
    color: state.night ? 0x162419 : 0x5c7a4c,
    roughness: 0.94
  });
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.10;
  lawn.receiveShadow = true;
  outsideG.add(lawn);

  // Stone patio apron around the room
  const patioMat = new THREE.MeshStandardMaterial({
    color: state.night ? 0x2b303a : 0xc5bfb3,
    roughness: 0.82
  });
  const patio = box(state.L + 10, 0.08, state.W + 10, patioMat, 0, -0.06, 0);
  patio.receiveShadow = true;
  outsideG.add(patio);

  if (state.outsideView === 'garden') {
    const bushMat = new THREE.MeshStandardMaterial({
      color: state.night ? 0x18301c : 0x426334,
      roughness: 0.88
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

function createCutoutWall(wallKey, span, height, thickness, isTiled, renderer) {
  const group = new THREE.Group();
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

  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geo.translate(0, 0, -thickness * 0.5);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + span * 0.5) / span, pos.getY(i) / height);
  }
  uv.needsUpdate = true;

  const mat = isTiled ? getTileMaterial(span, height, renderer) : getWallPaintMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // Architectural 4-inch skirting / baseboard along bottom inside face (breaks at doors)
  const skirtH = 0.34;
  const skirtT = 0.04;
  const skirtMat = new THREE.MeshStandardMaterial({
    color: isTiled ? state.tileColor : '#f4f1ea',
    roughness: 0.45
  });

  const doors = wallOpenings
    .filter((o) => o.type === 'door')
    .map((op) => {
      const hw = Math.min(op.w * 0.5, span * 0.5 - 0.3);
      const ox = clamp(op.offset, -span * 0.5 + hw + 0.2, span * 0.5 - hw - 0.2);
      return [ox - hw, ox + hw];
    })
    .sort((a, b) => a[0] - b[0]);

  let cursor = -span * 0.5;
  const segments = [];
  doors.forEach(([d0, d1]) => {
    if (d0 - cursor > 0.1) segments.push([cursor, d0]);
    cursor = Math.max(cursor, d1);
  });
  if (span * 0.5 - cursor > 0.1) segments.push([cursor, span * 0.5]);

  segments.forEach(([x0, x1]) => {
    const segW = x1 - x0;
    const skirt = box(segW, skirtH, skirtT, skirtMat, (x0 + x1) * 0.5, skirtH * 0.5, thickness * 0.5 + skirtT * 0.5);
    skirt.receiveShadow = true;
    group.add(skirt);
  });

  // Top architectural wall cap for clean cutaway look
  const capMat = new THREE.MeshStandardMaterial({ color: '#d5cfc4', roughness: 0.8 });
  const cap = box(span + 0.02, 0.04, thickness + 0.02, capMat, 0, height + 0.02, 0);
  group.add(cap);

  group.userData.wallKey = wallKey;
  return group;
}

export function rebuildRoom(renderer) {
  roomG.clear();
  const { L, W, H } = state;
  const thick = 0.45;

  const floorTiled = state.target === 'floor' || state.target === 'both';
  const floorMat = floorTiled
    ? getTileMaterial(L, W, renderer)
    : new THREE.MeshStandardMaterial({ color: '#cfc7ba', roughness: 0.7 });
  const floor = box(L, 0.16, W, floorMat, 0, -0.08, 0);
  floor.receiveShadow = true;
  roomG.add(floor);

  const ceilMat = new THREE.MeshStandardMaterial({ color: '#f7f5f0', roughness: 0.9, side: THREE.DoubleSide });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(L, W), ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = H;
  ceil.castShadow = false;
  ceil.visible = state.viewMode !== 'exterior' && state.viewMode !== 'top';
  roomG.add(ceil);

  const isWallTiled = (key) => state.target === 'walls' || state.target === 'both' || state.target === key;

  const backWall = createCutoutWall('back', L, H, thick, isWallTiled('back'), renderer);
  backWall.position.set(0, 0, -W * 0.5 - thick * 0.5);

  const frontWall = createCutoutWall('front', L, H, thick, isWallTiled('front'), renderer);
  frontWall.rotation.y = Math.PI;
  frontWall.position.set(0, 0, W * 0.5 + thick * 0.5);

  const leftWall = createCutoutWall('left', W, H, thick, isWallTiled('left'), renderer);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-L * 0.5 - thick * 0.5, 0, 0);

  const rightWall = createCutoutWall('right', W, H, thick, isWallTiled('right'), renderer);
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

export function rebuildOpenings() {
  openG.clear();
  const { L, W, H } = state;
  const frameMat = new THREE.MeshStandardMaterial({ color: '#4a321f', roughness: 0.5 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6f5ff,
    transparent: true,
    opacity: 0.22,
    roughness: 0.06,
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
    const depth = 0.5;

    g.add(
      box(jambT, oh, depth, frameMat, -hw + jambT * 0.5, y0 + oh * 0.5, 0),
      box(jambT, oh, depth, frameMat, hw - jambT * 0.5, y0 + oh * 0.5, 0),
      box(hw * 2, jambT, depth, frameMat, 0, y0 + oh - jambT * 0.5, 0)
    );

    if (op.type === 'window') {
      const sillJ = box(hw * 2 + 0.18, jambT, depth + 0.14, frameMat, 0, y0 + jambT * 0.5, 0);
      const mullionV = box(0.08, oh - jambT * 2, 0.08, frameMat, 0, y0 + oh * 0.5, 0);
      const mullionH = box(hw * 2 - jambT * 2, 0.08, 0.08, frameMat, 0, y0 + oh * 0.5, 0);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 - jambT * 2, oh - jambT * 2), glassMat);
      glass.position.set(0, y0 + oh * 0.5, 0);
      g.add(sillJ, mullionV, mullionH, glass);
    } else {
      const threshold = box(hw * 2, 0.04, depth + 0.1, frameMat, 0, 0.02, 0);
      const leafPivot = new THREE.Group();
      leafPivot.position.set(-hw + jambT, y0, 0.1);
      const leafW = hw * 2 - jambT * 2;
      const leaf = box(leafW, oh - jambT, 0.12, frameMat, leafW * 0.5, (oh - jambT) * 0.5, 0);
      leafPivot.add(leaf);
      leafPivot.rotation.y = -Math.PI * 0.34;
      g.add(threshold, leafPivot);
    }

    if (op.wall === 'back') g.position.set(ox, 0, -W * 0.5 - 0.22);
    else if (op.wall === 'front') { g.rotation.y = Math.PI; g.position.set(-ox, 0, W * 0.5 + 0.22); }
    else if (op.wall === 'left') { g.rotation.y = Math.PI / 2; g.position.set(-L * 0.5 - 0.22, 0, -ox); }
    else if (op.wall === 'right') { g.rotation.y = -Math.PI / 2; g.position.set(L * 0.5 + 0.22, 0, ox); }

    openG.add(g);
  });
}

export function updateCalculator() {
  const area = state.L * state.W;
  const wasteArea = area * 1.1;
  const oneTileSqft = mmToFt(state.tileW) * mmToFt(state.tileH);
  const count = Math.ceil(wasteArea / Math.max(0.05, oneTileSqft));

  if ($('calcFloorArea')) $('calcFloorArea').textContent = `${area.toFixed(1)} sq.ft`;
  if ($('calcWastageArea')) $('calcWastageArea').textContent = `${wasteArea.toFixed(1)} sq.ft`;
  if ($('calcTileCount')) $('calcTileCount').textContent = `${count} pcs`;
}

export function updateSummaries() {
  if ($('sumSpace')) $('sumSpace').innerHTML = `${state.L}×${state.W}×${state.H} ft &#9662;`;
  if ($('sumTiles')) $('sumTiles').innerHTML = `${state.tileW}×${state.tileH} mm &#9662;`;
  if ($('sumStyle')) $('sumStyle').innerHTML = `${state.lightMood} &#9662;`;
  if ($('sumObjects')) $('sumObjects').innerHTML = `${state.objects.length} items &#9662;`;
}
