// Minecraft block/item JSON model -> list of textured quads (block units, 0..16).

const FACE_SHADE = { up: 1.0, down: 0.5, north: 0.8, south: 0.8, east: 0.6, west: 0.6 };

function corners(face, f, t) {
  const [x0, y0, z0] = f, [x1, y1, z1] = t;
  // TL, TR, BR, BL as seen looking at the face from outside
  switch (face) {
    case 'north': return [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]];
    case 'south': return [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]];
    case 'east': return [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]];
    case 'west': return [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]];
    case 'up': return [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    case 'down': return [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]];
  }
}
function defaultUV(face, f, t) {
  const [x0, y0, z0] = f, [x1, y1, z1] = t;
  switch (face) {
    case 'up': return [x0, z0, x1, z1];
    case 'down': return [x0, 16 - z1, x1, 16 - z0];
    case 'north': return [16 - x1, 16 - y1, 16 - x0, 16 - y0];
    case 'south': return [x0, 16 - y1, x1, 16 - y0];
    case 'west': return [z0, 16 - y1, z1, 16 - y0];
    case 'east': return [16 - z1, 16 - y1, 16 - z0, 16 - y0];
  }
}

function rotatePoint(p, rot) {
  const o = rot.origin || [8, 8, 8];
  const a = (rot.angle || 0) * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a);
  let x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2];
  let nx = x, ny = y, nz = z;
  if (rot.axis === 'x') { ny = y * c - z * s; nz = y * s + z * c; }
  else if (rot.axis === 'y') { nx = x * c + z * s; nz = -x * s + z * c; }
  else if (rot.axis === 'z') { nx = x * c - y * s; ny = x * s + y * c; }
  if (rot.rescale) {
    const k = 1 / Math.cos(Math.abs(a));
    if (rot.axis !== 'x') nx *= k;
    if (rot.axis !== 'y') ny *= k;
    if (rot.axis !== 'z') nz *= k;
  }
  return [nx + o[0], ny + o[1], nz + o[2]];
}

function resolveTex(ref, textures, depth = 0) {
  if (!ref) return null;
  if (ref.startsWith('#') && depth < 10) {
    const k = ref.slice(1);
    if (textures && textures[k] !== undefined) return resolveTex(textures[k], textures, depth + 1);
    return ref;
  }
  return ref;
}

// Elements synthesised for common vanilla parents that carry no elements in the file.
function parentElements(parent) {
  const p = (parent || '').replace(/^minecraft:/, '');
  const cube = (tex) => [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: tex(f) }])) }];
  if (/cube_all|leaves|block\/block$/.test(p)) return cube(() => '#all');
  if (/cube_column/.test(p)) return cube((f) => (f === 'up' || f === 'down' ? '#end' : '#side'));
  if (/cube_bottom_top/.test(p)) return cube((f) => (f === 'up' ? '#top' : f === 'down' ? '#bottom' : '#side'));
  if (/orientable/.test(p)) return cube((f) => (f === 'up' ? '#top' : f === 'down' ? '#bottom' : f === 'north' ? '#front' : '#side'));
  if (/cube$/.test(p)) return cube((f) => '#' + f);
  if (/cross/.test(p)) {
    const pl = (from, to, rot) => ({ from, to, rotation: rot, shade: false, faces: { north: { uv: [0, 0, 16, 16], texture: '#cross' }, south: { uv: [0, 0, 16, 16], texture: '#cross' } } });
    return [pl([0.8, 0, 8], [15.2, 16, 8], { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true }), pl([0.8, 0, 8], [15.2, 16, 8], { origin: [8, 8, 8], axis: 'y', angle: -45, rescale: true })];
  }
  if (/item\/(generated|handheld)/.test(p)) return 'item';
  if (p.startsWith('block/') || p.startsWith('block')) return cube(() => '#all');
  return null;
}

export function parseJsonModel(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON: ' + e.message); }
  const textures = j.textures || {};
  let elements = j.elements;
  let item = false;
  if (!elements) {
    const pe = parentElements(j.parent);
    if (pe === 'item') item = true;
    else if (pe) elements = pe;
    else throw new Error('Model has no "elements" and its parent "' + (j.parent || 'none') + '" is not a known vanilla shape.');
  }
  if (item) {
    // flat item sprite: front/back quads, 1px thick, centred
    elements = [{ from: [0, 0, 7.5], to: [16, 16, 8.5], faces: { north: { uv: [16, 0, 0, 16], texture: '#layer0' }, south: { uv: [0, 0, 16, 16], texture: '#layer0' } } }];
  }
  const quads = [];
  const texNames = new Set();
  for (const el of elements) {
    if (!el.from || !el.to || !el.faces) continue;
    for (const [face, fd] of Object.entries(el.faces)) {
      const cs = corners(face, el.from, el.to);
      if (!cs) continue;
      const uv = fd.uv || defaultUV(face, el.from, el.to);
      const [u1, v1, u2, v2] = uv;
      let uvs = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
      const k = ((((fd.rotation || 0) / 90) | 0) % 4 + 4) % 4;
      if (k) uvs = uvs.map((_, i) => uvs[(i - k + 4) % 4]);
      const pos = el.rotation ? cs.map((p) => rotatePoint(p, el.rotation)) : cs;
      const tex = resolveTex(fd.texture, textures) || 'missing';
      texNames.add(tex);
      quads.push({
        pos, uv: uvs.map(([u, v]) => [u / 16, v / 16]), tex,
        shade: el.shade === false ? 1 : FACE_SHADE[face]
      });
    }
  }
  return { kind: 'json', quads, textures: [...texNames], item };
}
