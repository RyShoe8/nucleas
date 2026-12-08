// Animation retargeting: move a clip from one humanoid skeleton (for example a
// Mixamo download) onto another, matching bones by name and copying each
// bone's rotation relative to its rest pose. Works across naming styles
// (Mixamo, Unreal, Unity/VRM, Rigify) and across rigs facing different ways.
import * as THREE from 'three';

const ALIASES = {
  hips: ['hips', 'pelvis', 'hip', 'cog'],
  spine: ['spine', 'spine0', 'spine01', 'torso', 'abdomen'],
  spine1: ['spine1', 'spine02', 'chest'],
  spine2: ['spine2', 'spine03', 'upperchest', 'chest1'],
  neck: ['neck', 'neck1', 'neck01'],
  head: ['head'],
  shoulder: ['shoulder', 'clavicle', 'collar'],
  arm: ['arm', 'upperarm', 'uparm'],
  forearm: ['forearm', 'lowerarm', 'elbow'],
  hand: ['hand', 'wrist'],
  upleg: ['upleg', 'thigh', 'upperleg'],
  leg: ['leg', 'calf', 'lowerleg', 'shin', 'knee'],
  foot: ['foot', 'ankle'],
  toebase: ['toebase', 'toe', 'toes', 'ball'],
};
const CENTER = new Set(['hips', 'spine', 'spine1', 'spine2', 'neck', 'head']);

export function stripName(raw) {
  let n = String(raw || '');
  n = n.replace(/^.*[:|]/, '');
  n = n.replace(/^mixamorig\d*_?/i, '');
  n = n.replace(/^(bip0?\d*|def|drv|org|mch|rig|jbip|j_bip)[ _.\-]+/i, '');
  return n;
}

// Canonical humanoid name for a bone ("lefthand", "spine1", "righthandindex2"), or null.
export function canonicalName(raw) {
  let low = stripName(raw).toLowerCase();
  let side = '', m;
  if ((m = low.match(/^(left|right)[ _.\-]?(.+)$/))) { side = m[1]; low = m[2]; }
  else if ((m = low.match(/^(.+?)[ _.\-]?(left|right)$/))) { side = m[2]; low = m[1]; }
  else if ((m = low.match(/^([lr])[ _.\-](.+)$/))) { side = m[1] === 'l' ? 'left' : 'right'; low = m[2]; }
  else if ((m = low.match(/^(.+?)[ _.\-]([lr])$/))) { side = m[2] === 'l' ? 'left' : 'right'; low = m[1]; }
  low = low.replace(/[^a-z0-9]/g, '');
  const fm = low.match(/^(?:hand)?(thumb|index|middle|ring|pinky|little)(\d+|proximal|intermediate|distal|metacarpal)?$/);
  if (fm) {
    if (!side) return null;
    const finger = fm[1] === 'little' ? 'pinky' : fm[1];
    const seg = { proximal: '1', intermediate: '2', distal: '3', metacarpal: '0' }[fm[2]] || String(parseInt(fm[2] || '1', 10));
    return `${side}hand${finger}${seg}`;
  }
  for (const [canon, list] of Object.entries(ALIASES)) {
    if (!list.includes(low)) continue;
    if (CENTER.has(canon)) return side ? null : canon;
    return side ? side + canon : null;
  }
  return null;
}

export function bonesOf(root) {
  const out = [];
  root.traverse(o => { if (o.isBone) out.push(o); });
  return out;
}

// Remember each bone's transform as loaded, before any animation touches it.
export function captureRest(root) {
  root.traverse(o => {
    if (!o.isBone) return;
    // Files exported by older studio builds carry the rest pose as plain numbers: rebuild it.
    const r = o.userData.rest;
    if (r && !(r.q && r.q.isQuaternion)) {
      const vec = v => (v && isFinite(v.x) && isFinite(v.y) && isFinite(v.z) ? new THREE.Vector3(v.x, v.y, v.z) : null);
      const q = Array.isArray(r.q) && r.q.length === 4 && r.q.every(isFinite) ? new THREE.Quaternion().fromArray(r.q) : null;
      const p = vec(r.p), s = vec(r.s);
      o.userData.rest = p && q && s ? { p, q, s } : null;
    }
    if (!o.userData.rest) o.userData.rest = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() };
  });
}

export function applyRest(bones) {
  for (const b of bones) {
    const r = b.userData.rest;
    if (r) { b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); }
  }
}

export function findHips(root) {
  const bones = bonesOf(root);
  return bones.find(b => canonicalName(b.name) === 'hips') || bones.find(b => !b.parent || !b.parent.isBone) || null;
}

// Name a track can use to reach this node from the root: its name when unique.
export function bindName(node, root) {
  let count = 0;
  root.traverse(o => { if (o.name === node.name) count++; });
  return node.name && count === 1 ? node.name : node.uuid;
}

const isAbove = (a, b) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };

// Canonical names for a whole skeleton (bone -> name). Names decide first; the bone tree
// settles what names leave open: a thigh called "Leg" over a "Shin" (NVIDIA SOMA and Kimodo,
// Bones mocap), a thigh called "Hip" over a "Knee" (many .bvh files), and an upper arm
// called "Shoulder" under a "Collar".
export function canonicalBones(bones) {
  const names = new Map();
  for (const b of bones) { const c = canonicalName(b.name); if (c) names.set(b, c); }
  const all = c => bones.filter(b => names.get(b) === c);
  for (const side of ['left', 'right']) {
    if (!all(side + 'upleg').length) {
      const legs = all(side + 'leg');
      const top = legs.find(a => legs.some(b => isAbove(a, b)));
      const p = legs.length === 1 ? legs[0].parent : null;
      if (top) names.set(top, side + 'upleg');
      else if (p && p.isBone && !names.has(p) && p.parent && p.parent.isBone) names.set(p, side + 'upleg');
    }
    if (!all(side + 'arm').length) {
      const sh = all(side + 'shoulder');
      const low = sh.find(a => sh.some(b => isAbove(b, a)));
      if (low) names.set(low, side + 'arm');
    }
  }
  const seen = new Set(); // one bone per name: the first, which is the one nearest the root
  for (const b of bones) {
    const c = names.get(b);
    if (!c) continue;
    if (seen.has(c)) names.delete(b); else seen.add(c);
  }
  return names;
}

// The bones on the way from the hips up to the head: the spine, then the neck.
function backbone(bones, names) {
  const hips = bones.find(b => names.get(b) === 'hips'), head = bones.find(b => names.get(b) === 'head');
  if (!hips || !head || !isAbove(hips, head)) return null;
  const chain = [];
  for (let p = head.parent; p && p !== hips; p = p.parent) chain.unshift(p);
  const isNeck = b => /^neck/.test(stripName(b.name).toLowerCase());
  return { spine: chain.filter(b => !isNeck(b)), neck: chain.filter(isNeck) };
}

function buildMap(tBones, sBones, tNames, sNames) {
  const byCanon = new Map(), byStrip = new Map();
  for (const b of sBones) {
    const c = sNames.get(b);
    if (c && !byCanon.has(c)) byCanon.set(c, b);
    const s = stripName(b.name).toLowerCase();
    if (!byStrip.has(s)) byStrip.set(s, b);
  }
  const map = new Map(), used = new Set();
  for (const b of tBones) {
    const c = tNames.get(b);
    let src = c ? byCanon.get(c) : null;
    if (!src) src = byStrip.get(stripName(b.name).toLowerCase()) || null;
    if (src && !used.has(src)) { map.set(b, src); used.add(src); }
  }
  // Spine and neck go by their place, counted from the hips up, whatever the bones are called
  // ("Spine, Spine1, Spine2" here against "Spine1, Spine2, Chest" there). A shorter chain on
  // one side shares its bones out along the longer one.
  const tb = backbone(tBones, tNames), sb = backbone(sBones, sNames);
  if (tb && sb) {
    for (const part of ['spine', 'neck']) {
      const t = tb[part], s = sb[part];
      if (!t.length || !s.length) continue;
      t.forEach((b, i) => map.set(b, s[t.length === 1 ? s.length - 1 : Math.round(i * (s.length - 1) / (t.length - 1))]));
    }
  }
  return map;
}

// World transform of every bone at its bind (rest) pose. Uses the skin's bind
// data when the bones drive a mesh, since a file's stored pose can be frame 0.
function bindWorld(root) {
  const out = new Map();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isSkinnedMesh || !o.skeleton) return;
    const bindInv = o.bindMatrix.clone().invert();
    o.skeleton.bones.forEach((b, i) => {
      if (out.has(b)) return;
      const m = o.matrixWorld.clone().multiply(bindInv).multiply(o.skeleton.boneInverses[i].clone().invert());
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      m.decompose(p, q, s);
      out.set(b, { p, q });
    });
  });
  for (const b of bonesOf(root)) {
    if (out.has(b)) continue;
    out.set(b, { p: b.getWorldPosition(new THREE.Vector3()), q: b.getWorldQuaternion(new THREE.Quaternion()) });
  }
  return out;
}

// A figure's own left and up at rest, from where its joints are.
function axesOf(bones, rest, names) {
  const get = c => {
    const b = bones.find(x => names.get(x) === c);
    return b && rest.get(b) ? rest.get(b).p.clone() : null;
  };
  const L = get('leftupleg') || get('leftarm'), R = get('rightupleg') || get('rightarm');
  const H = get('hips') || get('spine'), T = get('head') || get('neck') || get('spine2') || get('spine1');
  if (!L || !R || !H || !T) return null;
  return { left: L.sub(R).normalize(), up: T.sub(H).normalize() };
}

// The frame that lines one figure up with another. Two figures that both stand upright share the
// world's up, so only their facing is matched: the floor stays level under a walk and a turn stays
// a turn, however far forward or back each rig happens to put its head joint. A figure lying down
// or tipped over keeps its own up.
function frameOf(axes, level) {
  const up = level ? new THREE.Vector3(0, 1, 0) : axes.up.clone();
  const left = axes.left.clone();
  if (level) left.addScaledVector(up, -left.dot(up)).normalize();
  const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  if (!level) up.crossVectors(fwd, left).normalize();
  return { m: new THREE.Matrix4().makeBasis(left, up, fwd), up };
}

// The hips, spine, neck and head, and any bone above the hips.
function trunkOf(bones, names) {
  const out = new Set(bones.filter(b => CENTER.has(names.get(b))));
  const bb = backbone(bones, names);
  if (bb) for (const b of [...bb.spine, ...bb.neck]) out.add(b);
  const hips = bones.find(b => names.get(b) === 'hips');
  if (hips) for (let p = hips.parent; p && p.isBone; p = p.parent) out.add(p);
  return out;
}

// A model standing in an A-pose (arms down) and a Mixamo clip made for a T-pose (arms out):
// turn each matched arm and leg bone so it points where its source bone points at rest, then
// apply the motion. A bone with no matched child (a hand) turns with its parent. The trunk is
// left as it rests: where a rig puts its spine joints says little about how the body stands.
// So are the collar bones, and the feet: both figures rest with their soles on the floor, and
// where a rig puts the toe joint inside a boot says nothing about how the foot stands. Turning
// a foot to match the other rig's ankle-to-toe line would tip the sole off the floor.
function restFix(map, tRest, sRest, qAlign, trunk, names, up) {
  const below = (a, b) => { for (let p = a.parent; p; p = p.parent) if (p === b) return true; return false; };
  const fix = new Map();
  for (const [tb, sb] of map) {
    const name = names.get(tb) || '';
    if (trunk.has(tb) || /^(left|right)shoulder$/.test(name)) { fix.set(tb, new THREE.Quaternion()); continue; }
    if (/^(left|right)toebase$/.test(name)) { fix.set(tb, null); continue; }
    const foot = /^(left|right)foot$/.test(name);
    const tc = tb.children.find(c => c.isBone && map.has(c) && below(map.get(c), sb));
    if (!tc) { fix.set(tb, foot ? new THREE.Quaternion() : null); continue; }
    const dt = tRest.get(tc).p.clone().sub(tRest.get(tb).p);
    const ds = sRest.get(map.get(tc)).p.clone().sub(sRest.get(sb).p).applyQuaternion(qAlign);
    // Only a motion file whose feet hang toes-down at rest (not standing) still needs the turn.
    if (foot && (ds.lengthSq() < 1e-12 || Math.abs(ds.clone().normalize().dot(up)) < 0.82)) { fix.set(tb, new THREE.Quaternion()); continue; }
    const q = new THREE.Quaternion();
    if (dt.lengthSq() > 1e-12 && ds.lengthSq() > 1e-12 && dt.angleTo(ds) > 0.05) q.setFromUnitVectors(dt.normalize(), ds.normalize());
    fix.set(tb, q);
  }
  for (const [tb] of map) {
    if (fix.get(tb)) continue;
    let p = tb.parent;
    while (p && p.isBone && !fix.get(p)) p = p.parent;
    fix.set(tb, p && p.isBone && fix.get(p) ? fix.get(p).clone() : new THREE.Quaternion());
  }
  return fix;
}

// ---------- the body's own shape ----------
// A motion made for one body puts another body's hands and feet where the first one's would
// be: hands end up inside wider hips, big boots inside each other, soles under the floor. So
// the fit reads the target's shape from its skin at rest: points on the hands, the wrist ends
// of the forearms and the feet, and the outline of every other part, slice by slice (in the
// body's own left, up and forward). retargetClip keeps the points out of those parts, the feet
// apart and on the floor.
const OBSTACLES = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'leftupleg', 'rightupleg', 'leftleg', 'rightleg'];

function bodyOf(root, bones, names, rest, frame) {
  const index = new Map(bones.map((b, i) => [b, i]));
  const named = new Map();
  for (const [b, c] of names) named.set(c, index.get(b));
  const partOf = b => { for (let p = b; p && p.isBone; p = p.parent) { const c = names.get(p); if (c) return c; } return null; };
  const toBody = new THREE.Quaternion().setFromRotationMatrix(frame.m).invert();
  const parts = new Map();
  let count = 0;
  root.updateMatrixWorld(true);
  root.traverse(o => { if (o.isSkinnedMesh && o.skeleton && o.geometry.attributes.skinWeight) count += o.geometry.attributes.position.count; });
  if (!count) return null;
  const step = Math.max(1, Math.floor(count / 16000));
  root.traverse(o => {
    if (!o.isSkinnedMesh || !o.skeleton) return;
    const pos = o.geometry.attributes.position, si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
    if (!pos || !si || !sw) return;
    for (let i = 0; i < pos.count; i += step) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      const bone = o.skeleton.bones[si.getComponent(i, k)], part = bone && index.has(bone) ? partOf(bone) : null;
      if (!part) continue;
      const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (!parts.has(part)) parts.set(part, []);
      parts.get(part).push({ bone: index.get(bone), p, b: p.clone().applyQuaternion(toBody) });
    }
  });
  const all = [...parts.values()].flat();
  if (all.length < 50) return null;
  const span = (list, axis, lo = 0, hi = 1) => {
    const v = list.map(s => s.b.getComponent(axis)).sort((a, b) => a - b);
    return [v[Math.floor(lo * (v.length - 1))], v[Math.ceil(hi * (v.length - 1))]];
  };
  const up = span(all, 1), height = up[1] - up[0];
  if (!(height > 1e-6)) return null;
  // The outline of a part: seen along each of the three axes, the nearest and the farthest
  // point in every cell of a grid. A few hundred points that still hold the lowest point of a
  // sole and the inner edge of a hand. Each as its bone carries it: the offset from the bone,
  // in the bone's own rest axes.
  const carried = (list, cells = 7) => {
    const keep = new Set(), lim = [0, 1, 2].map(a => span(list, a));
    const cell = (s, a) => Math.min(cells - 1, Math.floor((s.b.getComponent(a) - lim[a][0]) / Math.max(lim[a][1] - lim[a][0], 1e-9) * cells));
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3, w = (a + 2) % 3, lo = new Map(), hi = new Map();
      for (const s of list) {
        const key = cell(s, u) * cells + cell(s, w), d = s.b.getComponent(a);
        if (!lo.has(key) || d < lo.get(key).b.getComponent(a)) lo.set(key, s);
        if (!hi.has(key) || d > hi.get(key).b.getComponent(a)) hi.set(key, s);
      }
      for (const s of lo.values()) keep.add(s);
      for (const s of hi.values()) keep.add(s);
    }
    return [...keep].map(s => ({ bone: s.bone, o: s.p.clone().sub(rest.get(bones[s.bone]).p).applyQuaternion(rest.get(bones[s.bone]).q.clone().invert()) }));
  };
  const under = i => { const out = []; bones[i].traverse(o => { if (o.isBone && index.has(o)) out.push(index.get(o)); }); return out; };
  const boxes = [];
  for (const part of OBSTACLES) {
    const list = parts.get(part), bone = named.get(part);
    if (!list || list.length < 12 || bone === undefined) continue;
    const s = [0, 1, 2].map(a => span(list, a, 0.02, 0.98));
    boxes.push({ part, bone, min: s.map(x => x[0]), max: s.map(x => x[1]), rings: ringsOf(list, s), origin: rest.get(bones[bone]).p.clone().applyQuaternion(toBody) });
  }
  const arms = [], legs = [];
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const arm = named.get(side + 'arm'), fore = named.get(side + 'forearm'), hand = named.get(side + 'hand');
    if (arm !== undefined && hand !== undefined) {
      let list = parts.get(side + 'hand') || [];
      if (fore !== undefined) { // the wrist half of the forearm: the elbow half rests against the body anyway
        const a = rest.get(bones[fore]).p, d = rest.get(bones[hand]).p.clone().sub(a), len = d.lengthSq();
        if (len > 1e-12) list = list.concat((parts.get(side + 'forearm') || []).filter(s => s.p.clone().sub(a).dot(d) / len > 0.5));
      }
      let trunk = bones[arm].parent;
      while (trunk && trunk.isBone && !CENTER.has(names.get(trunk))) trunk = trunk.parent;
      if (list.length >= 6) arms.push({ side, sign, root: arm, trunk: trunk && index.has(trunk) ? index.get(trunk) : named.get('hips') ?? arm, chain: under(arm), pts: carried(list) });
    }
    const upleg = named.get(side + 'upleg'), foot = named.get(side + 'foot');
    if (upleg !== undefined && foot !== undefined) {
      const list = (parts.get(side + 'foot') || []).concat(parts.get(side + 'toebase') || []);
      const feet = new Set(under(foot));
      if (list.length >= 6) legs.push({ side, sign, root: upleg, foot, feet: [...feet], chain: under(upleg).filter(i => !feet.has(i)), pts: carried(list), across: span(list, 0), along: span(list, 2), low: span(list, 1)[0] });
    }
  }
  return { height, boxes, arms, legs, toBody, hips: named.get('hips') };
}

// The outline of a part, slice by slice up the body: in each slice, how far the skin reaches
// from the slice's middle in every direction around it. A box would also fill the air in front
// of a rounded chest, and a hand held there would be pushed away for nothing.
function ringsOf(list, s) {
  const layers = Math.max(1, Math.min(8, Math.round(list.length / 60)));
  const around = list.length / layers >= 48 ? 16 : 8;
  const y0 = s[1][0], dy = Math.max(s[1][1] - s[1][0], 1e-9) / layers;
  const groups = Array.from({ length: layers }, () => []);
  for (const pt of list) {
    if (pt.b.x < s[0][0] || pt.b.x > s[0][1] || pt.b.z < s[2][0] || pt.b.z > s[2][1]) continue;
    const k = Math.floor((pt.b.y - y0) / dy);
    if (k >= 0 && k < layers) groups[k].push(pt.b);
  }
  const rings = groups.map(g => {
    if (g.length < 6) return null;
    let cx = 0, cz = 0;
    for (const b of g) { cx += b.x; cz += b.z; }
    cx /= g.length; cz /= g.length;
    const r = new Float32Array(around).fill(-1);
    for (const b of g) {
      const k = Math.min(around - 1, Math.floor((Math.atan2(b.z - cz, b.x - cx) + Math.PI) / (2 * Math.PI) * around));
      r[k] = Math.max(r[k], Math.hypot(b.x - cx, b.z - cz));
    }
    const have = [];
    for (let k = 0; k < around; k++) if (r[k] >= 0) have.push(k);
    if (have.length < 3) return null;
    for (let k = 0; k < around; k++) { // a direction with no skin point takes its value from its neighbours
      if (r[k] >= 0) continue;
      let lo = 1, hi = 1;
      while (r[(k - lo + around) % around] < 0) lo++;
      while (r[(k + hi) % around] < 0) hi++;
      r[k] = -2 - (r[(k - lo + around) % around] * hi + r[(k + hi) % around] * lo) / (lo + hi);
    }
    for (let k = 0; k < around; k++) if (r[k] < 0) r[k] = -2 - r[k];
    return { cx, cz, r };
  });
  const round = { cx: (s[0][0] + s[0][1]) / 2, cz: (s[2][0] + s[2][1]) / 2, r: new Float32Array(around).fill(Math.max(s[0][1] - s[0][0], s[2][1] - s[2][0]) / 2) };
  for (let k = 0; k < layers; k++) {
    if (rings[k]) continue;
    for (let d = 1; d < layers && !rings[k]; d++) rings[k] = (groups[k - d] && rings[k - d]) || (groups[k + d] && rings[k + d]) || null;
    if (!rings[k]) rings[k] = round;
  }
  return { y0, dy, layers, around, list: rings };
}

// Evens a correction out over time, so it never jumps: at each frame the largest value near
// it, then an average of those. A looping clip is treated as a ring, so its two ends agree.
function soften(values, n, dim, grow, blur, ring) {
  const at = i => (ring ? ((i % (n - 1)) + (n - 1)) % (n - 1) : Math.max(0, Math.min(n - 1, i)));
  const size = i => { let s = 0; for (let d = 0; d < dim; d++) s += values[i * dim + d] ** 2; return s; };
  const big = new Float32Array(n * dim), out = new Float32Array(n * dim);
  for (let f = 0; f < n; f++) {
    let best = at(f);
    for (let k = -grow; k <= grow; k++) if (size(at(f + k)) > size(best)) best = at(f + k);
    for (let d = 0; d < dim; d++) big[f * dim + d] = values[best * dim + d];
  }
  for (let f = 0; f < n; f++) {
    let total = 0;
    for (let k = -blur; k <= blur; k++) {
      const w = blur + 1 - Math.abs(k), i = at(f + k);
      total += w;
      for (let d = 0; d < dim; d++) out[f * dim + d] += big[i * dim + d] * w;
    }
    for (let d = 0; d < dim; d++) out[f * dim + d] /= total;
  }
  return out;
}

const smooth01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function heightOf(bones, rest, hips, up) {
  let low = Infinity;
  for (const b of bones) { const r = rest.get(b); if (r) low = Math.min(low, r.p.dot(up)); }
  return rest.get(hips).p.dot(up) - low;
}

export function retargetClip(targetRoot, sourceRoot, sourceClip, opts = {}) {
  const fps = opts.fps || 30;
  const tBones = bonesOf(targetRoot), sBones = bonesOf(sourceRoot);
  if (!tBones.length) throw new Error('This model has no bones yet. Rig it first.');
  if (!sBones.length) throw new Error('That file has no skeleton to take the animation from.');
  const tNames = canonicalBones(tBones), sNames = canonicalBones(sBones);
  const map = buildMap(tBones, sBones, tNames, sNames);
  if (map.size < 4) throw new Error(`Only ${map.size} bones match between the two skeletons, so the animation can't be moved over.`);

  const saved = tBones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  applyRest(tBones);
  applyRest(sBones);
  targetRoot.updateMatrixWorld(true);
  sourceRoot.updateMatrixWorld(true);
  const tRest = bindWorld(targetRoot), sRest = bindWorld(sourceRoot);

  const ta = axesOf(tBones, tRest, tNames), sa = axesOf(sBones, sRest, sNames);
  const worldUp = new THREE.Vector3(0, 1, 0);
  const level = !!ta && !!sa && ta.up.angleTo(worldUp) < 0.5 && sa.up.angleTo(worldUp) < 0.5;
  const tf = ta && sa ? frameOf(ta, level) : null, sf = ta && sa ? frameOf(sa, level) : null;
  const qAlign = new THREE.Quaternion();
  if (tf && sf) qAlign.setFromRotationMatrix(tf.m.clone().multiply(sf.m.clone().transpose()));
  const qAlignInv = qAlign.clone().invert();
  const fix = opts.restFix === false ? null : restFix(map, tRest, sRest, qAlign, trunkOf(tBones, tNames), tNames, tf ? tf.up : worldUp);

  const tHips = tBones.find(b => tNames.get(b) === 'hips' && map.has(b)) || tBones.find(b => map.has(b));
  const sHips = map.get(tHips);
  const upT = tf ? tf.up : new THREE.Vector3(0, 1, 0), upS = sf ? sf.up : new THREE.Vector3(0, 1, 0);
  const hT = heightOf(tBones, tRest, tHips, upT), hS = heightOf(sBones, sRest, sHips, upS);
  const scale = hS > 1e-6 && hT > 1e-6 ? hT / hS : 1;
  const tHipsRest = tRest.get(tHips).p.clone(), sHipsRest = sRest.get(sHips).p.clone();
  // Many motion files rest with the hips at the origin and the legs under the floor, while the
  // motion itself stands on the floor: measure it from a rest that stands there too.
  if (hS > 1e-6 && Math.abs(sHipsRest.dot(upS)) < hS * 0.25) sHipsRest.addScaledVector(upS, hS - sHipsRest.dot(upS));
  const hipsParentInv = tHips.parent.matrixWorld.clone().invert();

  // Rest local rotation of each target bone, from its bind pose.
  const restLocal = new Map(), staticParent = new Map();
  for (const b of tBones) {
    const parentQ = b.parent && b.parent.isBone ? tRest.get(b.parent).q : b.parent.getWorldQuaternion(new THREE.Quaternion());
    if (!(b.parent && b.parent.isBone)) staticParent.set(b, parentQ.clone());
    restLocal.set(b, parentQ.clone().invert().multiply(tRest.get(b).q));
  }

  const mixer = new THREE.AnimationMixer(sourceRoot);
  mixer.clipAction(sourceClip).play();
  const n = Math.max(2, Math.round(sourceClip.duration * fps) + 1);
  const nb = tBones.length;
  const index = new Map(tBones.map((b, i) => [b, i]));
  const parentOf = tBones.map(b => (b.parent && b.parent.isBone && index.has(b.parent) ? index.get(b.parent) : -1));
  const times = new Float32Array(n);
  // Every bone's rotation in the world, frame by frame, and where the hips are.
  const W = new Float32Array(n * nb * 4), hipsW = new Float32Array(n * 3);
  const Q = tBones.map(() => new THREE.Quaternion()), P = tBones.map(() => new THREE.Vector3());
  const sq = new THREE.Quaternion(), delta = new THREE.Quaternion(), local = new THREE.Quaternion();
  const sp = new THREE.Vector3(), tp = new THREE.Vector3();

  for (let f = 0; f < n; f++) {
    const t = Math.min(sourceClip.duration, f / fps);
    times[f] = t;
    // Just short of the end: at the end itself a looping clip is back on its first frame,
    // and the last key would hold the first pose.
    mixer.setTime(Math.min(t, sourceClip.duration - 1e-5));
    sourceRoot.updateMatrixWorld(true);
    tBones.forEach((b, i) => {
      const src = map.get(b), w = Q[i];
      if (src) {
        src.getWorldQuaternion(sq);
        delta.copy(sq).multiply(sRest.get(src).q.clone().invert());
        delta.premultiply(qAlign).multiply(qAlignInv);
        w.copy(delta);
        if (fix) w.multiply(fix.get(b));
        w.multiply(tRest.get(b).q);
      } else {
        w.copy(parentOf[i] >= 0 ? Q[parentOf[i]] : staticParent.get(b) || new THREE.Quaternion()).multiply(restLocal.get(b));
      }
      w.toArray(W, (f * nb + i) * 4);
    });
    sHips.getWorldPosition(sp).sub(sHipsRest).applyQuaternion(qAlign).multiplyScalar(scale);
    if (opts.inPlace) { const v = sp.dot(upT); sp.copy(upT).multiplyScalar(v); }
    tp.copy(tHipsRest).add(sp).toArray(hipsW, f * 3);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(sourceRoot);
  applyRest(sBones);

  // ---------- fit the motion to this body's shape ----------
  const body = opts.bodyFit === false || !tf ? null : bodyOf(targetRoot, tBones, tNames, tRest, tf);
  let fitted = null;
  if (body) {
    const restP = tBones.map(b => tRest.get(b).p), restQInv = tBones.map(b => tRest.get(b).q.clone().invert());
    const offset = tBones.map((b, i) => (parentOf[i] < 0 ? null : restP[i].clone().sub(restP[parentOf[i]]).applyQuaternion(restQInv[parentOf[i]])));
    const hipsI = index.get(tHips);
    // The pose of frame f: each bone's rotation (Q) and place (P) in the world.
    const pose = f => {
      for (let i = 0; i < nb; i++) {
        Q[i].fromArray(W, (f * nb + i) * 4);
        if (i === hipsI) P[i].fromArray(hipsW, f * 3);
        else if (parentOf[i] < 0) P[i].copy(restP[i]);
        else P[i].copy(offset[i]).applyQuaternion(Q[parentOf[i]]).add(P[parentOf[i]]);
      }
    };
    const turn = (f, chain, q) => { for (const i of chain) { Q[i].premultiply(q); Q[i].toArray(W, (f * nb + i) * 4); } };
    const a0 = new THREE.Quaternion().fromArray(W, 0), a1 = new THREE.Quaternion();
    let ring = Math.hypot(hipsW[0] - hipsW[(n - 1) * 3], hipsW[1] - hipsW[(n - 1) * 3 + 1], hipsW[2] - hipsW[(n - 1) * 3 + 2]) < 0.01 * body.height;
    for (let i = 0; i < nb && ring; i++) ring = a0.fromArray(W, i * 4).angleTo(a1.fromArray(W, ((n - 1) * nb + i) * 4)) < 0.05;
    const h = body.height, v = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), q = new THREE.Quaternion();
    const lat = new THREE.Vector3(), fwd = new THREE.Vector3();
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(body.toBody.clone().invert());
    // Left and forward of the hips as they stand in the pose, level with the floor.
    const facing = () => {
      const hi = body.hips ?? hipsI;
      lat.copy(left).applyQuaternion(q.copy(Q[hi]).multiply(restQInv[hi]));
      lat.addScaledVector(upT, -lat.dot(upT));
      if (lat.lengthSq() < 1e-6) lat.copy(left); else lat.normalize();
      fwd.crossVectors(lat, upT).normalize();
    };
    const reach = (leg, axis) => { // how far the foot's points go along an axis: [low, high]
      let lo = Infinity, hi = -Infinity;
      for (const pt of leg.pts) { const d = v.copy(pt.o).applyQuaternion(Q[pt.bone]).add(P[pt.bone]).dot(axis); if (d < lo) lo = d; if (d > hi) hi = d; }
      return [lo, hi];
    };
    fitted = { feetApart: 0, levelled: 0, lift: 0, arms: 0 };

    // 1. Feet apart. Legs that follow a slimmer body's stance bring wide feet into each other:
    // open both legs from the hip until the feet have room, the soles staying level.
    const L = body.legs.find(l => l.side === 'left'), R = body.legs.find(l => l.side === 'right');
    if (L && R) {
      const width = Math.max(L.across[1] - L.across[0], R.across[1] - R.across[0]), length = Math.max(L.along[1] - L.along[0], 1e-6);
      const room = Math.min(Math.max((L.across[0] - R.across[1]) * 0.5, 0.005 * h), 0.04 * h);
      const apart = new Float32Array(n);
      for (let f = 0; f < n; f++) {
        pose(f); facing();
        const la = reach(L, lat), ra = reach(R, lat);
        const over = ra[1] + room - la[0];
        if (over <= 0 || la[0] + la[1] < ra[0] + ra[1]) continue; // room enough, or legs crossed on purpose
        const lf = reach(L, fwd), rf = reach(R, fwd), lu = reach(L, upT), ru = reach(R, upT);
        const beside = smooth01(-0.1 * length, 0.15 * length, Math.min(lf[1], rf[1]) - Math.max(lf[0], rf[0]));
        const level = smooth01(-0.02 * h, 0.02 * h, Math.min(lu[1], ru[1]) - Math.max(lu[0], ru[0]));
        apart[f] = Math.min(over, width) * beside * level;
      }
      // Held steady for about a step, so a planted foot does not slide in and out.
      const even = soften(apart, n, 1, Math.round(0.6 * fps), Math.round(0.3 * fps), ring);
      for (let f = 0; f < n; f++) {
        if (even[f] < 1e-5) continue;
        fitted.feetApart = Math.max(fitted.feetApart, even[f]);
        pose(f); facing();
        for (const leg of [L, R]) {
          x.copy(P[leg.foot]).sub(P[leg.root]);
          y.copy(x).addScaledVector(lat, leg.sign * even[f] / 2);
          if (x.lengthSq() < 1e-12) continue;
          turn(f, leg.chain, q.setFromUnitVectors(x.normalize(), y.normalize()));
        }
      }
    }

    // 2. On the floor. A big boot cannot roll from heel to toe the way a bare foot does: where
    // its heel or toe would go under the floor, level the foot (keeping where it points) just
    // as far as it takes. Only what is left after that lifts the body.
    const feet = body.legs;
    if (feet.length) {
      const floor = Math.min(...feet.map(l => l.low));
      const tilt = new THREE.Quaternion(), twist = new THREE.Quaternion(), level = new THREE.Quaternion(), none = new THREE.Quaternion();
      // The foot's lean away from level (tilt), apart from where it points (twist, about up).
      const lean = i => {
        q.copy(Q[i]).multiply(restQInv[i]);
        const d = q.x * upT.x + q.y * upT.y + q.z * upT.z;
        twist.set(upT.x * d, upT.y * d, upT.z * d, q.w);
        if (twist.lengthSq() < 1e-12) twist.identity(); else twist.normalize();
        tilt.copy(q).multiply(twist.invert());
      };
      const levelled = k => level.copy(tilt).slerp(none, k).multiply(q.copy(tilt).invert()); // the turn that takes k of the lean away
      const lowest = (leg, turned) => {
        let lo = Infinity;
        for (const pt of leg.pts) { const d = v.copy(pt.o).applyQuaternion(Q[pt.bone]).add(P[pt.bone]).sub(P[leg.foot]).applyQuaternion(turned).add(P[leg.foot]).dot(upT); if (d < lo) lo = d; }
        return lo;
      };
      for (const leg of feet) {
        const flat = new Float32Array(n);
        let any = false;
        for (let f = 0; f < n; f++) {
          pose(f);
          if (floor - lowest(leg, none) < 0.001 * h) continue;
          lean(leg.foot);
          if (2 * Math.acos(Math.min(1, Math.abs(tilt.w))) < 0.01) continue;
          let a = 0, b = 1;
          if (lowest(leg, levelled(1)) >= floor - 0.0005 * h) for (let it = 0; it < 10; it++) { const m = (a + b) / 2; if (lowest(leg, levelled(m)) >= floor - 0.0005 * h) b = m; else a = m; }
          flat[f] = b; any = true;
        }
        if (!any) continue;
        const even = soften(flat, n, 1, 2, 3, ring);
        for (let f = 0; f < n; f++) {
          if (even[f] < 1e-4) continue;
          fitted.levelled = Math.max(fitted.levelled, even[f]);
          pose(f); lean(leg.foot);
          turn(f, leg.feet, levelled(Math.min(1, even[f])));
        }
      }
      const sink = new Float32Array(n);
      for (let f = 0; f < n; f++) {
        pose(f);
        const low = Math.min(...feet.map(l => reach(l, upT)[0]));
        if (floor - low > 0.002 * h) sink[f] = floor - low;
      }
      const lift = soften(sink, n, 1, 2, 3, ring);
      for (let f = 0; f < n; f++) {
        if (!lift[f]) continue;
        fitted.lift = Math.max(fitted.lift, lift[f]);
        hipsW[f * 3] += upT.x * lift[f]; hipsW[f * 3 + 1] += upT.y * lift[f]; hipsW[f * 3 + 2] += upT.z * lift[f];
      }
    }

    // 3. Hands out of the body. For each arm and frame: how far the arm must swing from the
    // shoulder to take the hand and wrist out of every part, tried four ways (out to its own
    // side, forward, back, and turned outward about the upright, which carries a hand held in
    // front of the chest round to the front of its own shoulder). Sideways is preferred (arms
    // hang beside wide hips, not in front of them) and back comes last. Which way wins is
    // decided over about half a second, so the arm does not flip between two ways, and the
    // swing fades in with how deep the hand is. Where no way takes the hand all the way out,
    // the arm goes only as far as helps, and never far: a hand a little in the chest looks
    // better than an elbow stuck out.
    const margin = 0.01 * h, maxSwing = Math.PI / 3, stepSwing = Math.PI / 60;
    const boxes = body.boxes.map(box => ({
      bone: box.bone, origin: box.origin, rings: box.rings, restQ: tRest.get(tBones[box.bone]).q,
      lo: box.min.map(m => m - margin), hi: box.max.map(m => m + margin),
      mid: new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2),
      reach: Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2 + margin,
      P: new THREE.Vector3(), R: new THREE.Quaternion(), centre: new THREE.Vector3(),
    }));
    const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(body.toBody.clone().invert());
    const WAYS = 4, BIAS = [0.6, 1, 1.6, 0.8];
    const C = new THREE.Quaternion(), axis = Array.from({ length: WAYS }, () => new THREE.Vector3());
    for (const arm of body.arms) {
      const rel = arm.pts.map(() => new THREE.Vector3());
      const angle = new Float32Array(n * WAYS), cost = new Float32Array(n * WAYS), axes = new Float32Array(n * WAYS * 3), deep = new Float32Array(n);
      let near = [], S = null, any = false;
      // How deep a point is in a box: 0 outside. A point that has only just come in through
      // the top or the bottom counts for as little as it is in, so nothing jumps.
      const inRing = (ring, around) => {
        const dx = y.x - ring.cx, dz = y.z - ring.cz;
        const t = (Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI) * around - 0.5, k = Math.floor(t), u = t - k;
        return ring.r[(k + around) % around] * (1 - u) + ring.r[(k + 1) % around] * u + margin - Math.hypot(dx, dz);
      };
      const inBox = (box, p) => {
        y.copy(p).sub(box.P).applyQuaternion(box.R).add(box.origin);
        let d = Math.min(y.x - box.lo[0], box.hi[0] - y.x, y.y - box.lo[1], box.hi[1] - y.y, y.z - box.lo[2], box.hi[2] - y.z);
        if (d <= 0) return 0;
        const g = box.rings, t = Math.max(0, Math.min(g.layers - 1, (y.y - g.y0) / g.dy - 0.5)), k = Math.floor(t), u = t - k;
        d = Math.min(d, inRing(g.list[k], g.around) * (1 - u) + inRing(g.list[Math.min(k + 1, g.layers - 1)], g.around) * u);
        return d > 0 ? d : 0;
      };
      const deepest = () => { let m = 0; for (const r of rel) { x.copy(r).applyQuaternion(C).add(S); for (const box of near) m = Math.max(m, inBox(box, x)); } return m; };
      const clear = () => { for (const r of rel) { x.copy(r).applyQuaternion(C).add(S); for (const box of near) if (inBox(box, x) > 0) return false; } return true; };
      for (let f = 0; f < n; f++) {
        pose(f);
        S = P[arm.root];
        let far = 0;
        arm.pts.forEach((pt, i) => { far = Math.max(far, rel[i].copy(pt.o).applyQuaternion(Q[pt.bone]).add(P[pt.bone]).sub(S).length()); });
        for (const box of boxes) {
          box.P.copy(P[box.bone]);
          box.R.copy(body.toBody).multiply(q.copy(Q[box.bone]).invert().premultiply(box.restQ));
          box.centre.copy(box.mid).sub(box.origin).applyQuaternion(q.copy(box.R).invert()).add(box.P);
        }
        near = boxes.filter(box => box.centre.distanceTo(S) < far + box.reach); // only the boxes the arm can reach at all
        C.identity();
        deep[f] = near.length ? deepest() : 0;
        if (!deep[f]) continue;
        any = true;
        // Left and forward as the chest has them now.
        q.copy(Q[arm.trunk]).multiply(restQInv[arm.trunk]);
        lat.copy(left).applyQuaternion(q); fwd.copy(ahead).applyQuaternion(q);
        axis[0].copy(fwd).multiplyScalar(arm.sign); axis[1].copy(lat).negate(); axis[2].copy(lat); axis[3].crossVectors(fwd, lat).multiplyScalar(arm.sign);
        for (let j = 0; j < WAYS; j++) {
          let lo = 0, hi = 0;
          for (let a = stepSwing; a <= maxSwing + 1e-6 && !hi; a += stepSwing) { C.setFromAxisAngle(axis[j], a); if (clear()) hi = a; else lo = a; }
          if (hi) {
            for (let it = 0; it < 5; it++) { const m = (lo + hi) / 2; C.setFromAxisAngle(axis[j], m); if (clear()) hi = m; else lo = m; }
            angle[f * WAYS + j] = hi;
            cost[f * WAYS + j] = hi * BIAS[j];
          } else {
            let best = 0, least = deep[f];
            for (let a = stepSwing * 2; a <= maxSwing / 2 + 1e-6; a += stepSwing * 2) { C.setFromAxisAngle(axis[j], a); const d = deepest(); if (d < least - 1e-9) { least = d; best = a; } }
            angle[f * WAYS + j] = best;
            cost[f * WAYS + j] = maxSwing * 2 * (1 + least / deep[f]);
          }
          axis[j].toArray(axes, (f * WAYS + j) * 3);
        }
      }
      if (!any) continue;
      const swing = new Float32Array(n * 3), span = Math.round(0.25 * fps);
      for (let f = 0; f < n; f++) {
        if (!deep[f]) continue;
        const c = new Array(WAYS).fill(0);
        let total = 0;
        for (let k = -span; k <= span; k++) {
          const g = ring ? ((f + k) % (n - 1) + (n - 1)) % (n - 1) : Math.max(0, Math.min(n - 1, f + k));
          if (!deep[g]) continue;
          const w = span + 1 - Math.abs(k);
          total += w;
          for (let j = 0; j < WAYS; j++) c[j] += cost[g * WAYS + j] * w;
        }
        const least = Math.max(Math.min(...c), 1e-9), w = c.map(v => Math.exp(-8 * (v / least - 1))), sum = w.reduce((a, b) => a + b, 0);
        const fade = smooth01(0, 0.03 * h, deep[f]);
        for (let j = 0; j < WAYS; j++) {
          const s = fade * (w[j] / sum) * angle[f * WAYS + j], o = (f * WAYS + j) * 3;
          swing[f * 3] += axes[o] * s; swing[f * 3 + 1] += axes[o + 1] * s; swing[f * 3 + 2] += axes[o + 2] * s;
        }
      }
      // Held for about a third of a second around where it is needed: the arm starts out early and
      // comes back late, and in a walk it swings past the hip at a steady distance.
      const even = soften(swing, n, 3, Math.round(0.3 * fps), Math.round(0.2 * fps), ring);
      for (let f = 0; f < n; f++) {
        v.fromArray(even, f * 3);
        const turned = v.length();
        if (turned < 1e-4) continue;
        fitted.arms = Math.max(fitted.arms, turned);
        pose(f);
        turn(f, arm.chain, q.setFromAxisAngle(v.divideScalar(turned), turned));
      }
    }
  }
  tBones.forEach((b, i) => { b.position.copy(saved[i][0]); b.quaternion.copy(saved[i][1]); b.scale.copy(saved[i][2]); });

  // Back to each bone's own rotation under its parent, for the tracks.
  const qVals = new Map();
  for (const b of map.keys()) qVals.set(b, new Float32Array(n * 4));
  const pVals = new Float32Array(n * 3);
  const prev = new Map();
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < nb; i++) Q[i].fromArray(W, (f * nb + i) * 4);
    tBones.forEach((b, i) => {
      if (!map.has(b)) return;
      local.copy(parentOf[i] >= 0 ? Q[parentOf[i]] : staticParent.get(b) || new THREE.Quaternion()).invert().multiply(Q[i]);
      const p = prev.get(b);
      if (p && p.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
      prev.set(b, local.clone());
      qVals.get(b).set([local.x, local.y, local.z, local.w], f * 4);
    });
    tp.fromArray(hipsW, f * 3).applyMatrix4(hipsParentInv);
    pVals.set([tp.x, tp.y, tp.z], f * 3);
  }

  const tracks = [];
  for (const [b, vals] of qVals) tracks.push(new THREE.QuaternionKeyframeTrack(bindName(b, targetRoot) + '.quaternion', times, vals));
  tracks.push(new THREE.VectorKeyframeTrack(bindName(tHips, targetRoot) + '.position', times, pVals));
  const clip = new THREE.AnimationClip(opts.name || sourceClip.name || 'Animation', sourceClip.duration, tracks);
  return { clip, matched: map.size, total: tBones.length, fitted };
}
