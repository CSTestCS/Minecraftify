// 3D model preview with the live texture.
import * as THREE from '../vendor/three.module.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { parseJsonModel } from './jsonModel.js';
import { parseJavaModel, entityCubeQuads } from './javaModel.js';

const DEFAULT_MODEL = JSON.stringify({ parent: 'block/cube_all', textures: { all: 'texture' } });

function geometryFromQuads(quads, offset = [0, 0, 0]) {
  const pos = [], uv = [], col = [], idx = [];
  for (const q of quads) {
    const b = pos.length / 3;
    for (let i = 0; i < 4; i++) {
      pos.push(q.pos[i][0] + offset[0], q.pos[i][1] + offset[1], q.pos[i][2] + offset[2]);
      uv.push(q.uv[i][0], 1 - q.uv[i][1]);
      const s = Math.pow(q.shade, 2.2);
      col.push(s, s, s);
    }
    idx.push(b, b + 3, b + 2, b, b + 2, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingBox();
  return g;
}

export class ModelView {
  constructor(container, sourceCanvas) {
    this.container = container;
    this.source = sourceCanvas;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setClearColor(0x1c1f25);
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.camera.position.set(28, 22, 34);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.request());

    this.texture = new THREE.CanvasTexture(sourceCanvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.MeshBasicMaterial({ map: this.texture, vertexColors: true, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide });
    this.otherMat = new THREE.MeshBasicMaterial({ color: 0x777a80, vertexColors: true, side: THREE.DoubleSide });

    this.grid = new THREE.GridHelper(48, 48, 0x3b404a, 0x2a2e35);
    this.grid.position.y = -8.01;
    this.scene.add(this.grid);
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.parsed = null;
    this.modelName = 'Default cube';
    this.modelText = DEFAULT_MODEL;
    this.modelKind = 'json';
    this.texKey = '*';
    this.tile = { count: 1, layout: 'floor' };
    this.listeners = new Set();
    this.needs = true;
    this.visible = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.loadText(DEFAULT_MODEL, 'json', 'Default cube');
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.visible) return;
      const changed = this.controls.update();
      if (this.needs || changed) { this.needs = false; this.renderer.render(this.scene, this.camera); }
    };
    loop();
  }

  on(fn) { this.listeners.add(fn); }
  emit() { for (const f of this.listeners) f(); }
  request() { this.needs = true; }
  setVisible(v) { this.visible = v; if (v) { this.resize(); this.request(); } }

  resize() {
    const r = this.container.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    this.renderer.setSize(r.width, r.height);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    this.request();
  }

  textureChanged() { this.texture.needsUpdate = true; this.request(); }
  sourceResized() {
    // CanvasTexture must be recreated when the canvas dimensions change
    this.texture.dispose();
    this.texture = new THREE.CanvasTexture(this.source);
    this.texture.magFilter = THREE.NearestFilter; this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false; this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mat.map = this.texture; this.mat.needsUpdate = true;
    this.request();
  }

  loadText(text, kind, name) {
    const parsed = kind === 'java' ? parseJavaModel(text) : parseJsonModel(text);
    this.parsed = parsed;
    this.modelText = text; this.modelKind = kind; this.modelName = name;
    this.texKey = '*';
    this.build(true);
    this.emit();
  }
  resetModel() { this.loadText(DEFAULT_MODEL, 'json', 'Default cube'); }

  setTexKey(k) { this.texKey = k; this.build(false); }
  setTiling(count, layout) { this.tile = { count, layout }; this.build(false); }

  build(refit) {
    for (const c of [...this.root.children]) { this.root.remove(c); c.traverse((o) => o.geometry && o.geometry.dispose()); }
    const p = this.parsed;
    if (!p) return;
    if (p.kind === 'json') {
      const n = this.tile.count | 0 || 1;
      const offsets = [];
      const h = (n - 1) / 2;
      for (let a = -h; a <= h; a++) for (let b = -h; b <= h; b++) {
        if (this.tile.layout === 'floor') offsets.push([a * 16, 0, b * 16]);
        else if (this.tile.layout === 'wall') offsets.push([a * 16, b * 16 + h * 16, 0]);
        else for (let c = -h; c <= h; c++) offsets.push([a * 16, c * 16 + h * 16, b * 16]);
      }
      const mine = p.quads.filter((q) => this.texKey === '*' || q.tex === this.texKey);
      const other = p.quads.filter((q) => !(this.texKey === '*' || q.tex === this.texKey));
      for (const off of offsets) {
        const o = [off[0] - 8, off[1] - 8, off[2] - 8];
        if (mine.length) this.root.add(new THREE.Mesh(geometryFromQuads(mine, o), this.mat));
        if (other.length) this.root.add(new THREE.Mesh(geometryFromQuads(other, o), this.otherMat));
      }
      this.grid.position.y = -8.01;
    } else {
      const top = new THREE.Group();
      top.scale.set(-1, -1, 1);
      top.position.set(0, 24 - 8, 0);
      const addPart = (part, parent) => {
        const g = new THREE.Group();
        g.position.set(part.pivot[0] || 0, part.pivot[1] || 0, part.pivot[2] || 0);
        g.rotation.order = 'ZYX';
        g.rotation.set(part.rot[0] || 0, part.rot[1] || 0, part.rot[2] || 0);
        const quads = [];
        for (const c of part.cubes) quads.push(...entityCubeQuads(c, p.texW, p.texH));
        if (quads.length) g.add(new THREE.Mesh(geometryFromQuads(quads), this.mat));
        parent.add(g);
        for (const ch of part.children) addPart(ch, g);
      };
      for (const r of p.roots) addPart(r, top);
      this.root.add(top);
      this.grid.position.y = -8.01;
    }
    if (refit) this.fitCamera();
    this.request();
  }

  fitCamera() {
    const box = new THREE.Box3().setFromObject(this.root);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.controls.target.copy(c);
    const dir = new THREE.Vector3(0.75, 0.55, 1).normalize();
    this.camera.position.copy(c).addScaledVector(dir, size * 1.25 + 4);
    this.camera.near = 0.1; this.camera.far = size * 20 + 500;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.request();
  }

  /**
   * Raycast the screen point onto the textured parts of the model.
   * Returns { u, v, key } with u, v in 0..1 image space (v down), or null.
   * key identifies the face (mesh + quad) so callers can detect jumps across UV seams.
   */
  pick(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster = this.raycaster || new THREE.Raycaster();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.root, true);
    const hit = hits.find((h) => h.object.isMesh);
    if (!hit || hit.object.material !== this.mat || !hit.uv) { this.setCursor(null); return null; }
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    this.setCursor(hit.point, n);
    return { u: hit.uv.x, v: 1 - hit.uv.y, key: hit.object.id + ':' + Math.floor(hit.faceIndex / 2) };
  }
  setCursor(point, normal) {
    if (!this.cursor) {
      this.cursor = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.75, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      this.cursor.renderOrder = 10;
      this.scene.add(this.cursor);
    }
    this.cursor.visible = !!point;
    if (point) {
      this.cursor.position.copy(point).addScaledVector(normal, 0.02);
      this.cursor.lookAt(point.clone().add(normal));
    }
    this.request();
  }

  textureKeys() { return this.parsed && this.parsed.kind === 'json' ? this.parsed.textures : []; }
}
