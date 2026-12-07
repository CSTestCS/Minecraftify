// Minecraftify renderer entry point: wires the editor, views, panels, persistence and commands.
import { Editor } from './editor.js';
import { CanvasView } from './canvasView.js';
import { ToolController, TOOLS } from './tools.js';
import { ModelView } from './model3d.js';
import * as Sel from './selection.js';
import {
  BUILTIN_MATERIALS, loadCustomMaterials, defaultSettings, mergeSettings,
  processMaterial, buildMaterialPlane, canvasPalette
} from './materials.js';
import { BRUSH_SHAPES, BRUSH_VARIANTS, makeStamp, brushPreview } from './brushes.js';
import { encodePNG } from './png.js';
import { ICONS } from './icons.js';
import { hexToRgb, rgbToHex, bytesToB64, b64ToBytes, loadImageData, debounce, deepClone, makeCanvas } from './util.js';

// ------------------------------------------------------------------ platform API (Electron or browser fallback)
const api = window.api || browserApi();
function browserApi() {
  const pick = (accept, asText) => new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return res(null);
      const r = new FileReader();
      r.onload = () => res(asText ? { path: f.name, name: f.name, text: r.result } : { path: f.name, name: f.name, dataURL: r.result });
      asText ? r.readAsText(f) : r.readAsDataURL(f);
    };
    inp.click();
  });
  return {
    browser: true,
    getSettings: async () => { try { return JSON.parse(localStorage.getItem('mcfy-settings') || '{}'); } catch (e) { return {}; } },
    setSetting: (k, v) => { const s = JSON.parse(localStorage.getItem('mcfy-settings') || '{}'); s[k] = v; localStorage.setItem('mcfy-settings', JSON.stringify(s)); },
    scanMaterials: async () => ({ dir: '(browser mode)', materials: [] }),
    openMaterialsDir: async () => {},
    openFile: (kind) => pick(kind === 'image' ? 'image/*' : kind === 'project' ? '.mcfy' : '.json,.java', kind !== 'image'),
    saveDialog: async (_k, s) => s,
    writeFile: async (p, data, enc) => {
      const blob = enc === 'base64' ? new Blob([b64ToBytes(data)]) : new Blob([data]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = p.split(/[\\/]/).pop(); a.click();
      return true;
    },
    confirm: async (msg, buttons) => (window.confirm(msg) ? 0 : (buttons || [1, 2]).length - 1),
    setDirty: () => {}, setTitle: (t) => { document.title = t; }, closeNow: () => {},
    onMenu: () => {}, onMaterialsChanged: () => {}
  };
}

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};

// ------------------------------------------------------------------ state
const settingsStore = await api.getSettings();
const ui = Object.assign({
  tool: 'mat-brush', material: 'builtin:stone', paintOnModel: true, viewMode: 'canvas', tileView: false, grid: true,
  tint: { enabled: false, color: '#000000', opacity: 55 }, collapsed: {}, tilePrevSource: 'auto'
}, settingsStore.ui || {});
const matSettingsAll = settingsStore.materialSettings || {};
const opts = Object.assign({
  selMode: 'replace', wandTolerance: 0, wandContiguous: true, wandDiagonal: false, selBrushSize: 1,
  pencilSize: 1, fillTolerance: 0, fillContiguous: true, shadeAmount: 12, shadeSize: 1, matMode: 'reveal',
  primary: '#7a5c3c', primaryA: 255, secondary: '#ffffff', secondaryA: 255
}, settingsStore.opts || {});

const saveUi = debounce(() => { api.setSetting('ui', ui); api.setSetting('opts', opts); }, 300);
const saveMatSettings = debounce(() => api.setSetting('materialSettings', matSettingsAll), 300);

const ed = new Editor();
const view = new CanvasView($('canvas'), ed);
const modelView = new ModelView($('modelHost'), view.comp);

let materials = [...BUILTIN_MATERIALS];
let matById = new Map(materials.map((m) => [m.id, m]));
let currentMaterial = null;
let S = defaultSettings();           // live settings of the current material
let docName = 'untitled';
let projectPath = null;
let materialsDir = '';

const app = {
  opts,
  get currentMaterial() { return currentMaterial; },
  brushSettings: () => S.brush,
  getStamp, getPreviewStamp,
  setColor, colorRGBA,
  toast, status
};
const tools = new ToolController(view, ed, app);

// ------------------------------------------------------------------ toast + status
let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
const statusState = { pos: null, selSize: null };
function status(s) {
  Object.assign(statusState, s);
  $('stPos').textContent = statusState.pos ? `x ${statusState.pos[0]}, y ${statusState.pos[1]}` : '';
  $('stSize').textContent = `${ed.W} × ${ed.H} px`;
  const b = ed.selection ? Sel.bounds(ed.selection, ed.W, ed.H) : null;
  $('stSel').textContent = b ? `Selection ${b.w} × ${b.h} (${Sel.count(ed.selection)} px)` : 'No selection (tools affect everything)';
  $('stZoom').textContent = `${Math.round(view.zoom * 100)}%`;
  $('stFile').textContent = (projectPath || docName) + (ed.dirty ? ' •' : '');
}
setInterval(() => $('stZoom').textContent = `${Math.round(view.zoom * 100)}%`, 300);

function updateTitle() {
  api.setTitle(`Minecraftify — ${projectPath ? projectPath.split(/[\\/]/).pop() : docName}${ed.dirty ? ' *' : ''}`);
  api.setDirty(ed.dirty);
  status({});
}

// ------------------------------------------------------------------ colors
function colorRGBA(which) {
  const [r, g, b] = hexToRgb(opts[which]);
  return [r, g, b, opts[which + 'A']];
}
function setColor(which, c) {
  opts[which] = rgbToHex(c[0], c[1], c[2]);
  opts[which + 'A'] = c[3];
  renderSwatches(); saveUi();
}
function renderSwatches() {
  for (const [id, w] of [['swPrimary', 'primary'], ['swSecondary', 'secondary']]) {
    const [r, g, b] = hexToRgb(opts[w]);
    $(id).innerHTML = `<div style="background: rgba(${r},${g},${b},${opts[w + 'A'] / 255})"></div>`;
  }
  $('primaryAlpha').value = opts.primaryA;
}
let colorTarget = 'primary';
$('swPrimary').onclick = () => { colorTarget = 'primary'; $('colorInput').value = opts.primary; $('colorInput').click(); };
$('swSecondary').onclick = () => { colorTarget = 'secondary'; $('colorInput').value = opts.secondary; $('colorInput').click(); };
$('colorInput').oninput = (e) => { opts[colorTarget] = e.target.value; renderSwatches(); saveUi(); };
$('swSwap').onclick = swapColors;
$('primaryAlpha').onchange = (e) => { opts.primaryA = Math.max(0, Math.min(255, +e.target.value | 0)); renderSwatches(); saveUi(); };
function swapColors() {
  [opts.primary, opts.secondary] = [opts.secondary, opts.primary];
  [opts.primaryA, opts.secondaryA] = [opts.secondaryA, opts.primaryA];
  renderSwatches(); saveUi();
}

// ------------------------------------------------------------------ tool buttons + options
function renderToolButtons() {
  const host = $('toolButtons');
  host.innerHTML = '';
  let lastGroup = null;
  for (const t of TOOLS) {
    if (lastGroup && lastGroup !== t.group) host.append(el('div', { class: 'sep' }));
    lastGroup = t.group;
    const b = el('button', { class: 'toolBtn' + (t.group === 'material' ? ' material' : '') + (tools.tool === t.id ? ' on' : ''), title: `${t.name} (${t.key})`, html: ICONS[t.icon] || t.name[0] });
    b.onclick = () => setTool(t.id);
    host.append(b);
  }
}
function setTool(id) {
  tools.setTool(id);
  ui.tool = id; saveUi();
  renderToolButtons();
  renderToolOptions();
}

function optSlider(label, key, min, max, step = 1, suffix = '', obj = opts, after) {
  const val = el('span', { class: 'val' }, String(obj[key]) + suffix);
  const inp = el('input', { type: 'range', min, max, step, value: obj[key], style: 'width:90px' });
  inp.oninput = () => { obj[key] = +inp.value; val.textContent = inp.value + suffix; saveUi(); if (after) after(); view.request(); };
  return el('label', {}, label, inp, val);
}
function optCheck(label, key, obj = opts) {
  const inp = el('input', { type: 'checkbox' });
  inp.checked = !!obj[key];
  inp.onchange = () => { obj[key] = inp.checked; saveUi(); };
  return el('label', { class: 'chk' }, inp, label);
}
function optSeg(items, get, set) {
  const s = el('div', { class: 'seg' });
  for (const [v, label, title] of items) {
    const b = el('button', { class: get() === v ? 'on' : '', title: title || label }, label);
    b.onclick = () => { set(v); [...s.children].forEach((c) => c.classList.remove('on')); b.classList.add('on'); };
    s.append(b);
  }
  return s;
}

function renderToolOptions() {
  const host = $('toolOptions');
  host.innerHTML = '';
  const t = TOOLS.find((x) => x.id === tools.tool);
  host.append(el('span', { class: 'title' }, t.name));
  if (t.group === 'select') {
    host.append(optSeg([['replace', 'New'], ['add', 'Add', 'Add (Shift)'], ['subtract', 'Subtract', 'Subtract (Alt)'], ['intersect', 'Intersect', 'Intersect (Shift+Alt)']],
      () => opts.selMode, (v) => { opts.selMode = v; saveUi(); }));
    if (t.id === 'sel-wand' || t.id === 'sel-color') {
      host.append(optSlider('Tolerance', 'wandTolerance', 0, 100));
      if (t.id === 'sel-wand') { host.append(optCheck('Contiguous', 'wandContiguous')); host.append(optCheck('Diagonal', 'wandDiagonal')); }
    }
    if (t.id === 'sel-brush') host.append(optSlider('Size', 'selBrushSize', 1, 32));
    if (t.id === 'sel-poly') host.append(el('span', { class: 'muted' }, 'Click points · double-click / Enter / click start to close'));
    host.append(el('button', { onclick: () => selCmd('select-all'), title: 'Ctrl+A' }, 'All'));
    host.append(el('button', { onclick: () => selCmd('deselect'), title: 'Ctrl+D' }, 'None'));
    host.append(el('button', { onclick: () => selCmd('select-invert'), title: 'Ctrl+I' }, 'Invert'));
    host.append(el('button', { onclick: () => selCmd('select-grow'), title: 'Ctrl+]' }, 'Grow'));
    host.append(el('button', { onclick: () => selCmd('select-shrink'), title: 'Ctrl+[' }, 'Shrink'));
  } else if (t.id === 'mat-brush') {
    host.append(optSeg([['reveal', 'Reveal'], ['hide', 'Hide']], () => opts.matMode, (v) => { opts.matMode = v; saveUi(); renderMatMode(); }));
    host.append(optSlider('Size', 'size', 1, 64, 1, '', S.brush, () => { onSettingChanged('brush'); syncBrushPanel(); }));
    host.append(el('span', { class: 'muted' }, `${shapeName(S.brush.shape)} · ${S.brush.variant}${S.brush.flip && S.brush.variant !== 'radial' ? (S.brush.variant === 'vertical' ? ' (upside down)' : ' (mirrored)') : ''}  —  right-drag or Alt hides  ·  [ ] size`));
  } else if (t.id === 'pencil' || t.id === 'eraser' || t.id === 'line') {
    host.append(optSlider('Size', 'pencilSize', 1, 16));
    if (t.id !== 'eraser') host.append(el('span', { class: 'muted' }, 'Left: primary · Right: secondary'));
  } else if (t.id === 'fill') {
    host.append(optSlider('Tolerance', 'fillTolerance', 0, 100));
    host.append(optCheck('Contiguous', 'fillContiguous'));
  } else if (t.id === 'shade') {
    host.append(optSlider('Amount', 'shadeAmount', 1, 50, 1, '%'));
    host.append(optSlider('Size', 'shadeSize', 1, 16));
  } else if (t.id === 'picker') {
    host.append(el('span', { class: 'muted' }, 'Left: pick primary · Right: pick secondary'));
  } else if (t.id === 'pan') {
    host.append(el('span', { class: 'muted' }, 'Drag to pan · wheel to zoom · Space or middle mouse pans from any tool'));
  }
}

// ------------------------------------------------------------------ materials
function matThumb(m, px = 40) {
  const c = makeCanvas(px, px);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const src = makeCanvas(m.w, m.h);
  src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.data), m.w, m.h), 0, 0);
  ctx.fillStyle = '#2a2d33'; ctx.fillRect(0, 0, px, px);
  const s = Math.max(m.w, m.h);
  ctx.drawImage(src, 0, 0, m.w * px / s, m.h * px / s);
  return c;
}
function renderMaterialGrid() {
  const host = $('matGrid');
  host.innerHTML = '';
  const q = $('matSearch').value.trim().toLowerCase();
  let cat = null;
  for (const m of materials) {
    if (q && !m.name.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) continue;
    if (m.category !== cat) { cat = m.category; host.append(el('div', { class: 'matCat' }, cat)); }
    const item = el('div', { class: 'matItem' + (currentMaterial && currentMaterial.id === m.id ? ' on' : ''), title: `${m.name} (${m.w}×${m.h})` }, matThumb(m), el('div', { class: 'tag' }, m.name));
    item.onclick = () => selectMaterial(m.id);
    host.append(item);
  }
  const custom = materials.filter((m) => !m.builtin).length;
  if (!custom) host.append(el('div', { class: 'matCat', style: 'text-transform:none;letter-spacing:0' }, 'Add your own textures (any size) to the materials folder (📂) — they appear here automatically.'));
}
$('matSearch').oninput = renderMaterialGrid;

async function scanMaterials() {
  try {
    const r = await api.scanMaterials();
    materialsDir = r.dir;
    const custom = await loadCustomMaterials(r.materials);
    materials = [...BUILTIN_MATERIALS, ...custom];
    matById = new Map(materials.map((m) => [m.id, m]));
    if (currentMaterial && !matById.has(currentMaterial.id)) currentMaterial = null;
    if (currentMaterial) currentMaterial = matById.get(currentMaterial.id);
    renderMaterialGrid();
    renderSettings();
    refreshPlane();
  } catch (e) { console.error(e); toast('Could not scan materials folder'); }
}
$('btnMatRefresh').onclick = (e) => { e.stopPropagation(); scanMaterials().then(() => toast('Materials reloaded')); };
$('btnMatFolder').onclick = (e) => { e.stopPropagation(); api.openMaterialsDir(); };
api.onMaterialsChanged(() => scanMaterials());

function selectMaterial(id) {
  const m = matById.get(id) || materials[0];
  currentMaterial = m;
  ui.material = m.id; saveUi();
  S = mergeSettings(matSettingsAll[m.id]);
  $('matTitle').textContent = `Material: ${m.name}`;
  [...$('matGrid').querySelectorAll('.matItem')].forEach((n) => n.classList.toggle('on', n.title.startsWith(m.name + ' (')));
  renderMaterialGrid();
  renderSettings();
  invalidateStamps();
  refreshPlane(true);
  if (tools.tool !== 'mat-brush' && TOOLS.find((t) => t.id === tools.tool).group !== 'select') setTool('mat-brush');
  else renderToolOptions();
}

let palCache = null;
function getCanvasPalette() {
  if (!palCache) palCache = canvasPalette(ed.image, ed.W, ed.H, ed.selection) || [];
  return palCache;
}
let planeQueued = false;
function refreshPlane(immediate) {
  if (immediate) { planeQueued = false; doRefreshPlane(); return; }
  if (planeQueued) return;
  planeQueued = true;
  requestAnimationFrame(() => { if (planeQueued) { planeQueued = false; doRefreshPlane(); } });
}
function doRefreshPlane() {
  if (!currentMaterial) return;
  const proc = processMaterial(currentMaterial, S, { getMaterial: (id) => matById.get(id), canvasPalette: getCanvasPalette() });
  const plane = buildMaterialPlane(proc, ed.W, ed.H, S.rotation);
  ed.setPlane(plane, currentMaterial.id);
  drawMaterialPreview(proc);
}
function drawMaterialPreview(proc) {
  const c = $('matPreview'), ctx = c.getContext('2d');
  const n = 3;
  const W = proc.w * n, H = proc.h * n;
  const plane = buildMaterialPlane(proc, W, H, S.rotation);
  const tmp = makeCanvas(W, H);
  tmp.getContext('2d').putImageData(new ImageData(plane, W, H), 0, 0);
  ctx.imageSmoothingEnabled = false;
  view.drawChecker(ctx, 0, 0, c.width, c.height);
  const s = Math.min(c.width / W, c.height / H);
  ctx.drawImage(tmp, (c.width - W * s) / 2, (c.height - H * s) / 2, W * s, H * s);
}

// ------------------------------------------------------------------ material settings panels
function onSettingChanged(section) {
  matSettingsAll[currentMaterial.id] = deepClone(S);
  saveMatSettings();
  if (section === 'brush') { invalidateStamps(); view.request(); }
  else refreshPlane();
}
function sRow(label, control, val) { return el('div', { class: 'row' + (val === undefined ? ' wide' : '') }, el('label', { title: label }, label), control, val === undefined ? null : val); }
function slider(section, key, label, min, max, step = 1, suffix = '') {
  const obj = S[section];
  const val = el('span', { class: 'val' }, obj[key] + suffix);
  const inp = el('input', { type: 'range', min, max, step, value: obj[key] });
  inp.oninput = () => { obj[key] = +inp.value; val.textContent = inp.value + suffix; onSettingChanged(section); if (section === 'brush' && key === 'size') renderToolOptions(); };
  inp.ondblclick = () => { obj[key] = defaultSettings()[section][key]; inp.value = obj[key]; val.textContent = obj[key] + suffix; onSettingChanged(section); };
  inp.title = 'Double-click to reset';
  return sRow(label, inp, val);
}
function select(section, key, label, options, rerender) {
  const obj = S[section];
  const s = el('select');
  for (const [v, t] of options) { const o = el('option', { value: v }, t); if (obj[key] === v) o.selected = true; s.append(o); }
  s.onchange = () => { obj[key] = s.value; onSettingChanged(section); if (rerender) renderSettings(); };
  return sRow(label, s);
}
function color(section, key, label) {
  const obj = S[section];
  const c = el('input', { type: 'color', value: obj[key] });
  c.oninput = () => { obj[key] = c.value; onSettingChanged(section); };
  return sRow(label, el('div', {}, c));
}
function checks(section, label, items) {
  const obj = S[section];
  const wrap = el('div');
  for (const [key, text] of items) {
    const i = el('input', { type: 'checkbox' }); i.checked = !!obj[key];
    i.onchange = () => { obj[key] = i.checked; onSettingChanged(section); };
    wrap.append(el('label', { class: 'chk' }, i, text));
  }
  return el('div', { class: 'row checks' }, el('label', {}, label), wrap);
}

function renderSettings() {
  if (!currentMaterial) return;
  // Color
  const c = $('secColor').querySelector('.body'); c.innerHTML = '';
  c.append(select('color', 'mode', 'Recolor', [
    ['none', 'None (original)'], ['hue', 'Hue / Saturation'], ['colorize', 'Colorize (tint)'], ['gradient', 'Gradient map'],
    ['match', 'Match canvas (auto)'], ['palette', 'Palette from material'], ['grayscale', 'Grayscale'], ['invert', 'Invert'], ['posterize', 'Posterize']
  ], true));
  const m = S.color.mode;
  if (m === 'hue') { c.append(slider('color', 'hue', 'Hue shift', -180, 180, 1, '°')); c.append(slider('color', 'saturation', 'Saturation', -100, 100, 1, '%')); c.append(slider('color', 'lightness', 'Lightness', -100, 100, 1, '%')); }
  if (m === 'colorize') c.append(color('color', 'tint', 'Tint color'));
  if (m === 'gradient') { c.append(color('color', 'gradDark', 'Dark color')); c.append(color('color', 'gradLight', 'Light color')); }
  if (m === 'palette') c.append(select('color', 'paletteMaterial', 'Palette of', materials.filter((x) => x.id !== currentMaterial.id).map((x) => [x.id, x.name + (x.builtin ? '' : ' (custom)')])));
  if (m === 'match') c.append(el('div', { class: 'muted' }, 'Uses the colors of the image under the current selection (or the whole image) as the palette.'));
  if (m === 'posterize') c.append(slider('color', 'levels', 'Levels', 2, 8));
  if (m !== 'none') c.append(slider('color', 'strength', 'Base ↔ recolor', 0, 100, 1, '%'));
  c.append(slider('color', 'brightness', 'Brightness', -100, 100, 1, '%'));
  c.append(slider('color', 'contrast', 'Contrast', -100, 100, 1, '%'));

  // Rotation
  const r = $('secRotation').querySelector('.body'); r.innerHTML = '';
  r.append(checks('rotation', 'Randomize', [['enabled', 'Rotate tiles randomly']]));
  r.append(checks('rotation', 'Allowed', [['r90', '90°'], ['r180', '180°'], ['r270', '270°'], ['flip', 'Mirror']]));
  const reroll = el('button', {}, '🎲 Reroll');
  reroll.onclick = () => { S.rotation.seed = (Math.random() * 1e6) | 0; S.rotation.enabled = true; onSettingChanged('rotation'); renderSettings(); };
  r.append(sRow('Pattern', el('div', {}, reroll, el('span', { class: 'muted' }, '  seed ' + S.rotation.seed))));
  if (currentMaterial.w !== currentMaterial.h) r.append(el('div', { class: 'muted' }, 'Non-square texture: only 180° / mirror apply.'));

  // Opacity
  const o = $('secOpacity').querySelector('.body'); o.innerHTML = '';
  o.append(select('opacity', 'mode', 'Mode', [['raw', 'Raw opacity'], ['alphamap', 'Material as alpha map']], true));
  o.append(slider('opacity', 'value', 'Opacity', 0, 100, 1, '%'));
  if (S.opacity.mode === 'alphamap') {
    o.append(slider('opacity', 'strength', 'Map strength', 0, 100, 1, '%'));
    o.append(checks('opacity', 'Alpha map', [['invert', 'Invert (dark = opaque)']]));
  }

  // Brush
  renderBrushPanel();
}

const previewCache = new Map();
function renderBrushPanel() {
  const b = $('secBrush').querySelector('.body'); b.innerHTML = '';
  const grid = el('div', { class: 'brushGrid' });
  for (const sh of BRUSH_SHAPES) {
    const key = sh.id + ':' + S.brush.variant + ':' + S.brush.antialias + ':' + !!S.brush.flip;
    if (!previewCache.has(key)) previewCache.set(key, brushPreview(sh.id, S.brush.variant, 12, 48, S.brush.antialias, !!S.brush.flip));
    const src = previewCache.get(key);
    const cv = makeCanvas(48, 48); cv.getContext('2d').drawImage(src, 0, 0);
    const it = el('div', { class: 'brushItem' + (S.brush.shape === sh.id ? ' on' : ''), title: sh.name }, cv);
    it.onclick = () => { S.brush.shape = sh.id; onSettingChanged('brush'); renderBrushPanel(); renderToolOptions(); };
    grid.append(it);
  }
  b.append(el('div', { class: 'brushName' }, 'Shape: ', el('b', {}, shapeName(S.brush.shape))));
  b.append(grid);
  const seg = el('div', { class: 'seg' });
  for (const v of BRUSH_VARIANTS) {
    const bt = el('button', { class: S.brush.variant === v.id ? 'on' : '' }, v.name);
    bt.onclick = () => { S.brush.variant = v.id; onSettingChanged('brush'); renderBrushPanel(); renderToolOptions(); };
    seg.append(bt);
  }
  b.append(sRow('Direction', seg));
  if (S.brush.variant !== 'radial') {
    const fl = checks('brush', 'Flip', [['flip', S.brush.variant === 'vertical' ? 'Upside down (grow downward)' : 'Mirror (point left)']]);
    fl.querySelector('input').addEventListener('change', () => { renderBrushPanel(); renderToolOptions(); });
    b.append(fl);
  }
  b.append(slider('brush', 'size', 'Size', 1, 64, 1, 'px'));
  b.append(slider('brush', 'density', 'Density', 20, 250, 1, '%'));
  b.append(slider('brush', 'falloff', 'Falloff', 0, 100, 1, '%'));
  const aa = checks('brush', 'Edges', [['antialias', 'Anti-aliasing']]);
  aa.querySelector('input').addEventListener('change', () => renderBrushPanel());
  b.append(aa);
  b.append(slider('brush', 'spacing', 'Spacing', 5, 300, 1, '%'));
  b.append(slider('brush', 'flow', 'Flow', 1, 100, 1, '%'));
  b.append(checks('brush', 'Stamps', [['jitter', 'Randomize each dab']]));
  b.append(el('div', { class: 'muted' }, 'Size extends strands / veins / scatter area rather than scaling the shape. Density sets how many strands or pieces each dab has. Spacing is relative to the brush footprint.'));
}
function syncBrushPanel() { renderBrushPanel(); }
const shapeName = (id) => (BRUSH_SHAPES.find((s) => s.id === id) || {}).name || id;

document.querySelectorAll('[data-reset]').forEach((btn) => {
  btn.onclick = (e) => {
    e.stopPropagation();
    const sec = btn.dataset.reset;
    S[sec] = defaultSettings()[sec];
    onSettingChanged(sec);
    renderSettings(); renderToolOptions();
    toast(`${sec[0].toUpperCase() + sec.slice(1)} settings reset`);
  };
});
$('btnResetAll').onclick = (e) => {
  e.stopPropagation();
  S = defaultSettings();
  delete matSettingsAll[currentMaterial.id];
  saveMatSettings();
  invalidateStamps(); renderSettings(); renderToolOptions(); refreshPlane();
  toast('All settings reset for ' + currentMaterial.name);
};
document.querySelectorAll('.sec header').forEach((h) => {
  const sec = h.parentElement;
  if (ui.collapsed[sec.id]) sec.classList.add('collapsed');
  h.addEventListener('click', (e) => {
    if (e.target.closest('button,select,input')) return;
    sec.classList.toggle('collapsed');
    ui.collapsed[sec.id] = sec.classList.contains('collapsed'); saveUi();
  });
});

// ------------------------------------------------------------------ stamps
let stampCache = null, previewStamp = null;
function invalidateStamps() { stampCache = null; previewStamp = null; }
function getStamp(seed) {
  const b = S.brush;
  if (!b.jitter) { if (!stampCache) stampCache = makeStamp(b.shape, b.variant, b.size, 1, b.falloff, b.antialias, b.density, b.flip); return stampCache; }
  return makeStamp(b.shape, b.variant, b.size, seed, b.falloff, b.antialias, b.density, b.flip);
}
function getPreviewStamp() {
  const b = S.brush;
  if (!previewStamp) previewStamp = makeStamp(b.shape, b.variant, b.size, 1, b.falloff, b.antialias, b.density, b.flip);
  return previewStamp;
}

// ------------------------------------------------------------------ material mode / fill buttons
function renderMatMode() {
  [...$('matMode').children].forEach((b) => b.classList.toggle('on', b.dataset.m === opts.matMode));
}
[...$('matMode').children].forEach((b) => b.onclick = () => { opts.matMode = b.dataset.m; saveUi(); renderMatMode(); renderToolOptions(); });
$('btnMatFill').onclick = () => cmd('material-fill');
$('btnMatClear').onclick = () => cmd('material-clear');

// ------------------------------------------------------------------ session / selection bar
function updateSessionBar() {
  const bar = $('sessionBar');
  bar.classList.toggle('pending', ed.hasPending);
  bar.classList.toggle('idle', !ed.hasPending && !ed.selection);
  $('sessionLabel').textContent = ed.hasPending ? 'Pending edits' : ed.selection ? 'Selection active' : 'No pending edits';
  $('btnConfirm').textContent = ed.hasPending ? '✔ Confirm' : '✔ Done';
  $('btnDiscard').style.display = ed.hasPending ? '' : 'none';
}
$('btnConfirm').onclick = () => cmd('confirm');
$('btnDiscard').onclick = () => cmd('discard');

ed.on((t) => {
  if (t === 'session') updateSessionBar();
  if (t === 'selection') {
    updateSessionBar(); status({});
    palCache = null;
    if (S.color.mode === 'match') refreshPlane();
    scheduleTilePreview();
  }
  if (t === 'document') { modelView.sourceResized(); palCache = null; refreshPlane(true); status({}); }
  if (t === 'needs-plane') refreshPlane(true);
  if (t === 'composite') { modelView.textureChanged(); scheduleTilePreview(); }
  if (t === 'dirty') updateTitle();
});

// ------------------------------------------------------------------ tiling preview (2D)
let tileQueued = false;
function scheduleTilePreview() {
  if (tileQueued) return;
  tileQueued = true;
  requestAnimationFrame(() => { tileQueued = false; drawTilePreview(); });
}
function drawTilePreview() {
  const c = $('tilePreview'), ctx = c.getContext('2d');
  let r = { x: 0, y: 0, w: ed.W, h: ed.H };
  if (ui.tilePrevSource === 'auto' && ed.selection) r = Sel.bounds(ed.selection, ed.W, ed.H) || r;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#111'; ctx.fillRect(0, 0, c.width, c.height);
  const n = 3;
  const s = Math.min(c.width / (r.w * n), c.height / (r.h * n));
  const ox = (c.width - r.w * n * s) / 2, oy = (c.height - r.h * n * s) / 2;
  view.drawChecker(ctx, ox, oy, r.w * n * s, r.h * n * s);
  for (let ty = 0; ty < n; ty++) for (let tx = 0; tx < n; tx++) {
    ctx.drawImage(view.comp, r.x, r.y, r.w, r.h, ox + tx * r.w * s, oy + ty * r.h * s, r.w * s, r.h * s);
  }
}
$('tilePrevSource').value = ui.tilePrevSource;
$('tilePrevSource').onchange = (e) => { ui.tilePrevSource = e.target.value; saveUi(); drawTilePreview(); };

// ------------------------------------------------------------------ topbar toggles
function applyViewToggles() {
  $('tintToggle').checked = ui.tint.enabled; $('tintColor').value = ui.tint.color; $('tintOpacity').value = ui.tint.opacity;
  view.tint = ui.tint; view.rebuildTint();
  $('tileToggle').checked = ui.tileView; view.tileView = ui.tileView;
  $('gridToggle').checked = ui.grid; view.showGrid = ui.grid;
  view.request();
}
$('tintToggle').onchange = (e) => { ui.tint.enabled = e.target.checked; saveUi(); applyViewToggles(); if (ui.tint.enabled && !ed.selection) toast('Focus tint shows once you have a selection'); };
$('tintColor').oninput = (e) => { ui.tint.color = e.target.value; saveUi(); view.rebuildTint(); };
$('tintOpacity').oninput = (e) => { ui.tint.opacity = +e.target.value; saveUi(); view.request(); };
$('tileToggle').onchange = (e) => { ui.tileView = e.target.checked; saveUi(); applyViewToggles(); view.fit(); };
$('gridToggle').onchange = (e) => { ui.grid = e.target.checked; saveUi(); applyViewToggles(); };

function setViewMode(m) {
  ui.viewMode = m; saveUi();
  const v = $('views');
  v.className = 'mode-' + m;
  applySplit();
  [...$('viewMode').children].forEach((b) => b.classList.toggle('on', b.dataset.v === m));
  modelView.setVisible(m !== 'canvas');
  requestAnimationFrame(() => { view.onResize(); modelView.resize(); if (m !== '3d') view.fit(); });
}
[...$('viewMode').children].forEach((b) => b.onclick = () => setViewMode(b.dataset.v));

// split view divider: drag to give either side more room (ratio remembered)
function applySplit() {
  const r = Math.min(0.85, Math.max(0.15, ui.splitRatio || 0.5));
  $('canvasWrap').style.width = ui.viewMode === 'split' ? (r * 100) + '%' : '';
}
$('splitter').addEventListener('pointerdown', (e) => {
  const sp = $('splitter');
  sp.setPointerCapture(e.pointerId);
  sp.classList.add('drag');
  const rect = $('views').getBoundingClientRect();
  const move = (ev) => {
    ui.splitRatio = Math.min(0.85, Math.max(0.15, (ev.clientX - rect.left) / rect.width));
    applySplit(); view.onResize(); modelView.resize();
  };
  const up = () => {
    sp.classList.remove('drag');
    sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up);
    saveUi(); view.fit();
  };
  sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
});
$('splitter').addEventListener('dblclick', () => { ui.splitRatio = 0.5; applySplit(); saveUi(); view.onResize(); modelView.resize(); view.fit(); });

// ------------------------------------------------------------------ 3D model toolbar
function renderModelToolbar() {
  $('modelName').textContent = modelView.modelName;
  $('modelName').title = modelView.modelName;
  const keys = modelView.textureKeys();
  const s = $('modelTexKey');
  s.innerHTML = '';
  s.append(el('option', { value: '*' }, 'All textures → canvas'));
  for (const k of keys) s.append(el('option', { value: k }, k + ' → canvas'));
  s.value = modelView.texKey;
  s.style.display = keys.length > 1 ? '' : 'none';
  const isJson = modelView.modelKind === 'json';
  $('modelTileCount').disabled = !isJson; $('modelTileLayout').disabled = !isJson;
  $('modelTileCount').value = String(modelView.tile.count); $('modelTileLayout').value = modelView.tile.layout;
}
modelView.on(renderModelToolbar);
$('modelTexKey').onchange = (e) => modelView.setTexKey(e.target.value);
$('modelTileCount').onchange = (e) => { modelView.setTiling(+e.target.value, $('modelTileLayout').value); modelView.fitCamera(); };
$('modelTileLayout').onchange = (e) => { modelView.setTiling(+$('modelTileCount').value, e.target.value); modelView.fitCamera(); };
$('btnFitModel').onclick = () => modelView.fitCamera();
$('btnResetModel').onclick = () => { modelView.resetModel(); ed.markDirty(); };
$('btnImportModel').onclick = () => cmd('import-model');

// ---- use the tools directly on the 3D model ----------------------------------------------
// The hit point's texture UV is converted to a texture pixel and fed to the same tool code the
// 2D canvas uses, so every tool (material brush, pencil, fill, selections, eyedropper…) works.
$('paintOnModel').checked = ui.paintOnModel;
$('paintOnModel').onchange = (e) => { ui.paintOnModel = e.target.checked; saveUi(); if (!ui.paintOnModel) { modelView.setCursor(null); tools.hover = null; view.request(); } };
const modelHost = $('modelHost');
let modelStroke = null;
function modelPos(e) {
  const h = modelView.pick(e.clientX, e.clientY);
  if (!h) return null;
  const fx = ((h.u % 1) + 1) % 1, fy = ((h.v % 1) + 1) % 1; // UVs outside 0..1 repeat
  const x = Math.min(ed.W - 1e-3, fx * ed.W), y = Math.min(ed.H - 1e-3, fy * ed.H);
  const [sx, sy] = view.imageToScreen(x, y);
  return { sx, sy, x, y, px: Math.floor(x), py: Math.floor(y), key: h.key };
}
const modelToolActive = () => ui.paintOnModel && tools.tool !== 'pan' && !tools.spaceDown;
modelHost.addEventListener('pointerdown', (e) => {
  if (!modelToolActive() || e.button === 1) return;
  const p = modelPos(e);
  if (!p) return; // empty space: let the orbit controls have it
  e.stopPropagation(); e.preventDefault();
  modelHost.setPointerCapture(e.pointerId);
  modelStroke = { key: p.key, last: p, lost: false };
  tools.down(e, p);
  view.request();
}, true);
modelHost.addEventListener('pointermove', (e) => {
  if (modelStroke) {
    e.stopPropagation();
    const p = modelPos(e);
    if (!p) { modelStroke.lost = true; return; }
    // crossing onto another face whose UVs aren't adjacent = restart the stroke there
    p.jump = modelStroke.lost || (p.key !== modelStroke.key && Math.hypot(p.x - modelStroke.last.x, p.y - modelStroke.last.y) > 2.5);
    modelStroke.lost = false; modelStroke.key = p.key; modelStroke.last = p;
    tools.move(e, p);
    status({ pos: [p.px, p.py] });
    return;
  }
  if (!modelToolActive() || e.buttons) { if (!ui.paintOnModel) return; modelView.setCursor(null); return; }
  const p = modelPos(e);
  tools.hover = p; // also shows the brush footprint on the 2D canvas in split view
  status({ pos: p ? [p.px, p.py] : null });
  view.request();
}, true);
const endModelStroke = (e) => {
  if (!modelStroke) return;
  e.stopPropagation();
  modelStroke = null;
  tools.up(e);
};
modelHost.addEventListener('pointerup', endModelStroke, true);
modelHost.addEventListener('pointercancel', endModelStroke, true);
modelHost.addEventListener('pointerleave', () => { if (!modelStroke) { modelView.setCursor(null); tools.hover = null; view.request(); } });
modelHost.addEventListener('contextmenu', (e) => e.preventDefault());

// ------------------------------------------------------------------ dialogs
function modal(title, body, buttons) {
  return new Promise((resolve) => {
    $('modalTitle').textContent = title;
    const b = $('modalBody'); b.innerHTML = ''; b.append(body);
    const bb = $('modalButtons'); bb.innerHTML = '';
    for (const [label, value, primary] of buttons) {
      const btn = el('button', { class: primary ? 'primary' : '' }, label);
      btn.onclick = () => { $('modal').classList.add('hidden'); document.removeEventListener('keydown', onKey, true); resolve(value); };
      bb.append(btn);
    }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); $('modal').classList.add('hidden'); document.removeEventListener('keydown', onKey, true); resolve(null); }
      if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); const p = buttons.find((x) => x[2]); $('modal').classList.add('hidden'); document.removeEventListener('keydown', onKey, true); resolve(p ? p[1] : null); }
    };
    document.addEventListener('keydown', onKey, true);
    $('modal').classList.remove('hidden');
    const f = b.querySelector('input,select'); if (f) f.focus();
  });
}
async function confirmDiscardDirty(action) {
  if (!ed.dirty) return true;
  const r = await api.confirm(`You have unsaved changes. ${action} anyway?`, [action, 'Cancel']);
  return r === 0;
}

async function newDialog() {
  if (!(await confirmDiscardDirty('Create new texture'))) return;
  const w = el('input', { type: 'number', min: 1, max: 2048, value: 16 });
  const h = el('input', { type: 'number', min: 1, max: 2048, value: 16 });
  const presets = el('select');
  for (const p of ['16', '32', '64', '128', '64x32 (entity)', '64x64 (skin)']) presets.append(el('option', {}, p));
  presets.onchange = () => { const [a, b] = presets.value.split(' ')[0].split('x'); w.value = a; h.value = b || a; };
  const fill = el('select');
  for (const [v, t] of [['transparent', 'Transparent'], ['primary', 'Primary color'], ['material', 'Current material']]) fill.append(el('option', { value: v }, t));
  const body = el('div', { class: 'form' }, 'Preset', presets, 'Width', w, 'Height', h, 'Fill', fill);
  const ok = await modal('New texture', body, [['Cancel', false], ['Create', true, true]]);
  if (!ok) return;
  const W = Math.max(1, Math.min(2048, +w.value | 0)), H = Math.max(1, Math.min(2048, +h.value | 0));
  let data = new Uint8ClampedArray(W * H * 4);
  if (fill.value === 'primary') { const c = colorRGBA('primary'); for (let i = 0; i < data.length; i += 4) data.set(c, i); }
  if (fill.value === 'material' && currentMaterial) {
    const proc = processMaterial(currentMaterial, S, { getMaterial: (id) => matById.get(id), canvasPalette: [] });
    data = buildMaterialPlane(proc, W, H, S.rotation);
  }
  ed.newDocument(W, H, data);
  docName = 'untitled'; projectPath = null; ed.dirty = false; updateTitle();
}

async function resizeDialog() {
  const w = el('input', { type: 'number', min: 1, max: 2048, value: ed.W });
  const h = el('input', { type: 'number', min: 1, max: 2048, value: ed.H });
  const anchor = el('select'); anchor.append(el('option', { value: 'tl' }, 'Top-left'), el('option', { value: 'c' }, 'Center'));
  const ok = await modal('Resize canvas', el('div', { class: 'form' }, 'Width', w, 'Height', h, 'Anchor', anchor), [['Cancel', false], ['Resize', true, true]]);
  if (!ok) return;
  ed.resize(Math.max(1, Math.min(2048, +w.value | 0)), Math.max(1, Math.min(2048, +h.value | 0)), anchor.value);
}

function helpDialog() {
  const rows = [
    ['Enter', 'Confirm pending edits (also closes polygon lasso)'], ['Esc', 'Discard pending edits / cancel polygon / deselect'],
    ['B', 'Material brush'], ['Right-drag / Alt-drag', 'Hide material (material brush)'], ['[  ]', 'Brush size down / up'],
    ['M / Shift+M', 'Rectangle / ellipse select'], ['L / Shift+L', 'Lasso / polygon lasso'], ['W / Shift+W', 'Magic wand / select color'],
    ['Q', 'Brush (pixel) select'], ['Shift / Alt / Shift+Alt', 'Add / subtract / intersect selection while dragging'],
    ['P E U G D I', 'Pencil, eraser, line, bucket, shade, eyedropper'], ['H, Space-drag, middle mouse', 'Pan'], ['Wheel', 'Zoom'],
    ['X', 'Swap primary / secondary color'], ['T', 'Toggle focus tint outside selection'],
    ['Ctrl+A / D / I', 'Select all / deselect / invert'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+S / Ctrl+E', 'Save project / export PNG'],
    ['F1 / F2 / F3', 'Canvas / 3D / split view'],
    ['3D view', 'With "Paint on model" on, every tool works on the model surface; drag empty space (or hold Space) to orbit'], ['Ctrl+T', 'Tile view (paint wraps seamlessly)']
  ];
  const t = el('table');
  for (const [k, d] of rows) t.append(el('tr', {}, el('td', {}, k), el('td', {}, d)));
  const intro = el('p', { class: 'muted' }, 'Workflow: make a selection (or Select All) → pick a material and tweak it → paint with the material brush to reveal it inside the selection → Confirm.');
  modal('Keyboard shortcuts', el('div', {}, intro, t), [['Close', true, true]]);
}

// ------------------------------------------------------------------ files
async function importImage() {
  if (!(await confirmDiscardDirty('Import image'))) return;
  const f = await api.openFile('image');
  if (!f) return;
  try {
    const img = await loadImageData(f.dataURL);
    if (img.w > 4096 || img.h > 4096) { toast('Image too large (max 4096 px)'); return; }
    ed.newDocument(img.w, img.h, img.data);
    docName = f.name.replace(/\.[^.]+$/, ''); projectPath = null;
    ed.dirty = false; updateTitle();
    toast(`Imported ${f.name} (${img.w}×${img.h})`);
  } catch (e) { toast('Could not open image'); console.error(e); }
}

function projectJSON() {
  const s = ed.session;
  return JSON.stringify({
    app: 'Minecraftify', version: 1, name: docName, W: ed.W, H: ed.H,
    image: bytesToB64(new Uint8Array(ed.image.buffer.slice(0))),
    selection: ed.selection ? bytesToB64(ed.selection) : null,
    session: s ? { work: bytesToB64(new Uint8Array(s.work.buffer.slice(0))), reveal: bytesToB64(new Uint8Array(s.reveal.buffer.slice(0))), mat: bytesToB64(new Uint8Array(s.mat.buffer.slice(0))), matId: s.matId } : null,
    material: currentMaterial ? currentMaterial.id : null,
    materialSettings: deepClone(S),
    model: { text: modelView.modelText, kind: modelView.modelKind, name: modelView.modelName, texKey: modelView.texKey, tile: modelView.tile },
    view: { tileView: ui.tileView }
  });
}
async function saveProject(as) {
  let p = projectPath;
  if (!p || as) {
    p = await api.saveDialog('project', (docName || 'untitled') + '.mcfy');
    if (!p) return false;
  }
  await api.writeFile(p, projectJSON(), 'utf8');
  projectPath = api.browser ? null : p;
  docName = p.split(/[\\/]/).pop().replace(/\.mcfy$/i, '');
  ed.dirty = false; updateTitle();
  toast('Project saved');
  return true;
}
async function openProject() {
  if (!(await confirmDiscardDirty('Open project'))) return;
  const f = await api.openFile('project');
  if (!f) return;
  try {
    const j = JSON.parse(f.text);
    if (j.app !== 'Minecraftify') throw new Error('Not a Minecraftify project');
    ed.newDocument(j.W, j.H, new Uint8ClampedArray(b64ToBytes(j.image).buffer));
    if (j.material && matById.has(j.material)) {
      if (j.materialSettings) matSettingsAll[j.material] = mergeSettings(j.materialSettings);
      selectMaterial(j.material);
    }
    if (j.selection) ed.selection = b64ToBytes(j.selection);
    if (j.session) {
      ed.session = {
        work: new Uint8ClampedArray(b64ToBytes(j.session.work).buffer),
        reveal: new Float32Array(b64ToBytes(j.session.reveal).buffer),
        mat: j.session.mat ? new Uint8ClampedArray(b64ToBytes(j.session.mat).buffer) : new Uint8ClampedArray(ed.plane || new Uint8ClampedArray(j.W * j.H * 4)),
        matId: j.session.matId
      };
    }
    ed.emit('selection'); ed.emit('session');
    refreshPlane(true);
    ed.recomposite();
    if (j.model && j.model.text) {
      try {
        modelView.loadText(j.model.text, j.model.kind, j.model.name);
        if (j.model.tile) modelView.setTiling(j.model.tile.count, j.model.tile.layout);
        if (j.model.texKey) modelView.setTexKey(j.model.texKey);
        renderModelToolbar();
      } catch (e) { console.warn(e); }
    }
    if (j.view) { ui.tileView = !!j.view.tileView; applyViewToggles(); }
    view.fit();
    projectPath = api.browser ? null : f.path; docName = j.name || f.name.replace(/\.mcfy$/i, '');
    ed.dirty = false; updateTitle();
    toast('Project opened');
  } catch (e) { console.error(e); toast('Could not open project: ' + e.message, 4000); }
}
async function exportPNG() {
  const p = await api.saveDialog('png', (docName || 'texture') + '.png');
  if (!p) return;
  const bytes = await encodePNG(new Uint8Array(ed.composite.buffer), ed.W, ed.H);
  await api.writeFile(p, bytesToB64(bytes), 'base64');
  toast((ed.hasPending ? 'Exported (including unconfirmed edits): ' : 'Exported ') + p.split(/[\\/]/).pop());
}
async function importModel() {
  const f = await api.openFile('model');
  if (!f) return;
  const kind = /\.java$/i.test(f.name) ? 'java' : 'json';
  try {
    modelView.loadText(f.text, kind, f.name);
    renderModelToolbar();
    if (ui.viewMode === 'canvas') setViewMode('split');
    ed.markDirty();
    toast(`Loaded model ${f.name}`);
  } catch (e) { console.error(e); toast('Could not load model: ' + e.message, 5000); }
}

// ------------------------------------------------------------------ commands
function selCmd(c) {
  if (ed.hasPending && c !== 'deselect') { toast('Confirm (Enter) or discard (Esc) your edits before changing the selection.'); return; }
  if (ed.hasPending) { toast('Confirm (Enter) or discard (Esc) your edits before changing the selection.'); return; }
  const { W, H } = ed;
  const cur = ed.selection;
  switch (c) {
    case 'select-all': ed.setSelection(Sel.fullMask(W, H), 'Select all'); break;
    case 'deselect': if (cur) ed.setSelection(null, 'Deselect'); break;
    case 'select-invert': ed.setSelection(cur ? Sel.invert(cur) : Sel.fullMask(W, H), 'Invert selection'); break;
    case 'select-grow': if (cur) ed.setSelection(Sel.grow(cur, W, H), 'Grow selection'); break;
    case 'select-shrink': if (cur) ed.setSelection(Sel.shrink(cur, W, H), 'Shrink selection'); break;
    case 'select-border': if (cur) ed.setSelection(Sel.border(cur, W, H), 'Border selection'); break;
    case 'select-opaque': ed.setSelection(Sel.alphaMask(ed.image, W, H, true), 'Select opaque'); break;
    case 'select-transparent': ed.setSelection(Sel.alphaMask(ed.image, W, H, false), 'Select transparent'); break;
    case 'select-color': {
      const c2 = colorRGBA('primary');
      const m = Sel.emptyMask(W, H);
      for (let p = 0; p < W * H; p++) { const i = p * 4; if (ed.image[i] === c2[0] && ed.image[i + 1] === c2[1] && ed.image[i + 2] === c2[2] && ed.image[i + 3] === c2[3]) m[p] = 255; }
      ed.setSelection(m, 'Select color');
      break;
    }
  }
}

async function cmd(c) {
  switch (c) {
    case 'new': return newDialog();
    case 'open-image': return importImage();
    case 'open-project': return openProject();
    case 'save-project': return saveProject(false);
    case 'save-project-as': return saveProject(true);
    case 'save-and-close': if (await saveProject(false)) api.closeNow(); return;
    case 'export-png': return exportPNG();
    case 'import-model': return importModel();
    case 'undo': { const l = ed.undo(); if (l) toast('Undo: ' + l, 1200); return; }
    case 'redo': { const l = ed.redo(); if (l) toast('Redo: ' + l, 1200); return; }
    case 'confirm':
      if (tools.poly) { tools.finishPoly(); return; }
      if (ed.confirm()) { palCache = null; toast('Edits confirmed'); }
      return;
    case 'discard':
      if (tools.cancelPoly()) return;
      if (ed.hasPending) { ed.discard(); toast('Edits discarded'); }
      else if (ed.selection) ed.setSelection(null, 'Deselect');
      return;
    case 'material-fill':
      if (!currentMaterial) return;
      ed.pushUndo('Fill with material'); ed.materialFill(1); return;
    case 'material-clear':
      if (!ed.hasPending) return;
      ed.pushUndo('Hide material'); ed.materialFill(0); return;
    case 'resize': return resizeDialog();
    case 'view-canvas': return setViewMode('canvas');
    case 'view-3d': return setViewMode('3d');
    case 'view-split': return setViewMode('split');
    case 'zoom-fit': return view.fit();
    case 'zoom-in': return view.zoomAt(1.25, view.vw / 2, view.vh / 2);
    case 'zoom-out': return view.zoomAt(0.8, view.vw / 2, view.vh / 2);
    case 'toggle-tint': ui.tint.enabled = !ui.tint.enabled; saveUi(); applyViewToggles(); return;
    case 'toggle-tiling': ui.tileView = !ui.tileView; saveUi(); applyViewToggles(); view.fit(); return;
    case 'toggle-grid': ui.grid = !ui.grid; saveUi(); applyViewToggles(); return;
    case 'help': return helpDialog();
    default:
      if (c.startsWith('select') || c === 'deselect') return selCmd(c);
  }
}
api.onMenu(cmd);

// ------------------------------------------------------------------ keyboard
const TOOL_KEYS = { m: 'sel-rect', 'M': 'sel-ellipse', l: 'sel-lasso', 'L': 'sel-poly', w: 'sel-wand', 'W': 'sel-color', q: 'sel-brush', b: 'mat-brush', p: 'pencil', e: 'eraser', u: 'line', g: 'fill', d: 'shade', i: 'picker', h: 'pan' };
document.addEventListener('keydown', (e) => {
  if (!$('modal').classList.contains('hidden')) return;
  const inField = e.target.closest && e.target.closest('input[type=text],input[type=number],input[type=search],select,textarea');
  if (inField) return;
  const k = e.key;
  if (e.ctrlKey || e.metaKey) {
    if (!api.browser) return; // Electron menu accelerators handle these
    const map = { z: 'undo', y: 'redo', a: 'select-all', d: 'deselect', i: 'select-invert', s: 'save-project', e: 'export-png', o: 'open-image', n: 'new', m: 'import-model', t: 'toggle-tiling', g: 'toggle-grid', 0: 'zoom-fit', ']': 'select-grow', '[': 'select-shrink' };
    const c = map[k.toLowerCase()];
    if (c) { e.preventDefault(); cmd(e.shiftKey && k.toLowerCase() === 'z' ? 'redo' : c); }
    return;
  }
  if (k === ' ') { tools.spaceDown = true; view.canvas.style.cursor = 'grab'; e.preventDefault(); return; }
  if (k === 'Enter') { e.preventDefault(); cmd('confirm'); return; }
  if (k === 'Escape') { cmd('discard'); return; }
  if (k === '[' || k === ']') {
    if (tools.tool === 'mat-brush') { S.brush.size = Math.max(1, Math.min(64, S.brush.size + (k === ']' ? 1 : -1))); onSettingChanged('brush'); renderBrushPanel(); renderToolOptions(); }
    else if (tools.tool === 'sel-brush') { opts.selBrushSize = Math.max(1, Math.min(32, opts.selBrushSize + (k === ']' ? 1 : -1))); renderToolOptions(); }
    else { opts.pencilSize = Math.max(1, Math.min(16, opts.pencilSize + (k === ']' ? 1 : -1))); renderToolOptions(); }
    view.request(); return;
  }
  if (k === 'x' || k === 'X') { swapColors(); return; }
  if (k === 't' || k === 'T') { cmd('toggle-tint'); return; }
  if (k === 'F1') { e.preventDefault(); cmd('view-canvas'); return; }
  if (k === 'F2') { e.preventDefault(); cmd('view-3d'); return; }
  if (k === 'F3') { e.preventDefault(); cmd('view-split'); return; }
  const tk = TOOL_KEYS[e.shiftKey ? k.toUpperCase() : k.toLowerCase()];
  if (tk) setTool(tk);
});
document.addEventListener('keyup', (e) => {
  if (e.key === ' ') { tools.spaceDown = false; view.canvas.style.cursor = tools.tool === 'pan' ? 'grab' : 'crosshair'; }
});

// ------------------------------------------------------------------ boot
renderSwatches();
applyViewToggles();
setViewMode(ui.viewMode);
renderMaterialGrid();
selectMaterial(matById.has(ui.material) ? ui.material : 'builtin:stone');
setTool(ui.tool || 'mat-brush');
renderModelToolbar();
updateSessionBar();
// start with a plain stone texture so there is something to work on
ed.newDocument(16, 16, (() => { const d = new Uint8ClampedArray(16 * 16 * 4); const m = BUILTIN_MATERIALS[0]; d.set(m.data); return d; })());
ed.dirty = false;
updateTitle();
scanMaterials();
window.__mcfy = { ed, view, tools, modelView, cmd, selectMaterial, refreshPlane, get S() { return S; }, setTool };
