import * as THREE from 'three';
import {
  state, $, box, nextId, FURN_SPECS,
  clampObjectInsideRoom, pushHistory
} from './state.js';
import { updateSummaries } from './room.js';

export const furnG = new THREE.Group();

// Soft radial shadow texture placed directly under furniture so nothing looks "floating"
let contactTex = null;
function getContactShadowTex() {
  if (contactTex) return contactTex;
  const cvs = document.createElement('canvas');
  cvs.width = 128;
  cvs.height = 128;
  const ctx = cvs.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  grad.addColorStop(0, 'rgba(15, 18, 24, 0.36)');
  grad.addColorStop(0.65, 'rgba(15, 18, 24, 0.14)');
  grad.addColorStop(1, 'rgba(15, 18, 24, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  contactTex = new THREE.CanvasTexture(cvs);
  return contactTex;
}

function addContactShadow(group, w, d) {
  const mat = new THREE.MeshBasicMaterial({
    map: getContactShadowTex(),
    transparent: true,
    depthWrite: false
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.18, d * 1.18), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.006;
  group.add(plane);
}

export function createFurnitureMesh(obj) {
  const g = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({ color: obj.color, roughness: 0.62 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#3b332e', roughness: 0.5 });
  const lightMat = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#c89d6c', roughness: 0.7 });

  const { w, h, d } = obj;

  if (obj.type === 'rug') {
    const rug = box(w, 0.03, d, mainMat, 0, 0.015, 0);
    const border = box(w * 0.9, 0.035, d * 0.9, lightMat, 0, 0.018, 0);
    rug.receiveShadow = true;
    border.receiveShadow = true;
    g.add(rug, border);
  } else if (obj.type === 'sofa') {
    addContactShadow(g, w, d);
    const legH = 0.22;
    const base = box(w, 0.65, d, mainMat, 0, legH + 0.32, 0);
    const back = box(w, h - 0.85, 0.62, mainMat, 0, legH + 0.65 + (h - 0.85) * 0.5, -d * 0.5 + 0.31);
    const armL = box(0.55, 1.35, d, mainMat, -w * 0.5 + 0.275, legH + 0.67, 0);
    const armR = box(0.55, 1.35, d, mainMat, w * 0.5 - 0.275, legH + 0.67, 0);
    // 3 individual seat cushions + throw pillows
    const seatW = (w - 1.25) / 3;
    [-1, 0, 1].forEach((idx) => {
      const cush = box(seatW - 0.04, 0.32, d - 0.68, mainMat, idx * seatW, legH + 0.78, 0.25);
      cush.castShadow = true;
      g.add(cush);
    });
    const pilL = box(0.75, 0.75, 0.28, accentMat, -w * 0.5 + 0.85, legH + 1.25, -d * 0.5 + 0.75);
    pilL.rotation.z = 0.14;
    const pilR = box(0.75, 0.75, 0.28, lightMat, w * 0.5 - 0.85, legH + 1.25, -d * 0.5 + 0.75);
    pilR.rotation.z = -0.14;
    g.add(base, back, armL, armR, pilL, pilR);
  } else if (obj.type === 'bed') {
    addContactShadow(g, w, d);
    const frame = box(w, 0.85, d, darkMat, 0, 0.425, 0);
    const mattress = box(w - 0.28, 0.62, d - 0.35, lightMat, 0, 1.12, 0.1);
    const duvet = box(w - 0.22, 0.65, d * 0.56, accentMat, 0, 1.13, d * 0.18);
    const head = box(w + 0.16, h, 0.34, mainMat, 0, h * 0.5, -d * 0.5 + 0.17);
    const pil1 = box(w * 0.34, 0.32, 0.85, lightMat, -w * 0.22, 1.54, -d * 0.5 + 0.9);
    const pil2 = box(w * 0.34, 0.32, 0.85, lightMat, w * 0.22, 1.54, -d * 0.5 + 0.9);
    g.add(frame, mattress, duvet, head, pil1, pil2);
  } else if (obj.type === 'table') {
    addContactShadow(g, w, d);
    const top = box(w, 0.14, d, mainMat, 0, h - 0.07, 0);
    const shelf = box(w - 0.45, 0.08, d - 0.45, darkMat, 0, 0.42, 0);
    g.add(top, shelf);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      g.add(box(0.16, h - 0.14, 0.16, darkMat, sx * (w * 0.5 - 0.2), (h - 0.14) * 0.5, sz * (d * 0.5 - 0.2)));
    });
  } else if (obj.type === 'chair') {
    addContactShadow(g, w, d);
    const seat = box(w, 0.52, d, mainMat, 0, 0.72, 0);
    const back = box(w, h - 0.95, 0.42, mainMat, 0, 0.95 + (h - 0.95) * 0.5, -d * 0.5 + 0.21);
    const pil = box(w * 0.52, 0.55, 0.24, lightMat, 0, 1.25, -d * 0.5 + 0.55);
    g.add(seat, back, pil);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      g.add(box(0.14, 0.5, 0.14, darkMat, sx * (w * 0.5 - 0.2), 0.25, sz * (d * 0.5 - 0.2)));
    });
  } else if (obj.type === 'plant') {
    addContactShadow(g, w, d);
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(w * 0.34, w * 0.26, h * 0.32, 18),
      lightMat
    );
    pot.position.y = h * 0.16;
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.08, h * 0.35, 10),
      darkMat
    );
    stem.position.y = h * 0.42;
    const leaves = new THREE.Mesh(new THREE.DodecahedronGeometry(w * 0.46, 1), mainMat);
    leaves.position.y = h * 0.68;
    const topLeaf = new THREE.Mesh(new THREE.DodecahedronGeometry(w * 0.32, 1), mainMat);
    topLeaf.position.set(0.15, h * 0.84, -0.1);
    g.add(pot, stem, leaves, topLeaf);
  } else {
    // TV / Media Unit with sleek screen & legs
    addContactShadow(g, w, d);
    const body = box(w, h - 0.25, d, mainMat, 0, 0.25 + (h - 0.25) * 0.5, 0);
    const drawerLine = box(w - 0.16, 0.03, d + 0.02, darkMat, 0, 0.25 + (h - 0.25) * 0.5, 0);
    const screenMat = new THREE.MeshStandardMaterial({ color: '#14171c', roughness: 0.15, metalness: 0.4 });
    const tvStand = box(1.2, 0.32, 0.35, darkMat, 0, h + 0.16, 0);
    const tvScreen = box(w * 0.76, 2.35, 0.10, screenMat, 0, h + 1.48, 0);
    const tvFrame = box(w * 0.78, 2.43, 0.08, darkMat, 0, h + 1.48, -0.02);
    g.add(body, drawerLine, tvStand, tvScreen, tvFrame);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      g.add(box(0.14, 0.25, 0.14, darkMat, sx * (w * 0.5 - 0.22), 0.125, sz * (d * 0.5 - 0.22)));
    });
  }

  g.traverse((child) => {
    if (child.isMesh && child.material?.transparent !== true) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  if (obj.id === state.selectedId) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(w, d) * 0.54, Math.max(w, d) * 0.60, 36),
      new THREE.MeshBasicMaterial({ color: 0xe6c88a, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    g.add(ring);
  }

  clampObjectInsideRoom(obj);
  g.position.set(obj.x, 0, obj.z);
  g.rotation.y = obj.rot || 0;
  g.userData.objId = obj.id;
  return g;
}

export function rebuildFurniture() {
  furnG.clear();
  state.objects.forEach((obj) => furnG.add(createFurnitureMesh(obj)));
  syncSelectedObjectUI();
  updateSummaries();
}

export function addObject(type, x = 0, z = 0, rot = 0) {
  const spec = FURN_SPECS[type];
  if (!spec) return;
  const obj = {
    id: nextId(),
    type,
    name: spec.name,
    w: spec.w,
    h: spec.h,
    d: spec.d,
    color: spec.color,
    x,
    z,
    rot
  };
  clampObjectInsideRoom(obj);
  state.objects.push(obj);
  state.selectedId = obj.id;
  rebuildFurniture();
}

export function syncSelectedObjectUI() {
  const obj = state.objects.find((o) => o.id === state.selectedId);
  const ctrl = $('selectedObjControls');
  const floatingBar = $('floatingObjBar');

  if (!obj) {
    if (ctrl) ctrl.style.display = 'none';
    if (floatingBar) floatingBar.style.display = 'none';
    return;
  }

  if (ctrl) ctrl.style.display = 'block';
  if ($('selectedObjName')) $('selectedObjName').textContent = obj.name;
  if ($('objWidth')) $('objWidth').value = obj.w;
  if ($('objDepth')) $('objDepth').value = obj.d;
  if ($('objColor')) $('objColor').value = obj.color;

  if (floatingBar) {
    floatingBar.style.display = state.selectMode ? 'flex' : 'none';
    const lbl = $('floatingObjLabel');
    if (lbl) lbl.textContent = obj.name;
  }
}

export function loadDefaultSample() {
  const { L, W, roomType } = state;
  state.openings = [
    { id: nextId(), type: 'window', wall: 'back', w: 4.5, h: 4.2, sill: 3.0, offset: -L * 0.2 },
    { id: nextId(), type: 'door', wall: 'back', w: 3.2, h: 7.0, sill: 0, offset: L * 0.26 }
  ];
  state.objects = [];

  if (roomType === 'bedroom') {
    addObject('rug', 0, 0.5, 0);
    addObject('bed', -L * 0.16, -W * 0.14, 0);
    addObject('cabinet', L * 0.28, W * 0.12, -Math.PI / 2);
    addObject('plant', L * 0.36, -W * 0.34, 0);
  } else if (roomType === 'bathroom') {
    addObject('cabinet', -L * 0.22, -W * 0.28, 0);
    addObject('plant', L * 0.32, -W * 0.32, 0);
  } else {
    // Living / Kitchen / Custom
    addObject('rug', -0.4, 0.4, 0);
    addObject('sofa', -L * 0.22, W * 0.08, Math.PI / 2);
    addObject('table', -0.2, W * 0.08, 0);
    addObject('cabinet', L * 0.32, W * 0.08, -Math.PI / 2);
    addObject('plant', L * 0.36, -W * 0.34, 0);
  }

  state.selectedId = null;
  rebuildFurniture();
}

export function rotateSelected(stepDeg = 45) {
  const obj = state.objects.find((o) => o.id === state.selectedId);
  if (!obj) return;
  pushHistory();
  obj.rot = ((obj.rot || 0) + (stepDeg * Math.PI) / 180) % (Math.PI * 2);
  clampObjectInsideRoom(obj);
  rebuildFurniture();
}

export function deleteSelected() {
  if (!state.selectedId) return;
  pushHistory();
  state.objects = state.objects.filter((o) => o.id !== state.selectedId);
  state.selectedId = null;
  rebuildFurniture();
}
