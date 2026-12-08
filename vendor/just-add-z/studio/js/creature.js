// Creature motions: walk, idle and attacks for bodies that are not human (spiders,
// insects, four-legged animals), made in code from the bones the model already has.
// Legs are found by shape, not by name: chains of bones whose skin reaches the ground,
// left or right of the body. Each motion is a few body poses over time; a small leg
// solver puts every foot where the motion wants it, so standing feet stay planted.
// Auto-rigs sometimes tie a leg's skin to a bone somewhere else; fixLegs gives such a
// leg new bones mirrored from its twin on the other side.
import * as THREE from 'three';
import { bonesOf, bindName, applyRest } from './retarget.js';

const FPS = 30;
const UP = new THREE.Vector3(0, 1, 0);
const V = () => new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _a = V(), _b = V(), _c = V(), _d = V();

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const frac = x => x - Math.floor(x);
const smoother = x => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };

// The motions the studio can make, with their clip names, lengths and hit times
// (when an attack lands, for the game's damage).
export const CREATURE_MOTIONS = {
  walk: { label: 'walk', duration: 0.9, loop: true, note: 'Loops, walking in place: the game moves the creature.' },
  idle: { label: 'idle', duration: 3.0, loop: true, note: 'Loops.' },
  bite: { label: 'bite', duration: 1.0, loop: false, hit: 0.44, note: "The bite lands 0.44 s in: start the game's damage there." },
  spit: { label: 'spit', duration: 1.6, loop: false, hit: 0.72, note: 'The shot (web, acid, fire…) leaves the mouth 0.72 s in: launch it there (an Effects skill timed to the animation can show it).' },
};

// Older names that still work: "web" was the spider's web shot before it became the general spit.
const MOTION_ALIASES = { web: 'spit' };
export const creatureMotion = kind => MOTION_ALIASES[kind] || kind;

const saveLocal = bones => bones.map(b => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
const restoreLocal = saved => { for (const [b, p, q, s] of saved) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); } };
const isAbove = (a, b) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };
const skinnedMeshes = model => { const out = []; model.traverse(o => { if (o.isSkinnedMesh) out.push(o); }); return out; };

// Each vertex's main bone (the one with the most weight, at least half).
function mainBone(si, sw, i) {
  let best = -1, bw = 0;
  for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
  return bw >= 0.5 ? best : -1;
}

// Turn a bone about a world axis through its own head.
function rotateWorld(bone, axis, angle) {
  if (!angle || !isFinite(angle)) return;
  const q = _q1.setFromAxisAngle(axis, angle);
  const parent = bone.parent.getWorldQuaternion(_q2);
  const world = bone.getWorldQuaternion(_q3);
  bone.quaternion.copy(parent.invert().multiply(q).multiply(world));
  bone.updateMatrixWorld(true);
}

// Signed angle from a to b about axis, both first laid flat on the plane across the axis.
function angleAbout(a, b, axis) {
  const x = _c.copy(a).projectOnPlane(axis), y = _d.copy(b).projectOnPlane(axis);
  if (x.lengthSq() < 1e-12 || y.lengthSq() < 1e-12) return 0;
  const ang = x.angleTo(y);
  return x.cross(y).dot(axis) < 0 ? -ang : ang;
}

// Where things are when the model stands at rest: legs (side, front-to-back order, foot
// tip), legs whose bones are elsewhere (broken), other limbs (jaws, feelers, tails), the
// bone that carries the legs, and sizes.
export function findCreature(model) {
  if (!model) return null;
  const bones = bonesOf(model);
  if (bones.length < 4) return null;
  const saved = saveLocal(bones);
  applyRest(bones);
  model.updateMatrixWorld(true);
  try {
    const fwd = V().set(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new THREE.Quaternion())).setY(0);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    fwd.normalize();
    const left = V().crossVectors(UP, fwd).normalize();
    const box = new THREE.Box3().setFromObject(model, true);
    const size = box.getSize(V()), center = box.getCenter(V());
    const ground = box.min.y, height = Math.max(size.y, 1e-3);
    const span = Math.max(size.x, size.z, 1e-3);
    const length = Math.abs(fwd.x) * size.x + Math.abs(fwd.z) * size.z;

    // For every bone: how much skin it mainly moves, where that skin's middle is, and
    // (for end bones) the skin point farthest from the bone: a foot tip or a jaw tip.
    const head = new Map(bones.map(b => [b, b.getWorldPosition(V())]));
    const ends = new Set(bones.filter(b => !b.children.some(c => c.isBone)));
    const skin = new Map(bones.map(b => [b, { n: 0, sum: V(), far: null, farD: -1 }]));
    const samples = [];
    let total = 0;
    for (const m of skinnedMeshes(model)) {
      const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      if (!si || !sw) continue;
      const sk = m.skeleton.bones, p = V(), step = Math.max(1, Math.floor(g.attributes.position.count / 3000));
      for (let i = 0; i < g.attributes.position.count; i++) {
        const b = sk[mainBone(si, sw, i)], s = skin.get(b);
        if (!s) continue;
        m.getVertexPosition(i, p);
        m.localToWorld(p);
        s.n++; s.sum.add(p); total++;
        if (ends.has(b)) { const d = p.distanceToSquared(head.get(b)); if (d > s.farD) { s.farD = d; s.far = p.clone(); } }
        if (i % step === 0) samples.push([b, p.clone()]);
      }
    }
    const tipOf = b => {
      const s = skin.get(b);
      if (s.far) return s.far.clone();
      if (!b.parent || !b.parent.isBone) return null;
      return head.get(b).clone().add(head.get(b).clone().sub(head.get(b.parent)).multiplyScalar(0.5));
    };

    // Limbs: from a bone that branches, follow single children down to a free end.
    const kids = b => b.children.filter(c => c.isBone);
    const chains = [];
    for (const b of bones) {
      const k = kids(b);
      if (k.length < 2 && b.parent && b.parent.isBone) continue;
      for (const s of k) {
        const chain = [s];
        let c = s;
        while (kids(c).length === 1) { c = kids(c)[0]; chain.push(c); }
        if (kids(c).length === 0) chains.push(chain);
      }
    }

    const legs = [], broken = [], extras = [];
    for (const chain of chains) {
      const leaf = chain[chain.length - 1], tip = tipOf(leaf);
      if (!tip) continue;
      const start = head.get(chain[0]);
      const rel = tip.clone().sub(center);
      const side = rel.dot(left);
      const reach = tip.clone().sub(start).projectOnPlane(UP).length();
      const n = chain.reduce((s, b) => s + skin.get(b).n, 0);
      const limb = { bones: chain, tipLocal: leaf.worldToLocal(tip.clone()), restTip: tip, start: start.clone(), forward: rel.dot(fwd), reach, share: total ? n / total : 0 };
      const touches = chain.length >= 2 && tip.y - ground < 0.13 * height && Math.abs(side) > 0.12 * span && reach > 0.08 * span;
      if (touches) {
        // The end bone should sit inside the skin it moves; far from it, the rig is wrong.
        const s = skin.get(leaf), away = s.n >= 20 ? s.sum.clone().multiplyScalar(1 / s.n).distanceTo(head.get(leaf)) : 0;
        if (away > 0.25 * span) broken.push({ ...limb, side: side > 0 ? 'left' : 'right' });
        else legs.push({ ...limb, side: side > 0 ? 'left' : 'right' });
      } else extras.push({ ...limb, front: rel.dot(fwd) > 0.15 * length });
    }
    const leftLegs = legs.filter(l => l.side === 'left').sort((a, b) => b.forward - a.forward);
    const rightLegs = legs.filter(l => l.side === 'right').sort((a, b) => b.forward - a.forward);
    const summary = { legs: legs.length, left: leftLegs.length, right: rightLegs.length, broken: broken.length, other: extras.length };
    if (leftLegs.length < 2 || rightLegs.length < 2) return { ok: false, ...summary, summary, reason: 'Found fewer than two legs on each side.' };
    for (const list of [leftLegs, rightLegs]) list.forEach((l, i) => {
      l.order = i;
      // Legs take turns in two groups (left front with right second, and so on); within a
      // group the back legs step a little before the front ones, as in real spiders.
      l.phase = ((i + (l.side === 'left' ? 0 : 1)) % 2) * 0.5 + i * 0.035;
    });

    // The bone that carries every leg moves the body.
    let body = null;
    for (let p = legs[0].bones[0].parent; p && p.isBone; p = p.parent) if (legs.every(l => isAbove(p, l.bones[0]))) { body = p; break; }
    if (!body) return { ok: false, ...summary, summary, reason: 'The legs do not hang from one body bone.' };

    const pivot = legs.reduce((s, l) => s.add(l.start), V()).multiplyScalar(1 / legs.length);
    const reach = legs.reduce((s, l) => s + l.reach, 0) / legs.length;
    // Points on the body (not the legs), to keep it out of the ground when it tilts.
    const legBones = new Set([...legs, ...broken].flatMap(l => l.bones));
    const hull = samples.filter(([b]) => !legBones.has(b)).map(([, p]) => p);
    const clear = hull.length ? Math.min(hull.reduce((m, p) => Math.min(m, p.y), Infinity) - ground, 0.03 * height) : -Infinity;
    // The mouth: the body point furthest forward (fangs, a snout), kept on its bone so
    // effects can follow it while the creature moves.
    let front = null;
    for (const [b, p] of samples) if (!legBones.has(b) && (!front || p.dot(fwd) > front[1].dot(fwd))) front = [b, p];
    const mid = front && front[1].clone().addScaledVector(left, -front[1].clone().sub(center).dot(left)); // on the middle line
    const mouth = front ? { bone: front[0], local: front[0].worldToLocal(mid) } : null;
    return {
      ok: true, model, bones, body, legs: [...leftLegs, ...rightLegs], broken, extras, fwd, left, center, ground, height, length, span, pivot, reach, hull, clear, mouth,
      summary: { ...summary, body: body.name },
    };
  } finally {
    restoreLocal(saved);
    model.updateMatrixWorld(true);
  }
}

// Mirror across the creature's middle (the upright plane through its center, across left).
function mirrorMatrix(c, n) {
  const d = c.dot(n);
  return new THREE.Matrix4().set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 2 * d * n.x,
    -2 * n.x * n.y, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 2 * d * n.y,
    -2 * n.x * n.z, -2 * n.y * n.z, 1 - 2 * n.z * n.z, 2 * d * n.z,
    0, 0, 0, 1);
}

// Give each broken leg new bones, mirrored from the same leg on the other side, and move
// its skin onto them with weights copied from the twin. Returns { fixed, undo, redo } or null.
export function fixLegs(model) {
  const cr = findCreature(model);
  if (!cr || !cr.ok || !cr.broken.length) return null;
  const meshes = skinnedMeshes(model);
  if (meshes.length !== 1) return null;
  const mesh = meshes[0], g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const bones = bonesOf(model);
  const saved = saveLocal(bones);
  applyRest(bones);
  model.updateMatrixWorld(true);
  const before = { skeleton: mesh.skeleton, si: si.array.slice(), sw: sw.array.slice() };
  const added = [], fixed = [];
  try {
    const mir = mirrorMatrix(cr.center, cr.left), flip = new THREE.Matrix4().makeScale(-1, 1, 1);
    const toBind = new THREE.Matrix4().copy(mesh.matrixWorld).multiply(new THREE.Matrix4().copy(mesh.bindMatrix).invert());
    let skBones = [...mesh.skeleton.bones], skInv = [...mesh.skeleton.boneInverses];
    for (const bad of cr.broken) {
      const want = bad.restTip.clone().applyMatrix4(mir);
      const twin = cr.legs.filter(l => l.side !== bad.side).sort((a, b) => a.restTip.distanceTo(want) - b.restTip.distanceTo(want))[0];
      if (!twin || twin.restTip.distanceTo(want) > 0.15 * cr.span) continue;
      // New bones where the twin's bones would be, seen in a mirror.
      const worlds = twin.bones.map(b => new THREE.Matrix4().multiplyMatrices(mir, b.matrixWorld).multiply(flip));
      const made = twin.bones.map((b, j) => {
        const nb = new THREE.Bone();
        nb.name = `${b.name}_mirror`;
        const parentWorld = j ? worlds[j - 1] : twin.bones[0].parent.matrixWorld;
        new THREE.Matrix4().copy(parentWorld).invert().multiply(worlds[j]).decompose(nb.position, nb.quaternion, nb.scale);
        nb.userData.rest = { p: nb.position.clone(), q: nb.quaternion.clone(), s: nb.scale.clone() };
        return nb;
      });
      twin.bones[0].parent.add(made[0]);
      for (let j = 1; j < made.length; j++) made[j - 1].add(made[j]);
      model.updateMatrixWorld(true);
      added.push(made);
      skBones = [...skBones, ...made];
      skInv = [...skInv, ...made.map(b => new THREE.Matrix4().copy(b.matrixWorld).invert().multiply(toBind))];
      const index = new Map(skBones.map((b, i) => [b, i]));
      const twinIdx = new Map(twin.bones.map((b, j) => [index.get(b), index.get(made[j])]));
      const badIdx = new Set(bad.bones.map(b => index.get(b)));
      const sideLegs = new Set(cr.legs.filter(l => l.side === twin.side).flatMap(l => l.bones).map(b => index.get(b)));
      const bodyIdx = index.get(cr.body);
      // Skin to copy from: the twin's, seen in the mirror. Skin to fix: whatever the broken
      // bones move that lies where that mirrored leg is (not a jaw the same bones also move).
      const p = V(), src = [], cand = [];
      for (let i = 0; i < g.attributes.position.count; i++) {
        m4(mesh, i, p);
        if (twinIdx.has(mainBone(si, sw, i))) { src.push([i, p.clone().applyMatrix4(mir)]); continue; }
        if (Math.sign(p.clone().sub(cr.center).dot(cr.left)) !== (bad.side === 'left' ? 1 : -1)) continue;
        for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0 && badIdx.has(si.getComponent(i, k))) { cand.push([i, p.clone()]); break; }
      }
      const near = (0.06 * cr.span) ** 2, dst = [];
      for (const [i, q] of cand) {
        let best = -1, bd = Infinity;
        for (const [j, r] of src) { const d = q.distanceToSquared(r); if (d < bd) { bd = d; best = j; } }
        if (bd < near) dst.push([i, best]);
      }
      if (!dst.length) continue;
      for (const [i, best] of dst) {
        let sum = 0;
        const idx = [], wts = [];
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(best, k), b = si.getComponent(best, k);
          idx.push(twinIdx.has(b) ? twinIdx.get(b) : sideLegs.has(b) ? bodyIdx : b);
          wts.push(w); sum += w;
        }
        for (let k = 0; k < 4; k++) { si.setComponent(i, k, idx[k]); sw.setComponent(i, k, sum > 0 ? wts[k] / sum : (k ? 0 : 1)); }
      }
      fixed.push({ side: bad.side, from: twin.bones.map(b => b.name), vertices: dst.length });
    }
    if (!fixed.length) { for (const made of added) made[0].removeFromParent(); return null; }
    si.needsUpdate = true; sw.needsUpdate = true;
    mesh.bind(new THREE.Skeleton(skBones, skInv), mesh.bindMatrix);
  } finally {
    restoreLocal(saved);
    model.updateMatrixWorld(true);
  }
  const after = { skeleton: mesh.skeleton, si: si.array.slice(), sw: sw.array.slice() };
  const roots = added.map(made => [made[0], made[0].parent]);
  const swap = s => {
    si.array.set(s.si); sw.array.set(s.sw); si.needsUpdate = true; sw.needsUpdate = true;
    mesh.bind(s.skeleton, mesh.bindMatrix);
  };
  return {
    fixed,
    undo: () => { for (const [b] of roots) b.removeFromParent(); swap(before); model.updateMatrixWorld(true); },
    redo: () => { for (const [b, parent] of roots) parent.add(b); swap(after); model.updateMatrixWorld(true); },
  };
}

// A vertex's position in the world at rest.
function m4(mesh, i, out) { mesh.getVertexPosition(i, out); return mesh.localToWorld(out); }

// Body pitch (nose up is positive) and roll, about the creature's own axes.
function tilt(cr, pitch = 0, roll = 0) {
  const q = new THREE.Quaternion().setFromAxisAngle(cr.left, -pitch);
  if (roll) q.premultiply(_q1.setFromAxisAngle(cr.fwd, roll));
  return q;
}

// Put one leg's foot on a target: first swing it round at the hip (about the body's up),
// then bend the joints between hip and foot in the leg's own upright plane, like knees.
function solveLeg(cr, leg, target, up) {
  const b0 = leg.bones[0], leaf = leg.bones[leg.bones.length - 1];
  const tip = out => leaf.localToWorld(out.copy(leg.tipLocal));
  const hip = b0.getWorldPosition(V());
  rotateWorld(b0, up, angleAbout(tip(_a).sub(hip), _b.copy(target).sub(hip), up));
  const joints = leg.bones.length > 2 ? leg.bones.slice(1, -1) : [b0];
  const tol = 0.002 * cr.span;
  for (let it = 0; it < 24; it++) {
    for (let j = joints.length - 1; j >= 0; j--) {
      const b = joints[j], p = b.getWorldPosition(V());
      const flat = tip(V()).sub(hip).projectOnPlane(up);
      if (flat.lengthSq() < 1e-10) continue;
      const hinge = V().crossVectors(up, flat).normalize();
      const ang = clamp(angleAbout(tip(V()).sub(p), V().copy(target).sub(p), hinge), -0.3, 0.3);
      rotateWorld(b, hinge, ang);
    }
    if (tip(_a).distanceTo(target) < tol) break;
  }
}

// Lift a jaw or feeler: turn its first bone (and half as much the next) so the tip rises.
function raiseLimb(limb, angle, up) {
  if (!angle) return;
  const b0 = limb.bones[0], leaf = limb.bones[limb.bones.length - 1];
  const dir = leaf.localToWorld(V().copy(limb.tipLocal)).sub(b0.getWorldPosition(V()));
  const axis = V().crossVectors(dir, up);
  if (axis.lengthSq() < 1e-12) return;
  axis.normalize();
  rotateWorld(b0, axis, angle);
  if (limb.bones[1]) rotateWorld(limb.bones[1], axis, angle * 0.5);
}

// How much a head part may move: big pieces (a whole head) only a little.
const give = limb => (limb.front ? (limb.share > 0.08 ? 0.3 : 1) : 0);

// The lowest height of some points after a move.
function lowest(points, m) {
  const e = m.elements;
  let low = Infinity;
  for (const p of points) { const y = e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13]; if (y < low) low = y; }
  return low;
}

// Set the whole model to one pose: body moved and tilted about its middle, feet solved.
function applyPose(cr, pose) {
  applyRest(cr.bones);
  cr.model.updateMatrixWorld(true);
  const body = cr.body, p = cr.pivot, o = pose.off.clone();
  const turn = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(pose.rot))
    .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  // A tilt must not sink the belly into the ground: lift the body just enough.
  const sink = cr.ground + cr.clear - (lowest(cr.hull, turn) + o.y);
  if (sink > 0) o.y += sink;
  const m = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z).multiply(turn).multiply(body.matrixWorld);
  new THREE.Matrix4().copy(body.parent.matrixWorld).invert().multiply(m).decompose(body.position, body.quaternion, body.scale);
  body.updateMatrixWorld(true);
  const up = UP.clone().applyQuaternion(pose.rot);
  cr.legs.forEach((leg, i) => { if (pose.feet[i]) solveLeg(cr, leg, pose.feet[i], up); });
  cr.extras.forEach((limb, i) => raiseLimb(limb, (pose.extras[i] || 0) * give(limb), up));
}

// Values at time t from keys [time, {values}, ease]; ease is how a key is reached:
// 'in' speeds up into it (a strike), 'out' slows into it, otherwise smooth.
function keyed(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, b, ease] = keys[i], [t0, a] = keys[i - 1];
    if (t > t1) continue;
    let u = (t - t0) / (t1 - t0);
    u = ease === 'in' ? u * u * u : ease === 'out' ? 1 - Math.pow(1 - u, 3) : smoother(u);
    const out = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = lerp(a[k] || 0, b[k] || 0, u);
    return out;
  }
  return keys[keys.length - 1][1];
}

// An attack from keyed values: body forward F and up U (parts of its length and height),
// pitch P and roll R (radians), front legs lifted L0, reaching D0 and spread W0 (parts of a
// leg's reach), second legs L1/D1/W1, jaws and feelers E. Legs further back stay planted.
function attackPose(cr, k) {
  const off = cr.fwd.clone().multiplyScalar((k.F || 0) * cr.length).addScaledVector(UP, (k.U || 0) * cr.height);
  const rot = tilt(cr, k.P || 0, k.R || 0);
  const feet = cr.legs.map(leg => {
    if (leg.order > 1) return leg.restTip.clone();
    const first = leg.order === 0;
    const L = (first ? k.L0 : k.L1) || 0, D = (first ? k.D0 : k.D1) || 0, W = (first ? k.W0 : k.W1) || 0;
    return leg.restTip.clone()
      .addScaledVector(cr.fwd, (k.F || 0) * cr.length + D * cr.reach)
      .addScaledVector(UP, L * cr.reach)
      .addScaledVector(cr.left, (leg.side === 'left' ? 1 : -1) * W * cr.reach);
  });
  const extras = cr.extras.map(() => k.E || 0);
  return { off, rot, feet, extras };
}

const BITE = [
  [0.00, {}],
  [0.28, { F: -0.10, U: 0.07, P: 0.34, L0: 0.55, D0: 0.08, W0: 0.10, L1: 0.12, E: 0.6 }],
  [0.36, { F: -0.11, U: 0.075, P: 0.36, L0: 0.58, D0: 0.08, W0: 0.10, L1: 0.12, E: 0.65 }],
  [0.44, { F: 0.11, U: -0.045, P: -0.18, L0: 0.0, D0: 0.28, W0: 0.04, E: -0.35 }, 'in'],
  [0.58, { F: 0.095, U: -0.04, P: -0.15, L0: 0.0, D0: 0.26, W0: 0.04, E: -0.25 }],
  [0.78, { F: 0.04, U: 0.0, P: -0.04, L0: 0.14, D0: 0.08, E: 0.0 }],
  [1.00, {}],
];
const SPIT = [
  [0.00, {}],
  [0.40, { F: -0.07, U: 0.15, P: 0.62, L0: 0.85, D0: 0.12, W0: 0.18, L1: 0.45, D1: 0.04, W1: 0.08, E: 0.45 }],
  [0.62, { F: -0.08, U: 0.16, P: 0.66, L0: 0.90, D0: 0.12, W0: 0.20, L1: 0.48, D1: 0.04, W1: 0.08, E: 0.65 }],
  [0.72, { F: 0.07, U: 0.07, P: 0.08, L0: 0.50, D0: 0.25, W0: 0.12, L1: 0.30, D1: 0.06, E: -0.35 }, 'in'],
  [0.90, { F: 0.06, U: 0.06, P: 0.10, L0: 0.46, D0: 0.24, W0: 0.12, L1: 0.28, D1: 0.06, E: -0.15 }],
  [1.25, { F: 0.0, U: 0.01, P: -0.04, L0: 0.04, D0: 0.04, L1: 0.0, E: 0.0 }],
  [1.60, {}],
];

const POSES = {
  // Walking in place (the game moves the creature): each foot pushes back while it
  // stands, then lifts and swings forward; the body bobs and rolls a little.
  walk(cr, t) {
    const S = 0.5 * cr.reach, H = 0.28 * cr.reach, duty = 0.58;
    const feet = cr.legs.map(leg => {
      const ph = frac(t + leg.phase);
      let off, lift = 0;
      if (ph < duty) off = S * (0.5 - ph / duty);
      else { const u = (ph - duty) / (1 - duty); off = -S / 2 + S * smoother(u); lift = H * Math.sin(Math.PI * u); }
      return leg.restTip.clone().addScaledVector(cr.fwd, off).addScaledVector(UP, lift);
    });
    const off = V().set(0, -0.012 * cr.height * Math.cos(4 * Math.PI * t), 0);
    const rot = tilt(cr, 0.015 * Math.sin(4 * Math.PI * t + 1), 0.03 * Math.sin(2 * Math.PI * t));
    const extras = cr.extras.map((e, i) => 0.06 * Math.sin(4 * Math.PI * t + i * 1.3));
    return { off, rot, feet, extras };
  },
  // Standing: slow breathing, a leg shifting now and then, jaws and feelers twitching.
  idle(cr, t) {
    const off = V().set(0, 0.006 * cr.height * Math.sin(2 * Math.PI * t), 0);
    const rot = tilt(cr, 0.02 * Math.sin(2 * Math.PI * t + 0.6), 0.008 * Math.sin(2 * Math.PI * t + 2));
    const shifts = [['left', 1, 0.16, 0.16, 0.12], ['right', 2, 0.52, 0.16, 0.12], ['left', 0, 0.78, 0.12, 0.2], ['right', 0, 0.86, 0.1, 0.12]];
    const feet = cr.legs.map(leg => {
      const tgt = leg.restTip.clone();
      for (const [side, order, at, len, lift] of shifts) {
        const u = (t - at) / len;
        if (side === leg.side && order === leg.order && u > 0 && u < 1) tgt.addScaledVector(UP, lift * cr.reach * Math.sin(Math.PI * u));
      }
      return tgt;
    });
    const extras = cr.extras.map((e, i) => 0.08 * Math.sin(2 * Math.PI * (1 + (i % 3)) * t + i * 1.7));
    return { off, rot, feet, extras };
  },
  // Rears up with the front legs high and jaws open, then lunges and snaps.
  bite(cr, t, s) { return attackPose(cr, keyed(BITE, s)); },
  // Rears up high on the back legs, holds, then thrusts the head forward to spit (a web, acid, fire).
  spit(cr, t, s) { return attackPose(cr, keyed(SPIT, s)); },
};

// Make one motion as an animation clip for this model.
export function makeCreatureClip(model, kind, { name } = {}) {
  kind = creatureMotion(kind);
  const spec = CREATURE_MOTIONS[kind];
  if (!spec) throw new Error('Creature motions: ' + Object.keys(CREATURE_MOTIONS).join(', '));
  const cr = findCreature(model);
  if (!cr || !cr.ok) throw new Error((cr && cr.reason) || 'No legs found: this needs a model with bones and at least two legs on each side.');
  const frames = Math.round(spec.duration * FPS);
  const moved = [...new Set([cr.body, ...cr.legs.flatMap(l => l.bones), ...cr.extras.filter(e => give(e)).flatMap(e => e.bones.slice(0, 2))])];
  const saved = saveLocal(cr.bones);
  const times = [], quats = new Map(moved.map(b => [b, []])), pos = [];
  try {
    for (let f = 0; f <= frames; f++) {
      applyPose(cr, POSES[kind](cr, f / frames, f / FPS));
      times.push(f / FPS);
      for (const b of moved) {
        const arr = quats.get(b), q = b.quaternion, n = arr.length;
        // Keep each next rotation on the same side as the last, so nothing spins the long way round.
        const flip = n && arr[n - 4] * q.x + arr[n - 3] * q.y + arr[n - 2] * q.z + arr[n - 1] * q.w < 0 ? -1 : 1;
        arr.push(q.x * flip, q.y * flip, q.z * flip, q.w * flip);
      }
      pos.push(cr.body.position.x, cr.body.position.y, cr.body.position.z);
    }
  } finally {
    restoreLocal(saved);
    model.updateMatrixWorld(true);
  }
  const tracks = moved.map(b => new THREE.QuaternionKeyframeTrack(`${bindName(b, model)}.quaternion`, times, quats.get(b)));
  tracks.push(new THREE.VectorKeyframeTrack(`${bindName(cr.body, model)}.position`, times, pos));
  const clip = new THREE.AnimationClip(name || spec.label, frames / FPS, tracks);
  clip.userData = { creature: kind, loop: spec.loop, hit: spec.hit ?? null };
  return clip;
}
