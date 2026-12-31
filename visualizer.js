// MIZAAJ Spaces — room visualizer page logic (v2).
// AI detection runs fully in the browser (Transformers.js WASM); rendering is in engine.js.

import {
  seedsFromSegmentOutputs, buildAutoSurfaces, tileRenderConfig, buildTexturePyramid,
  renderSurfaces, setSurfaceQuad, resetSurface, refreshSurfaceLighting
} from './engine.js';

const TF_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';
const SEG_MODEL = 'Xenova/segformer-b2-finetuned-ade-512-512';
const DEPTH_MODEL = 'Rishabh12j/depth-anything-v2-metric-indoor-small-ONNX';
const MAX_SIDE = 900;
const SEG_SIZE = 512;
const DEPTH_SHORT = 364;
const BRUSH_BASE_WIDTH = 900;

const SAMPLES = [
  { key: 'living-room', label: 'Living Room', src: 'rooms/living-room.jpg' },
  { key: 'bedroom', label: 'Bedroom', src: 'rooms/bedroom.jpg' },
  { key: 'lounge', label: 'Lounge', src: 'rooms/lounge.jpg' }
];

const DEFAULT_TILES = { floor: 'scandinavian-oak-plank', wall: 'statuario-royal-vein' };

// Common Indian / showroom tile sizes (mm). Catalog sizes stay first & default.
const SIZE_PRESETS = [
  { w: 600, h: 600, pattern: 'grid', label: '600 × 600 mm (2×2 ft)' },
  { w: 600, h: 1200, pattern: 'grid', label: '600 × 1200 mm (2×4 ft)' },
  { w: 300, h: 600, pattern: 'grid', label: '300 × 600 mm (1×2 ft)' },
  { w: 300, h: 300, pattern: 'grid', label: '300 × 300 mm (1×1 ft)' },
  { w: 800, h: 800, pattern: 'grid', label: '800 × 800 mm' },
  { w: 800, h: 1600, pattern: 'grid', label: '800 × 1600 mm' },
  { w: 200, h: 1200, pattern: 'brick', label: '200 × 1200 mm plank' }
];

const $ = (id) => document.getElementById(id);
const canvas = $('preview');
const ctx = canvas.getContext('2d');
const overlay = $('overlay');
const overlayCtx = overlay.getContext('2d');
const maskCanvas = document.createElement('canvas');
const maskCtx = maskCanvas.getContext('2d');
const tmpCanvas = document.createElement('canvas');
const tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true });

let catalog = [];
let tf = null;
let segPipe = null, depthPipe = null;
let modelsPromise = null;
let current = null;
let lighting = null;
let scene = []; // [{ id, label, kind, surf, state, maskVersion }]
let activeId = null;
let showMode = 'all';
let editMode = 'none';
let brushPx = 56;
let generation = 0;
let renderSeq = 0;
let renderTimer = 0;
let rendering = false;
let renderQueued = false;
let pendingDeepLink = null;

let groutMode = 'default';
let variation = 0.35;
let patternMode = 'default';

const texCache = new Map();
const detectCache = new Map();
const tileScroll = new Map();

let overlayPending = false;
let maskBuiltFor = null;
let maskBuiltVersion = -1;
let cursorX = -1, cursorY = -1;
let dragHandle = -1;
let painting = false;
let lastPaint = null;

// -------------------------------------------------------------------- helpers

function setStatus(text) {
  const pill = $('statusPill');
  if (!text) { pill.hidden = true; return; }
  $('statusText').textContent = text;
  pill.hidden = false;
}

function showNotice(text, isError) {
  const el = $('notice');
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.className = 'notice' + (isError ? ' error' : '');
  el.hidden = false;
}

function getTile(id) {
  return catalog.find((t) => t.id === id) || null;
}

function tilesFor(kind) {
  return catalog.filter((t) => t.surfaces.includes(kind));
}

function sizeKeyOf(s) {
  return `${s.w}x${s.h}x${s.pattern || 'grid'}`;
}

function parseSizeKey(key) {
  const [w, h, pattern] = String(key).split('x');
  return { w: Number(w) || 600, h: Number(h) || 600, pattern: pattern || 'grid' };
}

function defaultState(kind, tileId) {
  const list = tilesFor(kind);
  let tile = tileId ? getTile(tileId) : null;
  if (!tile || !tile.surfaces.includes(kind)) {
    tile = list.find((t) => t.id === DEFAULT_TILES[kind]) || list[0] || null;
  }
  const first = tile && tile.sizes && tile.sizes[0] ? tile.sizes[0] : { w: 600, h: 1200, pattern: 'grid' };
  return {
    tileId: tile ? tile.id : null,
    sizeKey: sizeKeyOf(first),
    customW: first.w,
    customH: first.h,
    scale: 1
  };
}

function sizeOptionsFor(tile) {
  const opts = [];
  const seen = new Set();
  const push = (s, label) => {
    const key = sizeKeyOf(s);
    if (seen.has(key)) return;
    seen.add(key);
    opts.push({ key, w: s.w, h: s.h, pattern: s.pattern || 'grid', label });
  };
  for (const s of tile.sizes || []) push(s, s.label || `${s.w} × ${s.h} mm`);
  for (const s of SIZE_PRESETS) push(s, s.label);
  return opts;
}

function resolvedSize(entry) {
  const tile = getTile(entry.state.tileId);
  if (entry.state.sizeKey === 'custom') {
    const w = Math.min(5000, Math.max(50, Number(entry.state.customW) || 600));
    const h = Math.min(5000, Math.max(50, Number(entry.state.customH) || 600));
    return { w, h, pattern: 'grid', label: `${w} × ${h} mm` };
  }
  const parsed = parseSizeKey(entry.state.sizeKey);
  let label = `${parsed.w} × ${parsed.h} mm`;
  if (tile) {
    const found = sizeOptionsFor(tile).find((o) => o.key === entry.state.sizeKey);
    if (found) label = found.label;
  }
  return { ...parsed, label };
}

function activeEntry() {
  return scene.find((e) => e.id === activeId) || null;
}

function visibleEntries() {
  if (showMode === 'floor') return scene.filter((e) => e.kind === 'floor');
  if (showMode === 'walls') return scene.filter((e) => e.kind === 'wall');
  return scene;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Photo load nahi ho payi.'));
    img.src = src;
  });
}

async function openPhoto(source) {
  let drawable, w, h, objectUrl = null;
  if (source.file) {
    try {
      drawable = await createImageBitmap(source.file);
      w = drawable.width; h = drawable.height;
    } catch {
      objectUrl = URL.createObjectURL(source.file);
      drawable = await loadImage(objectUrl);
      w = drawable.naturalWidth; h = drawable.naturalHeight;
    }
  } else {
    drawable = await loadImage(source.src);
    w = drawable.naturalWidth; h = drawable.naturalHeight;
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * scale));
  tmpCanvas.width = W; tmpCanvas.height = H;
  tmpCtx.imageSmoothingEnabled = true;
  tmpCtx.imageSmoothingQuality = 'high';
  tmpCtx.drawImage(drawable, 0, 0, W, H);
  const imageData = tmpCtx.getImageData(0, 0, W, H);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  return { drawable, W, H, baseData: new Uint8ClampedArray(imageData.data) };
}

function toRawImage(drawable, w, h) {
  tmpCanvas.width = w; tmpCanvas.height = h;
  tmpCtx.imageSmoothingEnabled = true;
  tmpCtx.imageSmoothingQuality = 'high';
  tmpCtx.drawImage(drawable, 0, 0, w, h);
  const d = tmpCtx.getImageData(0, 0, w, h).data;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) {
    rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2];
  }
  return new tf.RawImage(rgb, w, h, 3);
}

// ----------------------------------------------------------------- AI models

async function ensureModels(gen) {
  if (segPipe && depthPipe) return;
  if (!modelsPromise) {
    modelsPromise = (async () => {
      if (typeof WebAssembly === 'undefined') throw new Error('Is browser mein AI support (WebAssembly) nahi hai.');
      setStatus('Loading AI runtime…');
      tf = await import(TF_CDN);
      tf.env.allowLocalModels = false;
      const tracker = (name) => {
        const files = new Map();
        return (p) => {
          if (p.status === 'progress' && p.file && typeof p.progress === 'number') {
            files.set(p.file, p.progress);
            let sum = 0;
            for (const v of files.values()) sum += v;
            const pct = Math.min(99, Math.round(sum / Math.max(1, files.size)));
            setStatus(`${name}… ${pct}% (one-time download ~55 MB)`);
          } else if (p.status === 'ready') {
            setStatus(`${name}… ready`);
          }
        };
      };
      segPipe = await tf.pipeline('image-segmentation', SEG_MODEL, {
        dtype: 'q8', device: 'wasm', progress_callback: tracker('Loading room understanding AI')
      });
      depthPipe = await tf.pipeline('depth-estimation', DEPTH_MODEL, {
        dtype: 'q8', device: 'wasm', progress_callback: tracker('Loading room depth AI')
      });
    })().catch((err) => { modelsPromise = null; throw err; });
  }
  await modelsPromise;
}

async function detectRoom(photo, source, gen) {
  const cacheKey = source.cacheKey;
  if (cacheKey && detectCache.has(cacheKey)) {
    setStatus('Using saved AI detection…');
    return detectCache.get(cacheKey);
  }
  await ensureModels(gen);
  if (gen !== generation) return null;

  setStatus('Understanding room: floor, walls & furniture…');
  const segOut = await segPipe(toRawImage(photo.drawable, SEG_SIZE, SEG_SIZE));
  if (gen !== generation) return null;
  const seeds = seedsFromSegmentOutputs(segOut) || {
    wallSeed: new Uint8Array(SEG_SIZE * SEG_SIZE),
    floorSeed: new Uint8Array(SEG_SIZE * SEG_SIZE),
    excludeSeed: null,
    seedW: SEG_SIZE, seedH: SEG_SIZE
  };

  setStatus('Estimating room depth…');
  let dW = DEPTH_SHORT;
  let dH = Math.max(14, Math.round((DEPTH_SHORT * photo.H) / photo.W / 14) * 14);
  if (dH > 518) {
    dH = 518;
    dW = Math.max(14, Math.round((518 * photo.W) / photo.H / 14) * 14);
  }
  const imageProcessor = depthPipe.processor?.components?.image_processor || depthPipe.processor?.image_processor;
  if (imageProcessor) imageProcessor.size = { height: dH, width: dW };
  const depthOut = await depthPipe(toRawImage(photo.drawable, dW, dH));
  if (gen !== generation) return null;
  const pred = depthOut.predicted_depth;
  const depthDims = pred.dims;
  const depthH = depthDims[depthDims.length - 2];
  const depthW = depthDims[depthDims.length - 1];
  const depth = pred.data instanceof Float32Array ? pred.data : Float32Array.from(pred.data);

  const result = { ...seeds, depth, depthW, depthH };
  if (cacheKey) detectCache.set(cacheKey, result);
  return result;
}

// --------------------------------------------------------------- scene build

function applyDeepLinkToScene() {
  if (!pendingDeepLink) return;
  const { tileId, surface } = pendingDeepLink;
  pendingDeepLink = null;
  const tile = getTile(tileId);
  if (!tile) return;
  const can = (kind) => tile.surfaces.includes(kind);
  const apply = (entry) => {
    if (can(entry.kind)) entry.state = defaultState(entry.kind, tile.id);
  };
  if (surface === 'floor' && can('floor')) {
    scene.filter((e) => e.kind === 'floor').forEach(apply);
  } else if (surface === 'wall' && can('wall')) {
    scene.filter((e) => e.kind === 'wall').forEach(apply);
  } else {
    scene.filter((e) => can(e.kind)).forEach(apply);
  }
}

function buildScene(photo, det, gen) {
  setStatus('Mapping tiles in perspective…');
  const built = buildAutoSurfaces({
    baseData: photo.baseData, width: photo.W, height: photo.H,
    wallSeed: det.wallSeed, floorSeed: det.floorSeed, excludeSeed: det.excludeSeed, seedW: det.seedW, seedH: det.seedH,
    depth: det.depth, depthW: det.depthW, depthH: det.depthH
  });
  if (gen !== generation) return false;
  lighting = built.lighting;
  scene = [];
  if (built.floor) {
    scene.push({
      id: 'floor', label: 'Floor', kind: 'floor', surf: built.floor,
      state: defaultState('floor'), maskVersion: 0
    });
  }
  built.walls.forEach((w, i) => {
    scene.push({
      id: `wall${i + 1}`, label: `Wall ${i + 1}`, kind: 'wall', surf: w,
      state: defaultState('wall'), maskVersion: 0
    });
  });
  if (!scene.length) return false;
  applyDeepLinkToScene();
  activeId = (scene.find((e) => e.kind === 'floor') || scene[0]).id;
  showMode = 'all';
  editMode = 'none';
  maskBuiltFor = null;
  maskBuiltVersion = -1;
  $('controlsSteps').hidden = false;
  $('editHint').hidden = false;
  renderSurfaceTabs();
  updateShowUI();
  renderTilePicker();
  updateEditUI();
  updateDetectSummary();
  requestOverlay();
  return true;
}

function updateDetectSummary() {
  const el = $('detectSummary');
  const floor = scene.filter((e) => e.kind === 'floor').length;
  const walls = scene.filter((e) => e.kind === 'wall').length;
  const bits = [];
  if (floor) bits.push('<span class="det ok">Floor detected</span>');
  else bits.push('<span class="det miss">Floor not found</span>');
  if (walls) bits.push(`<span class="det ok">${walls === 1 ? 'Wall' : walls + ' walls'} detected</span>`);
  else bits.push('<span class="det miss">Wall not found</span>');
  el.innerHTML = bits.join('');
  el.hidden = false;
}

// -------------------------------------------------------------------- UI: surfaces & tiles

function renderSurfaceTabs() {
  const holder = $('surfaceTabs');
  holder.innerHTML = '';
  for (const entry of scene) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'surface-tab' + (entry.id === activeId ? ' active' : '');
    b.dataset.surface = entry.id;
    b.textContent = entry.label;
    b.setAttribute('aria-pressed', String(entry.id === activeId));
    b.addEventListener('click', () => setActiveSurface(entry.id));
    holder.append(b);
  }
}

function setActiveSurface(id) {
  if (!scene.some((e) => e.id === id)) return;
  activeId = id;
  dragHandle = -1;
  if (painting) painting = false;
  renderSurfaceTabs();
  renderTilePicker();
  updateEditUI();
  requestOverlay();
}

function updateShowUI() {
  const hasFloor = scene.some((e) => e.kind === 'floor');
  const hasWalls = scene.some((e) => e.kind === 'wall');
  if (showMode === 'floor' && !hasFloor) showMode = 'all';
  if (showMode === 'walls' && !hasWalls) showMode = 'all';
  document.querySelectorAll('#showGroup [data-show]').forEach((btn) => {
    const mode = btn.dataset.show;
    btn.disabled = (mode === 'floor' && !hasFloor) || (mode === 'walls' && !hasWalls);
    btn.classList.toggle('active', mode === showMode);
  });
}

function setShowMode(mode) {
  showMode = mode;
  updateShowUI();
  // If the active surface is hidden, switch to a visible one.
  const visible = visibleEntries();
  if (visible.length && !visible.some((e) => e.id === activeId)) {
    setActiveSurface(visible[0].id);
  }
  updateEnquiryLink();
  scheduleRender();
  requestOverlay();
}

function renderTilePicker() {
  const entry = activeEntry();
  const holder = $('tileStrip');
  if (!entry) { holder.innerHTML = ''; return; }
  const list = tilesFor(entry.kind);
  if (!list.length) { holder.innerHTML = ''; return; }
  if (!list.some((t) => t.id === entry.state.tileId)) {
    entry.state = defaultState(entry.kind);
  }
  $('tileLabel').textContent = `${entry.label} tile`;

  holder.innerHTML = '';
  for (const t of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile-opt' + (t.id === entry.state.tileId ? ' active' : '');
    b.dataset.tile = t.id;
    b.title = `${t.name} (${t.code})`;
    b.setAttribute('aria-pressed', String(t.id === entry.state.tileId));
    const img = document.createElement('img');
    img.src = t.image; img.alt = ''; img.loading = 'lazy';
    const span = document.createElement('span');
    span.textContent = t.name;
    b.append(img, span);
    b.addEventListener('click', () => {
      const first = t.sizes && t.sizes[0] ? t.sizes[0] : { w: 600, h: 1200, pattern: 'grid' };
      entry.state.tileId = t.id;
      entry.state.sizeKey = sizeKeyOf(first);
      entry.state.customW = first.w;
      entry.state.customH = first.h;
      renderTilePicker();
      updateEnquiryLink();
      scheduleRender();
    });
    holder.append(b);
  }
  holder.scrollLeft = tileScroll.get(entry.id) || 0;
  holder.onscroll = () => tileScroll.set(entry.id, holder.scrollLeft);

  renderSizeOptions(entry);
}

function renderSizeOptions(entry) {
  const tile = getTile(entry.state.tileId);
  const sel = $('sizeSel');
  sel.innerHTML = '';
  if (!tile) return;
  const opts = sizeOptionsFor(tile);
  for (const o of opts) {
    const el = document.createElement('option');
    el.value = o.key;
    el.textContent = o.label;
    sel.append(el);
  }
  const custom = document.createElement('option');
  custom.value = 'custom';
  custom.textContent = 'Custom size (mm)…';
  sel.append(custom);
  if (entry.state.sizeKey !== 'custom' && !opts.some((o) => o.key === entry.state.sizeKey)) {
    entry.state.sizeKey = opts[0].key;
  }
  sel.value = entry.state.sizeKey;
  $('customW').value = String(entry.state.customW);
  $('customH').value = String(entry.state.customH);
  $('scaleRange').value = String(Math.round(entry.state.scale * 100));
  $('scaleVal').textContent = `${Math.round(entry.state.scale * 100)}%`;
  syncCustomDims();
}

function syncCustomDims() {
  const entry = activeEntry();
  $('customDims').hidden = !entry || entry.state.sizeKey !== 'custom';
}

// -------------------------------------------------------------------- editing UI

function brushRadiusPx() {
  const W = current ? current.W : BRUSH_BASE_WIDTH;
  return Math.max(2, (brushPx * (W / BRUSH_BASE_WIDTH)) / 2);
}

function updateEditUI() {
  const hasActive = !!activeEntry();
  document.querySelectorAll('#editToolbar [data-mode]').forEach((b) => {
    const on = b.dataset.mode === editMode && hasActive;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = !hasActive;
  });
  $('resetSurfaceBtn').disabled = !hasActive;
  $('brushRange').disabled = !(editMode === 'erase' || editMode === 'add');
  const wrap = $('canvasWrap');
  wrap.classList.toggle('editing', editMode !== 'none' && hasActive);
  wrap.classList.toggle('mode-corners', editMode === 'corners');
  wrap.classList.toggle('mode-brush', editMode === 'erase' || editMode === 'add');
  const hint = $('editHint');
  if (editMode === 'corners') hint.textContent = 'Corner handles drag karke tile perspective theek karo.';
  else if (editMode === 'erase') hint.textContent = 'Photo par paint karke selected surface se tile hatao.';
  else if (editMode === 'add') hint.textContent = 'Photo par paint karke selected surface mein tile add karo.';
  else hint.textContent = 'Auto-detect galat ho to Adjust Corners ya Erase/Add use karo; Reset se auto wapas.';
}

function setEditMode(mode) {
  editMode = editMode === mode ? 'none' : mode;
  dragHandle = -1;
  painting = false;
  lastPaint = null;
  if (editMode === 'none') { cursorX = -1; cursorY = -1; }
  updateEditUI();
  requestOverlay();
}

function resetActiveSurface() {
  const entry = activeEntry();
  if (!entry || !current || !lighting) return;
  resetSurface(entry.surf, lighting, current.W, current.H);
  entry.maskVersion++;
  requestOverlay();
  scheduleRender();
}

// -------------------------------------------------------------------- overlay

function requestOverlay() {
  if (overlayPending) return;
  overlayPending = true;
  requestAnimationFrame(() => {
    overlayPending = false;
    drawOverlay();
  });
}

function clearOverlay() {
  if (!overlay.width || !overlay.height) return;
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
}

function buildMaskTint(entry) {
  const W = current.W, H = current.H, N = W * H;
  const data = new Uint8ClampedArray(N * 4);
  const alpha = entry.surf.alpha;
  for (let i = 0; i < N; i++) {
    const a = alpha[i];
    if (a <= 0.02) continue;
    const o = i * 4;
    data[o] = 212; data[o + 1] = 175; data[o + 2] = 55;
    data[o + 3] = Math.round(Math.min(1, a) * 92);
  }
  if (maskCanvas.width !== W || maskCanvas.height !== H) {
    maskCanvas.width = W; maskCanvas.height = H;
  }
  maskCtx.putImageData(new ImageData(data, W, H), 0, 0);
  maskBuiltFor = entry.id;
  maskBuiltVersion = entry.maskVersion;
}

function drawOverlay() {
  if (!current) { clearOverlay(); return; }
  const entry = activeEntry();
  overlayCtx.clearRect(0, 0, current.W, current.H);
  if (!entry || editMode === 'none') return;

  if (maskBuiltFor !== entry.id || maskBuiltVersion !== entry.maskVersion) {
    buildMaskTint(entry);
  }
  overlayCtx.drawImage(maskCanvas, 0, 0);

  const rect = overlay.getBoundingClientRect();
  const sx = rect.width ? current.W / rect.width : 1;
  const quad = entry.surf.quad;
  overlayCtx.save();
  overlayCtx.lineJoin = 'round';
  overlayCtx.beginPath();
  overlayCtx.moveTo(quad[0].x, quad[0].y);
  for (let i = 1; i < 4; i++) overlayCtx.lineTo(quad[i].x, quad[i].y);
  overlayCtx.closePath();
  overlayCtx.lineWidth = 4 * sx;
  overlayCtx.strokeStyle = 'rgba(11,13,16,0.65)';
  overlayCtx.stroke();
  overlayCtx.lineWidth = 2 * sx;
  overlayCtx.strokeStyle = '#d4af37';
  overlayCtx.stroke();

  if (editMode === 'corners') {
    for (let i = 0; i < 4; i++) {
      const r = (dragHandle === i ? 11 : 9) * sx;
      overlayCtx.beginPath();
      overlayCtx.arc(quad[i].x, quad[i].y, r, 0, Math.PI * 2);
      overlayCtx.fillStyle = '#f5f2eb';
      overlayCtx.fill();
      overlayCtx.lineWidth = 2.5 * sx;
      overlayCtx.strokeStyle = '#d4af37';
      overlayCtx.stroke();
      overlayCtx.beginPath();
      overlayCtx.arc(quad[i].x, quad[i].y, r * 0.35, 0, Math.PI * 2);
      overlayCtx.fillStyle = '#111316';
      overlayCtx.fill();
    }
  } else if ((editMode === 'erase' || editMode === 'add') && cursorX >= 0) {
    const r = brushRadiusPx();
    overlayCtx.beginPath();
    overlayCtx.arc(cursorX, cursorY, r, 0, Math.PI * 2);
    overlayCtx.fillStyle = editMode === 'add' ? 'rgba(212,175,55,0.16)' : 'rgba(255,107,107,0.14)';
    overlayCtx.fill();
    overlayCtx.lineWidth = 3 * sx;
    overlayCtx.strokeStyle = 'rgba(11,13,16,0.6)';
    overlayCtx.stroke();
    overlayCtx.lineWidth = 1.6 * sx;
    overlayCtx.strokeStyle = editMode === 'add' ? '#d4af37' : '#ff9d9d';
    overlayCtx.stroke();
  }
  overlayCtx.restore();
}

function eventToImage(e) {
  const rect = overlay.getBoundingClientRect();
  const W = current.W, H = current.H;
  const x = ((e.clientX - rect.left) * W) / Math.max(1, rect.width);
  const y = ((e.clientY - rect.top) * H) / Math.max(1, rect.height);
  return { x, y, sx: rect.width ? W / rect.width : 1 };
}

function stampCircle(entry, cx, cy, r, add) {
  const W = current.W, H = current.H;
  const alpha = entry.surf.alpha;
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const d = Math.hypot(dx, dy);
      if (d >= r + 0.5) continue;
      const cov = d <= r ? 1 : 0;
      const i = y * W + x;
      if (add) {
        if (cov > alpha[i]) alpha[i] = cov;
      } else {
        alpha[i] *= 1 - cov;
        if (alpha[i] < 0.004) alpha[i] = 0;
      }
    }
  }
}

function stampLine(entry, x0, y0, x1, y1, add) {
  const r = brushRadiusPx();
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.75, r * 0.35)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    stampCircle(entry, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, add);
  }
  entry.maskVersion++;
  requestOverlay();
  scheduleRender();
}

overlay.addEventListener('pointerdown', (e) => {
  if (!current) return;
  const entry = activeEntry();
  if (!entry || editMode === 'none') return;
  const pos = eventToImage(e);
  if (editMode === 'corners') {
    const hit = 20 * pos.sx;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < 4; i++) {
      const q = entry.surf.quad[i];
      const d = Math.hypot(q.x - pos.x, q.y - pos.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (bestD <= hit) {
      dragHandle = best;
      overlay.setPointerCapture(e.pointerId);
      e.preventDefault();
      requestOverlay();
    }
  } else if (editMode === 'erase' || editMode === 'add') {
    painting = true;
    cursorX = pos.x; cursorY = pos.y;
    lastPaint = { x: pos.x, y: pos.y };
    overlay.setPointerCapture(e.pointerId);
    e.preventDefault();
    stampLine(entry, pos.x, pos.y, pos.x, pos.y, editMode === 'add');
  }
});

overlay.addEventListener('pointermove', (e) => {
  if (!current) return;
  const entry = activeEntry();
  if (!entry || editMode === 'none') return;
  const pos = eventToImage(e);
  if (editMode === 'corners') {
    if (dragHandle >= 0) {
      const x = Math.max(0, Math.min(current.W, pos.x));
      const y = Math.max(0, Math.min(current.H, pos.y));
      const quad = entry.surf.quad.map((q, i) => (i === dragHandle ? { x, y } : { x: q.x, y: q.y }));
      if (setSurfaceQuad(entry.surf, quad)) scheduleRender();
      requestOverlay();
    }
  } else if (editMode === 'erase' || editMode === 'add') {
    cursorX = pos.x; cursorY = pos.y;
    if (painting) {
      const x = Math.max(0, Math.min(current.W, pos.x));
      const y = Math.max(0, Math.min(current.H, pos.y));
      const from = lastPaint || { x, y };
      stampLine(entry, from.x, from.y, x, y, editMode === 'add');
      lastPaint = { x, y };
    } else {
      requestOverlay();
    }
  }
});

function finishPointer(e) {
  if (!current) return;
  const entry = activeEntry();
  if (dragHandle >= 0) {
    dragHandle = -1;
    requestOverlay();
  }
  if (painting) {
    painting = false;
    lastPaint = null;
    if (entry && lighting) refreshSurfaceLighting(entry.surf, lighting, current.W, current.H);
    scheduleRender();
  }
  if (overlay.hasPointerCapture && overlay.hasPointerCapture(e.pointerId)) {
    overlay.releasePointerCapture(e.pointerId);
  }
  requestOverlay();
}
overlay.addEventListener('pointerup', finishPointer);
overlay.addEventListener('pointercancel', finishPointer);
overlay.addEventListener('pointerleave', () => {
  if (!painting && dragHandle < 0) {
    cursorX = -1; cursorY = -1;
    requestOverlay();
  }
});

// -------------------------------------------------------------------- rendering

async function getTexture(tile) {
  if (texCache.has(tile.id)) return texCache.get(tile.id);
  const img = await loadImage(tile.image);
  tmpCanvas.width = 512; tmpCanvas.height = 512;
  tmpCtx.imageSmoothingQuality = 'high';
  tmpCtx.drawImage(img, 0, 0, 512, 512);
  const data = tmpCtx.getImageData(0, 0, 512, 512).data;
  const tex = buildTexturePyramid(data, 512, 512);
  texCache.set(tile.id, tex);
  return tex;
}

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(doRender, 30);
}

async function doRender() {
  if (!current || !scene.length) return;
  if (rendering) { renderQueued = true; return; }
  rendering = true;
  const photo = current;
  const seq = ++renderSeq;
  try {
    const layers = [];
    for (const entry of visibleEntries()) {
      if (!entry.surf || !entry.state.tileId) continue;
      const tile = getTile(entry.state.tileId);
      if (!tile) continue;
      const tex = await getTexture(tile);
      if (seq !== renderSeq || current !== photo) return;
      const size = resolvedSize(entry);
      const cfg = tileRenderConfig(tile, tex, {
        widthMm: size.w, heightMm: size.h,
        groutMm: groutMode === 'default' ? tile.groutMm : Number(groutMode),
        groutColor: tile.groutColor,
        variation,
        pattern: patternMode === 'default' ? size.pattern : patternMode,
        scale: entry.state.scale
      });
      layers.push({ surface: entry.surf, cfg });
    }
    if (seq !== renderSeq || current !== photo) return;
    const out = renderSurfaces({
      baseData: photo.baseData, width: photo.W, height: photo.H, layers
    });
    if (seq !== renderSeq || current !== photo) return;
    ctx.putImageData(new ImageData(out, photo.W, photo.H), 0, 0);
    updateEnquiryLink();
    updateActions();
  } catch (err) {
    console.error(err);
    showNotice('Render fail hua: ' + (err && err.message ? err.message : err), true);
  } finally {
    rendering = false;
    if (renderQueued) { renderQueued = false; scheduleRender(); }
  }
}

function enquiryText() {
  const parts = [];
  for (const entry of visibleEntries()) {
    const tile = getTile(entry.state.tileId);
    if (!tile) continue;
    const size = resolvedSize(entry);
    parts.push(`${entry.label}: ${tile.name} (${tile.code}, ${size.w}×${size.h} mm)`);
  }
  if (!parts.length) return 'Hi MIZAAJ SPACES, I want tile details and a quote.';
  return `Hi MIZAAJ SPACES, I tried tiles in my room — ${parts.join('; ')}. Please share price and availability. Preview: https://saddaum.github.io/Tile-start-up/visualizer.html`;
}

function updateEnquiryLink() {
  const wa = $('waBtn');
  if (wa) wa.href = 'https://wa.me/?text=' + encodeURIComponent(enquiryText());
}

function updateActions() {
  const ready = !!(current && scene.length);
  $('downloadBtn').disabled = !ready;
  $('shareBtn').disabled = !ready;
  $('waBtn').classList.toggle('disabled', !ready);
  $('waBtn').setAttribute('aria-disabled', String(!ready));
}

function updateLoadedUI() {
  $('emptyState').hidden = true;
  $('canvasStack').hidden = false;
  $('photoTools').hidden = false;
}

function resetForPhoto() {
  renderSeq++;
  clearTimeout(renderTimer);
  scene = [];
  lighting = null;
  activeId = null;
  showMode = 'all';
  editMode = 'none';
  dragHandle = -1;
  painting = false;
  lastPaint = null;
  cursorX = -1; cursorY = -1;
  maskBuiltFor = null;
  maskBuiltVersion = -1;
  $('controlsSteps').hidden = true;
  $('editHint').hidden = true;
  $('detectSummary').hidden = true;
  $('detectSummary').innerHTML = '';
  $('canvasWrap').classList.remove('editing', 'mode-corners', 'mode-brush');
  clearOverlay();
  updateActions();
}

async function handlePhoto(source) {
  const gen = ++generation;
  resetForPhoto();
  showNotice('');
  setStatus('Photo load ho rahi hai…');
  try {
    const photo = await openPhoto(source);
    if (gen !== generation) return;
    current = photo;
    canvas.width = photo.W; canvas.height = photo.H;
    overlay.width = photo.W; overlay.height = photo.H;
    ctx.putImageData(new ImageData(photo.baseData, photo.W, photo.H), 0, 0);
    updateLoadedUI();

    const det = await detectRoom(photo, source, gen);
    if (gen !== generation || !det) return;
    if (!buildScene(photo, det, gen)) {
      throw new Error('Is photo mein clear floor ya wall nahi mila. Seedhi (straight-on) room photo try karo jisme floor aur deewar dono dikhein.');
    }
    await doRender();
    if (gen !== generation) return;
    const hasFloor = scene.some((e) => e.kind === 'floor');
    const hasWalls = scene.some((e) => e.kind === 'wall');
    const missing = !hasFloor ? 'Floor detect nahi hua — wall-only preview dikh raha hai.' :
      !hasWalls ? 'Wall detect nahi hua — floor-only preview dikh raha hai.' : '';
    if (missing) showNotice(missing, false);
    setStatus('');
  } catch (err) {
    if (gen !== generation) return;
    console.error(err);
    const msg = err && err.message ? err.message : String(err);
    setStatus('');
    showNotice(
      /Failed to fetch|NetworkError|Importing a module script failed/i.test(msg)
        ? 'AI model download fail hua (internet ya CDN block). Page reload karke dobara try karo.'
        : msg,
      true
    );
    updateActions();
  }
}

function renderSamples() {
  const makeButton = (sample, variant) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = variant;
    const img = document.createElement('img');
    img.src = sample.src; img.alt = sample.label + ' sample room';
    const span = document.createElement('span');
    span.textContent = sample.label;
    b.append(img, span);
    b.addEventListener('click', () => {
      handlePhoto({ src: sample.src, cacheKey: sample.key });
    });
    return b;
  };
  const grid = $('sampleGrid');
  if (grid) {
    for (const s of SAMPLES) grid.append(makeButton(s, 'sample-card'));
  }
  const row = $('sampleRow');
  if (row) {
    for (const s of SAMPLES) row.append(makeButton(s, 'sample-chip'));
  }
}

function downloadCanvas() {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mizaaj-tile-room-preview.jpg';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/jpeg', 0.9);
}

async function shareCanvas() {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) return;
  const file = new File([blob], 'mizaaj-tile-room-preview.jpg', { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'MIZAAJ Spaces — Tile Preview', text: enquiryText() });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  downloadCanvas();
  showNotice('Is browser mein direct share available nahi hai — image download ho gayi, WhatsApp par attach kar do.', false);
}

function bindEvents() {
  $('fileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) handlePhoto({ file });
  });

  $('surfaceTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-surface]');
    if (btn) setActiveSurface(btn.dataset.surface);
  });

  $('showGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-show]');
    if (btn && !btn.disabled) setShowMode(btn.dataset.show);
  });

  document.querySelectorAll('#editToolbar [data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setEditMode(btn.dataset.mode));
  });
  $('resetSurfaceBtn').addEventListener('click', resetActiveSurface);

  $('brushRange').addEventListener('input', (e) => {
    brushPx = Number(e.target.value) || 56;
    $('brushVal').textContent = `${brushPx} px`;
    requestOverlay();
  });

  $('sizeSel').addEventListener('change', (e) => {
    const entry = activeEntry();
    if (!entry) return;
    entry.state.sizeKey = e.target.value;
    if (entry.state.sizeKey === 'custom') {
      entry.state.customW = Number($('customW').value) || entry.state.customW || 600;
      entry.state.customH = Number($('customH').value) || entry.state.customH || 600;
    }
    syncCustomDims();
    updateEnquiryLink();
    scheduleRender();
  });

  const onCustomDim = () => {
    const entry = activeEntry();
    if (!entry) return;
    const clamp = (v) => Math.min(5000, Math.max(50, Math.round(Number(v) || 600)));
    entry.state.customW = clamp($('customW').value);
    entry.state.customH = clamp($('customH').value);
    updateEnquiryLink();
    scheduleRender();
  };
  $('customW').addEventListener('change', onCustomDim);
  $('customH').addEventListener('change', onCustomDim);

  $('scaleRange').addEventListener('input', (e) => {
    const entry = activeEntry();
    if (!entry) return;
    const pct = Number(e.target.value) || 100;
    entry.state.scale = pct / 100;
    $('scaleVal').textContent = `${pct}%`;
    scheduleRender();
  });

  $('groutSel').addEventListener('change', (e) => { groutMode = e.target.value; scheduleRender(); });
  $('varSel').addEventListener('change', (e) => { variation = Number(e.target.value); scheduleRender(); });
  $('patternSel').addEventListener('change', (e) => { patternMode = e.target.value; scheduleRender(); });
  $('downloadBtn').addEventListener('click', downloadCanvas);
  $('shareBtn').addEventListener('click', shareCanvas);
  $('waBtn').addEventListener('click', (e) => { if ($('waBtn').classList.contains('disabled')) e.preventDefault(); });

  window.addEventListener('resize', () => requestOverlay());
}

async function init() {
  bindEvents();
  renderSamples();
  updateActions();
  try {
    const res = await fetch('catalog.json');
    if (!res.ok) throw new Error('catalog.json HTTP ' + res.status);
    const data = await res.json();
    catalog = data.tiles || [];
    const note = $('demoNote');
    if (note && data.disclaimer) note.textContent = data.disclaimer;
  } catch (err) {
    showNotice('Tile catalog load nahi hua. Page refresh karke try karo.', true);
    return;
  }
  const params = new URLSearchParams(location.search);
  const tileId = params.get('tile');
  if (tileId) {
    pendingDeepLink = { tileId, surface: params.get('surface') };
  }
  updateEnquiryLink();
}

init();
