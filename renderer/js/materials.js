// Built-in 16x16 seamless noise materials + custom material loading + material processing
// (color override, randomized tile rotation, opacity / alpha-map).
import {
  mulberry32, hash2, clamp, lerp, fbm, periodicValueNoise, periodicWorley, hexToRgb,
  rgbToHsl, hslToRgb, luma, loadImageData
} from './util.js';

const S = 16;

function ramp(stops) {
  const cols = stops.map(hexToRgb);
  return (t) => {
    t = clamp(t, 0, 0.9999) * (cols.length - 1);
    const i = Math.floor(t), f = t - i;
    const a = cols[i], b = cols[Math.min(i + 1, cols.length - 1)];
    return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
  };
}
// Quantize to a stepped palette for a crisp Minecraft-like look.
function stepped(stops) {
  const cols = stops.map(hexToRgb);
  return (t) => cols[clamp(Math.floor(t * cols.length), 0, cols.length - 1)];
}

function gen(fn) {
  const d = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const c = fn(x, y);
    const i = (y * S + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255;
  }
  return d;
}

const BUILTIN_DEFS = [
  { name: 'Stone', fn: () => { const p = stepped(['#5e5e5e', '#6e6e6e', '#7a7a7a', '#858585', '#919191']);
    return gen((x, y) => p(fbm(x, y, S, 11, 3, 8) * 0.7 + hash2(x, y, 1) * 0.3)); } },
  { name: 'Dirt', fn: () => { const p = stepped(['#593d29', '#6c4b32', '#79553a', '#8b6343', '#966c4a']);
    return gen((x, y) => p(hash2(x, y, 2) * 0.65 + periodicValueNoise(x, y, 4, S, 3) * 0.35)); } },
  { name: 'Grass', fn: () => { const p = stepped(['#3f6b25', '#4b7d2c', '#5a9134', '#67a23c', '#79b547']);
    return gen((x, y) => p(hash2(x, y, 4) * 0.55 + periodicValueNoise(x, y, 4, S, 5) * 0.45)); } },
  { name: 'Sand', fn: () => { const p = stepped(['#cdbb85', '#d8c690', '#dfcd98', '#e6d6a3', '#efe0b0']);
    return gen((x, y) => p(hash2(x, y, 6) * 0.5 + periodicValueNoise(x, y, 8, S, 7) * 0.5)); } },
  { name: 'Gravel', fn: () => { const p = stepped(['#4c4746', '#615b59', '#7a7270', '#958c88', '#aaa19c']);
    return gen((x, y) => { const [f1, , id] = periodicWorley(x + 0.5, y + 0.5, S, 18, 8);
      return p(clamp(hash2(id, 0, 9) * 0.8 + 0.25 - f1 * 0.12, 0, 1)); }); } },
  { name: 'Cobblestone', fn: () => { const p = stepped(['#3b3b3b', '#585858', '#6d6d6d', '#828282', '#9a9a9a']);
    return gen((x, y) => { const [f1, f2, id] = periodicWorley(x + 0.5, y + 0.5, S, 7, 10);
      const edge = f2 - f1; if (edge < 0.9) return p(0.05);
      return p(clamp(0.35 + hash2(id, 1, 11) * 0.4 + (edge > 2.5 ? 0.2 : 0) - f1 * 0.04 + hash2(x, y, 12) * 0.15, 0, 1)); }); } },
  { name: 'Planks', fn: () => { const p = stepped(['#6b5232', '#7f6239', '#9c7a48', '#ae8a54', '#b9955c']);
    return gen((x, y) => { const row = Math.floor(y / 4); if (y % 4 === 3) return p(0.02);
      const seam = (row % 2 ? 4 : 12); if (x === seam) return p(0.18);
      return p(clamp(0.45 + (periodicValueNoise(x * 0.25, y * 2, 1, 4, 13 + row) - 0.5) * 0.6 + hash2(x, y, 14) * 0.25, 0, 1)); }); } },
  { name: 'Bark', fn: () => { const p = stepped(['#3a2c19', '#4a3920', '#5d4828', '#6c5530', '#7a6239']);
    return gen((x, y) => p(clamp(periodicValueNoise(x, y * 0.25, 2, S, 15) * 0.7 + hash2(x, y, 16) * 0.3 - (x % 4 === 0 ? 0.3 : 0), 0, 1))); } },
  { name: 'Leaves', fn: () => { const p = stepped(['#1f4d12', '#2d661b', '#3a7d22', '#4a962c', '#5aab37']);
    return gen((x, y) => { const v = hash2(x, y, 17); if (v < 0.12) return [0, 0, 0, 0];
      return p(clamp(periodicValueNoise(x, y, 4, S, 18) * 0.6 + hash2(x, y, 19) * 0.4, 0, 1)); }); } },
  { name: 'Moss', fn: () => { const p = stepped(['#3c5323', '#4a6a2b', '#5a7c33', '#6a8f3d', '#7a9e48']);
    return gen((x, y) => { const [f1] = periodicWorley(x + 0.5, y + 0.5, S, 10, 20);
      return p(clamp(1 - f1 / 4 + hash2(x, y, 21) * 0.35 - 0.2, 0, 1)); }); } },
  { name: 'Snow', fn: () => { const p = stepped(['#d9e6ee', '#e4eef3', '#edf4f7', '#f5f9fb', '#ffffff']);
    return gen((x, y) => p(hash2(x, y, 22) * 0.4 + fbm(x, y, S, 23, 2, 8) * 0.6)); } },
  { name: 'Ice', fn: () => { const p = ramp(['#7da7e8', '#8db4ef', '#a2c4f5', '#bcd6fa']);
    return gen((x, y) => { const streak = periodicValueNoise(x + y, x - y, 4, S, 24);
      return p(clamp(streak * 0.7 + hash2(x, y, 25) * 0.15 + ((x + y * 3) % 11 === 0 ? 0.3 : 0), 0, 1)); }); } },
  { name: 'Water', fn: () => { const p = stepped(['#2a4fb5', '#3159c4', '#3a64d1', '#4672dc', '#5a86e6']);
    return gen((x, y) => p(clamp(0.5 + 0.35 * Math.sin((x / S) * Math.PI * 2 * 2 + periodicValueNoise(x, y, 4, S, 26) * 4) * Math.cos((y / S) * Math.PI * 2) + hash2(x, y, 27) * 0.2 - 0.1, 0, 1))); } },
  { name: 'Lava', fn: () => { const p = ramp(['#8f1a00', '#cf4c00', '#f07d0a', '#ffb22b', '#fff16b']);
    return gen((x, y) => { const [f1, f2] = periodicWorley(x + 0.5, y + 0.5, S, 6, 28);
      return p(clamp((f2 - f1) / 5 * 0.7 + hash2(x, y, 29) * 0.2 + fbm(x, y, S, 30, 2, 8) * 0.2, 0, 1)); }); } },
  { name: 'Netherrack', fn: () => { const p = stepped(['#4a1716', '#5e1f1d', '#6f2725', '#823230', '#913b39']);
    return gen((x, y) => p(clamp(hash2(x, y, 31) * 0.55 + periodicValueNoise(x, y, 2, S, 32) * 0.45, 0, 1))); } },
  { name: 'Obsidian', fn: () => { const p = ramp(['#0e0b18', '#16111f', '#211833', '#3b2b5a', '#5f4592']);
    return gen((x, y) => { const v = periodicValueNoise(x, y, 4, S, 33);
      return p(clamp(Math.pow(v, 2.2) + (hash2(x, y, 34) > 0.94 ? 0.6 : 0), 0, 1)); }); } },
  { name: 'Clay', fn: () => { const p = stepped(['#8e93a1', '#9a9fad', '#a3a8b6', '#acb1bf']);
    return gen((x, y) => p(clamp(hash2(x, y, 35) * 0.3 + periodicValueNoise(x, y, 8, S, 36) * 0.7, 0, 1))); } },
  { name: 'Deepslate', fn: () => { const p = stepped(['#2e2e33', '#3a3a40', '#46464c', '#525258', '#5e5e64']);
    return gen((x, y) => p(clamp(periodicValueNoise(x * 0.5, y * 2, 2, S, 37) * 0.6 + hash2(x, y, 38) * 0.4, 0, 1))); } },
  { name: 'Wool', fn: () => { const p = stepped(['#c8c8c8', '#d4d4d4', '#dedede', '#e8e8e8', '#f2f2f2']);
    return gen((x, y) => p(clamp(0.5 + 0.25 * Math.sin((x + y) * 1.6) * Math.sin((x - y) * 1.6) + hash2(x, y, 39) * 0.35 - 0.1, 0, 1))); } },
  { name: 'Copper', fn: () => { const p = ramp(['#7a3f2a', '#b8693f', '#d8875a', '#5f9c7d', '#7cc3a0']);
    return gen((x, y) => { const ox = fbm(x, y, S, 40, 3, 8);
      return p(clamp(ox * 0.85 + hash2(x, y, 41) * 0.2 - 0.05, 0, 1)); }); } }
];

export const BUILTIN_MATERIALS = BUILTIN_DEFS.map((d, i) => ({
  id: 'builtin:' + d.name.toLowerCase(),
  name: d.name,
  category: 'Built-in',
  builtin: true,
  w: S, h: S,
  data: d.fn(),
  index: i
}));

export async function loadCustomMaterials(list) {
  const out = [];
  for (const m of list) {
    try {
      const img = await loadImageData(m.dataURL);
      out.push({ id: m.id, name: m.name, category: m.category, builtin: false, w: img.w, h: img.h, data: img.data });
    } catch (e) { console.warn('Could not load material', m.id, e); }
  }
  return out;
}

// ------------------------------------------------------------------
// Settings model (per material, persisted)
// ------------------------------------------------------------------
export function defaultSettings() {
  return {
    color: {
      mode: 'none',         // none | hue | colorize | gradient | match | palette | grayscale | invert | posterize
      strength: 100,        // % between base and recolored
      hue: 0, saturation: 0, lightness: 0,
      tint: '#4fa3ff',
      gradDark: '#1b2b4a', gradLight: '#e8f0ff',
      paletteMaterial: 'builtin:lava',
      levels: 4,
      brightness: 0, contrast: 0
    },
    rotation: { enabled: false, r90: true, r180: true, r270: true, flip: false, seed: 1 },
    opacity: { mode: 'raw', value: 100, strength: 100, invert: false },
    brush: { shape: 'round', variant: 'radial', size: 4, density: 100, flip: false, falloff: 0, antialias: false, spacing: 50, flow: 100, jitter: true, wrap: false }
  };
}

export function mergeSettings(saved) {
  const d = defaultSettings();
  if (!saved) return d;
  for (const k of Object.keys(d)) if (saved[k]) Object.assign(d[k], saved[k]);
  return d;
}

// ------------------------------------------------------------------
// Processing
// ------------------------------------------------------------------
function paletteOf(data) {
  // Unique-ish opaque colors sorted by luminance.
  const set = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 16) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    set.set(key, (set.get(key) || 0) + 1);
  }
  let cols = [...set.keys()].map((k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255]);
  cols.sort((a, b) => luma(...a) - luma(...b));
  if (cols.length > 64) { // reduce to 64 evenly spaced luminance samples
    const r = [];
    for (let i = 0; i < 64; i++) r.push(cols[Math.floor(i * (cols.length - 1) / 63)]);
    cols = r;
  }
  return cols.length ? cols : [[128, 128, 128]];
}

function lumRange(data) {
  let lo = 1, hi = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 16) continue;
    const l = luma(data[i], data[i + 1], data[i + 2]);
    if (l < lo) lo = l; if (l > hi) hi = l;
  }
  if (hi <= lo) { lo = 0; hi = 1; }
  return [lo, hi];
}

/**
 * Produce the processed tile: recolored RGB + per-pixel opacity (0..1).
 * ctx: { getMaterial(id), canvasPalette: [[r,g,b]...] }
 */
export function processMaterial(mat, settings, ctx) {
  const { w, h, data } = mat;
  const out = new Uint8ClampedArray(data.length);
  const alpha = new Float32Array(w * h);
  const c = settings.color;
  const st = clamp(c.strength / 100, 0, 1);
  const [lo, hi] = lumRange(data);
  let meanL = 0, nOpaque = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] >= 16) { meanL += luma(data[i], data[i + 1], data[i + 2]); nOpaque++; }
  meanL = nOpaque ? meanL / nOpaque : 0.5;

  let pal = null;
  if (c.mode === 'palette') {
    const pm = ctx.getMaterial(c.paletteMaterial);
    pal = pm ? paletteOf(pm.data) : null;
  } else if (c.mode === 'match') {
    pal = ctx.canvasPalette && ctx.canvasPalette.length ? ctx.canvasPalette : null;
  }
  const tint = hexToRgb(c.tint), gd = hexToRgb(c.gradDark), gl = hexToRgb(c.gradLight);
  const tintHsl = rgbToHsl(...tint);
  const bri = c.brightness / 100, con = c.contrast / 100;
  const conF = con >= 0 ? 1 + con * 3 : 1 + con;

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    let r = data[i], g = data[i + 1], b = data[i + 2];
    const a = data[i + 3];
    const L = luma(r, g, b);
    const nL = clamp((L - lo) / (hi - lo), 0, 1);
    let nr = r, ng = g, nb = b;
    switch (c.mode) {
      case 'hue': {
        const [hh, ss, ll] = rgbToHsl(r, g, b);
        [nr, ng, nb] = hslToRgb(hh + c.hue / 360, clamp(ss * (1 + c.saturation / 100), 0, 1), clamp(ll + c.lightness / 200, 0, 1));
        break;
      }
      case 'colorize': {
        // Keep the texture's light/dark detail: centre its (normalised) luminance on the tint's
        // lightness, and keep a bit of each pixel's own saturation variation.
        const [, ps] = rgbToHsl(r, g, b);
        // keep the original light/dark contrast, centred on the tint colour's lightness
        const l = clamp(tintHsl[2] + (L - meanL) * 1.25, 0.03, 0.97);
        [nr, ng, nb] = hslToRgb(tintHsl[0], clamp(tintHsl[1] * (0.85 + ps * 0.3), 0, 1), l);
        break;
      }
      case 'gradient':
        nr = lerp(gd[0], gl[0], nL); ng = lerp(gd[1], gl[1], nL); nb = lerp(gd[2], gl[2], nL);
        break;
      case 'palette': case 'match':
        if (pal) { const col = pal[clamp(Math.round(nL * (pal.length - 1)), 0, pal.length - 1)]; nr = col[0]; ng = col[1]; nb = col[2]; }
        break;
      case 'grayscale': nr = ng = nb = L * 255; break;
      case 'invert': nr = 255 - r; ng = 255 - g; nb = 255 - b; break;
      case 'posterize': {
        const lv = Math.max(2, c.levels | 0) - 1;
        nr = Math.round(r / 255 * lv) / lv * 255; ng = Math.round(g / 255 * lv) / lv * 255; nb = Math.round(b / 255 * lv) / lv * 255;
        break;
      }
    }
    r = lerp(r, nr, st); g = lerp(g, ng, st); b = lerp(b, nb, st);
    if (bri || con) {
      r = (r - 128) * conF + 128 + bri * 255; g = (g - 128) * conF + 128 + bri * 255; b = (b - 128) * conF + 128 + bri * 255;
    }
    out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;

    // Opacity
    const o = settings.opacity;
    let al = a / 255;
    if (o.mode === 'raw') al *= o.value / 100;
    else {
      let m = nL;
      if (o.invert) m = 1 - m;
      al *= lerp(1, m, clamp(o.strength / 100, 0, 1)) * (o.value / 100);
    }
    alpha[p] = al;
  }
  return { w, h, rgb: out, alpha };
}

/**
 * Render the processed tile tiled across a canvas of size W x H, with optional
 * randomized per-tile rotation. Returns RGBA where A encodes material opacity.
 */
export function buildMaterialPlane(proc, W, H, rotation) {
  const { w, h, rgb, alpha } = proc;
  const out = new Uint8ClampedArray(W * H * 4);
  const square = w === h;
  const choices = [0];
  if (rotation.enabled) {
    choices.length = 0;
    choices.push(0);
    if (rotation.r90 && square) choices.push(1);
    if (rotation.r180) choices.push(2);
    if (rotation.r270 && square) choices.push(3);
  }
  for (let y = 0; y < H; y++) {
    const ty = Math.floor(y / h), ly = y - ty * h;
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / w), lx = x - tx * w;
      let sx = lx, sy = ly;
      if (rotation.enabled) {
        const r = choices[Math.floor(hash2(tx, ty, rotation.seed * 7919) * choices.length)];
        if (r === 1) { sx = ly; sy = w - 1 - lx; }
        else if (r === 2) { sx = w - 1 - lx; sy = h - 1 - ly; }
        else if (r === 3) { sx = h - 1 - ly; sy = lx; }
        if (rotation.flip && hash2(tx, ty, rotation.seed * 104729 + 1) < 0.5) sx = w - 1 - sx;
      }
      const si = sy * w + sx;
      const di = (y * W + x) * 4;
      out[di] = rgb[si * 4]; out[di + 1] = rgb[si * 4 + 1]; out[di + 2] = rgb[si * 4 + 2];
      out[di + 3] = alpha[si] * 255;
    }
  }
  return out;
}

// Collect a palette from canvas pixels within the selection (for "Match canvas" recolor).
export function canvasPalette(img, W, H, sel) {
  const tmp = [];
  for (let p = 0; p < W * H; p++) {
    if (sel && sel[p] < 128) continue;
    const i = p * 4;
    if (img[i + 3] < 16) continue;
    tmp.push(img[i], img[i + 1], img[i + 2], 255);
  }
  if (!tmp.length) return null;
  return paletteOf(tmp);
}

export { mulberry32 };
