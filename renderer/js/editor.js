// Document + editing session model.
//
// committed image ──► session.work (raster edits, masked by selection)
//                    + session.mat revealed through session.reveal (0..1)
//                    = composite (what you see / export)
//
// The material plane is the current material (with its current settings) tiled over the whole
// canvas. Painting with the material brush raises the reveal map and, where it does, captures the
// plane's colour into session.mat. Changing the material or its settings afterwards only changes
// the plane, so what has already been painted is left alone.
import { bayer } from './brushes.js';
import * as Sel from './selection.js';
import { clamp } from './util.js';

export class Editor {
  constructor() {
    this.listeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.plane = null;          // Uint8ClampedArray RGBA, A = material opacity
    this.planeMatId = null;
    this.dirty = false;
    this.newDocument(16, 16);
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  // ---------------- document ----------------
  newDocument(W, H, data) {
    this.W = W; this.H = H;
    this.image = data ? new Uint8ClampedArray(data) : new Uint8ClampedArray(W * H * 4);
    this.selection = null;
    this.session = null;
    this.composite = new Uint8ClampedArray(this.image);
    this.undoStack = []; this.redoStack = [];
    this.plane = null; this.planeMatId = null;
    this.emit('document');
    this.emit('selection');
    this.recomposite();
  }

  get hasPending() { return !!this.session; }

  // ---------------- undo ----------------
  snapshot() {
    return {
      W: this.W, H: this.H,
      image: this.image.slice(),
      selection: this.selection ? this.selection.slice() : null,
      session: this.session ? { work: this.session.work.slice(), reveal: this.session.reveal.slice(), mat: this.session.mat.slice(), matId: this.session.matId } : null
    };
  }
  restore(s) {
    const sizeChanged = s.W !== this.W || s.H !== this.H;
    this.W = s.W; this.H = s.H;
    this.image = s.image.slice();
    this.selection = s.selection ? s.selection.slice() : null;
    this.session = s.session ? { work: s.session.work.slice(), reveal: s.session.reveal.slice(), mat: s.session.mat.slice(), matId: s.session.matId } : null;
    if (sizeChanged) { this.composite = new Uint8ClampedArray(this.W * this.H * 4); this.emit('document'); }
    this.emit('selection');
    this.emit('session');
    this.emit('needs-plane');
    this.recomposite();
  }
  pushUndo(label) {
    const maxSteps = clamp(Math.floor(160e6 / (this.W * this.H * 13)), 10, 150);
    this.undoStack.push({ label, state: this.snapshot() });
    while (this.undoStack.length > maxSteps) this.undoStack.shift();
    this.redoStack = [];
    this.markDirty();
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return false;
    this.redoStack.push({ label: e.label, state: this.snapshot() });
    this.restore(e.state);
    this.markDirty();
    return e.label;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return false;
    this.undoStack.push({ label: e.label, state: this.snapshot() });
    this.restore(e.state);
    this.markDirty();
    return e.label;
  }
  markDirty() { this.dirty = true; this.emit('dirty'); }

  // ---------------- selection ----------------
  setSelection(mask, label = 'Selection') {
    this.pushUndo(label);
    this.selection = mask && !Sel.isEmpty(mask) ? mask : null;
    this.emit('selection');
    if (this.session) this.recomposite();
  }
  selIn(p) { return this.selection ? this.selection[p] / 255 : 1; }

  // ---------------- session ----------------
  ensureSession(matId) {
    if (!this.session) {
      this.session = {
        work: this.image.slice(),
        reveal: new Float32Array(this.W * this.H),
        mat: new Uint8ClampedArray(this.W * this.H * 4),
        matId: matId || null
      };
      this.emit('session');
    }
    return this.session;
  }
  revealHasContent() {
    if (!this.session) return false;
    const r = this.session.reveal;
    for (let i = 0; i < r.length; i++) if (r[i] > 0) return true;
    return false;
  }
  /** Burn the currently revealed material into session.work and clear the reveal map. */
  bakeMaterial() {
    const s = this.session;
    if (!s || !this.revealHasContent()) { if (s) s.reveal.fill(0); return; }
    this.compositeInto(s.work, 0, 0, this.W, this.H, s.work);
    s.reveal.fill(0);
  }
  /** Called when the active material or its settings change. */
  setPlane(plane, matId) {
    // Only affects future painting; already revealed pixels keep their captured colour.
    if (this.session) this.session.matId = matId;
    this.plane = plane;
    this.planeMatId = matId;
  }

  confirm() {
    if (!this.session) { if (this.selection) { this.setSelection(null, 'Deselect'); } return false; }
    this.pushUndo('Confirm edits');
    this.bakeMaterial();
    this.image = this.session.work;
    this.session = null;
    this.selection = null;
    this.emit('session'); this.emit('selection');
    this.recomposite();
    return true;
  }
  discard() {
    if (!this.session) return false;
    this.pushUndo('Discard edits');
    this.session = null;
    this.emit('session');
    this.recomposite();
    return true;
  }

  // ---------------- compositing ----------------
  compositeInto(dst, x0, y0, x1, y1, work) {
    const W = this.W;
    const s = this.session;
    const plane = s ? s.mat : null;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = y * W + x, i = p * 4;
      let r = work[i], g = work[i + 1], b = work[i + 2], a = work[i + 3] / 255;
      if (s && plane) {
        const rv = s.reveal[p];
        if (rv > 0) {
          const sa = (plane[i + 3] / 255) * rv * this.selIn(p);
          if (sa > 0) {
            const oa = sa + a * (1 - sa);
            if (oa > 0) {
              r = (plane[i] * sa + r * a * (1 - sa)) / oa;
              g = (plane[i + 1] * sa + g * a * (1 - sa)) / oa;
              b = (plane[i + 2] * sa + b * a * (1 - sa)) / oa;
            }
            a = oa;
          }
        }
      }
      dst[i] = r; dst[i + 1] = g; dst[i + 2] = b; dst[i + 3] = Math.round(a * 255);
    }
  }
  recomposite(rect) {
    const x0 = rect ? Math.max(0, rect.x0) : 0, y0 = rect ? Math.max(0, rect.y0) : 0;
    const x1 = rect ? Math.min(this.W, rect.x1) : this.W, y1 = rect ? Math.min(this.H, rect.y1) : this.H;
    if (x1 <= x0 || y1 <= y0) return;
    const work = this.session ? this.session.work : this.image;
    this.compositeInto(this.composite, x0, y0, x1, y1, work);
    this.emit('composite', { x0, y0, x1, y1 });
  }

  // ---------------- material painting ----------------
  /**
   * Apply one brush dab to the reveal map.
   * mode: 'reveal' | 'hide'; flow 0..1; wrap: tile-wrap around canvas edges.
   * Returns dirty rect.
   */
  materialDab(stamp, cx, cy, mode, flow, wrap) {
    if (!this.plane) return null;
    const s = this.ensureSession(this.planeMatId);
    const plane = this.plane, mat = s.mat;
    const W = this.W, H = this.H;
    const bx = Math.floor(cx) - stamp.ox, by = Math.floor(cy) - stamp.oy;
    let rect = { x0: W, y0: H, x1: 0, y1: 0 };
    for (let j = 0; j < stamp.h; j++) for (let i = 0; i < stamp.w; i++) {
      let v = stamp.mask[j * stamp.w + i];
      if (v <= 0) continue;
      let X = bx + i, Y = by + j;
      if (wrap) { X = ((X % W) + W) % W; Y = ((Y % H) + H) % H; }
      else if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      if (stamp.hard && v < 1) v = v > bayer(X, Y) ? 1 : 0;
      const p = Y * W + X;
      const sm = this.selIn(p);
      if (sm <= 0 || v <= 0) continue;
      const k = v * flow * sm;
      const r = s.reveal[p];
      if (mode === 'hide') s.reveal[p] = r * (1 - k);
      else {
        const nr = r + (1 - r) * k;
        // blend this pixel toward the current material colour: fully where nothing was revealed
        // yet, and by the dab strength where earlier paint is being painted over
        const f = Math.max(k, nr > 0 ? (nr - r) / nr : 0);
        const i = p * 4;
        for (let c = 0; c < 4; c++) mat[i + c] += (plane[i + c] - mat[i + c]) * f;
        s.reveal[p] = nr;
      }
      if (X < rect.x0) rect.x0 = X; if (Y < rect.y0) rect.y0 = Y;
      if (X + 1 > rect.x1) rect.x1 = X + 1; if (Y + 1 > rect.y1) rect.y1 = Y + 1;
    }
    if (rect.x1 > rect.x0) this.recomposite(rect);
    return rect;
  }
  materialFill(value) {
    if (value > 0 && !this.plane) return;
    const s = this.ensureSession(this.planeMatId);
    for (let p = 0; p < s.reveal.length; p++) if (this.selIn(p) > 0) {
      s.reveal[p] = value;
      if (value > 0) { const i = p * 4; for (let c = 0; c < 4; c++) s.mat[i + c] = this.plane[i + c]; }
    }
    this.recomposite();
  }

  // ---------------- raster tools ----------------
  beginRaster() {
    const s = this.ensureSession(this.planeMatId);
    if (this.revealHasContent()) this.bakeMaterial();
    return s;
  }
  /** Set a pixel in session.work honoring selection; color [r,g,b,a]. */
  putPixel(X, Y, col, wrap) {
    const W = this.W, H = this.H;
    if (wrap) { X = ((X % W) + W) % W; Y = ((Y % H) + H) % H; }
    else if (X < 0 || Y < 0 || X >= W || Y >= H) return false;
    const p = Y * W + X;
    const sm = this.selIn(p);
    if (sm <= 0) return false;
    const w = this.session.work, i = p * 4;
    w[i] = col[0]; w[i + 1] = col[1]; w[i + 2] = col[2]; w[i + 3] = col[3];
    return true;
  }
  shadePixel(X, Y, amount, wrap) {
    const W = this.W, H = this.H;
    if (wrap) { X = ((X % W) + W) % W; Y = ((Y % H) + H) % H; }
    else if (X < 0 || Y < 0 || X >= W || Y >= H) return false;
    const p = Y * W + X;
    if (this.selIn(p) <= 0) return false;
    const w = this.session.work, i = p * 4;
    for (let c = 0; c < 3; c++) w[i + c] = amount > 0 ? w[i + c] + (255 - w[i + c]) * amount : w[i + c] * (1 + amount);
    return true;
  }
  stampSquare(cx, cy, size, fn, wrap) {
    const x0 = Math.floor(cx - (size - 1) / 2), y0 = Math.floor(cy - (size - 1) / 2);
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) fn(x, y, wrap);
    this.recomposite(wrap ? null : { x0, y0, x1: x0 + size, y1: y0 + size });
  }
  floodFill(sx, sy, col, tolerance, contiguous) {
    this.beginRaster();
    const mask = Sel.wandMask(this.session.work, this.W, this.H, sx, sy, tolerance, contiguous);
    for (let p = 0; p < mask.length; p++) if (mask[p] && this.selIn(p) > 0) {
      const i = p * 4, w = this.session.work;
      w[i] = col[0]; w[i + 1] = col[1]; w[i + 2] = col[2]; w[i + 3] = col[3];
    }
    this.recomposite();
  }
  pick(x, y) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return null;
    const i = (y * this.W + x) * 4, c = this.composite;
    return [c[i], c[i + 1], c[i + 2], c[i + 3]];
  }

  // ---------------- canvas ops ----------------
  resize(W, H, anchor = 'tl') {
    this.pushUndo('Resize canvas');
    if (this.session) { this.bakeMaterial(); this.image = this.session.work; this.session = null; }
    const old = this.image, oW = this.W, oH = this.H;
    const ox = anchor === 'c' ? Math.floor((W - oW) / 2) : 0, oy = anchor === 'c' ? Math.floor((H - oH) / 2) : 0;
    const img = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < oH; y++) for (let x = 0; x < oW; x++) {
      const X = x + ox, Y = y + oy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const s = (y * oW + x) * 4, d = (Y * W + X) * 4;
      img[d] = old[s]; img[d + 1] = old[s + 1]; img[d + 2] = old[s + 2]; img[d + 3] = old[s + 3];
    }
    this.W = W; this.H = H; this.image = img; this.selection = null;
    this.composite = new Uint8ClampedArray(W * H * 4);
    this.emit('document'); this.emit('selection'); this.emit('session'); this.emit('needs-plane');
    this.recomposite();
  }
}
