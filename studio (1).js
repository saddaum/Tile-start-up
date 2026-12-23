import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { state, $, clamp, nextId, clampObjectInsideRoom, pushHistory } from './state.js';
import {
  roomG, outsideG, openG, wallMeshes,
  setupEnvironmentAndLights, applyLighting, rebuildRoom, rebuildOpenings
} from './room.js';
import {
  furnG, rebuildFurniture, addObject, syncSelectedObjectUI,
  loadDefaultSample, rotateSelected, deleteSelected
} from './furniture.js';

const canvas = $('threeCanvas');
const wrap = $('canvasWrap');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb6d3ea);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 250);
camera.position.set(14, 15, 18);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 3;
controls.maxDistance = 55;
controls.target.set(0, 2.5, 0);

setupEnvironmentAndLights(scene, renderer);
scene.add(outsideG, roomG, openG, furnG);

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll('.hud-pill[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === mode);
  });

  if (mode === 'top') {
    camera.position.set(0.01, Math.max(state.L, state.W) * 1.45, 0.01);
    controls.target.set(0, 0, 0);
  } else if (mode === 'exterior') {
    camera.position.set(state.L * 1.25, state.H * 1.35, state.W * 1.45);
    controls.target.set(0, state.H * 0.35, 0);
  } else {
    camera.position.set(state.L * 0.85, state.H * 1.45, state.W * 1.25);
    controls.target.set(0, 2.5, 0);
  }
  rebuildRoom(renderer);
}

// Floating mobile UX action bar when an object is selected in Select mode
function injectMobileFloatingBar() {
  if (!wrap || $('floatingObjBar')) return;
  const bar = document.createElement('div');
  bar.id = 'floatingObjBar';
  bar.style.cssText = [
    'position:absolute', 'bottom:44px', 'left:50%', 'transform:translateX(-50%)',
    'display:none', 'align-items:center', 'gap:8px', 'padding:6px 12px',
    'background:rgba(18,20,26,0.92)', 'border:1px solid rgba(230,200,138,0.45)',
    'border-radius:999px', 'z-index:20', 'backdrop-filter:blur(8px)',
    'font-size:12px', 'color:#f5f2eb', 'white-space:nowrap'
  ].join(';');

  bar.innerHTML = `
    <span id="floatingObjLabel" style="font-weight:600;color:#e6c88a;margin-right:4px;">Item</span>
    <button id="floatRotBtn" type="button" style="background:#262a34;color:#fff;border:none;border-radius:999px;padding:4px 10px;font-size:11px;cursor:pointer;">&#8635; 45°</button>
    <button id="floatDelBtn" type="button" style="background:#5c2323;color:#ffd6d6;border:none;border-radius:999px;padding:4px 10px;font-size:11px;cursor:pointer;">Delete</button>
  `;
  wrap.appendChild(bar);

  $('floatRotBtn').addEventListener('click', (e) => { e.stopPropagation(); rotateSelected(45); });
  $('floatDelBtn').addEventListener('click', (e) => { e.stopPropagation(); deleteSelected(); });
}

// Raycasting & Touch/Mouse Object Dragging
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let draggingObj = null;
const dragOffset = new THREE.Vector3();

function updatePointer(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

canvas.addEventListener('pointerdown', (e) => {
  if (!state.selectMode) return;
  updatePointer(e);
  raycaster.setFromCamera(pointer, camera);

  const hits = raycaster.intersectObjects(furnG.children, true);
  if (hits.length > 0) {
    let target = hits[0].object;
    while (target && !target.userData.objId) target = target.parent;
    if (target?.userData.objId) {
      state.selectedId = target.userData.objId;
      draggingObj = state.objects.find((o) => o.id === state.selectedId) || null;
      if (draggingObj) {
        pushHistory();
        const hitPt = new THREE.Vector3();
        raycaster.ray.intersectPlane(floorPlane, hitPt);
        dragOffset.set(draggingObj.x - hitPt.x, 0, draggingObj.z - hitPt.z);
        controls.enabled = false;
        rebuildFurniture();
      }
      return;
    }
  }
  state.selectedId = null;
  rebuildFurniture();
});

canvas.addEventListener('pointermove', (e) => {
  if (!draggingObj) return;
  updatePointer(e);
  raycaster.setFromCamera(pointer, camera);
  const hitPt = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(floorPlane, hitPt)) {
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

// UI Wiring
document.querySelectorAll('.acc-head').forEach((btn) => {
  btn.addEventListener('click', () => {
    const body = $(btn.dataset.acc);
    if (body) body.classList.toggle('open');
  });
});

$('selectModeBtn')?.addEventListener('click', () => {
  state.selectMode = !state.selectMode;
  $('selectModeBtn').classList.toggle('active', state.selectMode);
  const hint = $('canvasHint');
  if (hint) {
    hint.textContent = state.selectMode
      ? 'Tap furniture to select • Drag to move • Use Rotate/Delete below'
      : 'Drag to look around • Pinch/Scroll to zoom • Tap Select to move furniture';
  }
  syncSelectedObjectUI();
});

document.querySelectorAll('.hud-pill[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => setViewMode(btn.dataset.view));
});

$('nightToggleBtn')?.addEventListener('click', () => {
  state.night = !state.night;
  $('nightToggleBtn').classList.toggle('active', state.night);
  applyLighting(scene, renderer);
});

$('snapshotBtn')?.addEventListener('click', () => {
  renderer.render(scene, camera);
  const link = document.createElement('a');
  link.download = `mizaaj-3d-room-${Date.now()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
});

// 01 Space Controls
$('roomPreset')?.addEventListener('change', (e) => {
  const val = e.target.value;
  const presets = {
    living:   { L: 16, W: 12, H: 10 },
    bedroom:  { L: 14, W: 12, H: 10 },
    bathroom: { L: 9,  W: 7,  H: 9  },
    kitchen:  { L: 12, W: 10, H: 10 }
  };
  if (presets[val]) {
    state.roomType = val;
    Object.assign(state, presets[val]);
    if ($('roomLen')) $('roomLen').value = state.L;
    if ($('roomWid')) $('roomWid').value = state.W;
    if ($('roomHei')) $('roomHei').value = state.H;
    rebuildRoom(renderer);
    rebuildFurniture();
  }
});

[['roomLen', 'L', 6, 40], ['roomWid', 'W', 6, 40], ['roomHei', 'H', 7, 16]].forEach(([id, key, min, max]) => {
  $(id)?.addEventListener('input', (e) => {
    state[key] = clamp(parseFloat(e.target.value) || min, min, max);
    rebuildRoom(renderer);
    rebuildFurniture();
  });
});

$('resetSampleBtn')?.addEventListener('click', () => {
  pushHistory();
  loadDefaultSample();
  rebuildRoom(renderer);
});

// 02 Tile Controls
$('tileSize')?.addEventListener('change', (e) => {
  const parts = e.target.value.split('x').map(Number);
  if (parts.length === 2) {
    [state.tileW, state.tileH] = parts;
    rebuildRoom(renderer);
  }
});

[
  ['applyTarget', 'target', 'change'],
  ['tilePattern', 'pattern', 'change'],
  ['tileFinish', 'finish', 'change'],
  ['tileColor', 'tileColor', 'input'],
  ['groutColor', 'groutColor', 'input'],
  ['wallColor', 'wallColor', 'input'],
  ['outsideView', 'outsideView', 'change']
].forEach(([id, key, evt]) => {
  $(id)?.addEventListener(evt, (e) => {
    state[key] = e.target.value;
    if (key === 'outsideView') rebuildOutside(scene);
    else rebuildRoom(renderer);
  });
});

$('groutWidth')?.addEventListener('input', (e) => {
  state.groutMm = parseFloat(e.target.value) || 0;
  if ($('groutVal')) $('groutVal').textContent = `${state.groutMm} mm`;
  rebuildRoom(renderer);
});

$('tileVar')?.addEventListener('input', (e) => {
  state.tileVar = parseInt(e.target.value, 10) || 0;
  if ($('varVal')) $('varVal').textContent = `${state.tileVar}%`;
  rebuildRoom(renderer);
});

$('tilePhotoInput')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      state.photoImg = img;
      if ($('photoPreviewWrap')) $('photoPreviewWrap').style.display = 'flex';
      if ($('photoPreviewImg')) $('photoPreviewImg').src = ev.target.result;
      if ($('photoName')) $('photoName').textContent = file.name;
      rebuildRoom(renderer);
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
});

$('clearPhotoBtn')?.addEventListener('click', () => {
  state.photoImg = null;
  if ($('tilePhotoInput')) $('tilePhotoInput').value = '';
  if ($('photoPreviewWrap')) $('photoPreviewWrap').style.display = 'none';
  rebuildRoom(renderer);
});

// 03 Style & Openings
document.querySelectorAll('.seg-btn[data-mood]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.lightMood = btn.dataset.mood;
    document.querySelectorAll('.seg-btn[data-mood]').forEach((b) => b.classList.toggle('active', b === btn));
    applyLighting(scene, renderer);
  });
});

$('addOpeningBtn')?.addEventListener('click', () => {
  pushHistory();
  const type = $('openingType')?.value || 'window';
  const wall = $('openingWall')?.value || 'back';
  state.openings.push({
    id: nextId(),
    type,
    wall,
    w: type === 'door' ? 3.2 : 4.2,
    h: type === 'door' ? 7.0 : 4.0,
    sill: type === 'door' ? 0 : 3.0,
    offset: 0
  });
  rebuildRoom(renderer);
});

$('clearOpeningsBtn')?.addEventListener('click', () => {
  pushHistory();
  state.openings = [];
  rebuildRoom(renderer);
});

// 04 Furniture Controls
document.querySelectorAll('.furn-btn[data-furn]').forEach((btn) => {
  btn.addEventListener('click', () => {
    pushHistory();
    addObject(btn.dataset.furn, 0, 0, 0);
  });
});

$('rotateObjBtn')?.addEventListener('click', () => rotateSelected(45));
$('deleteObjBtn')?.addEventListener('click', () => deleteSelected());

$('objWidth')?.addEventListener('input', (e) => {
  const obj = state.objects.find((o) => o.id === state.selectedId);
  if (!obj) return;
  obj.w = clamp(parseFloat(e.target.value) || obj.w, 0.8, 14);
  clampObjectInsideRoom(obj);
  rebuildFurniture();
});

$('objDepth')?.addEventListener('input', (e) => {
  const obj = state.objects.find((o) => o.id === state.selectedId);
  if (!obj) return;
  obj.d = clamp(parseFloat(e.target.value) || obj.d, 0.8, 14);
  clampObjectInsideRoom(obj);
  rebuildFurniture();
});

$('objColor')?.addEventListener('input', (e) => {
  const obj = state.objects.find((o) => o.id === state.selectedId);
  if (!obj) return;
  obj.color = e.target.value;
  rebuildFurniture();
});

// Undo / Redo / Save / Load
$('undoBtn')?.addEventListener('click', () => {
  if (!state.undoStack.length) return;
  state.redoStack.push(JSON.stringify({ L: state.L, W: state.W, H: state.H, openings: state.openings, objects: state.objects }));
  Object.assign(state, JSON.parse(state.undoStack.pop()));
  state.selectedId = null;
  rebuildRoom(renderer);
  rebuildFurniture();
});

$('redoBtn')?.addEventListener('click', () => {
  if (!state.redoStack.length) return;
  state.undoStack.push(JSON.stringify({ L: state.L, W: state.W, H: state.H, openings: state.openings, objects: state.objects }));
  Object.assign(state, JSON.parse(state.redoStack.pop()));
  state.selectedId = null;
  rebuildRoom(renderer);
  rebuildFurniture();
});

$('saveDesignBtn')?.addEventListener('click', () => {
  const payload = { ...state, photoImg: null, undoStack: [], redoStack: [] };
  localStorage.setItem('mizaaj_3d_design', JSON.stringify(payload));
  alert('Design saved!');
});

$('loadDesignBtn')?.addEventListener('click', () => {
  const raw = localStorage.getItem('mizaaj_3d_design');
  if (!raw) return alert('No saved design found.');
  Object.assign(state, JSON.parse(raw));
  state.selectedId = null;
  rebuildRoom(renderer);
  rebuildFurniture();
  applyLighting(scene, renderer);
});

// Resize & Render Loop with Cutaway Wall Logic
function resize() {
  if (!wrap) return;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);

function updateDollhouseCutaway() {
  if (state.viewMode !== 'dollhouse') {
    Object.values(wallMeshes).forEach((m) => { if (m) m.visible = true; });
    return;
  }
  const camDir = new THREE.Vector3().subVectors(camera.position, controls.target);
  if (wallMeshes.front) wallMeshes.front.visible = camDir.z < 0.5;
  if (wallMeshes.back)  wallMeshes.back.visible  = camDir.z > -0.5;
  if (wallMeshes.right) wallMeshes.right.visible = camDir.x < 0.5;
  if (wallMeshes.left)  wallMeshes.left.visible  = camDir.x > -0.5;
}

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  updateDollhouseCutaway();
  renderer.render(scene, camera);
}

// Init
injectMobileFloatingBar();
loadDefaultSample();
rebuildRoom(renderer);
applyLighting(scene, renderer);
setViewMode('dollhouse');
resize();
animate();
