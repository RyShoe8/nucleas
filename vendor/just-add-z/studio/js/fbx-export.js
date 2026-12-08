// Binary FBX 7.4 writer for Just Add Z: meshes, materials, embedded textures,
// skeletons, skin weights, bind pose and baked animation (one take per clip).
// Units are metres, Y up, which Unity, Unreal, Godot and Blender all read.
import * as THREE from 'three';
import { zlibSync } from 'three/addons/libs/fflate.module.js';

const KTIME_PER_SEC = 46186158000;
const FILE_ID = [0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1];
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
const VERSION = 7400;
const SENTINEL = 13;
const ALWAYS_SENTINEL = new Set(['AnimationStack', 'AnimationLayer']);
const enc = new TextEncoder();

// ---------- property helpers ----------
const S = v => ({ t: 'S', v: enc.encode(v) });
const R = v => ({ t: 'R', v: v instanceof Uint8Array ? v : new Uint8Array(v) });
const I = v => ({ t: 'I', v: v | 0 });
const L = v => ({ t: 'L', v: BigInt(v) });
const D = v => ({ t: 'D', v: +v });
const C = v => ({ t: 'C', v: v ? 1 : 0 });
function arr(t, typed) {
  const raw = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  let data = raw, encoding = 0;
  if (raw.length > 256) {
    const z = zlibSync(raw, { level: 6 });
    if (z.length < raw.length) { data = z; encoding = 1; }
  }
  return { t, count: typed.length, encoding, data };
}
const ad = a => arr('d', Float64Array.from(a));
const af = a => arr('f', Float32Array.from(a));
const ai = a => arr('i', Int32Array.from(a));
const al = a => arr('l', BigInt64Array.from(a, x => BigInt(x)));
const node = (name, props = [], children = []) => ({ name, nb: enc.encode(name), props, children: children.filter(Boolean) });
const P = (name, type, label, flags, ...vals) => node('P', [S(name), S(type), S(label), S(flags), ...vals]);
const nc = (name, cls) => S(clean(name) + '\x00\x01' + cls);
const clean = s => String(s || '').replace(/[\x00-\x1f]/g, '').slice(0, 200) || 'Object';

// ---------- binary serializer ----------
function propLen(p) {
  switch (p.t) {
    case 'C': return 2;
    case 'I': return 5;
    case 'D': case 'L': return 9;
    case 'S': case 'R': return 5 + p.v.length;
    default: return 13 + p.data.length;
  }
}
function measure(n, isLast) {
  let len = 13 + n.nb.length;
  n.plen = 0;
  for (const p of n.props) n.plen += propLen(p);
  len += n.plen;
  if (n.children.length) {
    n.children.forEach((c, i) => { len += measure(c, i === n.children.length - 1); });
    len += SENTINEL;
  } else if ((!n.props.length && !isLast) || ALWAYS_SENTINEL.has(n.name)) len += SENTINEL;
  n.len = len;
  return len;
}
class Out {
  constructor(size) { this.buf = new Uint8Array(size); this.dv = new DataView(this.buf.buffer); this.o = 0; }
  u8(v) { this.dv.setUint8(this.o, v); this.o += 1; }
  u32(v) { this.dv.setUint32(this.o, v, true); this.o += 4; }
  i32(v) { this.dv.setInt32(this.o, v, true); this.o += 4; }
  i64(v) { this.dv.setBigInt64(this.o, v, true); this.o += 8; }
  f64(v) { this.dv.setFloat64(this.o, v, true); this.o += 8; }
  bytes(b) { this.buf.set(b, this.o); this.o += b.length; }
  zeros(n) { this.o += n; }
}
function writeProp(w, p) {
  w.u8(p.t.charCodeAt(0));
  switch (p.t) {
    case 'C': w.u8(p.v); break;
    case 'I': w.i32(p.v); break;
    case 'D': w.f64(p.v); break;
    case 'L': w.i64(p.v); break;
    case 'S': case 'R': w.u32(p.v.length); w.bytes(p.v); break;
    default: w.u32(p.count); w.u32(p.encoding); w.u32(p.data.length); w.bytes(p.data);
  }
}
function writeNode(w, n, isLast) {
  const end = w.o + n.len;
  w.u32(end); w.u32(n.props.length); w.u32(n.plen); w.u8(n.nb.length); w.bytes(n.nb);
  for (const p of n.props) writeProp(w, p);
  if (n.children.length) {
    n.children.forEach((c, i) => writeNode(w, c, i === n.children.length - 1));
    w.zeros(SENTINEL);
  } else if ((!n.props.length && !isLast) || ALWAYS_SENTINEL.has(n.name)) w.zeros(SENTINEL);
  if (w.o !== end) throw new Error('FBX writer: size mismatch in ' + n.name);
}
function serialize(top) {
  let size = 27;
  top.forEach((n, i) => { size += measure(n, i === top.length - 1); });
  size += SENTINEL + 16 + 4 + 16 + 4 + 120 + 16;
  const w = new Out(size + 16);
  w.bytes(enc.encode('Kaydara FBX Binary  '));
  w.bytes([0x00, 0x1a, 0x00]);
  w.u32(VERSION);
  top.forEach((n, i) => writeNode(w, n, i === top.length - 1));
  w.zeros(SENTINEL);
  w.bytes(FOOT_ID);
  w.zeros(4);
  let pad = ((w.o + 15) & ~15) - w.o;
  if (pad === 0) pad = 16;
  w.zeros(pad);
  w.u32(VERSION);
  w.zeros(120);
  w.bytes(FOOT_MAGIC);
  return w.buf.slice(0, w.o).buffer;
}

// ---------- math helpers ----------
const RAD = 180 / Math.PI;
const _e = new THREE.Euler();
function eulerDeg(q) { _e.setFromQuaternion(q, 'ZYX'); return [_e.x * RAD, _e.y * RAD, _e.z * RAD]; }
function eulerSequence(quats) {
  const out = [[], [], []];
  let prev = null;
  for (const q of quats) {
    let a = eulerDeg(q);
    if (prev) {
      const b = [a[0] + 180, 180 - a[1], a[2] + 180];
      const near = v => v.map((x, i) => x + 360 * Math.round((prev[i] - x) / 360));
      const d = v => Math.abs(v[0] - prev[0]) + Math.abs(v[1] - prev[1]) + Math.abs(v[2] - prev[2]);
      const a2 = near(a), b2 = near(b);
      a = d(a2) <= d(b2) ? a2 : b2;
    }
    out[0].push(a[0]); out[1].push(a[1]); out[2].push(a[2]);
    prev = a;
  }
  return out;
}
const ktime = sec => BigInt(Math.round(sec * KTIME_PER_SEC));

async function textureBytes(tex) {
  const img = tex && (tex.image || (tex.source && tex.source.data));
  if (!img || !img.width || !img.height) return null;
  try {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

// ---------- scene → FBX ----------
export async function exportFBX(root, clips = [], { fps = 30, creator = 'Just Add Z' } = {}) {
  root.updateMatrixWorld(true);
  let nextId = 1000000;
  const newId = () => nextId++;
  const objects = [], conns = [], counts = {};
  const add = (type, n) => { counts[type] = (counts[type] || 0) + 1; objects.push(n); };
  const modelIds = new Map();
  const meshes = [];

  const visit = (o, parentId) => {
    if (o.userData.isOutline || o.userData.noExport) return;
    const id = newId();
    modelIds.set(o, id);
    const kind = o.isBone ? 'LimbNode' : o.isMesh ? 'Mesh' : 'Null';
    const rest = o.isBone && o.userData.rest ? o.userData.rest : { p: o.position, q: o.quaternion, s: o.scale };
    const e = eulerDeg(rest.q);
    add('Model', node('Model', [L(id), nc(o.name || kind, 'Model'), S(kind)], [
      node('Version', [I(232)]),
      node('Properties70', [], [
        P('Lcl Translation', 'Lcl Translation', '', 'A', D(rest.p.x), D(rest.p.y), D(rest.p.z)),
        P('Lcl Rotation', 'Lcl Rotation', '', 'A', D(e[0]), D(e[1]), D(e[2])),
        P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(rest.s.x), D(rest.s.y), D(rest.s.z)),
        P('InheritType', 'enum', '', '', I(1)),
        P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)),
      ]),
      node('MultiLayer', [I(0)]),
      node('MultiTake', [I(0)]),
      node('Shading', [C(true)]),
      node('Culling', [S('CullingOff')]),
    ]));
    conns.push(['OO', id, parentId]);
    if (kind !== 'Mesh') {
      const aid = newId();
      add('NodeAttribute', node('NodeAttribute', [L(aid), nc(o.name || kind, 'NodeAttribute'), S(kind)], [
        node('Properties70', [], kind === 'LimbNode' ? [P('Size', 'double', 'Number', '', D(1))] : []),
        node('TypeFlags', [S(kind === 'LimbNode' ? 'Skeleton' : 'Null')]),
      ]));
      conns.push(['OO', aid, id]);
    } else meshes.push(o);
    for (const c of o.children) visit(c, id);
  };
  visit(root, 0);

  const matIds = new Map(), texIds = new Map();
  let texN = 0;
  const addTexture = async tex => {
    if (texIds.has(tex)) return texIds.get(tex);
    const bytes = await textureBytes(tex);
    if (!bytes) { texIds.set(tex, null); return null; }
    const file = clean((tex.name || 'texture').replace(/\.[a-z0-9]+$/i, '')).replace(/[^\w-]+/g, '_') + '_' + (++texN) + '.png';
    const vid = newId(), tid = newId();
    add('Video', node('Video', [L(vid), nc(file, 'Video'), S('Clip')], [
      node('Type', [S('Clip')]),
      node('Properties70', [], [P('Path', 'KString', 'XRefUrl', '', S(file))]),
      node('UseMipMap', [I(0)]),
      node('Filename', [S(file)]),
      node('RelativeFilename', [S(file)]),
      node('Content', [R(bytes)]),
    ]));
    add('Texture', node('Texture', [L(tid), nc(file, 'Texture'), S('')], [
      node('Type', [S('TextureVideoClip')]),
      node('Version', [I(202)]),
      node('TextureName', [nc(file, 'Texture')]),
      node('Properties70', [], [
        P('CurrentTextureBlendMode', 'enum', '', '', I(0)),
        P('UVSet', 'KString', '', '', S('UVMap')),
        P('UseMaterial', 'bool', '', '', I(1)),
      ]),
      node('Media', [nc(file, 'Video')]),
      node('FileName', [S(file)]),
      node('RelativeFilename', [S(file)]),
      node('ModelUVTranslation', [D(0), D(0)]),
      node('ModelUVScaling', [D(1), D(1)]),
      node('Texture_Alpha_Source', [S('None')]),
      node('Cropping', [I(0), I(0), I(0), I(0)]),
    ]));
    conns.push(['OO', vid, tid]);
    texIds.set(tex, tid);
    return tid;
  };
  const addMaterial = async m => {
    if (matIds.has(m)) return matIds.get(m);
    const id = newId();
    matIds.set(m, id);
    const col = m.color || new THREE.Color(0.8, 0.8, 0.8), em = m.emissive || new THREE.Color(0, 0, 0);
    const opacity = m.transparent ? m.opacity : 1;
    add('Material', node('Material', [L(id), nc(m.name || 'Material', 'Material'), S('')], [
      node('Version', [I(102)]),
      node('ShadingModel', [S('phong')]),
      node('MultiLayer', [I(0)]),
      node('Properties70', [], [
        P('DiffuseColor', 'Color', '', 'A', D(col.r), D(col.g), D(col.b)),
        P('DiffuseFactor', 'Number', '', 'A', D(1)),
        P('EmissiveColor', 'Color', '', 'A', D(em.r), D(em.g), D(em.b)),
        P('EmissiveFactor', 'Number', '', 'A', D(m.emissiveIntensity ?? 1)),
        P('AmbientColor', 'Color', '', 'A', D(0), D(0), D(0)),
        P('SpecularColor', 'Color', '', 'A', D(1), D(1), D(1)),
        P('SpecularFactor', 'Number', '', 'A', D(m.roughness !== undefined ? (1 - m.roughness) * 0.5 : 0.2)),
        P('ShininessExponent', 'Number', '', 'A', D(20)),
        P('Opacity', 'Number', '', 'A', D(opacity)),
        P('TransparencyFactor', 'Number', '', 'A', D(1 - opacity)),
      ]),
    ]));
    if (m.map) { const t = await addTexture(m.map); if (t) conns.push(['OP', t, id, 'DiffuseColor']); }
    if (m.normalMap) { const t = await addTexture(m.normalMap); if (t) conns.push(['OP', t, id, 'NormalMap']); }
    if (m.emissiveMap) { const t = await addTexture(m.emissiveMap); if (t) conns.push(['OP', t, id, 'EmissiveColor']); }
    return id;
  };

  const bindPose = new Map();
  for (const mesh of meshes) {
    let g = mesh.geometry;
    if (!g.attributes.normal) { g = g.clone(); g.computeVertexNormals(); }
    const pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv;
    const index = g.index ? Array.from(g.index.array) : Array.from({ length: pos.count }, (_, i) => i);
    const verts = new Float64Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { verts[i * 3] = pos.getX(i); verts[i * 3 + 1] = pos.getY(i); verts[i * 3 + 2] = pos.getZ(i); }
    const pvi = new Int32Array(index.length);
    const normals = new Float64Array(index.length * 3);
    for (let k = 0; k < index.length; k++) {
      const v = index[k];
      pvi[k] = k % 3 === 2 ? ~v : v;
      normals[k * 3] = nrm.getX(v); normals[k * 3 + 1] = nrm.getY(v); normals[k * 3 + 2] = nrm.getZ(v);
    }
    let uvs = null;
    if (uv) {
      uvs = new Float64Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) { uvs[i * 2] = uv.getX(i); uvs[i * 2 + 1] = 1 - uv.getY(i); }
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const multi = mats.length > 1 && g.groups.length > 0;
    let polyMat = [0];
    if (multi) {
      polyMat = new Array(index.length / 3).fill(0);
      for (const grp of g.groups) for (let t = grp.start / 3; t < (grp.start + grp.count) / 3 && t < polyMat.length; t++) polyMat[t] = grp.materialIndex || 0;
    }
    const gid = newId();
    add('Geometry', node('Geometry', [L(gid), nc(mesh.name || 'Mesh', 'Geometry'), S('Mesh')], [
      node('Properties70', [], []),
      node('GeometryVersion', [I(124)]),
      node('Vertices', [ad(verts)]),
      node('PolygonVertexIndex', [ai(pvi)]),
      node('LayerElementNormal', [I(0)], [
        node('Version', [I(101)]), node('Name', [S('')]),
        node('MappingInformationType', [S('ByPolygonVertex')]), node('ReferenceInformationType', [S('Direct')]),
        node('Normals', [ad(normals)]),
      ]),
      uvs && node('LayerElementUV', [I(0)], [
        node('Version', [I(101)]), node('Name', [S('UVMap')]),
        node('MappingInformationType', [S('ByPolygonVertex')]), node('ReferenceInformationType', [S('IndexToDirect')]),
        node('UV', [ad(uvs)]), node('UVIndex', [ai(index)]),
      ]),
      node('LayerElementMaterial', [I(0)], [
        node('Version', [I(101)]), node('Name', [S('')]),
        node('MappingInformationType', [S(multi ? 'ByPolygon' : 'AllSame')]), node('ReferenceInformationType', [S('IndexToDirect')]),
        node('Materials', [ai(polyMat)]),
      ]),
      node('Layer', [I(0)], [
        node('Version', [I(100)]),
        node('LayerElement', [], [node('Type', [S('LayerElementNormal')]), node('TypedIndex', [I(0)])]),
        uvs && node('LayerElement', [], [node('Type', [S('LayerElementUV')]), node('TypedIndex', [I(0)])]),
        node('LayerElement', [], [node('Type', [S('LayerElementMaterial')]), node('TypedIndex', [I(0)])]),
      ]),
    ]));
    const mid = modelIds.get(mesh);
    conns.push(['OO', gid, mid]);
    for (const m of mats) conns.push(['OO', await addMaterial(m), mid]);

    if (mesh.isSkinnedMesh && mesh.skeleton && g.attributes.skinIndex) {
      const skinId = newId();
      add('Deformer', node('Deformer', [L(skinId), nc(mesh.name || 'Skin', 'Deformer'), S('Skin')], [
        node('Version', [I(101)]),
        node('Link_DeformAcuracy', [D(50)]),
      ]));
      conns.push(['OO', skinId, gid]);
      const meshW = mesh.matrixWorld.clone();
      const bindInv = mesh.bindMatrix.clone().invert();
      // The armature is the non-bone node holding the skeleton (Blender turns it into the Armature object).
      let top = mesh.skeleton.bones.find(Boolean);
      while (top && top.parent && top.parent.isBone) top = top.parent;
      const armNode = top && top.parent && modelIds.has(top.parent) ? top.parent : root;
      const armW = armNode.matrixWorld.clone();
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      const per = mesh.skeleton.bones.map(() => ({ idx: [], w: [] }));
      for (let v = 0; v < si.count; v++) {
        for (let k = 0; k < si.itemSize; k++) {
          const wgt = sw.getComponent(v, k);
          if (wgt > 0) { const b = si.getComponent(v, k); if (per[b]) { per[b].idx.push(v); per[b].w.push(wgt); } }
        }
      }
      mesh.skeleton.bones.forEach((bone, bi) => {
        const boneId = modelIds.get(bone);
        if (!boneId) return;
        const link = meshW.clone().multiply(bindInv).multiply(mesh.skeleton.boneInverses[bi].clone().invert());
        const transform = link.clone().invert().multiply(meshW);
        const cid = newId();
        add('Deformer', node('Deformer', [L(cid), nc(bone.name || 'Bone', 'SubDeformer'), S('Cluster')], [
          node('Version', [I(100)]),
          node('UserData', [S(''), S('')]),
          per[bi].idx.length && node('Indexes', [ai(per[bi].idx)]),
          per[bi].idx.length && node('Weights', [ad(per[bi].w)]),
          node('Transform', [ad(transform.elements)]),
          node('TransformLink', [ad(link.elements)]),
          node('TransformAssociateModel', [ad(armW.elements)]),
        ]));
        conns.push(['OO', cid, skinId]);
        conns.push(['OO', boneId, cid]);
        if (!bindPose.has(bone)) bindPose.set(bone, link);
      });
      bindPose.set(mesh, meshW);
    }
  }
  if (bindPose.size) {
    const pid = newId();
    add('Pose', node('Pose', [L(pid), nc(root.name || 'Scene', 'Pose'), S('BindPose')], [
      node('Type', [S('BindPose')]),
      node('Version', [I(100)]),
      node('NbPoseNodes', [I(bindPose.size)]),
      ...[...bindPose].map(([o, m]) => node('PoseNode', [], [node('Node', [L(modelIds.get(o))]), node('Matrix', [ad(m.elements)])])),
    ]));
  }

  let maxStop = 0n;
  for (const clip of clips) {
    const frames = Math.max(1, Math.round(clip.duration * fps));
    const times = [];
    for (let f = 0; f <= frames; f++) times.push(Math.min(clip.duration, f / fps));
    const keyTimes = times.map(t => ktime(t));
    const stop = ktime(clip.duration);
    if (stop > maxStop) maxStop = stop;
    const stackId = newId(), layerId = newId();
    add('AnimationStack', node('AnimationStack', [L(stackId), nc(clip.name || 'Take', 'AnimStack'), S('')], [
      node('Properties70', [], [
        P('LocalStart', 'KTime', 'Time', '', L(0)),
        P('LocalStop', 'KTime', 'Time', '', L(stop)),
        P('ReferenceStart', 'KTime', 'Time', '', L(0)),
        P('ReferenceStop', 'KTime', 'Time', '', L(stop)),
      ]),
    ]));
    add('AnimationLayer', node('AnimationLayer', [L(layerId), nc('BaseLayer', 'AnimLayer'), S('')], []));
    conns.push(['OO', layerId, stackId]);

    const byNode = new Map();
    for (const track of clip.tracks) {
      const pb = THREE.PropertyBinding.parseTrackName(track.name);
      const target = THREE.PropertyBinding.findNode(root, pb.nodeName);
      if (!target || !modelIds.has(target)) continue;
      const entry = byNode.get(target) || {};
      entry[pb.propertyName] = track;
      byNode.set(target, entry);
    }
    for (const [target, tr] of byNode) {
      const channels = [];
      const sampleVec = track => {
        const it = track.createInterpolant(), out = [[], [], []];
        for (const t of times) { const v = it.evaluate(t); out[0].push(v[0]); out[1].push(v[1]); out[2].push(v[2]); }
        return out;
      };
      if (tr.position) channels.push(['T', 'Lcl Translation', sampleVec(tr.position)]);
      if (tr.quaternion) {
        const it = tr.quaternion.createInterpolant();
        const qs = times.map(t => { const v = it.evaluate(t); return new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize(); });
        channels.push(['R', 'Lcl Rotation', eulerSequence(qs)]);
      }
      if (tr.scale) channels.push(['S', 'Lcl Scaling', sampleVec(tr.scale)]);
      for (const [short, prop, vals] of channels) {
        const cnId = newId();
        add('AnimationCurveNode', node('AnimationCurveNode', [L(cnId), nc(short, 'AnimCurveNode'), S('')], [
          node('Properties70', [], [
            P('d|X', 'Number', '', 'A', D(vals[0][0])),
            P('d|Y', 'Number', '', 'A', D(vals[1][0])),
            P('d|Z', 'Number', '', 'A', D(vals[2][0])),
          ]),
        ]));
        conns.push(['OO', cnId, layerId]);
        conns.push(['OP', cnId, modelIds.get(target), prop]);
        ['X', 'Y', 'Z'].forEach((ax, k) => {
          const cid = newId();
          add('AnimationCurve', node('AnimationCurve', [L(cid), S('\x00\x01AnimCurve'), S('')], [
            node('Default', [D(vals[k][0])]),
            node('KeyVer', [I(4008)]),
            node('KeyTime', [al(keyTimes)]),
            node('KeyValueFloat', [af(vals[k])]),
            node('KeyAttrFlags', [ai([24836])]),
            node('KeyAttrDataFloat', [af([0, 0, 9.419963346924634e-30, 0])]),
            node('KeyAttrRefCount', [ai([keyTimes.length])]),
          ]));
          conns.push(['OP', cid, cnId, 'd|' + ax]);
        });
      }
    }
  }

  const now = new Date();
  const total = Object.values(counts).reduce((a, b) => a + b, 0) + 1;
  const top = [
    node('FBXHeaderExtension', [], [
      node('FBXHeaderVersion', [I(1003)]),
      node('FBXVersion', [I(VERSION)]),
      node('EncryptionType', [I(0)]),
      node('CreationTimeStamp', [], [
        node('Version', [I(1000)]), node('Year', [I(now.getFullYear())]), node('Month', [I(now.getMonth() + 1)]),
        node('Day', [I(now.getDate())]), node('Hour', [I(now.getHours())]), node('Minute', [I(now.getMinutes())]),
        node('Second', [I(now.getSeconds())]), node('Millisecond', [I(now.getMilliseconds())]),
      ]),
      node('Creator', [S(creator)]),
    ]),
    node('FileId', [R(FILE_ID)]),
    node('CreationTime', [S('1970-01-01 10:00:00:000')]),
    node('Creator', [S(creator)]),
    node('GlobalSettings', [], [
      node('Version', [I(1000)]),
      node('Properties70', [], [
        P('UpAxis', 'int', 'Integer', '', I(1)), P('UpAxisSign', 'int', 'Integer', '', I(1)),
        P('FrontAxis', 'int', 'Integer', '', I(2)), P('FrontAxisSign', 'int', 'Integer', '', I(1)),
        P('CoordAxis', 'int', 'Integer', '', I(0)), P('CoordAxisSign', 'int', 'Integer', '', I(1)),
        P('OriginalUpAxis', 'int', 'Integer', '', I(1)), P('OriginalUpAxisSign', 'int', 'Integer', '', I(1)),
        P('UnitScaleFactor', 'double', 'Number', '', D(100)), P('OriginalUnitScaleFactor', 'double', 'Number', '', D(100)),
        P('AmbientColor', 'ColorRGB', 'Color', '', D(0), D(0), D(0)),
        P('DefaultCamera', 'KString', '', '', S('Producer Perspective')),
        P('TimeMode', 'enum', '', '', I(6)), P('TimeProtocol', 'enum', '', '', I(2)), P('SnapOnFrameMode', 'enum', '', '', I(0)),
        P('TimeSpanStart', 'KTime', 'Time', '', L(0)), P('TimeSpanStop', 'KTime', 'Time', '', L(maxStop || ktime(1))),
        P('CustomFrameRate', 'double', 'Number', '', D(-1)), P('CurrentTimeMarker', 'int', 'Integer', '', I(-1)),
      ]),
    ]),
    node('Documents', [], [
      node('Count', [I(1)]),
      node('Document', [L(newId()), S('Scene'), S('Scene')], [
        node('Properties70', [], [P('SourceObject', 'object', '', ''), P('ActiveAnimStackName', 'KString', '', '', S(clips[0] ? clean(clips[0].name) : ''))]),
        node('RootNode', [L(0)]),
      ]),
    ]),
    node('References', [], []),
    node('Definitions', [], [
      node('Version', [I(100)]),
      node('Count', [I(total)]),
      node('ObjectType', [S('GlobalSettings')], [node('Count', [I(1)])]),
      ...Object.entries(counts).map(([t, c]) => node('ObjectType', [S(t)], [node('Count', [I(c)])])),
    ]),
    node('Objects', [], objects),
    node('Connections', [], conns.map(([k, a, b, p]) => node('C', p ? [S(k), L(a), L(b), S(p)] : [S(k), L(a), L(b)]))),
    node('Takes', [], [
      node('Current', [S('')]),
      ...clips.map(c => node('Take', [S(clean(c.name))], [
        node('FileName', [S(clean(c.name).replace(/[^\w-]+/g, '_') + '.tak')]),
        node('LocalTime', [L(0), L(ktime(c.duration))]),
        node('ReferenceTime', [L(0), L(ktime(c.duration))]),
      ])),
    ]),
  ];
  return serialize(top);
}
