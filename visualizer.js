// MIZAAJ Spaces — room visualizer page logic.
// AI detection runs fully in the browser (Transformers.js WASM); rendering is in engine.js.

import { fitPlanes, prepareSurface, computeLuminanceBlur, tileRenderConfig, renderScene } from './engine.js';

const TF_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';
const SEG_MODEL = 'Xenova/segformer-b0-finetuned-ade-512-512';
const DEPTH_MODEL = 'Rishabh12j/depth-anything-v2-metric-indoor-small-ONNX';
const MAX_SIDE = 900;
const SEG_SIZE = 512;
const DEPTH_SHORT = 364;

const SAMPLES = [
  { key: 'living-room', label: 'Living Room', src: 'rooms/living-room.jpg' },
  { key: 'bedroom', label: 'Bedroom', src: 'rooms/bedroom.jpg' },
  { key: 'lounge', label: 'Lounge', src: 'rooms/lounge.jpg' }
];

const DEFAULTS = { floor: 'scandinavian-oak-plank', wall: 'statuario-royal-vein' };

const $ = (id) => document.getElementById(id);
const canvas = $('preview');
const ctx = canvas.getContext('2d');
const tmpCanvas = document.createElement('canvas');
const tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true });

let catalog = [];
let tf = null;
let segPipe = null, depthPipe = null;
let modelsPromise = null;
let current = null;
let prepared = { floor: null, wall: null };
let detection = { floor: false, wall: false };
let generation = 0;
let renderSeq = 0;
let renderTimer = 0;

let target = 'both';
const selected = { ...DEFAULTS };
const sizeIdx = { floor: 0, wall: 0 };
let groutMode = 'default';
let variation = 0.35;
let patternMode = 'default';

const texCache = new Map();
const detectCache = new Map();
const sampleUrls = new Map(SAMPLES.map((s) => [s.key, s.src]));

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

function activeSurfaces() {
  return target === 'both' ? ['floor', 'wall'] : [target];
}

function isTargetAvailable(t) {
  if (!detection.floor && !detection.wall) return true; // before first detection
  if (t === 'both') return detection.floor && detection.wall;
  return !!detection[t];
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

async function ensureModels(gen, label) {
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
          if (gen !== generation) return;
          if (p.status === 'progress' && p.file && typeof p.progress === 'number') {
            files.set(p.file, p.progress);
            let sum = 0;
            for (const v of files.values()) sum += v;
            const pct = Math.min(99, Math.round(sum / Math.max(1, files.size)));
            setStatus(`${name}… ${pct}% (one-time download)`);
          } else if (p.status === 'ready') {
            setStatus(`${name}… ready`);
          }
        };
      };
      segPipe = await tf.pipeline('image-segmentation', SEG_MODEL, {
        dtype: 'q8', device: 'wasm', progress_callback: tracker('Loading floor & wall AI')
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
  await ensureModels(gen, 'Loading AI models');
  if (gen !== generation) return null;

  setStatus('Detecting floor & walls…');
  const segOut = await segPipe(toRawImage(photo.drawable, SEG_SIZE, SEG_SIZE));
  if (gen !== generation) return null;

  let floorMask = null, wallMask = null, maskW = 0, maskH = 0;
  for (const item of segOut) {
    const label = String(item.label || '').trim().toLowerCase();
    if (label !== 'floor' && label !== 'wall') continue;
    const dims = item.mask.dims || [];
    const mw = item.mask.width ?? dims[dims.length - 1];
    const mh = item.mask.height ?? dims[dims.length - 2];
    const src = item.mask.data;
    const gray = src instanceof Uint8Array ? new Uint8Array(src) : Uint8Array.from(src);
    if (label === 'floor') floorMask = gray; else wallMask = gray;
    maskW = mw; maskH = mh;
  }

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
  const depthH = depthDims[depthDims.length - 2], depthW = depthDims[depthDims.length - 1];
  const depth = pred.data instanceof Float32Array ? pred.data : Float32Array.from(pred.data);

  const result = { floorMask, wallMask, maskW, maskH, depth, depthW, depthH };
  if (cacheKey) detectCache.set(cacheKey, result);
  return result;
}

function buildSurface(surface, det, photo, blurred) {
  const mask = surface === 'floor' ? det.floorMask : det.wallMask;
  if (!mask || !det.maskW) return null;
  const args = {
    mask, maskW: det.maskW, maskH: det.maskH,
    depth: det.depth, depthW: det.depthW, depthH: det.depthH,
    width: photo.W, height: photo.H
  };
  const planes = fitPlanes({ ...args, surface });
  if (!planes.length) return null;
  const surf = prepareSurface({ ...args, surface, planes, blurredLum: blurred });
  let covered = 0;
  for (let i = 0; i < surf.alpha.length; i++) if (surf.alpha[i] > 0.5) covered++;
  if (covered < photo.W * photo.H * 0.005) return null;
  return surf;
}

function prepareDetection(photo, det, gen) {
  setStatus('Fitting tile planes in perspective…');
  const blurred = computeLuminanceBlur(photo.baseData, photo.W, photo.H);
  prepared = {
    floor: buildSurface('floor', det, photo, blurred),
    wall: buildSurface('wall', det, photo, blurred)
  };
  if (gen !== generation) return false;
  detection = { floor: !!prepared.floor, wall: !!prepared.wall };
  return true;
}

function updateDetectUI() {
  const el = $('detectSummary');
  const bits = [];
  if (detection.floor) bits.push('<span class="det ok">Floor detected</span>');
  if (detection.wall) bits.push('<span class="det ok">Wall detected</span>');
  if (!detection.floor) bits.push('<span class="det miss">Floor not found</span>');
  if (!detection.wall) bits.push('<span class="det miss">Wall not found</span>');
  el.innerHTML = bits.join('');
  el.hidden = false;

  const chips = document.querySelectorAll('#targetGroup [data-target]');
  chips.forEach((btn) => {
    const t = btn.dataset.target;
    btn.disabled = !isTargetAvailable(t);
  });
  if (!isTargetAvailable(target)) {
    target = detection.floor && detection.wall ? 'both' : detection.floor ? 'floor' : 'wall';
  }
  chips.forEach((btn) => btn.classList.toggle('active', btn.dataset.target === target));
  renderPickers();
}

function renderPickers() {
  const holder = $('tilePickers');
  const scrolls = {};
  holder.querySelectorAll('.tile-strip').forEach((s) => { scrolls[s.dataset.surface] = s.scrollLeft; });
  holder.innerHTML = '';
  const surfaces = activeSurfaces();

  for (const surface of surfaces) {
    const list = catalog.filter((t) => t.surfaces.includes(surface));
    if (!list.length) continue;
    if (!list.some((t) => t.id === selected[surface])) {
      selected[surface] = list.some((t) => t.id === DEFAULTS[surface]) ? DEFAULTS[surface] : list[0].id;
      sizeIdx[surface] = 0;
    }
    const tile = list.find((t) => t.id === selected[surface]);

    const block = document.createElement('div');
    block.className = 'picker';

    const head = document.createElement('div');
    head.className = 'picker-head';
    const label = document.createElement('span');
    label.className = 'picker-label';
    label.textContent = surface === 'floor' ? 'Floor tile' : 'Wall tile';
    const sizeSel = document.createElement('select');
    sizeSel.className = 'select mini';
    sizeSel.setAttribute('aria-label', `${surface} tile size`);
    tile.sizes.forEach((sz, i) => {
      const opt = document.createElement('option');
      opt.value = String(i); opt.textContent = sz.label;
      sizeSel.append(opt);
    });
    sizeSel.value = String(Math.min(sizeIdx[surface], tile.sizes.length - 1));
    sizeSel.addEventListener('change', () => {
      sizeIdx[surface] = Number(sizeSel.value);
      updateEnquiryLink();
      scheduleRender();
    });
    head.append(label, sizeSel);

    const strip = document.createElement('div');
    strip.className = 'tile-strip';
    strip.dataset.surface = surface;
    for (const t of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tile-opt' + (t.id === selected[surface] ? ' active' : '');
      b.title = `${t.name} (${t.code})`;
      const img = document.createElement('img');
      img.src = t.image; img.alt = ''; img.loading = 'lazy';
      const span = document.createElement('span');
      span.textContent = t.name;
      b.append(img, span);
      b.addEventListener('click', () => {
        selected[surface] = t.id;
        sizeIdx[surface] = 0;
        renderPickers();
        updateEnquiryLink();
        scheduleRender();
      });
      strip.append(b);
    }

    block.append(head, strip);
    holder.append(block);
    if (scrolls[surface]) strip.scrollLeft = scrolls[surface];
  }
  updateEnquiryLink();
}

function enquiryText() {
  const parts = [];
  for (const surface of activeSurfaces()) {
    if (!prepared[surface]) continue;
    const tile = getTile(selected[surface]);
    if (!tile) continue;
    const sz = tile.sizes[Math.min(sizeIdx[surface], tile.sizes.length - 1)];
    parts.push(`${surface === 'floor' ? 'Floor' : 'Wall'}: ${tile.name} (${tile.code}, ${sz.label})`);
  }
  if (!parts.length) return 'Hi MIZAAJ SPACES, I want tile details and a quote.';
  return `Hi MIZAAJ SPACES, I tried tiles in my room — ${parts.join('; ')}. Please share price and availability. Preview: https://saddaum.github.io/Tile-start-up/visualizer.html`;
}

function updateEnquiryLink() {
  const wa = $('waBtn');
  if (wa) wa.href = 'https://wa.me/?text=' + encodeURIComponent(enquiryText());
}

async function getTexture(tile) {
  if (texCache.has(tile.id)) return texCache.get(tile.id);
  const img = await loadImage(tile.image);
  tmpCanvas.width = 512; tmpCanvas.height = 512;
  tmpCtx.imageSmoothingQuality = 'high';
  tmpCtx.drawImage(img, 0, 0, 512, 512);
  const data = tmpCtx.getImageData(0, 0, 512, 512).data;
  const tex = { width: 512, height: 512, data };
  texCache.set(tile.id, tex);
  return tex;
}

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(doRender, 30);
}

async function doRender() {
  if (!current) return;
  const surfaces = activeSurfaces().filter((s) => prepared[s]);
  if (!surfaces.length) return;
  const seq = ++renderSeq;
  try {
    const cfgs = {};
    for (const s of surfaces) {
      const tile = getTile(selected[s]);
      if (!tile) continue;
      const tex = await getTexture(tile);
      const sz = tile.sizes[Math.min(sizeIdx[s], tile.sizes.length - 1)];
      cfgs[s] = tileRenderConfig(tile, tex, {
        widthMm: sz.w, heightMm: sz.h,
        groutMm: groutMode === 'default' ? tile.groutMm : Number(groutMode),
        groutColor: tile.groutColor,
        variation,
        pattern: patternMode === 'default' ? sz.pattern : patternMode
      });
    }
    if (seq !== renderSeq || !current) return;
    const out = renderScene({
      baseData: current.baseData, width: current.W, height: current.H,
      floor: surfaces.includes('floor') ? prepared.floor : null,
      floorCfg: cfgs.floor || null,
      wall: surfaces.includes('wall') ? prepared.wall : null,
      wallCfg: cfgs.wall || null
    });
    ctx.putImageData(new ImageData(out, current.W, current.H), 0, 0);
    updateEnquiryLink();
    updateActions();
  } catch (err) {
    console.error(err);
    showNotice('Render fail hua: ' + (err && err.message ? err.message : err), true);
  }
}

function updateActions() {
  const ready = !!(current && (prepared.floor || prepared.wall));
  $('downloadBtn').disabled = !ready;
  $('shareBtn').disabled = !ready;
  $('waBtn').classList.toggle('disabled', !ready);
  $('waBtn').setAttribute('aria-disabled', String(!ready));
}

function updateLoadedUI() {
  $('emptyState').hidden = true;
  canvas.hidden = false;
  $('photoTools').hidden = false;
}

function resetForPhoto() {
  renderSeq++;
  clearTimeout(renderTimer);
  prepared = { floor: null, wall: null };
  detection = { floor: false, wall: false };
  $('detectSummary').hidden = true;
  $('detectSummary').innerHTML = '';
  document.querySelectorAll('#targetGroup [data-target]').forEach((b) => { b.disabled = false; });
  updateActions();
}

async function handlePhoto(source) {
  const gen = ++generation;
  resetForPhoto();
  showNotice('');
  setStatus('Photo load ho rahi hai…');
  document.querySelectorAll('#targetGroup [data-target]').forEach((b) => { b.disabled = true; });
  try {
    const photo = await openPhoto(source);
    if (gen !== generation) return;
    current = photo;
    canvas.width = photo.W; canvas.height = photo.H;
    ctx.putImageData(new ImageData(photo.baseData, photo.W, photo.H), 0, 0);
    updateLoadedUI();

    const det = await detectRoom(photo, source, gen);
    if (gen !== generation || !det) return;
    if (!prepareDetection(photo, det, gen)) return;
    if (!detection.floor && !detection.wall) {
      throw new Error('Is photo mein clear floor ya wall nahi mila. Seedhi (straight-on) room photo try karo jisme floor aur deewar dono dikhein.');
    }
    updateDetectUI();
    await doRender();
    if (gen !== generation) return;
    const missing = !detection.floor ? ' Floor detect nahi hua — wall-only preview dikh raha hai.' :
      !detection.wall ? ' Wall detect nahi hua — floor-only preview dikh raha hai.' : '';
    if (missing) showNotice(missing.trim(), false);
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
    document.querySelectorAll('#targetGroup [data-target]').forEach((b) => { b.disabled = true; });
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
  document.querySelectorAll('#targetGroup [data-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      target = btn.dataset.target;
      document.querySelectorAll('#targetGroup [data-target]').forEach((b) => b.classList.toggle('active', b === btn));
      renderPickers();
      updateEnquiryLink();
      scheduleRender();
    });
  });
  $('groutSel').addEventListener('change', (e) => { groutMode = e.target.value; scheduleRender(); });
  $('varSel').addEventListener('change', (e) => { variation = Number(e.target.value); scheduleRender(); });
  $('patternSel').addEventListener('change', (e) => { patternMode = e.target.value; scheduleRender(); });
  $('downloadBtn').addEventListener('click', downloadCanvas);
  $('shareBtn').addEventListener('click', shareCanvas);
  $('waBtn').addEventListener('click', (e) => { if ($('waBtn').classList.contains('disabled')) e.preventDefault(); });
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
  const surf = params.get('surface');
  if (tileId) {
    const tile = getTile(tileId);
    if (tile) {
      if (surf === 'floor' || surf === 'wall' || surf === 'both') {
        target = surf;
        if (tile.surfaces.includes(surf)) selected[surf] = tile.id;
        else {
          target = tile.surfaces.length === 1 ? tile.surfaces[0] : 'both';
          if (tile.surfaces.includes('floor')) selected.floor = tile.id;
          if (tile.surfaces.includes('wall')) selected.wall = tile.id;
        }
      } else if (tile.surfaces.length === 1) {
        target = tile.surfaces[0];
        selected[target] = tile.id;
      } else {
        target = 'both';
        selected.floor = tile.id;
        selected.wall = tile.id;
      }
      document.querySelectorAll('#targetGroup [data-target]').forEach((b) => b.classList.toggle('active', b.dataset.target === target));
    }
  }
  renderPickers();
  updateEnquiryLink();
}

init();
