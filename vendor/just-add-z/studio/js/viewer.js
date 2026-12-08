// The 3D view: scene, camera, controls, model, animation, selection, undo,
// game-ready tools, capture and export. UI-free; app.js wires it to the page.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import { ViewHelper } from 'three/addons/helpers/ViewHelper.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from '../vendor/meshopt/meshopt_simplifier.module.js';
import { MeshoptDecoder } from '../vendor/meshopt/meshopt_decoder.module.js'; // Tripo's GLB files are meshopt-compressed
import { retargetClip, captureRest, applyRest, bonesOf, findHips, canonicalName } from './retarget.js';
import { exportFBX } from './fbx-export.js';
import { makeCreatureClip, findCreature, fixLegs, CREATURE_MOTIONS, creatureMotion } from './creature.js';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'three/addons/libs/fflate.module.js';

// ---------- the AI label ----------
// Tripo's terms forbid removing the label that marks its models as AI-made. A model whose file says it
// came from Tripo (the glTF generator "Tripo", Tripo's own tripo_ names, or the label written below)
// keeps saying so in every file the studio writes from it: GLB, FBX, USDZ, and the file sent for bones.
const AI_MARK = /tripo(?![a-z])/i;
function aiLabelOfGltf(json) {
  const asset = (json && json.asset) || {};
  const extras = asset.extras && typeof asset.extras === 'object' ? asset.extras : {};
  if (extras.ai_generated && typeof extras.ai_source === 'string' && extras.ai_source) return extras.ai_source;
  const names = ['nodes', 'meshes', 'materials'].flatMap(k => (json[k] || []).map(x => (x && x.name) || ''));
  return [asset.generator || '', ...names].some(t => AI_MARK.test(t)) ? 'Tripo' : null;
}
function aiLabelInBytes(buf) { // FBX and OBJ: the label or Tripo's names anywhere in the file
  const bytes = new Uint8Array(buf), dec = new TextDecoder('latin1'), STEP = 1 << 22;
  for (let i = 0; i < bytes.length; i += STEP) if (AI_MARK.test(dec.decode(bytes.subarray(i, i + STEP + 16)))) return 'Tripo';
  return null;
}
const madeBy = label => `${label} (AI-generated), then Just Add Z`;
// USDZ: the label in the scene's creator field. The zip is rebuilt with each file's data on a
// 64-byte boundary, as USDZExporter writes it (USDZ readers need that).
function labelUsdz(data, label) {
  const files = unzipSync(data);
  const usda = Object.keys(files).find(n => n.endsWith('.usda'));
  if (!usda) return data;
  files[usda] = strToU8(strFromU8(files[usda]).replace('string creator = "Three.js USDZExporter"', `string creator = "${madeBy(label)} with Three.js USDZExporter"`));
  let offset = 0;
  for (const name of Object.keys(files)) {
    const file = files[name];
    offset += 34 + name.length;
    if ((offset & 63) !== 4) files[name] = [file, { extra: { 12345: new Uint8Array(64 - (offset & 63)) } }];
    offset = file.length;
  }
  return zipSync(files, { level: 0 });
}

const FPS = 30;
const VIEWS = { front: [0, 0.12, 1], back: [0, 0.12, -1], right: [1, 0.12, 0], left: [-1, 0.12, 0], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001] };
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'specularMap', 'bumpMap'];

function outlineMaterial(res) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffa046, side: THREE.BackSide });
  m.onBeforeCompile = sh => {
    sh.uniforms.olRes = { value: res };
    sh.uniforms.olPx = { value: 2.5 };
    sh.vertexShader = 'uniform vec2 olRes;\nuniform float olPx;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_SKINNING
        vec3 olN = objectNormal;
      #else
        vec3 olN = normal;
      #endif
      vec4 olClip = projectionMatrix * vec4( normalMatrix * olN, 0.0 );
      if ( length( olClip.xy ) > 1e-6 ) gl_Position.xy += normalize( olClip.xy ) * olPx * 2.0 / olRes * gl_Position.w;`);
  };
  m.customProgramCacheKey = () => 'studio-outline';
  return m;
}

// The backdrop: a soft pool of light behind the model that falls off to the
// edges, with a little grain so the dark gradient does not band.
function backdropTexture() {
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S * 0.46, S * 0.04, S / 2, S / 2, S * 0.78);
  grad.addColorStop(0, '#35332f');
  grad.addColorStop(0.5, '#272624');
  grad.addColorStop(1, '#171615');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S), d = img.data;
  let seed = 7;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed >>> 24) / 255 - 0.5) * 3;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Light for shiny (PBR) materials: a small photo studio with a soft box above,
// a warm key and a cool fill, baked once into an environment map.
function studioEnvironment(renderer) {
  const s = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(14, 9, 14), new THREE.MeshStandardMaterial({ side: THREE.BackSide, color: 0x8d887f, roughness: 1 }));
  room.position.y = 3.5;
  s.add(room);
  const lamp = new THREE.PointLight(0xffffff, 90, 0, 2);
  lamp.position.set(0, 6, 0);
  s.add(lamp);
  const panel = (w, h, x, y, z, color, power) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 1.2, 0);
    s.add(m);
  };
  panel(7, 5, 0, 7.6, 0, 0xffffff, 9);
  panel(4, 6, -6.4, 3.2, 2.5, 0xfff0dc, 7);
  panel(4, 6, 6.4, 3.2, -2.5, 0xdde8ff, 3.5);
  panel(6, 3, 0, 3, -6.6, 0xffffff, 2);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(s, 0.035).texture;
  pmrem.dispose();
  s.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return tex;
}

// The ground grid: thin anti-aliased lines drawn in a shader (0.5 m cells,
// stronger every 2.5 m, the X axis red and the Z axis blue like the view cube),
// fading out with distance instead of ending at a hard edge. As the camera backs
// away the cells grow five times at a time (uLevel), one size fading into the next,
// so a far view shows a calm grid and not a dense mesh.
function groundGrid() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uCenter: { value: new THREE.Vector3() }, uRadius: { value: 12 }, uLevel: { value: 0 } },
    vertexShader: `varying vec3 vPos;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 vPos;
      uniform vec3 uCenter; uniform float uRadius; uniform float uLevel;
      float lines(vec2 p, float size) {
        vec2 c = p / size, w = fwidth(c);
        vec2 g = abs(fract(c - 0.5) - 0.5) / w;
        float l = 1.0 - min(min(g.x, g.y), 1.0);
        return l * (1.0 - smoothstep(0.12, 0.45, max(w.x, w.y)));
      }
      float axis(float v) { return 1.0 - min(abs(v) / (fwidth(v) * 1.4), 1.0); }
      void main() {
        vec2 p = vPos.xz;
        float fade = 1.0 - smoothstep(uRadius * 0.3, uRadius, length(p - uCenter.xz));
        float lv = floor(uLevel), t = uLevel - lv;
        float size = 0.5 * pow(5.0, lv);
        float fine = lines(p, size) * 0.3 * (1.0 - t);
        float mid = lines(p, size * 5.0) * mix(0.55, 0.3, t);
        float coarse = lines(p, size * 25.0) * 0.55 * t;
        float ax = axis(p.y), az = axis(p.x);
        vec3 col = vec3(0.62, 0.6, 0.56);
        float a = max(fine, max(mid, coarse));
        col = mix(col, vec3(0.86, 0.36, 0.33), ax);
        col = mix(col, vec3(0.36, 0.56, 0.9), az * (1.0 - ax));
        a = max(a, max(ax, az) * 0.85) * fade;
        if (a < 0.003) discard;
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -2; // first of the see-through things: the shadow, then everything else, goes over it
  mesh.frustumCulled = false;
  return mesh;
}

const trs = o => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
const setTRS = (o, t) => { o.position.copy(t.p); o.quaternion.copy(t.q); o.scale.copy(t.s); o.updateMatrixWorld(true); };
const sameTRS = (a, b) => a.p.equals(b.p) && a.q.equals(b.q) && a.s.equals(b.s);
const tick = () => new Promise(r => setTimeout(r, 0));
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const MAIN_BONES = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', ...['shoulder', 'arm', 'forearm', 'hand', 'upleg', 'leg', 'foot', 'toebase'].flatMap(b => ['left' + b, 'right' + b])];

export class Viewer extends EventTarget {
  constructor(el, settings = {}) {
    super();
    this.el = el;
    this.settings = { shading: 'material', bones: false, grid: true, shadows: true, controls: 'blender', ...settings };
    this.model = null; this.modelName = ''; this.skel = null; this.mixer = null; this.rev = 0;
    this.clips = []; this.current = null; this.playing = true; this.speed = 1;
    this.selected = null; this.tool = 'select';
    this.undoStack = []; this.redoStack = [];
    this.outlines = []; this.originals = new Map();
    this.paused = false; this.spin = null;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.autoClear = false;
    r.toneMapping = THREE.NeutralToneMapping;
    r.domElement.tabIndex = 0;
    el.prepend(r.domElement);

    const scene = this.scene = new THREE.Scene();
    this.bg = backdropTexture();
    scene.background = this.bg;
    scene.environment = studioEnvironment(r);
    scene.environmentIntensity = 1;
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 500);
    this.camera.position.set(2.3, 1.55, 3.6);
    this.orbit = new OrbitControls(this.camera, r.domElement);
    this.orbit.target.set(0, 0.9, 0);
    this.orbit.enableDamping = true;
    this.orbit.maxDistance = 80; // further out the model is a dot and the view is lost
    this.orbit.update();

    // The main light stands in front of the model (models face +Z, like the Front view), so the side
    // the person looks at is lit: a grey card facing the front shows at its own brightness. A weaker
    // cool light from behind keeps the back readable and gives the outline an edge.
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3a3c, 1.5));
    this.sun = new THREE.DirectionalLight(0xfffaf5, 2.9);
    this.sun.position.set(-2.5, 5.5, 5.5);
    const rim = new THREE.DirectionalLight(0xdde8ff, 1.1);
    rim.position.set(3, 5, -4.5);
    scene.add(rim);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 5;
    this.sun.shadow.bias = -0.0004;
    Object.assign(this.sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 25 });
    scene.add(this.sun);
    // The floor only shows the shadow. It must not write depth: it lies in the grid's plane,
    // and two surfaces at one depth flicker (the grid blinked and vanished inside its square).
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.38, depthWrite: false }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -1;
    scene.add(this.ground);
    this.grid = new THREE.Group();
    this.gridMesh = groundGrid();
    this.grid.add(this.gridMesh);
    scene.add(this.grid);

    this.gizmo = new ViewHelper(this.camera, r.domElement);
    this.gizmo.center = this.orbit.target;
    this.gizmo.setLabels('X', 'Y', 'Z');

    this.tc = new TransformControls(this.camera, r.domElement);
    this.tc.setSize(0.9);
    scene.add(this.tc.getHelper());
    this.tc.addEventListener('dragging-changed', e => { this.orbit.enabled = !e.value; });
    this.tc.addEventListener('mouseDown', () => { this.tcGrab = true; this.tcBefore = this.selected ? trs(this.selected) : null; });
    this.tc.addEventListener('mouseUp', () => {
      const o = this.selected, before = this.tcBefore;
      if (!o || !before) return;
      const after = trs(o);
      if (!sameTRS(before, after)) this.pushUndo({ translate: 'Move', rotate: 'Rotate', scale: 'Scale' }[this.tool] || 'Transform', () => setTRS(o, before), () => setTRS(o, after));
    });

    this.outlineRes = new THREE.Vector2(1, 1);
    this.outlineMat = outlineMaterial(this.outlineRes);
    this.gltf = new GLTFLoader();
    this.gltf.setMeshoptDecoder(MeshoptDecoder);
    this.fbx = new FBXLoader();
    this.obj = new OBJLoader();

    this.applySettings();
    this.bindPointer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(el);
    this.resize();
    this.tickers = []; // things that move every frame besides the character (effects)
    this.clock = new THREE.Clock();
    r.setAnimationLoop(() => this.frame());
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  changed() { this.emit('change'); }
  toast(text, opts = {}) { this.emit('toast', { text, ...opts }); }

  // ---------- loop ----------
  frame() {
    const dt = this.clock.getDelta();
    if (this.mixer && !this.paused) this.mixer.update(dt);
    for (const f of this.tickers) f(dt);
    if (this.gizmo.animating) this.gizmo.update(dt);
    if (this.spin) this.stepTurntable();
    else this.orbit.update();
    // the grid reaches further the further out the camera is, and stays under the view's centre
    const gu = this.gridMesh.material.uniforms, tgt = this.orbit.target;
    const away = this.camera.position.distanceTo(tgt);
    gu.uCenter.value.set(tgt.x, 0, tgt.z);
    gu.uRadius.value = Math.min(400, Math.max(9, away * 3.2));
    gu.uLevel.value = Math.max(0, Math.log(away / 14) / Math.log(5));
    this.gridMesh.position.set(tgt.x, 0, tgt.z);
    const r = this.renderer;
    r.clear();
    r.render(this.scene, this.camera);
    if (!this.capturing) this.gizmo.render(r);
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.getDrawingBufferSize(this.outlineRes);
  }

  // ---------- settings ----------
  applySettings() {
    const s = this.settings;
    this.applyShading(s.shading);
    if (this.skel) this.skel.visible = s.bones;
    this.grid.visible = s.grid;
    this.sun.castShadow = s.shadows;
    this.ground.visible = s.shadows;
    this.orbit.mouseButtons = s.controls === 'blender'
      ? { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }
      : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  }
  set(key, value) {
    this.settings[key] = value;
    this.applySettings();
    this.emit('settings', this.settings);
    this.changed();
  }
  applyShading(mode) {
    if (!this.model) return;
    if (!this.solidMat) {
      this.solidMat = new THREE.MeshStandardMaterial({ color: 0xc2bdb3, roughness: 0.85 });
      this.wireMat = new THREE.MeshBasicMaterial({ color: 0xd8d3c8, wireframe: true });
    }
    this.model.traverse(o => {
      if (!o.isMesh || o.userData.isOutline) return;
      o.material = mode === 'material' ? this.originals.get(o) : mode === 'solid' ? this.solidMat : this.wireMat;
    });
  }

  // ---------- pointer: select, Alt+drag orbit in Blender mode ----------
  bindPointer() {
    const dom = this.renderer.domElement;
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    let down = null;
    dom.addEventListener('pointerdown', e => {
      if (this.settings.controls === 'blender' && e.button === 0 && e.altKey) this.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    }, true);
    dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; dom.focus(); });
    dom.addEventListener('pointerup', e => {
      if (this.settings.controls === 'blender') this.orbit.mouseButtons.LEFT = null;
      const grabbed = this.tcGrab; this.tcGrab = false;
      if (!down || grabbed) { down = null; return; }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 4 || e.button !== 0) return;
      if (this.gizmo.handleClick(e)) return;
      const r = dom.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, this.camera);
      this.select(this.model && ray.intersectObject(this.model, true).length ? this.model : null);
    });
  }

  // ---------- loading ----------
  async loadUrl(url, name, opts = {}) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Could not load ' + url);
    const total = +res.headers.get('content-length') || 0;
    let buf;
    if (total && res.body && opts.onProgress) {
      const reader = res.body.getReader(), parts = [];
      let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; opts.onProgress(got / total); }
      const all = new Uint8Array(got); let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      buf = all.buffer;
    } else buf = await res.arrayBuffer();
    const urlName = decodeURIComponent(url.split('?')[0].split('/').pop());
    let fname = name || urlName;
    if (!/\.(glb|gltf|fbx|obj|bvh)$/i.test(fname)) fname += (urlName.match(/\.[^.]+$/) || [''])[0];
    return this.openBuffer(buf, fname, { url, as: opts.as });
  }

  async openFile(file, opts = {}) {
    return this.openBuffer(await file.arrayBuffer(), file.name, opts);
  }

  async openBuffer(buf, filename, { url, as } = {}) {
    const ext = (filename.split('.').pop() || '').toLowerCase();
    const base = filename.replace(/\.[^.]+$/, '');
    let root, animations = [], aiLabel = null;
    if (ext === 'glb' || ext === 'gltf') {
      const g = await this.gltf.parseAsync(buf, url ? url.replace(/[^/]*$/, '') : '');
      root = g.scene; animations = g.animations || [];
      aiLabel = aiLabelOfGltf(g.parser && g.parser.json);
    } else if (ext === 'fbx') {
      root = this.fbx.parse(buf, url ? url.replace(/[^/]*$/, '') : '');
      animations = root.animations || [];
      aiLabel = aiLabelInBytes(buf);
    } else if (ext === 'obj') {
      root = this.obj.parse(new TextDecoder().decode(buf));
      aiLabel = aiLabelInBytes(buf);
    } else if (ext === 'bvh') {
      // A motion-capture file: a skeleton and one motion, no mesh. Its bone names are made safe
      // for animation tracks the way the other loaders do it ("mixamorig:Hips" has a colon).
      const text = new TextDecoder().decode(buf);
      const r = new BVHLoader().parse(text);
      // A joint's position channels say where it is, in place of its rest offset: Blender and the
      // motion tools read them so. The loader adds the two, which lifts a figure whose hips have an offset.
      const placed = new Set();
      for (const m of text.matchAll(/(?:ROOT|JOINT)\s+(\S+)\s*\{\s*OFFSET[^\n]*\n\s*CHANNELS\s+\d+([^\n]*)/gi)) if (/position/i.test(m[2])) placed.add(m[1]);
      const boneOf = new Map(r.skeleton.bones.map(b => [b.name, b]));
      for (const t of r.clip.tracks) {
        const b = t.name.endsWith('.position') && boneOf.get(t.name.slice(0, -9));
        if (!b || !placed.has(b.name)) continue;
        const v = t.values, o = b.position;
        let own = false; // channels that are all zero leave the joint at its offset
        for (let i = 0; i < v.length && !own; i += 3) own = Math.abs(v[i] - o.x) + Math.abs(v[i + 1] - o.y) + Math.abs(v[i + 2] - o.z) > 1e-6;
        if (own) for (let i = 0; i < v.length; i += 3) { v[i] -= o.x; v[i + 1] -= o.y; v[i + 2] -= o.z; }
      }
      const renamed = new Map();
      for (const b of r.skeleton.bones) { const n = THREE.PropertyBinding.sanitizeNodeName(b.name); renamed.set(b.name, n); b.name = n; }
      for (const t of r.clip.tracks) { const dot = t.name.lastIndexOf('.'); t.name = (renamed.get(t.name.slice(0, dot)) ?? t.name.slice(0, dot)) + t.name.slice(dot); }
      root = new THREE.Group();
      root.add(r.skeleton.bones[0]);
      animations = [r.clip];
    } else throw new Error('Open a .glb, .gltf, .fbx or .obj file, or a .bvh motion.');
    captureRest(root);
    let hasMesh = false;
    root.traverse(o => { if (o.isMesh) hasMesh = true; });
    const canTakeAnim = this.model && bonesOf(this.model).length > 0 && animations.length > 0 && bonesOf(root).length > 0;
    if (ext === 'bvh' && !canTakeAnim) throw new Error(this.model ? 'This character has no bones yet. Give it bones in the Rig tab, then drop the motion file.' : 'Load a character with bones first, then drop the motion file.');
    let mode = as;
    if (!mode) mode = canTakeAnim && (!hasMesh || ext === 'fbx') ? 'animation' : 'model';
    if (mode === 'animation') {
      if (!canTakeAnim) throw new Error(this.model ? 'That file has no animation for this character.' : 'Load a character with bones first.');
      const names = this.addAnimations(root, animations, base);
      if (hasMesh) this.toast(`Added ${names.join(', ')} to ${this.modelName}.`, { action: { label: 'Open as a new model', run: () => this.openBuffer(buf, filename, { url, as: 'model' }) } });
      else this.toast(`Added ${names.join(', ')} to ${this.modelName}.`);
      return { mode, clips: names };
    }
    if (!hasMesh) throw new Error('That file has no 3D model in it.');
    this.setModel(root, animations, base, { aiLabel });
    return { mode, name: base };
  }

  setModel(root, animations, name, { aiLabel = null } = {}) {
    this.select(null);
    if (this.mixer) { this.mixer.stopAllAction(); if (this.model) this.mixer.uncacheRoot(this.model); }
    if (this.model) {
      this.applyShading('material');
      this.scene.remove(this.model);
      const resources = new Set();
      this.model.traverse(o => {
        if(o.geometry) resources.add(o.geometry);
        for(const material of (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean)) {
          resources.add(material);
          for(const value of Object.values(material)) if(value?.isTexture) resources.add(value);
        }
        if(o.skeleton?.boneTexture) resources.add(o.skeleton.boneTexture);
      });
      for(const resource of resources) resource.dispose();
      if (this.skel) { this.scene.remove(this.skel); this.skel.dispose(); }
    }
    this.model = root; this.modelName = name; root.name = root.name || name;
    this.aiLabel = aiLabel; // the AI service this model's file says made it (see AI_MARK), kept in every export
    this.frontTurn = 0; // how far "face the front" has turned this model, in radians (see frontDirection)
    this.rev++; // counts changes to the model itself (a new model, an edit, an undo), for the pane's picture
    this.originals.clear();
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      this.originals.set(o, o.material);
    });
    root.updateMatrixWorld(true);
    let b = new THREE.Box3().setFromObject(root, true);
    const h = b.getSize(new THREE.Vector3()).y;
    if (!this.settings.preserveTransform && h > 0 && (h < 0.3 || h > 10)) { root.scale.multiplyScalar(1.8 / h); root.updateMatrixWorld(true); b = new THREE.Box3().setFromObject(root, true); }
    const c = b.getCenter(new THREE.Vector3());
    if (!this.settings.preserveTransform) { root.position.x -= c.x; root.position.z -= c.z; root.position.y -= b.min.y; }
    this.scene.add(root);
    root.updateMatrixWorld(true);
    const bones = bonesOf(root);
    this.skel = bones.length ? new THREE.SkeletonHelper(root) : null;
    if (this.skel) { this.skel.visible = this.settings.bones; this.scene.add(this.skel); }
    this.mixer = new THREE.AnimationMixer(root);
    this.mixer.timeScale = this.speed;
    this.clips = []; this.current = null;
    for (const clip of animations) this.clips.push({ clip, action: this.mixer.clipAction(clip), inPlace: false, backup: null });
    this.undoStack = []; this.redoStack = [];
    this.applySettings();
    const pick = this.clips.find(e => /walk/i.test(e.clip.name)) || this.clips.find(e => !/t-?pose/i.test(e.clip.name)) || this.clips[0];
    if (pick) this.play(pick.clip.name, 0);
    this.frameModel();
    this.changed();
  }

  // ---------- animation ----------
  addAnimations(sourceRoot, animations, base) {
    const names = [];
    const added = [];
    const real = animations.filter(c => c.duration > 0.04 && c.tracks.length);
    if (!real.length) throw new Error('That file has no animation in it.');
    real.forEach((src, i) => {
      const own = /^(mixamo\.com|take \d+|animation|default|unreal take|armature\|.*)$/i.test(src.name || '') ? '' : src.name;
      let name = real.length > 1 ? `${base} ${own || i + 1}` : base;
      for (let n = 2; this.clips.some(e => e.clip.name === name); n++) name = `${base} ${n}`;
      // bodyFit can be set to false on the viewer (tests do, to compare); left alone, motions are fitted to the body.
      const { clip, matched, total, fitted } = retargetClip(this.model, sourceRoot, src, { name, bodyFit: this.bodyFit });
      const entry = { clip, action: this.mixer.clipAction(clip), inPlace: false, backup: null, matched, total, fitted };
      this.clips.push(entry); added.push(entry); names.push(name);
    });
    this.play(names[0]);
    this.pushUndo('Add animation', () => {
      for (const e of added) this.dropClip(e);
      this.changed();
    }, () => {
      for (const e of added) { e.action = this.mixer.clipAction(e.clip); this.clips.push(e); }
      this.play(added[0].clip.name);
    });
    this.changed();
    return names;
  }

  // A motion made in code for a body that is not human (creature.js): walk, idle, bite, spit.
  addCreatureMotion(kind, { name } = {}) {
    if (!this.model) throw new Error('Load a model first.');
    kind = creatureMotion(kind);
    const spec = CREATURE_MOTIONS[kind];
    if (!spec) throw new Error('Creature motions: ' + Object.keys(CREATURE_MOTIONS).join(', '));
    const base = name || spec.label;
    let clipName = base;
    for (let n = 2; this.clips.some(e => e.clip.name === clipName); n++) clipName = `${base} ${n}`;
    // A leg whose skin hangs on a bone elsewhere (an auto-rig mistake) gets mirrored bones first.
    const fix = fixLegs(this.model);
    if (fix) {
      const redraw = () => {
        this._creature = null;
        if (this.skel) { this.scene.remove(this.skel); this.skel = new THREE.SkeletonHelper(this.model); this.skel.visible = this.settings.bones; this.scene.add(this.skel); }
      };
      redraw();
      this.pushUndo('Fix legs', () => { fix.undo(); redraw(); }, () => { fix.redo(); redraw(); });
    }
    const clip = makeCreatureClip(this.model, kind, { name: clipName });
    const entry = { clip, action: this.mixer.clipAction(clip), inPlace: false, backup: null };
    this.clips.push(entry);
    this.play(clipName);
    this.pushUndo('Add animation', () => { this.dropClip(entry); this.changed(); }, () => {
      entry.action = this.mixer.clipAction(entry.clip); this.clips.push(entry); this.play(entry.clip.name);
    });
    this.changed();
    return { name: clipName, seconds: +clip.duration.toFixed(2), loop: clip.userData.loop, hit: clip.userData.hit, note: spec.note, fixed: fix ? fix.fixed : [] };
  }

  // Legs found on the model at rest (for the Animate tab), kept until the model changes.
  creatureInfo() {
    if (!this.model) return null;
    if (this._creature && this._creature.model === this.model) return this._creature.info;
    let info = null;
    try { const cr = findCreature(this.model); info = cr ? (cr.ok ? cr.summary : { legs: cr.legs || 0, reason: cr.reason }) : null; } catch { info = null; }
    this._creature = { model: this.model, info };
    return info;
  }

  play(name, fade = 0.3) {
    const next = this.clips.find(e => e.clip.name === name);
    if (!next) throw new Error('No animation called ' + name);
    if (next === this.current) { if (!this.playing) this.setPlaying(true); return; }
    next.action.reset();
    next.action.setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (this.current && this.playing && fade > 0) this.current.action.crossFadeTo(next.action, fade, false);
    else if (this.current) this.current.action.stop();
    this.current = next;
    next.action.paused = !this.playing;
    this.changed();
  }

  setPlaying(on) {
    this.playing = on;
    if (this.current) this.current.action.paused = !on;
    this.changed();
  }

  setSpeed(v) {
    this.speed = v;
    if (this.mixer) this.mixer.timeScale = v;
    this.changed();
  }

  seekFrame(f) {
    if (!this.current) return;
    if (this.playing) this.setPlaying(false);
    // Moving to a frame shows that frame alone: a blend from the last animation, frozen midway, is ended.
    for (const e of this.clips) if (e !== this.current) e.action.stop();
    this.current.action.stopFading().setEffectiveWeight(1);
    // Just short of the end: at the end itself a looping animation is back on its first frame.
    this.current.action.time = Math.max(0, Math.min(this.current.clip.duration - 1e-4, f / FPS));
    this.mixer.update(0);
  }

  timeInfo() {
    if (!this.current) return null;
    const d = this.current.clip.duration, t = this.current.action.time;
    return { name: this.current.clip.name, frame: Math.round(t * FPS), frames: Math.round(d * FPS), time: t, duration: d };
  }

  dropClip(entry) {
    entry.action.stop();
    this.mixer.uncacheAction(entry.clip);
    this.clips = this.clips.filter(e => e !== entry);
    if (this.current === entry) {
      this.current = null;
      if (this.clips[0]) this.play(this.clips[0].clip.name, 0);
    }
  }

  removeClip(name) {
    const entry = this.clips.find(e => e.clip.name === name);
    if (!entry) return;
    const idx = this.clips.indexOf(entry);
    this.dropClip(entry);
    this.pushUndo('Delete animation', () => {
      entry.action = this.mixer.clipAction(entry.clip);
      this.clips.splice(idx, 0, entry);
      this.play(entry.clip.name, 0);
    }, () => { this.dropClip(entry); this.changed(); });
    this.changed();
  }

  hipsTrack(entry) {
    const hips = findHips(this.model);
    for (const tr of entry.clip.tracks) {
      const pb = THREE.PropertyBinding.parseTrackName(tr.name);
      if (pb.propertyName !== 'position') continue;
      const n = THREE.PropertyBinding.findNode(this.model, pb.nodeName);
      if (n && (n === hips || canonicalName(n.name) === 'hips')) return { tr, node: n };
    }
    for (const tr of entry.clip.tracks) {
      const pb = THREE.PropertyBinding.parseTrackName(tr.name);
      const n = THREE.PropertyBinding.findNode(this.model, pb.nodeName);
      if (pb.propertyName === 'position' && n && n.isBone) return { tr, node: n };
    }
    return null;
  }

  setInPlace(name, on, record = true) {
    const entry = this.clips.find(e => e.clip.name === name);
    if (!entry || entry.inPlace === on) return;
    const found = this.hipsTrack(entry);
    if (!found) throw new Error('This animation has no root movement to remove.');
    const { tr, node } = found;
    if (on) {
      entry.backup = tr.values.slice();
      this.model.updateMatrixWorld(true);
      const M = node.parent.matrixWorld.clone(), Mi = M.clone().invert();
      const v = new THREE.Vector3(), first = new THREE.Vector3(tr.values[0], tr.values[1], tr.values[2]).applyMatrix4(M);
      for (let i = 0; i < tr.values.length; i += 3) {
        v.set(tr.values[i], tr.values[i + 1], tr.values[i + 2]).applyMatrix4(M);
        v.x = first.x; v.z = first.z;
        v.applyMatrix4(Mi);
        tr.values[i] = v.x; tr.values[i + 1] = v.y; tr.values[i + 2] = v.z;
      }
    } else if (entry.backup) tr.values.set(entry.backup);
    entry.inPlace = on;
    if (record) this.pushUndo(on ? 'In place' : 'Walk forward', () => this.setInPlace(name, !on, false), () => this.setInPlace(name, on, false));
    this.changed();
  }

  // ---------- selection and transform ----------
  select(o) {
    this.selected = o;
    this.removeOutline();
    if (o) {
      this.addOutline(o);
      if (this.tool !== 'select') { this.tc.attach(o); this.tc.setMode(this.tool); }
    } else this.tc.detach();
    this.changed();
  }
  addOutline(obj) {
    obj.traverse(o => {
      if (!o.isMesh || o.userData.isOutline) return;
      let ol;
      if (o.isSkinnedMesh) { ol = new THREE.SkinnedMesh(o.geometry, this.outlineMat); ol.bind(o.skeleton, o.bindMatrix); }
      else ol = new THREE.Mesh(o.geometry, this.outlineMat);
      ol.userData.isOutline = true;
      ol.raycast = () => {};
      ol.frustumCulled = false;
      o.add(ol);
      this.outlines.push(ol);
    });
  }
  removeOutline() {
    for (const ol of this.outlines) ol.removeFromParent();
    this.outlines = [];
  }
  setTool(t) {
    this.tool = t;
    if (t !== 'select' && this.model && !this.selected) this.select(this.model);
    if (this.selected && t !== 'select') { this.tc.attach(this.selected); this.tc.setMode(t); } else this.tc.detach();
    this.changed();
  }
  setTransform({ position, rotation, scale }) {
    if (!this.model) throw new Error('No model loaded.');
    const o = this.model, before = trs(o);
    if (position) o.position.fromArray(position);
    if (rotation) o.rotation.set(...rotation.map(d => THREE.MathUtils.degToRad(d)));
    if (scale !== undefined) Array.isArray(scale) ? o.scale.fromArray(scale) : o.scale.setScalar(scale);
    o.updateMatrixWorld(true);
    const after = trs(o);
    this.pushUndo('Transform', () => setTRS(o, before), () => setTRS(o, after));
    this.changed();
    return { position: o.position.toArray(), rotation: [o.rotation.x, o.rotation.y, o.rotation.z].map(r => +THREE.MathUtils.radToDeg(r).toFixed(2)), scale: o.scale.toArray() };
  }
  face(deg) {
    if (!this.model) throw new Error('No model loaded.');
    const o = this.model, before = trs(o), turned = this.frontTurn || 0, turn = THREE.MathUtils.degToRad(deg);
    o.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), turn);
    o.updateMatrixWorld(true);
    this.frontTurn = turned + turn;
    const after = trs(o);
    this.pushUndo('Turn', () => { setTRS(o, before); this.frontTurn = turned; }, () => { setTRS(o, after); this.frontTurn = turned + turn; });
    this.changed();
  }

  // Which way the character faces, flat on the ground: where its effects fly. A file's own front
  // is its +Z. A "face the front" turn says the file's front was wrong, so those turns are taken
  // back out: after them the character faces the studio's front (+Z), however it was built. A turn
  // made with the rotate tool is a turn of the character itself, and its front turns with it.
  frontDirection(out = new THREE.Vector3()) {
    if (!this.model) return out.set(0, 0, 1);
    this.model.getWorldDirection(out).setY(0);
    if (out.lengthSq() < 0.25) return out.set(0, 0, 1); // the file's +Z points up or down: nothing to go by
    return out.normalize().applyAxisAngle(UP_AXIS, -(this.frontTurn || 0));
  }

  frameModel() {
    if (!this.model) return;
    const b = new THREE.Box3().setFromObject(this.model, true);
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(0.1, b.getSize(new THREE.Vector3()).length() * 0.5);
    const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
    const fovV = THREE.MathUtils.degToRad(this.camera.fov);
    const fovH = 2 * Math.atan(Math.tan(fovV / 2) * this.camera.aspect);
    const dist = r / Math.sin(Math.min(fovV, fovH) / 2) * 1.05;
    this.orbit.target.copy(c);
    this.camera.position.copy(c).addScaledVector(dir, dist);
    this.orbit.update();
  }
  viewFrom(name) {
    const d = VIEWS[name];
    if (!d) throw new Error('Views: ' + Object.keys(VIEWS).join(', '));
    const dist = this.camera.position.distanceTo(this.orbit.target);
    this.camera.position.copy(this.orbit.target).addScaledVector(new THREE.Vector3(...d).normalize(), dist);
    this.orbit.update();
  }

  // ---------- undo ----------
  pushUndo(label, undo, redo) {
    this.undoStack.push({ label, undo, redo });
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
    this.rev++;
    this.changed();
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return null;
    e.undo(); this.redoStack.push(e); this.rev++; this.changed();
    return e.label;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return null;
    e.redo(); this.undoStack.push(e); this.rev++; this.changed();
    return e.label;
  }

  // ---------- stats ----------
  stats() {
    if (!this.model) return null;
    let tris = 0, verts = 0, meshes = 0, tex = 0;
    this.model.traverse(o => {
      if (!o.isMesh || o.userData.isOutline) return;
      meshes++;
      const g = o.geometry;
      verts += g.attributes.position.count;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      const mats = Array.isArray(this.originals.get(o)) ? this.originals.get(o) : [this.originals.get(o)];
      for (const m of mats) for (const k of TEX_KEYS) { const img = m && m[k] && m[k].image; if (img && img.width) tex = Math.max(tex, img.width, img.height); }
    });
    const bones = bonesOf(this.model);
    const canon = new Set(bones.map(b => canonicalName(b.name)));
    return { tris: Math.round(tris), verts, meshes, bones: bones.length, humanoid: MAIN_BONES.filter(n => canon.has(n)).length, textureMax: tex, aiLabel: this.aiLabel || null };
  }

  // ---------- game-ready tools ----------
  async decimate(ratio) {
    if (!this.model) throw new Error('No model loaded.');
    ratio = Math.max(0.02, Math.min(1, ratio));
    await MeshoptSimplifier.ready;
    const sel = this.selected;
    this.removeOutline();
    const changes = [];
    const before = this.stats().tris;
    this.model.traverse(o => {
      if (!o.isMesh || o.userData.isOutline) return;
      let g = o.geometry;
      if (!g.index) g = mergeVertices(g);
      const pos = g.attributes.position;
      const positions = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { positions[i * 3] = pos.getX(i); positions[i * 3 + 1] = pos.getY(i); positions[i * 3 + 2] = pos.getZ(i); }
      const src = new Uint32Array(g.index.array);
      // Normals and texture coordinates count too, so painted details (eyes, lips, buttons) stay where they
      // belong and creases stay sharp, instead of sliding over a smooth surface.
      const { attrs, stride, weights } = simplifyAttributes(g);
      const simplify = (slice, target, error) => stride
        ? MeshoptSimplifier.simplifyWithAttributes(slice, positions, 3, attrs, stride, weights, null, target, error)
        : MeshoptSimplifier.simplify(slice, positions, 3, target, error);
      const ranges = g.groups.length ? g.groups.map(gr => ({ start: gr.start, count: Math.min(gr.count, src.length - gr.start), mi: gr.materialIndex })) : [{ start: 0, count: src.length, mi: 0 }];
      const parts = [], groups = [];
      let at = 0;
      for (const rg of ranges) {
        const slice = src.subarray(rg.start, rg.start + rg.count - (rg.count % 3));
        if (slice.length < 3) { groups.push({ start: at, count: 0, materialIndex: rg.mi }); continue; }
        const target = Math.max(3, Math.floor(slice.length * ratio / 3) * 3);
        let [out] = simplify(slice, target, 0.05);
        if (out.length > target * 1.2) [out] = simplify(slice, target, 1);
        parts.push(out); groups.push({ start: at, count: out.length, materialIndex: rg.mi }); at += out.length;
      }
      const merged = new Uint32Array(at);
      let o2 = 0;
      for (const p of parts) { merged.set(p, o2); o2 += p.length; }
      const ng = compact(g, merged);
      if (g.groups.length) for (const gr of groups) ng.addGroup(gr.start, gr.count, gr.materialIndex);
      changes.push({ o, old: o.geometry, neu: ng });
    });
    const swap = useNew => { for (const c of changes) c.o.geometry = useNew ? c.neu : c.old; };
    swap(true);
    if (sel) this.addOutline(sel);
    const after = this.stats().tris;
    this.pushUndo('Reduce polygons', () => { this.removeOutline(); swap(false); if (this.selected) this.addOutline(this.selected); }, () => { this.removeOutline(); swap(true); if (this.selected) this.addOutline(this.selected); });
    this.changed();
    return { before, after };
  }

  resizeTextures(size) {
    if (!this.model) throw new Error('No model loaded.');
    const done = new Map(), changes = [];
    this.model.traverse(o => {
      if (!o.isMesh || o.userData.isOutline) return;
      const mats = Array.isArray(this.originals.get(o)) ? this.originals.get(o) : [this.originals.get(o)];
      for (const m of mats) {
        if (!m) continue;
        for (const k of TEX_KEYS) {
          const tex = m[k];
          const img = tex && tex.image;
          if (!img || !img.width || Math.max(img.width, img.height) <= size) continue;
          let neu = done.get(tex);
          if (!neu) {
            const s = size / Math.max(img.width, img.height);
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
            const ctx = c.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, c.width, c.height);
            neu = tex.clone();
            neu.source = new THREE.Source(c);
            neu.needsUpdate = true;
            done.set(tex, neu);
          }
          changes.push({ m, k, old: tex, neu });
        }
      }
    });
    const swap = useNew => { for (const c of changes) { c.m[c.k] = useNew ? c.neu : c.old; c.m.needsUpdate = true; } };
    swap(true);
    if (changes.length) this.pushUndo('Texture size', () => swap(false), () => swap(true));
    this.changed();
    return { changed: done.size, max: this.stats().textureMax };
  }

  // ---------- capture ----------
  helpers(show) {
    if (!show) {
      this.hidden = { grid: this.grid.visible, skel: this.skel && this.skel.visible, tc: this.tc.getHelper().visible };
      this.grid.visible = false;
      if (this.skel) this.skel.visible = false;
      this.tc.getHelper().visible = false;
      for (const ol of this.outlines) ol.visible = false;
      this.capturing = true;
    } else if (this.hidden) {
      this.grid.visible = this.hidden.grid;
      if (this.skel) this.skel.visible = this.hidden.skel;
      this.tc.getHelper().visible = this.hidden.tc;
      for (const ol of this.outlines) ol.visible = true;
      this.capturing = false; this.hidden = null;
    }
  }

  async screenshot({ transparent = false, scale = 2 } = {}) {
    const r = this.renderer, pr = r.getPixelRatio();
    this.helpers(false);
    const bg = this.scene.background; // the backdrop, or black while an effect is shown alone
    if (transparent) this.scene.background = null;
    r.setPixelRatio(scale);
    r.setClearColor(0x000000, transparent ? 0 : 1);
    r.clear();
    r.render(this.scene, this.camera);
    const blob = await new Promise(res => r.domElement.toBlob(res, 'image/png'));
    this.scene.background = bg;
    r.setPixelRatio(pr);
    this.resize();
    this.helpers(true);
    return blob;
  }

  // A small picture of the model for the pane in the Claude app, which draws vector shapes only: the model
  // in its current pose from the front and the back (three-quarter views), as runs of a few dozen colours.
  // Drawn out of sight, so the 3D view does not flicker; the same light and tone as the 3D view.
  previewSvg({ w = 104, h = 150, ss = 3, max = 120000 } = {}) {
    if (!this.model || this.capturing) return null;
    const r = this.renderer;
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model, true);
    if (box.isEmpty()) return null;
    const mid = box.getCenter(new THREE.Vector3()), radius = box.getSize(new THREE.Vector3()).length();
    const W = w * ss, H = h * ss;
    const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType });
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, radius * 4 + 1);
    const shots = [];
    // Only the model and the lights, in its own colours (not the grey or wire look), whatever the view shows.
    const keep = { bg: this.scene.background, target: r.getRenderTarget(), clear: r.getClearColor(new THREE.Color()),
      alpha: r.getClearAlpha(), shading: this.settings.shading, shown: this.model.visible, hid: [] };
    this.helpers(false);
    for (const o of this.scene.children) if (o !== this.model && !o.isLight && o.visible) { o.visible = false; keep.hid.push(o); }
    this.model.visible = true;
    if (keep.shading !== 'material') this.applyShading('material');
    this.scene.background = null;
    try {
      for (const deg of [25, 205]) {
        const a = THREE.MathUtils.degToRad(deg);
        cam.position.copy(mid).addScaledVector(new THREE.Vector3(Math.sin(a), 0.12, Math.cos(a)).normalize(), radius * 2);
        cam.lookAt(mid);
        cam.updateMatrixWorld();
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < 8; i++) {
          const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(cam.matrixWorldInverse);
          x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
        }
        let hw = (x1 - x0) / 2 * 1.08, hh = (y1 - y0) / 2 * 1.08;
        if (hw / hh > w / h) hh = hw * h / w; else hw = hh * w / h;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        Object.assign(cam, { left: cx - hw, right: cx + hw, top: cy + hh, bottom: cy - hh });
        cam.updateProjectionMatrix();
        r.setRenderTarget(rt);
        r.setClearColor(0x000000, 0);
        r.clear();
        r.render(this.scene, cam);
        const buf = new Float32Array(W * H * 4);
        r.readRenderTargetPixels(rt, 0, 0, W, H, buf);
        shots.push(buf);
      }
    } finally {
      r.setRenderTarget(keep.target);
      r.setClearColor(keep.clear, keep.alpha);
      this.scene.background = keep.bg;
      for (const o of keep.hid) o.visible = true;
      this.model.visible = keep.shown;
      if (keep.shading !== 'material') this.applyShading(keep.shading);
      this.helpers(true);
      rt.dispose();
    }

    // A render target gets light in linear values with no tone mapping: apply the screen's (Neutral) and sRGB here.
    const exp = r.toneMappingExposure, neutral = r.toneMapping === THREE.NeutralToneMapping;
    const tone = c => {
      let [R, G, B] = c.map(v => v * exp);
      if (neutral) {
        const x = Math.min(R, G, B), off = x < 0.08 ? x - 6.25 * x * x : 0.04;
        R -= off; G -= off; B -= off;
        const peak = Math.max(R, G, B), start = 0.76;
        if (peak >= start) {
          const d = 1 - start, np = 1 - d * d / (peak + d - start), s = np / peak, g = 1 - 1 / (0.15 * (peak - np) + 1);
          R = R * s + (np - R * s) * g; G = G * s + (np - G * s) * g; B = B * s + (np - B * s) * g;
        }
      }
      return [R, G, B].map(v => { v = Math.min(1, Math.max(0, v)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
    };
    const cols = 2 * w, px = new Array(cols * h).fill(null);
    shots.forEach((buf, k) => {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let a = 0, R = 0, G = 0, B = 0;
        for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
          const o = (((h - 1 - y) * ss + j) * W + x * ss + i) * 4, al = buf[o + 3];
          a += al; R += buf[o] * al; G += buf[o + 1] * al; B += buf[o + 2] * al;
        }
        if (a / (ss * ss) >= 0.5) px[y * cols + k * w + x] = tone([R / a, G / a, B / a]);
      }
    });
    const solid = px.filter(Boolean);
    if (!solid.length) return null;

    // Median cut: a palette of a few dozen colours, fewer if the picture comes out too long for the pane.
    const palette = n => {
      let boxes = [solid.slice()];
      while (boxes.length < n) {
        let bi = -1, best = 0, ch = 0;
        boxes.forEach((b, i) => {
          if (b.length < 2) return;
          for (let c = 0; c < 3; c++) {
            let lo = 255, hi = 0;
            for (const p of b) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; }
            const score = (hi - lo) * Math.sqrt(b.length);
            if (score > best) { best = score; bi = i; ch = c; }
          }
        });
        if (bi < 0) break;
        const b = boxes[bi].sort((p, q) => p[ch] - q[ch]), m = b.length >> 1;
        boxes.splice(bi, 1, b.slice(0, m), b.slice(m));
      }
      return boxes.map(b => [0, 1, 2].map(c => Math.round(b.reduce((t, p) => t + p[c], 0) / b.length)));
    };
    const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
    // Each colour is one path of one-pixel-high runs, each run placed relative to the one before.
    const smooth = 'shape-rendering="geometricPrecision"';
    const cards = [0, 1].map(k => `<rect x="${k * w + 1}" y="1" width="${w - 2}" height="${h - 2}" rx="7" fill="#8a8a8a" fill-opacity="0.13" ${smooth}/>`).join('');
    const feet = [0, 0];
    px.forEach((p, i) => { if (p) feet[i % cols < w ? 0 : 1] = Math.floor(i / cols); });
    const shadow = feet.map((fy, k) => fy ? `<ellipse cx="${k * w + w / 2}" cy="${fy + 0.5}" rx="${w * 0.3}" ry="2.5" fill="#000" fill-opacity="0.25" ${smooth}/>` : '').join('');
    for (const n of [64, 48, 32, 20, 12]) {
      const pal = palette(n);
      const idx = px.map(p => {
        if (!p) return -1;
        let bi = 0, bd = Infinity;
        pal.forEach((q, i) => { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < bd) { bd = d; bi = i; } });
        return bi;
      });
      const paths = pal.map(() => ({ d: [], x: 0, y: 0 }));
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < cols) {
          const ci = idx[y * cols + x];
          if (ci < 0) { x++; continue; }
          let e = x + 1;
          while (e < cols && idx[y * cols + e] === ci) e++;
          const P = paths[ci], run = e - x;
          P.d.push(P.d.length ? `m${x - P.x} ${y - P.y}h${run}v1h-${run}z` : `M${x} ${y}h${run}v1h-${run}z`);
          P.x = x; P.y = y;
          x = e;
        }
      }
      const body = paths.map((P, i) => P.d.length ? `<path fill="${hex(pal[i])}" d="${P.d.join('')}"/>` : '').join('');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * 2}" height="${h * 2}" viewBox="0 0 ${cols} ${h}" shape-rendering="crispEdges">${cards}${shadow}${body}</svg>`;
      if (svg.length <= max) return svg;
    }
    return null;
  }

  async turntable({ seconds = 6 } = {}) {
    if (this.spin) throw new Error('A turntable video is already recording.');
    if (document.hidden) throw new Error('The 3D window is minimized. Bring it up, then try again.');
    const types = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    const mime = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    if (!mime) throw new Error('This browser cannot record video.');
    this.helpers(false);
    const stream = this.renderer.domElement.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise(res => { rec.onstop = res; });
    const target = this.orbit.target.clone();
    const off = this.camera.position.clone().sub(target);
    const saved = this.camera.position.clone();
    this.orbit.enabled = false;
    const finished = new Promise(res => {
      this.spin = { start: performance.now(), seconds, target, radius: Math.hypot(off.x, off.z), height: off.y, theta0: Math.atan2(off.x, off.z), done: res };
    });
    rec.start(200);
    this.emit('recording', { seconds });
    await finished;
    rec.stop();
    await stopped;
    stream.getTracks().forEach(t => t.stop());
    this.spin = null;
    this.camera.position.copy(saved);
    this.orbit.enabled = true;
    this.orbit.update();
    this.helpers(true);
    this.emit('recording', null);
    return { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext: mime.includes('mp4') ? 'mp4' : 'webm' };
  }

  stepTurntable() {
    const t = this.spin;
    const frac = Math.min(1, (performance.now() - t.start) / 1000 / t.seconds);
    const a = t.theta0 + frac * Math.PI * 2;
    this.camera.position.set(t.target.x + t.radius * Math.sin(a), t.target.y + t.height, t.target.z + t.radius * Math.cos(a));
    this.camera.lookAt(t.target);
    if (frac >= 1 && !t.ended) { t.ended = true; setTimeout(t.done, 120); }
  }

  // ---------- export ----------
  async exportModel(format, { anims = true } = {}) {
    if (!this.model) throw new Error('Load or generate a model first.');
    const clips = anims ? this.clips.map(e => e.clip) : [];
    const sel = this.selected;
    this.removeOutline();
    const shading = this.settings.shading;
    if (shading !== 'material') this.applyShading('material');
    this.paused = true;
    const bones = bonesOf(this.model);
    applyRest(bones);
    this.model.updateMatrixWorld(true);
    const swapped = [];
    // The studio's own notes on bones (the rest pose) stay out of the file.
    const notes = bones.filter(b => b.userData.rest).map(b => [b, b.userData]);
    for (const [b, u] of notes) { const { rest, ...keep } = u; b.userData = keep; }
    try {
      await tick();
      const label = this.aiLabel;
      if (format === 'glb') {
        const exporter = new GLTFExporter();
        if (label) exporter.register(w => ({ afterParse() {
          const a = w.json.asset;
          a.generator = `${label}, then Just Add Z (${a.generator})`;
          a.extras = { ...(a.extras || {}), ai_generated: true, ai_source: label };
        } }));
        return { data: await exporter.parseAsync(this.model, { binary: true, animations: clips }), ext: 'glb' };
      }
      if (format === 'fbx') return { data: await exportFBX(this.model, clips, label ? { creator: madeBy(label) } : {}), ext: 'fbx' };
      if (format === 'usdz') {
        this.model.traverse(o => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          if (mats.every(m => m.isMeshStandardMaterial)) return;
          const conv = mats.map(m => m.isMeshStandardMaterial ? m : new THREE.MeshStandardMaterial({ color: m.color, map: m.map || null, normalMap: m.normalMap || null, transparent: m.transparent, opacity: m.opacity, roughness: 0.8 }));
          swapped.push([o, o.material]);
          o.material = Array.isArray(o.material) ? conv : conv[0];
        });
        const usdz = await new USDZExporter().parseAsync(this.model);
        return { data: label ? labelUsdz(usdz, label) : usdz, ext: 'usdz' };
      }
      throw new Error('Formats: glb, fbx, usdz');
    } finally {
      for (const [b, u] of notes) b.userData = u;
      for (const [o, m] of swapped) o.material = m;
      if (shading !== 'material') this.applyShading(shading);
      this.paused = false;
      if (this.mixer) this.mixer.update(0);
      if (sel) this.addOutline(sel);
    }
  }

  snapshot() {
    return {
      model: this.model ? { name: this.modelName, ...this.stats(), creature: this.creatureInfo() } : null,
      clips: this.clips.map(e => ({ name: e.clip.name, duration: +e.clip.duration.toFixed(2), inPlace: e.inPlace })),
      current: this.current ? this.current.clip.name : null,
      playing: this.playing, speed: this.speed,
      settings: { ...this.settings }, tool: this.tool, selected: !!this.selected,
      undo: this.undoStack.length ? this.undoStack[this.undoStack.length - 1].label : null,
      redo: this.redoStack.length ? this.redoStack[this.redoStack.length - 1].label : null,
    };
  }
}

// What the polygon reducer weighs besides the shape: normals (keeps creases and the light on the
// surface) and texture coordinates (keeps painted details in place). Weights after meshoptimizer's
// own guidance and gltfpack: about 0.5 for normals; texture coordinates span 0..1 like the shape,
// which the reducer scales to 0..1, so 1 weighs a texture shift as much as a shape change.
const NORMAL_WEIGHT = 0.5, UV_WEIGHT = 1;

function simplifyAttributes(g) {
  const nrm = g.attributes.normal, uv = g.attributes.uv;
  const stride = (nrm ? 3 : 0) + (uv ? 2 : 0);
  if (!stride) return { attrs: null, stride: 0, weights: [] };
  MeshoptSimplifier.useExperimentalFeatures = true; // simplifyWithAttributes, in the copy bundled here
  const count = g.attributes.position.count;
  const attrs = new Float32Array(count * stride);
  for (let i = 0; i < count; i++) {
    let k = i * stride;
    if (nrm) { attrs[k++] = nrm.getX(i); attrs[k++] = nrm.getY(i); attrs[k++] = nrm.getZ(i); }
    if (uv) { attrs[k++] = uv.getX(i); attrs[k++] = uv.getY(i); }
  }
  const weights = [...(nrm ? [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT] : []), ...(uv ? [UV_WEIGHT, UV_WEIGHT] : [])];
  return { attrs, stride, weights };
}

// New geometry holding only the vertices the index uses (all attributes kept).
function compact(g, index) {
  const remap = new Int32Array(g.attributes.position.count).fill(-1);
  let n = 0;
  for (let i = 0; i < index.length; i++) if (remap[index[i]] < 0) remap[index[i]] = n++;
  const out = new THREE.BufferGeometry();
  // getComponent gives real values, so write them as floats: compressed files (Tripo's 8-bit normals,
  // KHR_mesh_quantization) would otherwise be cut to whole numbers and the model turns black.
  // Bone indices stay whole numbers in their own type.
  const copyAttr = (a, name) => {
    const raw = name === 'skinIndex';
    const Arr = raw ? a.array.constructor : Float32Array;
    const arr = new Arr(n * a.itemSize);
    for (let v = 0; v < remap.length; v++) {
      const k = remap[v];
      if (k < 0) continue;
      for (let c = 0; c < a.itemSize; c++) arr[k * a.itemSize + c] = a.getComponent(v, c);
    }
    return new THREE.BufferAttribute(arr, a.itemSize, raw ? a.normalized : false);
  };
  for (const [name, a] of Object.entries(g.attributes)) out.setAttribute(name, copyAttr(a, name));
  // Unit length again: normals stored as whole numbers (Tripo's 8-bit ones) come out a touch short or long.
  const nrm = out.attributes.normal;
  if (nrm) for (let i = 0; i < nrm.count; i++) {
    const x = nrm.getX(i), y = nrm.getY(i), z = nrm.getZ(i), l = Math.hypot(x, y, z);
    if (l > 1e-6) nrm.setXYZ(i, x / l, y / l, z / l);
  }
  for (const [name, list] of Object.entries(g.morphAttributes)) out.morphAttributes[name] = list.map(a => copyAttr(a, name));
  out.morphTargetsRelative = g.morphTargetsRelative;
  const idx = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) idx[i] = remap[index[i]];
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
