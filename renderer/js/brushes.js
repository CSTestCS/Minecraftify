// Procedural brush shapes. Each brush is a generator that draws primitives in texture-pixel
// space. Size does not scale the shape: it extends it (longer strands, longer cracks, more
// scattered elements) while strand thickness / element size stays constant.
import { mulberry32, clamp } from './util.js';

const SS = 4; // supersampling factor

export const BRUSH_SHAPES = [
  { id: 'round', name: 'Round' },
  { id: 'square', name: 'Square' },
  { id: 'grass', name: 'Grass' },
  { id: 'fur', name: 'Fur' },
  { id: 'hair', name: 'Hair' },
  { id: 'stone', name: 'Stone' },
  { id: 'cobble', name: 'Cobble' },
  { id: 'wood', name: 'Wood Grain' },
  { id: 'cracks', name: 'Cracks' },
  { id: 'droplets', name: 'Droplets' },
  { id: 'splatter', name: 'Splatter' },
  { id: 'speckle', name: 'Speckle / Sand' },
  { id: 'moss', name: 'Moss' },
  { id: 'leaves', name: 'Leaves' },
  { id: 'scratches', name: 'Scratches' },
  { id: 'vines', name: 'Vines' },
  { id: 'bark', name: 'Bark' },
  { id: 'roots', name: 'Roots' },
  { id: 'drips', name: 'Drips' },
  { id: 'crystals', name: 'Crystals' }
];
export const BRUSH_VARIANTS = [
  { id: 'vertical', name: 'Vertical' },
  { id: 'horizontal', name: 'Horizontal' },
  { id: 'radial', name: 'Radial' }
];

// ---- drawing primitives -----------------------------------------------------
// Hard (aliased) pen: rasterizes straight into a pixel grid. A pixel is set only when its centre
// lies inside the shape (or for 1px strokes, when Bresenham steps through it) - partially
// covered pixels are ignored, so shapes stay crisp pixel art instead of bloating.
class HardPen {
  constructor(D, E, horiz) { this.D = D; this.E = E; this.h = horiz; this.buf = new Uint8Array(D * D); }
  t(x, y) { return this.h ? [-y, x] : [x, y]; }
  set(i, j) { if (i >= 0 && j >= 0 && i < this.D && j < this.D) this.buf[j * this.D + i] = 1; }
  px(x, y) { return [Math.floor(x + 0.5) + this.E, Math.floor(y + 0.5) + this.E]; }
  seg(a, b, thick) {
    let [x0, y0] = this.px(a[0], a[1]); const [x1, y1] = this.px(b[0], b[1]);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let g = 0; g < 4096; g++) {
      this.set(x0, y0);
      if (thick) { this.set(x0 + 1, y0); this.set(x0, y0 + 1); }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  line(pts, w = 1) {
    const tp = pts.map((p) => this.t(p[0], p[1]));
    if (tp.length === 1) { this.set(...this.px(tp[0][0], tp[0][1])); return; }
    for (let i = 1; i < tp.length; i++) this.seg(tp[i - 1], tp[i], w >= 1.3);
  }
  // fill pixels whose centre satisfies inside(cx, cy) within the bbox; fall back to the nearest pixel
  fillTest(x0, y0, x1, y1, inside, fx, fy) {
    let any = false;
    for (let j = Math.floor(y0 + this.E - 1); j <= Math.ceil(y1 + this.E + 1); j++)
      for (let i = Math.floor(x0 + this.E - 1); i <= Math.ceil(x1 + this.E + 1); i++)
        if (inside(i - this.E, j - this.E)) { this.set(i, j); any = true; }
    if (!any) this.set(...this.px(fx, fy));
  }
  dot(x, y, r) {
    const [a, b] = this.t(x, y);
    r = Math.max(0.35, r);
    const rt = r > 1 ? r - 0.3 : r; // trim so circles don't grow single-pixel nubs at the poles
    this.fillTest(a - r, b - r, a + r, b + r, (cx, cy) => (cx - a) ** 2 + (cy - b) ** 2 <= rt * rt + 0.01, a, b);
  }
  ellipse(x, y, rx, ry, rot = 0) {
    const [a, b] = this.t(x, y);
    if (this.h) rot += Math.PI / 2;
    rx = Math.max(0.35, rx > 1 ? rx - 0.3 : rx); ry = Math.max(0.35, ry > 1 ? ry - 0.3 : ry);
    const c = Math.cos(rot), sn = Math.sin(rot), R = Math.max(rx, ry);
    this.fillTest(a - R, b - R, a + R, b + R, (cx, cy) => {
      const dx = cx - a, dy = cy - b;
      const u = (dx * c + dy * sn) / rx, v = (-dx * sn + dy * c) / ry;
      return u * u + v * v <= 1.0001;
    }, a, b);
  }
  poly(pts) {
    const tp = pts.map((p) => this.t(p[0], p[1]));
    const xs = tp.map((p) => p[0]), ys = tp.map((p) => p[1]);
    const inside = (cx, cy) => {
      let c = false;
      for (let i = 0, j = tp.length - 1; i < tp.length; j = i++) {
        const [xi, yi] = tp[i], [xj, yj] = tp[j];
        if ((yi > cy) !== (yj > cy) && cx < xi + (cy - yi) / (yj - yi) * (xj - xi)) c = !c;
      }
      return c;
    };
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    this.fillTest(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), inside, mx, my);
    // long thin polygons (shards): keep a 1px spine so they never break apart
    if (tp.length === 3) { const a = tp[0], b = tp[1], tip = tp[2]; this.seg([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], tip, false); }
  }
  rect(x, y, w, h) { const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; this.poly(pts); }
}

class Pen {
  constructor(ctx, horiz) { this.c = ctx; this.h = horiz; }
  t(x, y) { return this.h ? [-y, x] : [x, y]; }
  line(pts, w = 1) {
    const c = this.c;
    c.lineWidth = w; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath();
    pts.forEach((p, i) => { const [x, y] = this.t(p[0], p[1]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.stroke();
  }
  dot(x, y, r) { const [a, b] = this.t(x, y); this.c.beginPath(); this.c.arc(a, b, Math.max(0.35, r), 0, Math.PI * 2); this.c.fill(); }
  ellipse(x, y, rx, ry, rot = 0) {
    const [a, b] = this.t(x, y);
    if (this.h) { rot += Math.PI / 2; }
    this.c.beginPath(); this.c.ellipse(a, b, Math.max(0.35, rx), Math.max(0.35, ry), rot, 0, Math.PI * 2); this.c.fill();
  }
  poly(pts) {
    const c = this.c; c.beginPath();
    pts.forEach((p, i) => { const [x, y] = this.t(p[0], p[1]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.closePath(); c.fill();
  }
  rect(x, y, w, h) { const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; this.poly(pts); }
}

const rr = (rng, a, b) => a + rng() * (b - a);
const ang = (rng) => rng() * Math.PI * 2;

// curve from (x,y) heading dir (radians, 0 = up) with bend; returns points
function strand(x, y, dir, len, bend, step = 0.75, wave = 0, wavelen = 6, phase = 0) {
  const pts = [[x, y]];
  let px = x, py = y;
  const n = Math.max(2, Math.ceil(len / step));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = dir + bend * t + (wave ? Math.sin(t * len / wavelen * Math.PI * 2 + phase) * wave : 0);
    px += Math.sin(a) * (len / n); py -= Math.cos(a) * (len / n);
    pts.push([px, py]);
  }
  return pts;
}
// random points inside the brush footprint (column for vertical, disc for radial)
function scatterPoint(rng, L, radial, width) {
  if (radial) { const a = ang(rng), r = Math.sqrt(rng()) * L / 2; return [Math.cos(a) * r, Math.sin(a) * r]; }
  return [rr(rng, -width / 2, width / 2), rr(rng, -L / 2, L / 2)];
}
function rock(P, rng, cx, cy, r) {
  const n = 6 + Math.floor(rng() * 3), pts = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; const rad = r * rr(rng, 0.7, 1.15); pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]); }
  P.poly(pts);
}
function crackWalk(P, rng, x, y, dir, len, depth) {
  const pts = [[x, y]];
  let a = dir, travelled = 0;
  while (travelled < len) {
    const st = rr(rng, 1, 2);
    a += rr(rng, -0.6, 0.6); a = dir + clamp(a - dir, -0.9, 0.9);
    x += Math.sin(a) * st; y -= Math.cos(a) * st; travelled += st;
    pts.push([x, y]);
    if (depth < 2 && rng() < 0.18 && len - travelled > 2) {
      crackWalk(P, rng, x, y, a + (rng() < 0.5 ? -1 : 1) * rr(rng, 0.5, 1.1), (len - travelled) * rr(rng, 0.3, 0.6), depth + 1);
    }
  }
  P.line(pts, 1);
}
function rootTree(P, rng, x, y, dir, len, depth) {
  const segs = Math.max(2, Math.round(len / 2));
  const pts = [[x, y]];
  let a = dir;
  for (let i = 0; i < segs; i++) {
    a += rr(rng, -0.35, 0.35);
    x += Math.sin(a) * len / segs; y -= Math.cos(a) * len / segs;
    pts.push([x, y]);
    if (depth < 3 && i > 0 && rng() < 0.3) rootTree(P, rng, x, y, a + (rng() < 0.5 ? -1 : 1) * rr(rng, 0.4, 0.9), len * (1 - i / segs) * rr(rng, 0.5, 0.8), depth + 1);
  }
  P.line(pts, depth === 0 && len > 10 ? 1.4 : 1);
}

// Each generator: (P, L, rng, radial)
// Vertical frame: elements occupy y in [-L/2, L/2], "growth" is upward (-y).
const GEN = {
  round(P, L, rng, radial) {
    if (radial) P.dot(0, 0, L / 2); else P.ellipse(0, 0, Math.max(0.5, L / 4), L / 2);
  },
  square(P, L, rng, radial) {
    if (radial) P.rect(-L / 2, -L / 2, L, L); else { const w = Math.max(1, Math.round(L / 2)); P.rect(-w / 2, -L / 2, w, L); }
  },
  grass(P, L, rng, radial) {
    const n = radial ? 9 : 6;
    for (let i = 0; i < n; i++) {
      if (radial) {
        const a = ang(rng), len = L / 2 * rr(rng, 0.5, 1);
        P.line(strand(Math.sin(a) * 0.5, -Math.cos(a) * 0.5, a, len, rr(rng, -0.5, 0.5)), 1);
      } else {
        const len = L * rr(rng, 0.55, 1);
        P.line(strand(rr(rng, -3, 3), L / 2, rr(rng, -0.25, 0.25), len, rr(rng, -0.6, 0.6)), 1);
      }
    }
  },
  fur(P, L, rng, radial) {
    const n = radial ? 22 : 16;
    const lean = rr(rng, -0.3, 0.3);
    for (let i = 0; i < n; i++) {
      if (radial) {
        const a = ang(rng), r0 = rr(rng, 0, 1.5);
        P.line(strand(Math.sin(a) * r0, -Math.cos(a) * r0, a + rr(rng, -0.2, 0.2), L / 2 * rr(rng, 0.4, 1), rr(rng, -0.3, 0.3)), 1);
      } else {
        P.line(strand(rr(rng, -3, 3), L / 2 - rr(rng, 0, L * 0.3), lean + rr(rng, -0.15, 0.15), L * rr(rng, 0.3, 0.7), rr(rng, -0.3, 0.3)), 1);
      }
    }
  },
  hair(P, L, rng, radial) {
    const n = radial ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const ph = rng() * 6;
      if (radial) { const a = ang(rng); P.line(strand(0, 0, a, L / 2 * rr(rng, 0.8, 1), 0, 0.5, 0.35, 5, ph), 1); }
      else P.line(strand(rr(rng, -2, 2), L / 2, 0, L * rr(rng, 0.85, 1), 0, 0.5, 0.3, 6, ph), 1);
    }
  },
  stone(P, L, rng, radial) {
    const n = radial ? Math.max(1, Math.round((L * L) / 14)) : Math.max(1, Math.round(L / 3));
    for (let i = 0; i < Math.min(n, 120); i++) {
      const [x, y] = scatterPoint(rng, Math.max(L - 2, 1), radial, 3);
      rock(P, rng, x, y, rr(rng, 1.1, 1.9));
    }
  },
  cobble(P, L, rng, radial) {
    const cell = 4;
    const half = L / 2;
    for (let gy = -half; gy < half; gy += cell) {
      for (let gx = radial ? -half : -cell; gx < (radial ? half : cell); gx += cell) {
        const ox = (Math.floor((gy + half) / cell) % 2) * 2;
        const x = gx + ox + cell / 2, y = gy + cell / 2;
        if (radial && x * x + y * y > half * half) continue;
        rock(P, rng, x + rr(rng, -0.3, 0.3), y + rr(rng, -0.3, 0.3), rr(rng, 1.4, 1.7));
      }
    }
  },
  wood(P, L, rng, radial) {
    if (radial) {
      const rings = Math.max(1, Math.floor(L / 4));
      for (let k = 1; k <= rings; k++) {
        const r = k * 2, pts = [], ph = rng() * 6;
        for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2; const rad = r + Math.sin(a * 3 + ph) * 0.3; pts.push([Math.cos(a) * rad, Math.sin(a) * rad]); }
        P.line(pts, 1);
      }
      return;
    }
    const lines = 3;
    for (let i = 0; i < lines; i++) {
      const x0 = (i - (lines - 1) / 2) * 2.2, ph = rng() * 6;
      let y = L / 2;
      while (y > -L / 2) {
        const seg = Math.min(y + L / 2, rr(rng, 3, 9));
        const pts = [];
        for (let s = 0; s <= seg; s += 0.75) pts.push([x0 + Math.sin((y - s) / 4 + ph) * 0.6, y - s]);
        P.line(pts, 1);
        y -= seg + (rng() < 0.4 ? 1.5 : 0);
      }
    }
    if (L > 8 && rng() < 0.5) P.ellipse(rr(rng, -2, 2), rr(rng, -L / 4, L / 4), 1, 1.6);
  },
  cracks(P, L, rng, radial) {
    if (radial) { const n = 3 + Math.floor(rng() * 3); for (let i = 0; i < n; i++) crackWalk(P, rng, 0, 0, ang(rng), L / 2 * rr(rng, 0.7, 1), 0); }
    else crackWalk(P, rng, rr(rng, -1, 1), L / 2, rr(rng, -0.2, 0.2), L, 0);
  },
  droplets(P, L, rng, radial) {
    const n = radial ? Math.max(1, Math.round(L * L / 18)) : Math.max(1, Math.round(L / 3));
    for (let i = 0; i < Math.min(n, 100); i++) {
      const [x, y] = scatterPoint(rng, L, radial, 5);
      const r = rr(rng, 0.6, 1.3);
      P.dot(x, y, r);
      if (!radial && rng() < 0.6) P.line([[x, y], [x, y - r - rr(rng, 0.5, 2)]], 0.9);
    }
  },
  splatter(P, L, rng, radial) {
    P.dot(0, radial ? 0 : L / 2 - 1.5, 1.6);
    const n = radial ? 14 : 10;
    for (let i = 0; i < n; i++) {
      const a = radial ? ang(rng) : rr(rng, -0.45, 0.45);
      const d = (radial ? L / 2 : L - 1.5) * Math.pow(rng(), 0.7);
      const bx = 0, by = radial ? 0 : L / 2 - 1.5;
      const x = bx + Math.sin(a) * d, y = by - Math.cos(a) * d;
      if (rng() < 0.4) P.line([[bx + Math.sin(a) * 1.2, by - Math.cos(a) * 1.2], [bx + Math.sin(a) * Math.min(d, 3.5), by - Math.cos(a) * Math.min(d, 3.5)]], 1);
      P.dot(x, y, rr(rng, 0.45, 1.0));
    }
  },
  speckle(P, L, rng, radial) {
    const n = radial ? Math.max(1, Math.round(L * L * 0.25)) : Math.max(1, Math.round(L * 1.4));
    for (let i = 0; i < Math.min(n, 400); i++) { const [x, y] = scatterPoint(rng, L, radial, 4); P.rect(Math.floor(x), Math.floor(y), 1, 1); }
  },
  moss(P, L, rng, radial) {
    const n = radial ? Math.max(1, Math.round(L * L / 20)) : Math.max(1, Math.round(L / 3));
    for (let i = 0; i < Math.min(n, 80); i++) {
      const [cx, cy] = scatterPoint(rng, Math.max(L - 2, 1), radial, 3);
      const k = 5 + Math.floor(rng() * 4);
      for (let j = 0; j < k; j++) P.dot(cx + rr(rng, -1.5, 1.5), cy + rr(rng, -1.5, 1.5), rr(rng, 0.5, 0.8));
    }
  },
  leaves(P, L, rng, radial) {
    if (radial) {
      const n = Math.max(3, Math.round(L * 0.9));
      for (let i = 0; i < n; i++) { const a = ang(rng), r = rr(rng, 1, L / 2); P.ellipse(Math.cos(a) * r, Math.sin(a) * r, 0.8, 1.7, a + Math.PI / 2); }
      return;
    }
    P.line([[0, L / 2], [0, -L / 2]], 0.8);
    let side = rng() < 0.5 ? 1 : -1;
    for (let y = L / 2 - 1.5; y > -L / 2; y -= rr(rng, 2, 3)) {
      P.ellipse(side * 1.4, y, 0.8, 1.7, side * 0.8); side = -side;
    }
  },
  scratches(P, L, rng, radial) {
    const n = 3 + Math.floor(rng() * 2);
    for (let i = 0; i < n; i++) {
      if (radial) { const a = ang(rng), l = L / 2 * rr(rng, 0.6, 1); const o = rr(rng, -1.5, 1.5); P.line([[Math.cos(a) * l + o, Math.sin(a) * l], [-Math.cos(a) * l + o, -Math.sin(a) * l]], 0.9); }
      else { const x = rr(rng, -3, 3), l = L * rr(rng, 0.6, 1), t = rr(rng, -0.15, 0.15), y0 = rr(rng, -L / 2, L / 2 - l) + l; P.line([[x, y0], [x + Math.sin(t) * l, y0 - l]], 0.9); }
    }
  },
  vines(P, L, rng, radial) {
    const doVine = (x, y, dir, len) => {
      const pts = strand(x, y, dir, len, 0, 0.5, 0.45, 8, rng() * 6);
      P.line(pts, 1);
      for (let i = 3; i < pts.length - 1; i += 4 + Math.floor(rng() * 3)) {
        const [px, py] = pts[i];
        if (rng() < 0.55) P.ellipse(px + (rng() < 0.5 ? -1.2 : 1.2), py, 0.8, 0.8);
        else { const s = rng() < 0.5 ? -1 : 1; P.line([[px, py], [px + s * 1.2, py - 0.8], [px + s * 1.6, py - 1.8], [px + s * 1, py - 2.2]], 0.8); }
      }
    };
    if (radial) { const n = 3; for (let i = 0; i < n; i++) doVine(0, 0, ang(rng), L / 2); }
    else doVine(0, L / 2, 0, L);
  },
  bark(P, L, rng, radial) {
    if (radial) {
      const n = Math.max(4, Math.round(L * 0.8));
      for (let i = 0; i < n; i++) { const a = ang(rng), r0 = rr(rng, 0, L / 2 - 2), r1 = r0 + rr(rng, 2, 4); P.line([[Math.cos(a) * r0, Math.sin(a) * r0], [Math.cos(a) * r1, Math.sin(a) * r1]], 1); }
      return;
    }
    for (let col = -3; col <= 3; col += 2) {
      let y = L / 2;
      let x = col + rr(rng, -0.4, 0.4);
      while (y > -L / 2) {
        const seg = Math.min(rr(rng, 2, 5), y + L / 2);
        P.line([[x, y], [x + rr(rng, -0.4, 0.4), y - seg]], 1);
        y -= seg + rr(rng, 1, 2); x = col + rr(rng, -0.5, 0.5);
      }
    }
  },
  roots(P, L, rng, radial) {
    if (radial) { const n = 3 + Math.floor(rng() * 2); for (let i = 0; i < n; i++) rootTree(P, rng, 0, 0, ang(rng), L / 2, 0); }
    else rootTree(P, rng, 0, -L / 2, Math.PI, L, 0); // grows downward
  },
  drips(P, L, rng, radial) {
    if (radial) {
      P.dot(0, 0, 1.5);
      const n = 6 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) { const a = ang(rng), l = L / 2 * rr(rng, 0.35, 1); const ex = Math.sin(a) * l, ey = -Math.cos(a) * l; P.line([[0, 0], [ex, ey]], 1); P.dot(ex, ey, 0.9); }
      return;
    }
    const top = -L / 2;
    P.line([[-3.5, top], [3.5, top]], 1.2);
    for (let x = -3; x <= 3; x += rr(rng, 1.5, 2.5)) {
      const l = L * rr(rng, 0.25, 1);
      P.line([[x, top], [x, top + l]], 1);
      P.dot(x, top + l, 0.9);
    }
  },
  crystals(P, L, rng, radial) {
    const n = radial ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const a = radial ? ang(rng) : rr(rng, -0.55, 0.55);
      const len = (radial ? L / 2 : L) * rr(rng, 0.45, 1);
      const bx = radial ? 0 : rr(rng, -1.5, 1.5), by = radial ? 0 : L / 2;
      const bw = rr(rng, 0.8, 1.3);
      const tx = bx + Math.sin(a) * len, ty = by - Math.cos(a) * len;
      const nx = Math.cos(a) * bw, ny = Math.sin(a) * bw;
      P.poly([[bx - nx, by - ny], [bx + nx, by + ny], [tx, ty]]);
    }
  }
};

// Bayer 4x4 for dithering soft values when anti-aliasing is off.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
export const bayer = (x, y) => BAYER[((y & 3) << 2) | (x & 3)];

let scratch = null;
/**
 * Build a brush stamp.
 * Returns { w, h, ox, oy, mask: Float32Array, hard }
 * Stamp pixel (i,j) lands on canvas pixel (floor(dabX) - ox + i, floor(dabY) - oy + j).
 */
export function makeStamp(shape, variant, size, seed, falloff, antialias) {
  const L = Math.max(1, size);
  const E = Math.ceil(L / 2 + 8);
  const D = E * 2 + 1;
  const rng = mulberry32(seed);
  const cov = new Float32Array(D * D);
  if (antialias) {
    if (!scratch) scratch = document.createElement('canvas');
    scratch.width = D * SS; scratch.height = D * SS;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, scratch.width, scratch.height);
    ctx.setTransform(SS, 0, 0, SS, (E + 0.5) * SS, (E + 0.5) * SS);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    (GEN[shape] || GEN.round)(new Pen(ctx, variant === 'horizontal'), L, rng, variant === 'radial');
    const src = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
    for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) {
      let s = 0;
      for (let sy = 0; sy < SS; sy++) {
        const row = ((j * SS + sy) * scratch.width + i * SS) * 4 + 3;
        for (let sx = 0; sx < SS; sx++) s += src[row + sx * 4];
      }
      cov[j * D + i] = s / (SS * SS * 255);
    }
  } else {
    const P = new HardPen(D, E, variant === 'horizontal');
    (GEN[shape] || GEN.round)(P, L, rng, variant === 'radial');
    for (let k = 0; k < D * D; k++) cov[k] = P.buf[k];
  }
  let minX = D, minY = D, maxX = -1, maxY = -1;
  for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) {
    const v = cov[j * D + i];
    if (v > 0.004) {
      if (i < minX) minX = i; if (j < minY) minY = j; if (i > maxX) maxX = i; if (j > maxY) maxY = j;
    }
  }
  if (maxX < 0) { // nothing drawn: 1px fallback
    return { w: 1, h: 1, ox: 0, oy: 0, mask: new Float32Array([1]), hard: !antialias };
  }
  // falloff by distance from the stamp centre relative to farthest covered pixel
  let R = 0.5;
  for (let j = minY; j <= maxY; j++) for (let i = minX; i <= maxX; i++) if (cov[j * D + i] > 0) {
    const d = Math.hypot(i - E, j - E); if (d > R) R = d;
  }
  const F = clamp(falloff / 100, 0, 1);
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const mask = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let v = cov[(j + minY) * D + (i + minX)];
    if (v && F > 0) {
      const d = Math.hypot(i + minX - E, j + minY - E) / (R + 0.5);
      const start = 1 - F;
      if (d > start) { const t = clamp((d - start) / F, 0, 1); v *= 1 - t * t * (3 - 2 * t); }
    }
    mask[j * w + i] = v;
  }
  return { w, h, ox: E - minX, oy: E - minY, mask, hard: !antialias };
}

// Thumbnail preview of a brush (for the UI): returns a canvas
export function brushPreview(shape, variant, size, px = 48, antialias = true) {
  const st = makeStamp(shape, variant, size, 1234, 0, antialias);
  const c = document.createElement('canvas');
  c.width = px; c.height = px;
  const ctx = c.getContext('2d');
  const scale = Math.max(1, Math.floor((px - 4) / Math.max(st.w, st.h)));
  const offX = Math.floor((px - st.w * scale) / 2), offY = Math.floor((px - st.h * scale) / 2);
  for (let j = 0; j < st.h; j++) for (let i = 0; i < st.w; i++) {
    const v = st.mask[j * st.w + i];
    if (v <= 0) continue;
    ctx.fillStyle = `rgba(230,236,245,${v})`;
    ctx.fillRect(offX + i * scale, offY + j * scale, scale, scale);
  }
  return c;
}
