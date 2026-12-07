// Pointer interaction for all tools.
import * as Sel from './selection.js';

export const TOOLS = [
  { id: 'sel-rect', group: 'select', name: 'Rectangle Select', key: 'M', icon: 'rect' },
  { id: 'sel-ellipse', group: 'select', name: 'Ellipse Select', key: 'Shift+M', icon: 'ellipse' },
  { id: 'sel-lasso', group: 'select', name: 'Lasso (freehand)', key: 'L', icon: 'lasso' },
  { id: 'sel-poly', group: 'select', name: 'Polygon Lasso', key: 'Shift+L', icon: 'poly' },
  { id: 'sel-wand', group: 'select', name: 'Magic Wand', key: 'W', icon: 'wand' },
  { id: 'sel-color', group: 'select', name: 'Select by Color (global)', key: 'Shift+W', icon: 'colorsel' },
  { id: 'sel-brush', group: 'select', name: 'Brush / Pixel Select', key: 'Q', icon: 'selbrush' },
  { id: 'mat-brush', group: 'material', name: 'Material Brush', key: 'B', icon: 'matbrush' },
  { id: 'pencil', group: 'draw', name: 'Pencil', key: 'P', icon: 'pencil' },
  { id: 'eraser', group: 'draw', name: 'Eraser', key: 'E', icon: 'eraser' },
  { id: 'line', group: 'draw', name: 'Line', key: 'U', icon: 'line' },
  { id: 'fill', group: 'draw', name: 'Paint Bucket', key: 'G', icon: 'fill' },
  { id: 'shade', group: 'draw', name: 'Shade (L: darken / R: lighten)', key: 'D', icon: 'shade' },
  { id: 'picker', group: 'draw', name: 'Eyedropper', key: 'I', icon: 'picker' },
  { id: 'pan', group: 'view', name: 'Hand (pan)', key: 'H', icon: 'pan' }
];

export class ToolController {
  constructor(view, editor, app) {
    this.view = view; this.ed = editor; this.app = app;
    this.tool = 'mat-brush';
    this.drag = null;
    this.hover = null;
    this.poly = null;      // in-progress polygon lasso points
    this.spaceDown = false;
    const c = view.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e));
    c.addEventListener('pointerleave', () => { this.hover = null; this.view.request(); this.app.status({ pos: null }); });
    c.addEventListener('dblclick', () => { if (this.poly) this.finishPoly(); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (e.ctrlKey || !e.shiftKey) this.view.zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top);
      else { this.view.panX -= e.deltaY; this.view.request(); }
    }, { passive: false });
    view.overlayFns.push((ctx, v) => this.drawOverlay(ctx, v));
  }

  setTool(id) {
    if (this.poly && id !== 'sel-poly') { this.poly = null; }
    this.tool = id;
    this.view.canvas.style.cursor = id === 'pan' ? 'grab' : 'crosshair';
    this.view.request();
  }

  pos(e) {
    const r = this.view.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [x, y] = this.view.screenToImage(sx, sy);
    return { sx, sy, x, y, px: Math.floor(x), py: Math.floor(y) };
  }
  get wrap() { return this.view.tileView; }
  wrapPt(px, py) {
    if (!this.wrap) return [px, py];
    const { W, H } = this.ed;
    return [((px % W) + W) % W, ((py % H) + H) % H];
  }

  selMode(e) {
    if (e.shiftKey && e.altKey) return 'intersect';
    if (e.shiftKey) return 'add';
    if (e.altKey) return 'subtract';
    return this.app.opts.selMode;
  }
  selectionLocked() {
    if (this.ed.hasPending) {
      this.app.toast('Confirm (Enter) or discard (Esc) your edits before changing the selection.');
      return true;
    }
    return false;
  }

  // p (optional): a position already in image space, e.g. picked on the 3D model.
  down(e, p) {
    if (!p) { p = this.pos(e); this.view.canvas.setPointerCapture(e.pointerId); }
    if (e.button === 1 || this.tool === 'pan' || this.spaceDown) {
      this.drag = { kind: 'pan', sx: p.sx, sy: p.sy, px: this.view.panX, py: this.view.panY };
      this.view.canvas.style.cursor = 'grabbing';
      return;
    }
    const right = e.button === 2;
    const t = this.tool;
    const o = this.app.opts;
    if (t.startsWith('sel-')) {
      if (this.selectionLocked()) return;
      const mode = this.selMode(e);
      const [wx, wy] = this.wrapPt(p.px, p.py);
      if (t === 'sel-rect' || t === 'sel-ellipse') this.drag = { kind: t, ax: p.px, ay: p.py, bx: p.px, by: p.py, mode };
      else if (t === 'sel-lasso') this.drag = { kind: t, pts: [[p.x, p.y]], mode };
      else if (t === 'sel-poly') {
        if (!this.poly) this.poly = { pts: [[p.x, p.y]], mode };
        else {
          const f = this.poly.pts[0];
          const [fx, fy] = this.view.imageToScreen(f[0], f[1]);
          if (Math.hypot(fx - p.sx, fy - p.sy) < 8 && this.poly.pts.length > 2) this.finishPoly();
          else this.poly.pts.push([p.x, p.y]);
        }
        this.view.request();
      } else if (t === 'sel-wand' || t === 'sel-color') {
        const m = Sel.wandMask(this.ed.composite, this.ed.W, this.ed.H, wx, wy, o.wandTolerance, t === 'sel-wand' && o.wandContiguous, o.wandDiagonal);
        this.ed.setSelection(Sel.combine(this.ed.selection, m, mode), 'Magic wand');
      } else if (t === 'sel-brush') {
        const base = this.ed.selection ? this.ed.selection.slice() : Sel.emptyMask(this.ed.W, this.ed.H);
        const erase = right || mode === 'subtract';
        if (mode === 'replace' && !right) base.fill(0);
        this.ed.pushUndo('Brush select');
        this.ed.selection = base;
        this.drag = { kind: t, last: [p.x, p.y], value: erase ? 0 : 255 };
        this.paintSel(p.x, p.y);
      }
      return;
    }
    if (t === 'picker') {
      const [wx, wy] = this.wrapPt(p.px, p.py);
      const c = this.ed.pick(wx, wy);
      if (c) this.app.setColor(right ? 'secondary' : 'primary', c);
      return;
    }
    if (t === 'fill') {
      const [wx, wy] = this.wrapPt(p.px, p.py);
      if (wx < 0 || wy < 0 || wx >= this.ed.W || wy >= this.ed.H) return;
      this.ed.pushUndo('Fill');
      this.ed.floodFill(wx, wy, this.app.colorRGBA(right ? 'secondary' : 'primary'), o.fillTolerance, o.fillContiguous);
      return;
    }
    if (t === 'mat-brush') {
      if (!this.app.currentMaterial) { this.app.toast('Pick a material first.'); return; }
      this.ed.pushUndo('Material brush');
      const hide = right || e.altKey || o.matMode === 'hide';
      this.drag = { kind: t, last: [p.x, p.y], carry: 0, hide };
      this.matDab(p.x, p.y, hide);
      return;
    }
    if (t === 'pencil' || t === 'eraser' || t === 'shade') {
      this.ed.pushUndo(t === 'pencil' ? 'Pencil' : t === 'eraser' ? 'Eraser' : 'Shade');
      this.ed.beginRaster();
      this.drag = { kind: t, last: [p.px, p.py], right, visited: new Set() };
      this.rasterAt(p.px, p.py);
      return;
    }
    if (t === 'line') {
      this.drag = { kind: t, ax: p.px, ay: p.py, bx: p.px, by: p.py, right };
    }
  }

  move(e, p) {
    if (!p) p = this.pos(e);
    this.hover = p;
    this.app.status({ pos: [p.px, p.py] });
    const d = this.drag;
    if (!d) { this.view.request(); return; }
    if (d.kind === 'pan') {
      this.view.panX = d.px + (p.sx - d.sx); this.view.panY = d.py + (p.sy - d.sy);
      this.view.request(); return;
    }
    if (d.kind === 'sel-rect' || d.kind === 'sel-ellipse' || d.kind === 'line') {
      d.bx = p.px; d.by = p.py;
      if (e.shiftKey && d.kind !== 'line') { // constrain square/circle
        const s = Math.max(Math.abs(d.bx - d.ax), Math.abs(d.by - d.ay));
        d.bx = d.ax + Math.sign(d.bx - d.ax || 1) * s; d.by = d.ay + Math.sign(d.by - d.ay || 1) * s;
      }
    } else if (d.kind === 'sel-lasso') d.pts.push([p.x, p.y]);
    else if (p.jump && (d.kind === 'sel-brush' || d.kind === 'mat-brush' || d.kind === 'pencil' || d.kind === 'eraser' || d.kind === 'shade')) {
      // the stroke crossed a UV seam on the 3D model: restart it here instead of drawing a line
      // across unrelated parts of the texture
      if (d.kind === 'sel-brush') { d.last = [p.x, p.y]; this.paintSel(p.x, p.y); }
      else if (d.kind === 'mat-brush') { d.last = [p.x, p.y]; d.carry = 0; this.matDab(p.x, p.y, d.hide); }
      else { d.last = [p.px, p.py]; this.rasterAt(p.px, p.py); }
    }
    else if (d.kind === 'sel-brush') {
      const [lx, ly] = d.last;
      const n = Math.max(1, Math.ceil(Math.hypot(p.x - lx, p.y - ly)));
      for (let i = 1; i <= n; i++) this.paintSel(lx + (p.x - lx) * i / n, ly + (p.y - ly) * i / n);
      d.last = [p.x, p.y];
    } else if (d.kind === 'mat-brush') {
      const b = this.app.brushSettings();
      // spacing relative to the brush's real footprint (strand brushes are wider than their size)
      const st = this.app.getPreviewStamp();
      const spacing = Math.max(0.5, Math.max(b.size, (st.w + st.h) / 2) * b.spacing / 100);
      const [lx, ly] = d.last;
      const dist = Math.hypot(p.x - lx, p.y - ly);
      let tpos = spacing - d.carry;
      while (tpos <= dist) {
        this.matDab(lx + (p.x - lx) * tpos / dist, ly + (p.y - ly) * tpos / dist, d.hide);
        tpos += spacing;
      }
      d.carry = dist - (tpos - spacing);
      d.last = [p.x, p.y];
    } else if (d.kind === 'pencil' || d.kind === 'eraser' || d.kind === 'shade') {
      const [lx, ly] = d.last;
      this.bresenham(lx, ly, p.px, p.py, (x, y) => this.rasterAt(x, y));
      d.last = [p.px, p.py];
    }
    this.view.request();
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'pan') { this.view.canvas.style.cursor = this.tool === 'pan' ? 'grab' : 'crosshair'; return; }
    const { W, H } = this.ed;
    if (d.kind === 'sel-rect' || d.kind === 'sel-ellipse') {
      const fn = d.kind === 'sel-rect' ? Sel.rectMask : Sel.ellipseMask;
      if (d.ax === d.bx && d.ay === d.by && d.mode === 'replace') {
        // single click without drag: deselect (like most editors)
        if (this.ed.selection) this.ed.setSelection(null, 'Deselect');
      } else {
        this.ed.setSelection(Sel.combine(this.ed.selection, fn(W, H, d.ax, d.ay, d.bx, d.by), d.mode), d.kind === 'sel-rect' ? 'Rectangle select' : 'Ellipse select');
      }
    } else if (d.kind === 'sel-lasso') {
      if (d.pts.length > 1) this.ed.setSelection(Sel.combine(this.ed.selection, Sel.polygonMask(W, H, d.pts), d.mode), 'Lasso select');
    } else if (d.kind === 'sel-brush') {
      const s = this.ed.selection;
      this.ed.selection = s && !Sel.isEmpty(s) ? s : null;
      this.ed.emit('selection');
    } else if (d.kind === 'line') {
      this.ed.pushUndo('Line');
      this.ed.beginRaster();
      this.drag = { kind: 'pencil', right: d.right, visited: new Set() };
      this.bresenham(d.ax, d.ay, d.bx, d.by, (x, y) => this.rasterAt(x, y, 'pencil'));
      this.drag = null;
    }
    this.view.request();
  }

  finishPoly() {
    const pl = this.poly; this.poly = null;
    if (pl && pl.pts.length > 2) this.ed.setSelection(Sel.combine(this.ed.selection, Sel.polygonMask(this.ed.W, this.ed.H, pl.pts), pl.mode), 'Polygon select');
    this.view.request();
  }
  cancelPoly() { if (this.poly) { this.poly = null; this.view.request(); return true; } return false; }

  paintSel(x, y) {
    const size = this.app.opts.selBrushSize;
    Sel.paintMask(this.ed.selection, this.ed.W, this.ed.H, x, y, size, this.drag.value);
    this.ed.emit('selection');
  }

  matDab(x, y, hide) {
    const b = this.app.brushSettings();
    const stamp = this.app.getStamp(b.jitter ? (Math.random() * 1e9) | 0 : 1);
    this.ed.materialDab(stamp, x, y, hide ? 'hide' : 'reveal', b.flow / 100, this.wrap || b.wrap);
  }

  rasterAt(x, y, forceKind) {
    const d = this.drag;
    const kind = forceKind || d.kind;
    const o = this.app.opts;
    const size = kind === 'shade' ? o.shadeSize : o.pencilSize;
    if (kind === 'shade') {
      this.ed.stampSquare(x, y, size, (X, Y, wrap) => {
        const key = X + ',' + Y;
        if (d.visited.has(key)) return;
        d.visited.add(key);
        this.ed.shadePixel(X, Y, (d.right ? 1 : -1) * o.shadeAmount / 100, wrap);
      }, this.wrap);
      return;
    }
    const col = kind === 'eraser' ? [0, 0, 0, 0] : this.app.colorRGBA(d.right ? 'secondary' : 'primary');
    this.ed.stampSquare(x, y, size, (X, Y, wrap) => this.ed.putPixel(X, Y, col, wrap), this.wrap);
  }

  bresenham(x0, y0, x1, y1, fn) {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 100000; guard++) {
      fn(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  // ---------------- overlay drawing ----------------
  drawOverlay(ctx, v) {
    const z = v.zoom;
    const d = this.drag;
    const ants = (draw) => {
      ctx.lineWidth = 1;
      ctx.setLineDash([]); ctx.strokeStyle = '#000'; ctx.beginPath(); draw(); ctx.stroke();
      ctx.setLineDash([4, 4]); ctx.lineDashOffset = -v.antsOffset; ctx.strokeStyle = '#fff'; ctx.beginPath(); draw(); ctx.stroke();
      ctx.setLineDash([]);
    };
    if (d && (d.kind === 'sel-rect' || d.kind === 'sel-ellipse')) {
      const x0 = Math.min(d.ax, d.bx), y0 = Math.min(d.ay, d.by), x1 = Math.max(d.ax, d.bx) + 1, y1 = Math.max(d.ay, d.by) + 1;
      const [sx, sy] = v.imageToScreen(x0, y0);
      const w = (x1 - x0) * z, h = (y1 - y0) * z;
      ants(() => {
        if (d.kind === 'sel-rect') ctx.rect(Math.round(sx) + 0.5, Math.round(sy) + 0.5, Math.round(w), Math.round(h));
        else ctx.ellipse(sx + w / 2, sy + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      });
      this.app.status({ selSize: [x1 - x0, y1 - y0] });
    }
    if (d && d.kind === 'sel-lasso') {
      ants(() => d.pts.forEach(([x, y], i) => { const [a, b] = v.imageToScreen(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }));
    }
    if (this.poly) {
      const pts = this.poly.pts.slice();
      if (this.hover) pts.push([this.hover.x, this.hover.y]);
      ants(() => pts.forEach(([x, y], i) => { const [a, b] = v.imageToScreen(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }));
      const [fx, fy] = v.imageToScreen(pts[0][0], pts[0][1]);
      ctx.strokeStyle = '#ffd34d'; ctx.strokeRect(fx - 4, fy - 4, 8, 8);
    }
    if (d && d.kind === 'line') {
      const pts = [];
      this.bresenham(d.ax, d.ay, d.bx, d.by, (x, y) => pts.push([x, y]));
      const c = this.app.colorRGBA(d.right ? 'secondary' : 'primary');
      ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},0.8)`;
      const s = this.app.opts.pencilSize;
      for (const [x, y] of pts) { const [a, b] = v.imageToScreen(x - Math.floor((s - 1) / 2), y - Math.floor((s - 1) / 2)); ctx.fillRect(a, b, s * z, s * z); }
    }
    // hover cursor preview
    const h = this.hover;
    if (!h || (d && d.kind === 'pan')) return;
    const t = this.tool;
    if (t === 'mat-brush' && this.app.currentMaterial) {
      const st = this.app.getPreviewStamp();
      const bx = h.px - st.ox, by = h.py - st.oy;
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) {
        const m = st.mask[j * st.w + i];
        if (m <= 0.05) continue;
        const [a, b] = v.imageToScreen(bx + i, by + j);
        ctx.globalAlpha = Math.min(1, m);
        ctx.fillRect(a, b, z, z);
      }
      ctx.globalAlpha = 1;
    } else if (t === 'pencil' || t === 'eraser' || t === 'shade' || t === 'sel-brush' || t === 'line') {
      const s = t === 'sel-brush' ? this.app.opts.selBrushSize : t === 'shade' ? this.app.opts.shadeSize : this.app.opts.pencilSize;
      const x0 = t === 'sel-brush' ? Math.floor(h.x - s / 2 + 0.5) : h.px - Math.floor((s - 1) / 2);
      const y0 = t === 'sel-brush' ? Math.floor(h.y - s / 2 + 0.5) : h.py - Math.floor((s - 1) / 2);
      const [a, b] = v.imageToScreen(x0, y0);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeRect(Math.round(a) - 0.5, Math.round(b) - 0.5, s * z + 1, s * z + 1);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeRect(Math.round(a) + 0.5, Math.round(b) + 0.5, s * z - 1, s * z - 1);
    } else if (t !== 'pan') {
      const [a, b] = v.imageToScreen(h.px, h.py);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.strokeRect(Math.round(a) + 0.5, Math.round(b) + 0.5, z - 1, z - 1);
    }
  }
}
