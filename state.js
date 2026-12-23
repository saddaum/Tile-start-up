import * as THREE from 'three';

export const $ = (id) => document.getElementById(id);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const mmToFt = (mm) => mm / 304.8;

export const box = (w, h, d, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
};

let uidCounter = 1;
export const nextId = () => 'obj_' + (uidCounter++);

export const state = {
  L: 16,
  W: 12,
  H: 10,
  roomType: 'living',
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
  viewMode: 'dollhouse',
  selectMode: false,
  photoImg: null,
  openings: [],
  objects: [],
  selectedId: null,
  undoStack: [],
  redoStack: []
};

export const FURN_SPECS = {
  sofa:    { name: '3-Seater Sofa',  w: 6.8, h: 2.8, d: 2.9, color: '#6b7280' },
  bed:     { name: 'King Bed',       w: 6.5, h: 3.2, d: 7.0, color: '#8b7355' },
  table:   { name: 'Coffee Table',   w: 3.8, h: 1.4, d: 2.2, color: '#6e4e3d' },
  chair:   { name: 'Lounge Chair',   w: 2.6, h: 2.7, d: 2.6, color: '#9a7b56' },
  plant:   { name: 'Indoor Plant',   w: 1.6, h: 4.2, d: 1.6, color: '#3f6212' },
  cabinet: { name: 'TV / Media Unit',w: 5.5, h: 1.8, d: 1.5, color: '#6e5849' },
  rug:     { name: 'Woven Area Rug', w: 7.5, h: 0.04, d: 5.2, color: '#c4b7a6' }
};

export function getRotatedHalfExtents(w, d, rotRad) {
  const c = Math.abs(Math.cos(rotRad));
  const s = Math.abs(Math.sin(rotRad));
  return {
    hx: (w * c + d * s) * 0.5,
    hz: (w * s + d * c) * 0.5
  };
}

export function clampObjectInsideRoom(obj) {
  const { hx, hz } = getRotatedHalfExtents(obj.w, obj.d, obj.rot || 0);
  const pad = 0.1;
  const maxX = Math.max(0, state.L * 0.5 - hx - pad);
  const maxZ = Math.max(0, state.W * 0.5 - hz - pad);
  obj.x = clamp(obj.x, -maxX, maxX);
  obj.z = clamp(obj.z, -maxZ, maxZ);
}

export function pushHistory() {
  state.undoStack.push(JSON.stringify({
    L: state.L, W: state.W, H: state.H,
    openings: state.openings,
    objects: state.objects
  }));
  if (state.undoStack.length > 25) state.undoStack.shift();
  state.redoStack = [];
}
