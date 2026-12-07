// Best-effort parser for Java entity model classes as exported by Blockbench / MCP / Mojmap / Yarn.
// Supports:
//   * Mojmap 1.17+:  PartDefinition x = parent.addOrReplaceChild("x", CubeListBuilder.create().texOffs(u,v).addBox(...), PartPose.offsetAndRotation(...));
//   * Yarn (Fabric): ModelPartData x = parent.addChild("x", ModelPartBuilder.create().uv(u,v).cuboid(...), ModelTransform.of(...));
//   * Legacy MCP:    x = new ModelRenderer(this); x.setRotationPoint(..); x.setTextureOffset(u,v).addBox(..); parent.addChild(x);
//                    x.cubeList.add(new ModelBox(x, u, v, ...));
// Output: { kind:'java', texW, texH, roots:[part] } where part = { name, pivot, rot, cubes, children }

// ---- tiny expression evaluator (numbers, + - * /, parentheses, Math.PI, Math.toRadians, casts) ----
function evalExpr(src) {
  if (src == null) return 0;
  let s = String(src).replace(/\(\s*float\s*\)|\(\s*double\s*\)/g, '').replace(/Mth\.PI|Math\.PI|MathHelper\.PI/g, 'PI').replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  function num() {
    const m = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[fFdDlL]?/.exec(s.slice(i));
    if (!m) throw new Error('num');
    i += m[0].length;
    return parseFloat(m[0].replace(/[fFdDlL]$/, ''));
  }
  function atom() {
    if (peek() === '(') { i++; const v = add(); if (peek() === ')') i++; return v; }
    if (peek() === '-') { i++; return -atom(); }
    if (peek() === '+') { i++; return atom(); }
    if (s.startsWith('PI', i)) { i += 2; return Math.PI; }
    const fm = /^(?:Math\.)?(toRadians|toDegrees|sin|cos)\(/.exec(s.slice(i));
    if (fm) { i += fm[0].length; const v = add(); if (peek() === ')') i++; return fm[1] === 'toRadians' ? v * Math.PI / 180 : fm[1] === 'toDegrees' ? v * 180 / Math.PI : Math[fm[1]](v); }
    return num();
  }
  function mul() { let v = atom(); while (peek() === '*' || peek() === '/') { const o = s[i++]; const r = atom(); v = o === '*' ? v * r : v / r; } return v; }
  function add() { let v = mul(); while (peek() === '+' || peek() === '-') { const o = s[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; }
  try { const v = add(); return isFinite(v) ? v : 0; } catch (e) { return 0; }
}

// Split a top-level argument list "a, b(c, d), e" -> ['a','b(c, d)','e']
function splitArgs(s) {
  const out = []; let depth = 0, cur = '', str = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && s[i - 1] !== '\\') str = !str;
    if (!str) {
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth--;
      else if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// Given index of '(' return index of matching ')'
function matchParen(s, i) {
  let depth = 0, str = false;
  for (let k = i; k < s.length; k++) {
    const ch = s[k];
    if (ch === '"' && s[k - 1] !== '\\') str = !str;
    if (str) continue;
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) return k; }
  }
  return -1;
}
// Parse a method chain like ".texOffs(0,0).addBox(...).mirror()" into [{name,args}]
function parseChain(s) {
  const calls = [];
  const re = /\.?\s*([A-Za-z_]\w*)\s*\(/g;
  let m;
  while ((m = re.exec(s))) {
    const open = m.index + m[0].length - 1;
    const close = matchParen(s, open);
    if (close < 0) break;
    calls.push({ name: m[1], args: splitArgs(s.slice(open + 1, close)), raw: s.slice(open + 1, close) });
    re.lastIndex = close + 1;
  }
  return calls;
}

function interpretArg(a) {
  if (/^"/.test(a)) return { str: a.replace(/"/g, '') };
  if (a === 'true' || a === 'false') return { bool: a === 'true' };
  const dm = /^new\s+(?:CubeDeformation|Dilation)\s*\(([^)]*)\)/.exec(a);
  if (dm) { const p = splitArgs(dm[1]).map(evalExpr); return { inflate: p.length ? p : [0] }; }
  const cdm = /^(?:CubeDeformation|Dilation)\.(NONE|EMPTY)/.exec(a);
  if (cdm) return { inflate: [0] };
  return { num: evalExpr(a) };
}

function boxFromArgs(args, state) {
  const parsed = args.map(interpretArg);
  const nums = parsed.filter((p) => 'num' in p).map((p) => p.num);
  const hasName = parsed.length && 'str' in parsed[0];
  let inflate = [0, 0, 0], mirror = state.mirror;
  for (const p of parsed) { if (p.inflate) inflate = p.inflate.length === 3 ? p.inflate : [p.inflate[0], p.inflate[0], p.inflate[0]]; if ('bool' in p) mirror = p.bool; }
  if (nums.length < 6) return null;
  let u = state.u, v = state.v;
  const [x, y, z, w, h, d] = nums;
  if (hasName && nums.length >= 8) { u = nums[nums.length - 2]; v = nums[nums.length - 1]; }
  else if (nums.length === 7) { inflate = [nums[6], nums[6], nums[6]]; }
  return { from: [x, y, z], size: [w, h, d], u, v, mirror, inflate };
}

function cubesFromChain(chainStr) {
  const state = { u: 0, v: 0, mirror: false };
  const cubes = [];
  for (const c of parseChain(chainStr)) {
    if (c.name === 'texOffs' || c.name === 'uv' || c.name === 'setTextureOffset') {
      state.u = evalExpr(c.args[0]); state.v = evalExpr(c.args[1]);
    } else if (c.name === 'mirror' || c.name === 'mirrored') {
      state.mirror = c.args.length ? c.args[0] !== 'false' : true;
    } else if (c.name === 'addBox' || c.name === 'cuboid') {
      const b = boxFromArgs(c.args, state);
      if (b) cubes.push(b);
    }
  }
  return cubes;
}

function poseFromArg(a) {
  const pose = { pivot: [0, 0, 0], rot: [0, 0, 0] };
  if (!a) return pose;
  const calls = parseChain(a);
  for (const c of calls) {
    const n = c.args.map(evalExpr);
    if (c.name === 'offset' || c.name === 'pivot') pose.pivot = [n[0] || 0, n[1] || 0, n[2] || 0];
    else if (c.name === 'offsetAndRotation' || c.name === 'of') { pose.pivot = [n[0] || 0, n[1] || 0, n[2] || 0]; pose.rot = [n[3] || 0, n[4] || 0, n[5] || 0]; }
    else if (c.name === 'rotation') pose.rot = [n[0] || 0, n[1] || 0, n[2] || 0];
  }
  return pose;
}

export function parseJavaModel(src) {
  // strip comments
  let code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\bthis\./g, '');
  let texW = 64, texH = 64;
  let m;
  if ((m = /(?:LayerDefinition|TexturedModelData)\.(?:create|of)\s*\(\s*\w+\s*,\s*(\d+)\s*,\s*(\d+)/.exec(code))) { texW = +m[1]; texH = +m[2]; }
  if ((m = /(?:textureWidth|texWidth)\s*=\s*(\d+)/.exec(code))) texW = +m[1];
  if ((m = /(?:textureHeight|texHeight)\s*=\s*(\d+)/.exec(code))) texH = +m[1];

  const parts = new Map();      // var name -> part
  const parentOf = new Map();   // var name -> parent var
  const order = [];
  const getPart = (name) => {
    if (!parts.has(name)) { parts.set(name, { name, pivot: [0, 0, 0], rot: [0, 0, 0], cubes: [], children: [], mirror: false, u: 0, v: 0 }); order.push(name); }
    return parts.get(name);
  };

  // --- modern: addOrReplaceChild / addChild("name", builder, pose)
  const childRe = /(?:(?:PartDefinition|ModelPartData|var|final\s+\w+)\s+)?(?:(\w+)\s*=\s*)?(\w+)\s*\.\s*(addOrReplaceChild|addChild)\s*\(\s*"/g;
  while ((m = childRe.exec(code))) {
    const open = code.lastIndexOf('(', m.index + m[0].length - 1);
    const close = matchParen(code, open);
    if (close < 0) continue;
    const args = splitArgs(code.slice(open + 1, close));
    const name = args[0].replace(/"/g, '');
    const varName = m[1] || ('__' + name);
    const part = getPart(varName);
    part.name = name;
    part.cubes.push(...cubesFromChain(args[1] || ''));
    const pose = poseFromArg(args[2]);
    part.pivot = pose.pivot; part.rot = pose.rot;
    parentOf.set(varName, m[2]);
    // a named child without a variable may still be referenced by name later via getChild("name")
    childRe.lastIndex = close + 1;
  }

  // --- legacy statements
  const stmts = code.split(';');
  for (let raw of stmts) {
    const st = raw.trim();
    if (!st) continue;
    let r;
    if ((r = /(\w+)\s*=\s*new\s+(?:ModelRenderer|ModelPart|RendererModel)\s*\(\s*\w+\s*(?:,\s*(-?\d+)\s*,\s*(-?\d+))?/.exec(st))) {
      const p = getPart(r[1]);
      if (r[2] !== undefined) { p.u = +r[2]; p.v = +r[3]; }
      continue;
    }
    if ((r = /^(\w+)\s*\.\s*(?:setRotationPoint|setPos)\s*\(([^)]*)\)/.exec(st))) { getPart(r[1]).pivot = splitArgs(r[2]).map(evalExpr); continue; }
    if ((r = /(?:setRotationAngle|setRotation|setRotateAngle)\s*\(\s*(\w+)\s*,([\s\S]*)\)\s*$/.exec(st))) {
      if (parts.has(r[1])) getPart(r[1]).rot = splitArgs(r[2]).map(evalExpr);
      continue;
    }
    if ((r = /^(\w+)\s*\.\s*(rotateAngleX|rotateAngleY|rotateAngleZ|xRot|yRot|zRot|pitch|yaw|roll)\s*=\s*([\s\S]+)$/.exec(st))) {
      const idx = /X|xRot|pitch/.test(r[2]) ? 0 : /Y|yRot|yaw/.test(r[2]) ? 1 : 2;
      if (parts.has(r[1])) getPart(r[1]).rot[idx] = evalExpr(r[3]);
      continue;
    }
    if ((r = /^(\w+)\s*\.\s*(?:mirror)\s*=\s*(true|false)/.exec(st))) { if (parts.has(r[1])) getPart(r[1]).mirror = r[2] === 'true'; continue; }
    if ((r = /^(\w+)\s*\.\s*addChild\s*\(\s*(\w+)\s*\)/.exec(st))) { getPart(r[2]); parentOf.set(r[2], r[1]); getPart(r[1]); continue; }
    if ((r = /^(\w+)\s*\.\s*(?:cubeList|cubes)\s*\.\s*add\s*\(\s*new\s+ModelBox\s*\(([\s\S]*)\)\s*\)$/.exec(st))) {
      const a = splitArgs(r[2]).slice(1).map((x) => x.trim());
      const n = a.filter((x) => x !== 'true' && x !== 'false').map(evalExpr);
      if (n.length >= 8) getPart(r[1]).cubes.push({ u: n[0], v: n[1], from: [n[2], n[3], n[4]], size: [n[5], n[6], n[7]], inflate: [n[8] || 0, n[8] || 0, n[8] || 0], mirror: a.includes('true') });
      continue;
    }
    if ((r = /^(\w+)\s*\.\s*(setTextureOffset|texOffs|addBox)\s*\(/.exec(st)) && parts.has(r[1])) {
      const p = getPart(r[1]);
      const chain = st.slice(st.indexOf('.') );
      const state = { u: p.u, v: p.v, mirror: p.mirror };
      for (const c of parseChain(chain)) {
        if (c.name === 'setTextureOffset' || c.name === 'texOffs') { state.u = evalExpr(c.args[0]); state.v = evalExpr(c.args[1]); }
        else if (c.name === 'addBox') { const b = boxFromArgs(c.args, state); if (b) p.cubes.push(b); }
      }
      continue;
    }
  }

  // build hierarchy
  const roots = [];
  for (const name of order) {
    const p = parts.get(name);
    const par = parentOf.get(name);
    if (par && parts.has(par) && par !== name) parts.get(par).children.push(p);
    else roots.push(p);
  }
  // drop empty root containers that have no cubes and no children
  const useful = (p) => p.cubes.length || p.children.some(useful);
  const filtered = roots.filter(useful);
  if (!filtered.length) throw new Error('No model parts / boxes were found in this .java file.');
  return { kind: 'java', texW, texH, roots: filtered };
}

// Box-UV faces for an entity cube, in *model* space (y down). Returns quads with pixel UVs.
export function entityCubeQuads(c, texW, texH) {
  const [x, y, z] = c.from, [w, h, d] = c.size;
  const [ix, iy, iz] = c.inflate || [0, 0, 0];
  // display space (x right, y up): flip x and y
  const X0 = -(x + w + ix), X1 = -(x - ix);
  const Y0 = -(y + h + iy), Y1 = -(y - iy);
  const Z0 = z - iz, Z1 = z + d + iz;
  const fw = Math.floor(w), fh = Math.floor(h), fd = Math.floor(d);
  const u = c.u, v = c.v;
  const R = {
    up: [u + fd, v, fw, fd],
    down: [u + fd + fw, v, fw, fd],
    east: [u, v + fd, fd, fh],          // entity right side
    north: [u + fd, v + fd, fw, fh],    // front
    west: [u + fd + fw, v + fd, fd, fh],
    south: [u + 2 * fd + fw, v + fd, fw, fh]
  };
  if (c.mirror) { const t = R.east; R.east = R.west; R.west = t; }
  const C = {
    north: [[X1, Y1, Z0], [X0, Y1, Z0], [X0, Y0, Z0], [X1, Y0, Z0]],
    south: [[X0, Y1, Z1], [X1, Y1, Z1], [X1, Y0, Z1], [X0, Y0, Z1]],
    east: [[X1, Y1, Z1], [X1, Y1, Z0], [X1, Y0, Z0], [X1, Y0, Z1]],
    west: [[X0, Y1, Z0], [X0, Y1, Z1], [X0, Y0, Z1], [X0, Y0, Z0]],
    up: [[X1, Y1, Z1], [X0, Y1, Z1], [X0, Y1, Z0], [X1, Y1, Z0]],
    down: [[X1, Y0, Z0], [X0, Y0, Z0], [X0, Y0, Z1], [X1, Y0, Z1]]
  };
  const SH = { up: 1, down: 0.5, north: 0.8, south: 0.8, east: 0.6, west: 0.6 };
  const quads = [];
  for (const f of Object.keys(C)) {
    const [ru, rv, rw, rh] = R[f];
    let uvs = [[ru, rv], [ru + rw, rv], [ru + rw, rv + rh], [ru, rv + rh]];
    if (c.mirror) uvs = [uvs[1], uvs[0], uvs[3], uvs[2]];
    // back to model space (negate x, y) so the part hierarchy transforms apply as in-game
    quads.push({ pos: C[f].map(([a, b, cc]) => [-a, -b, cc]), uv: uvs.map(([a, b]) => [a / texW, b / texH]), shade: SH[f] });
  }
  return quads;
}
