// 2D canvas view: zoom/pan, checkerboard, composite, focus tint, marching ants, tiling, grid.
import * as Sel from './selection.js';
import { hexToRgb } from './util.js';

export class CanvasView {
  constructor(canvas, editor) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ed = editor;
    this.zoom = 16; this.panX = 0; this.panY = 0;
    this.showGrid = true;
    this.tileView = false;         // draw neighbouring tiles around the canvas
    this.tint = { enabled: false, color: '#000000', opacity: 55 };
    this.overlayFns = [];
    this.antsOffset = 0;
    this.comp = document.createElement('canvas');
    this.compCtx = this.comp.getContext('2d');
    this.tintCanvas = document.createElement('canvas');
    this.segs = [];
    this.needs = true;

    editor.on((t, d) => {
      if (t === 'document') { this.resizeComp(); this.fit(); }
      if (t === 'composite') this.updateComp(d);
      if (t === 'selection') { this.rebuildSelection(); }
      this.request();
    });
    this.resizeComp();
    new ResizeObserver(() => this.onResize()).observe(canvas.parentElement);
    this.onResize();
    const loop = (ts) => {
      const newOff = Math.floor(ts / 90) % 16;
      if (this.ed.selection && newOff !== this.antsOffset) { this.antsOffset = newOff; this.needs = true; }
      if (this.needs) { this.needs = false; this.draw(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  request() { this.needs = true; }

  onResize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.floor(r.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(r.height * dpr));
    this.canvas.style.width = r.width + 'px';
    this.canvas.style.height = r.height + 'px';
    if (!this.didFit) { this.didFit = true; this.fit(); }
    this.request();
  }
  get vw() { return this.canvas.width / this.dpr; }
  get vh() { return this.canvas.height / this.dpr; }

  resizeComp() {
    this.comp.width = this.ed.W; this.comp.height = this.ed.H;
    this.tintCanvas.width = this.ed.W; this.tintCanvas.height = this.ed.H;
    this.updateComp(null);
    this.rebuildSelection();
  }
  updateComp(rect) {
    const { W, H, composite } = this.ed;
    if (this.comp.width !== W || this.comp.height !== H) { this.comp.width = W; this.comp.height = H; }
    const x0 = rect ? rect.x0 : 0, y0 = rect ? rect.y0 : 0, x1 = rect ? rect.x1 : W, y1 = rect ? rect.y1 : H;
    const img = new ImageData(composite, W, H);
    this.compCtx.putImageData(img, 0, 0, x0, y0, x1 - x0, y1 - y0);
    if (this.onCompositeChanged) this.onCompositeChanged();
  }
  rebuildSelection() {
    const { W, H, selection } = this.ed;
    this.segs = selection ? Sel.outline(selection, W, H) : [];
    this.rebuildTint();
  }
  rebuildTint() {
    const { W, H, selection } = this.ed;
    const ctx = this.tintCanvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    if (!selection) return;
    const [r, g, b] = hexToRgb(this.tint.color);
    const id = ctx.createImageData(W, H);
    for (let p = 0; p < W * H; p++) if (selection[p] < 128) {
      id.data[p * 4] = r; id.data[p * 4 + 1] = g; id.data[p * 4 + 2] = b; id.data[p * 4 + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    this.request();
  }

  fit() {
    const { W, H } = this.ed;
    const pad = this.tileView ? 3 : 1.15;
    const z = Math.min(this.vw / (W * pad), this.vh / (H * pad));
    this.zoom = Math.max(0.25, z >= 1 ? Math.floor(z) : z);
    this.panX = (this.vw - W * this.zoom) / 2;
    this.panY = (this.vh - H * this.zoom) / 2;
    this.request();
  }
  zoomAt(factor, sx, sy) {
    const nz = Math.min(256, Math.max(0.25, this.zoom * factor));
    const ix = (sx - this.panX) / this.zoom, iy = (sy - this.panY) / this.zoom;
    this.zoom = nz;
    this.panX = sx - ix * nz; this.panY = sy - iy * nz;
    this.request();
  }
  screenToImage(sx, sy) { return [(sx - this.panX) / this.zoom, (sy - this.panY) / this.zoom]; }
  imageToScreen(x, y) { return [this.panX + x * this.zoom, this.panY + y * this.zoom]; }

  draw() {
    const ctx = this.ctx, dpr = this.dpr;
    const { W, H } = this.ed;
    const z = this.zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#16181c';
    ctx.fillRect(0, 0, this.vw, this.vh);
    const ox = Math.round(this.panX), oy = Math.round(this.panY);
    const cw = W * z, ch = H * z;

    const tiles = [];
    if (this.tileView) {
      for (let ty = -1; ty <= 1; ty++) for (let tx = -1; tx <= 1; tx++) tiles.push([tx, ty]);
    } else tiles.push([0, 0]);

    for (const [tx, ty] of tiles) {
      const x = ox + tx * cw, y = oy + ty * ch;
      this.drawChecker(ctx, x, y, cw, ch);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = tx || ty ? 0.85 : 1;
      ctx.drawImage(this.comp, x, y, cw, ch);
      ctx.globalAlpha = 1;
    }
    if (this.tileView) {
      ctx.fillStyle = 'rgba(22,24,28,0.25)';
      for (const [tx, ty] of tiles) if (tx || ty) ctx.fillRect(ox + tx * cw, oy + ty * ch, cw, ch);
    }

    // focus tint (outside selection)
    if (this.tint.enabled && this.ed.selection) {
      ctx.globalAlpha = this.tint.opacity / 100;
      ctx.drawImage(this.tintCanvas, ox, oy, cw, ch);
      ctx.globalAlpha = 1;
    }

    // pixel grid
    if (this.showGrid && z >= 6) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= W; x++) { const X = ox + x * z + 0.5; ctx.moveTo(X, oy); ctx.lineTo(X, oy + ch); }
      for (let y = 0; y <= H; y++) { const Y = oy + y * z + 0.5; ctx.moveTo(ox, Y); ctx.lineTo(ox + cw, Y); }
      ctx.stroke();
      if (W % 16 === 0 && H % 16 === 0 && (W > 16 || H > 16)) {
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.beginPath();
        for (let x = 0; x <= W; x += 16) { const X = ox + x * z + 0.5; ctx.moveTo(X, oy); ctx.lineTo(X, oy + ch); }
        for (let y = 0; y <= H; y += 16) { const Y = oy + y * z + 0.5; ctx.moveTo(ox, Y); ctx.lineTo(ox + cw, Y); }
        ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(ox - 0.5, oy - 0.5, cw + 1, ch + 1);

    // marching ants (dashed outline only - never a fill)
    if (this.segs.length) {
      const path = new Path2D();
      for (const [x0, y0, x1, y1] of this.segs) {
        path.moveTo(ox + x0 * z + 0.5, oy + y0 * z + 0.5);
        path.lineTo(ox + x1 * z + 0.5, oy + y1 * z + 0.5);
      }
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.strokeStyle = '#000';
      ctx.stroke(path);
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -this.antsOffset;
      ctx.strokeStyle = '#fff';
      ctx.stroke(path);
      ctx.setLineDash([]);
    }

    for (const fn of this.overlayFns) fn(ctx, this);
  }

  drawChecker(ctx, x, y, w, h) {
    if (!this.checkerPattern) {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const g = c.getContext('2d');
      g.fillStyle = '#3a3d44'; g.fillRect(0, 0, 16, 16);
      g.fillStyle = '#2d3036'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
      this.checkerPattern = ctx.createPattern(c, 'repeat');
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.translate(x, y);
    ctx.fillStyle = this.checkerPattern;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}
