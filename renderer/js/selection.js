// Selection masks: Uint8Array (0 or 255) of size W*H.

export function emptyMask(W, H) { return new Uint8Array(W * H); }
export function fullMask(W, H) { return new Uint8Array(W * H).fill(255); }

export function isEmpty(m) { if (!m) return true; for (let i = 0; i < m.length; i++) if (m[i]) return false; return true; }
export function count(m) { let c = 0; for (let i = 0; i < m.length; i++) if (m[i] >= 128) c++; return c; }

export function bounds(m, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x] >= 128) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function rectMask(W, H, ax, ay, bx, by) {
  const m = emptyMask(W, H);
  const x0 = Math.max(0, Math.min(ax, bx)), x1 = Math.min(W - 1, Math.max(ax, bx));
  const y0 = Math.max(0, Math.min(ay, by)), y1 = Math.min(H - 1, Math.max(ay, by));
  for (let y = y0; y <= y1; y++) m.fill(255, y * W + x0, y * W + x1 + 1);
  return m;
}

export function ellipseMask(W, H, ax, ay, bx, by) {
  const m = emptyMask(W, H);
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx) + 1, y0 = Math.min(ay, by), y1 = Math.max(ay, by) + 1;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
    const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
    if (dx * dx + dy * dy <= 1.0001) m[y * W + x] = 255;
  }
  return m;
}

// Polygon in pixel coordinates (floats). Pixel included if its centre is inside, or the
// outline passes through it (so thin lasso strokes still select something).
export function polygonMask(W, H, pts) {
  const m = emptyMask(W, H);
  if (pts.length < 2) return m;
  for (let y = 0; y < H; y++) {
    const py = y + 0.5;
    const xs = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py)) xs.push(xi + (py - yi) / (yj - yi) * (xj - xi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = a; x <= b; x++) m[y * W + x] = 255;
    }
  }
  if (pts.length <= 3 || count(m) === 0) {
    // include pixels on the outline
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
      for (let s = 0; s <= n; s++) {
        const x = Math.floor(ax + (bx - ax) * s / n), y = Math.floor(ay + (by - ay) * s / n);
        if (x >= 0 && y >= 0 && x < W && y < H) m[y * W + x] = 255;
      }
    }
  }
  return m;
}

function colorDist(img, i, r, g, b, a) {
  const dr = img[i] - r, dg = img[i + 1] - g, db = img[i + 2] - b, da = img[i + 3] - a;
  return Math.sqrt(dr * dr + dg * dg + db * db + da * da) / 2; // 0..255
}

export function wandMask(img, W, H, sx, sy, tolerance, contiguous, diagonal = false) {
  const m = emptyMask(W, H);
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return m;
  const si = (sy * W + sx) * 4;
  const r = img[si], g = img[si + 1], b = img[si + 2], a = img[si + 3];
  const tol = tolerance * 2.55;
  const match = (p) => colorDist(img, p * 4, r, g, b, a) <= tol + 0.001;
  if (!contiguous) {
    for (let p = 0; p < W * H; p++) if (match(p)) m[p] = 255;
    return m;
  }
  const stack = [sy * W + sx];
  m[sy * W + sx] = 255;
  while (stack.length) {
    const p = stack.pop();
    const x = p % W, y = (p - x) / W;
    const nb = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    if (diagonal) nb.push([x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x + 1, y + 1]);
    for (const [nx, ny] of nb) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      if (m[q] || !match(q)) continue;
      m[q] = 255; stack.push(q);
    }
  }
  return m;
}

export function alphaMask(img, W, H, opaque) {
  const m = emptyMask(W, H);
  for (let p = 0; p < W * H; p++) if ((img[p * 4 + 3] >= 128) === opaque) m[p] = 255;
  return m;
}

// mode: replace | add | subtract | intersect
export function combine(base, next, mode) {
  if (!base || mode === 'replace') return next;
  const out = new Uint8Array(base.length);
  for (let i = 0; i < base.length; i++) {
    const a = base[i] >= 128, b = next[i] >= 128;
    let v;
    if (mode === 'add') v = a || b;
    else if (mode === 'subtract') v = a && !b;
    else v = a && b;
    out[i] = v ? 255 : 0;
  }
  return out;
}

export function invert(m) { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = m[i] >= 128 ? 0 : 255; return o; }

function morph(m, W, H, grow) {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    let v = m[p] >= 128;
    const nb = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    for (const [nx, ny] of nb) {
      const inside = nx >= 0 && ny >= 0 && nx < W && ny < H ? m[ny * W + nx] >= 128 : !grow && v;
      if (grow && inside) v = true;
      if (!grow && !inside) v = false;
    }
    o[p] = v ? 255 : 0;
  }
  return o;
}
export const grow = (m, W, H) => morph(m, W, H, true);
export const shrink = (m, W, H) => morph(m, W, H, false);
export function border(m, W, H) { const s = shrink(m, W, H); return combine(m, s, 'subtract'); }

/** Paint a square/round brush into a mask (for the brush-selection tool). */
export function paintMask(m, W, H, cx, cy, size, value) {
  const r = size / 2;
  const x0 = Math.floor(cx - r + 0.5), y0 = Math.floor(cy - r + 0.5);
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) {
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    if (size > 2) { const dx = x + 0.5 - cx, dy = y + 0.5 - cy; if (dx * dx + dy * dy > r * r + 0.5) continue; }
    m[y * W + x] = value;
  }
}

/**
 * Outline segments of a mask on pixel boundaries, merged into long runs.
 * Returns array of [x0,y0,x1,y1] in pixel units.
 */
export function outline(m, W, H) {
  const segs = [];
  const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] >= 128;
  // horizontal edges
  for (let y = 0; y <= H; y++) {
    let start = -1, startDir = 0;
    for (let x = 0; x <= W; x++) {
      const a = at(x, y - 1), b = at(x, y);
      const edge = x < W && a !== b ? (a ? 1 : -1) : 0;
      if (edge !== startDir) {
        if (startDir !== 0) segs.push([start, y, x, y]);
        start = x; startDir = edge;
      }
    }
  }
  // vertical edges
  for (let x = 0; x <= W; x++) {
    let start = -1, startDir = 0;
    for (let y = 0; y <= H; y++) {
      const a = at(x - 1, y), b = at(x, y);
      const edge = y < H && a !== b ? (a ? 1 : -1) : 0;
      if (edge !== startDir) {
        if (startDir !== 0) segs.push([x, start, x, y]);
        start = y; startDir = edge;
      }
    }
  }
  return segs;
}
