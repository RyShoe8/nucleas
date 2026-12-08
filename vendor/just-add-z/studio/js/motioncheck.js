// How clean is each animation on the two-legged character on screen, and what does it do?
// It reads the skin itself, frame by frame, and tests the hands against the body's real
// triangles, so it does not share the fitting code's own shortcuts. The answer is in three
// parts for each clip: problems (always faults), notes (faults unless the motion asks for
// them) and does (what the motion is, in plain words, to hold against what was asked for).
// With pictures it also draws a sheet of frames from the front and the side, with the floor
// as a line and every hand point that is inside the body as a red dot.
// Lengths are in units of the character's height (0.01 = 1% of its height).
import * as THREE from 'three';
import { bonesOf, canonicalBones, applyRest } from './retarget.js';

// The limits between clean and not. Set from measured clips: see tests/fit-check.js.
export const LIMITS = {
  contact: 0.02,    // a foot this near the floor is on it
  step: 0.08,       // a foot that travels further than this takes steps
  handFrames: 0.02, // hands inside the body for more than this share of the frames
  handShare: 0.04,  // ...with at least this share of the hand's points inside at the worst frame
  overlap: 0.01,    // feet through each other
  under: 0.015,     // a foot under the floor
  float: 0.015,     // the feet never come nearer the floor than this
  standTilt: 6,     // degrees a standing foot may be off level
  stepTilt: 12,     // degrees a stepping foot may still be off level at the flattest moment of its step
  lifted: 0.25,     // a standing foot off the floor for more than this share of the clip
  air: 0.03,        // both feet higher than this: in the air
  jerk: 0.08,       // a sudden change in a hand's movement between frames
  loop: 0.05,       // the last frame differs from the first by more than this
};

const SIDES = ['left', 'right'];
const SOLID = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'leftupleg', 'rightupleg', 'leftleg', 'rightleg'];
const PART = { hips: 'the hips', spine: 'the belly', spine1: 'the chest', spine2: 'the chest', neck: 'the neck', head: 'the head',
  leftupleg: 'the left thigh', rightupleg: 'the right thigh', leftleg: 'the left shin', rightleg: 'the right shin' };
const UP = new THREE.Vector3(0, 1, 0), DEG = 180 / Math.PI;
const pct = x => Math.round(x * 100);
const mean = a => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const cap = s => s[0].toUpperCase() + s.slice(1);
const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;
// [3, 4, 5, 9] -> "3-5, 9"
function ranges(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `${list[i]}-${list[j]}` : `${list[i]}`);
    i = j;
  }
  return out.length > 4 ? out.slice(0, 4).join(', ') + ' and more' : out.join(', ');
}

export async function motionCheck(v, only, { pictures = false } = {}) {
  if (!v.model) throw new Error('Load a character first.');
  if (!v.clips.length) throw new Error('This character has no animations yet.');
  const bones = bonesOf(v.model), names = canonicalBones(bones), by = {};
  for (const [b, c] of names) by[c] = b;
  for (const need of ['hips', 'lefthand', 'righthand', 'leftfoot', 'rightfoot']) {
    if (!by[need]) throw new Error(`This check is for two-legged, two-armed characters, and this one has no ${need} bone. For a creature, look at screenshots from the front and the side instead.`);
  }
  const partOf = b => { for (let p = b; p && p.isBone; p = p.parent) { const c = names.get(p); if (c) return c; } return null; };
  const parts = {};
  v.model.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry.attributes.skinWeight) return;
    const pos = o.geometry.attributes.position, si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
    const step = Math.max(1, Math.floor(pos.count / 8000));
    for (let i = 0; i < pos.count; i += step) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      const part = partOf(o.skeleton.bones[si.getComponent(i, k)]);
      if (part) (parts[part] ||= []).push([o, i]);
    }
  });
  const tmp = new THREE.Vector3();
  const at = ([mesh, i]) => mesh.getVertexPosition(i, tmp).applyMatrix4(mesh.matrixWorld).clone();
  const points = list => (list || []).map(at);
  const world = b => b.getWorldPosition(new THREE.Vector3());

  // The body at rest: its height and floor, the triangles of each part a hand can end up in,
  // the way it faces, and each foot as it stands.
  const was = { clip: v.current?.clip.name, playing: v.playing, pose: bones.map(b => [b.position.clone(), b.quaternion.clone()]) };
  v.setPlaying(false);
  if (v.mixer) v.mixer.stopAllAction();
  applyRest(bones);
  v.model.updateMatrixWorld(true);
  const everything = points(Object.values(parts).flat());
  const floor = Math.min(...everything.map(p => p.y)), height = Math.max(...everything.map(p => p.y)) - floor;
  // Every triangle of the body at rest, by the part it belongs to. For each part two grids, so a
  // point finds the triangles beside it (left and right) and the ones before and behind it.
  const tris = {};
  v.model.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry.attributes.skinWeight) return;
    const g = o.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, idx = g.index;
    const where = new Float32Array(pos.count * 3), part = new Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      o.getVertexPosition(i, tmp).applyMatrix4(o.matrixWorld).toArray(where, i * 3);
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      part[i] = partOf(o.skeleton.bones[si.getComponent(i, k)]);
    }
    const count = idx ? idx.count : pos.count;
    for (let t = 0; t < count; t += 3) {
      const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
      for (const name of new Set([part[a], part[b], part[c]])) {
        if (!SOLID.includes(name)) continue;
        const list = (tris[name] ||= []);
        for (const i of [a, b, c]) list.push(where[i * 3], where[i * 3 + 1], where[i * 3 + 2]);
      }
    }
  });
  const CELLS = 24;
  const boxes = [];
  for (const part of SOLID) {
    const t = tris[part];
    if (!t || t.length < 9 * 12 || !by[part]) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i++) { lo[i % 3] = Math.min(lo[i % 3], t[i]); hi[i % 3] = Math.max(hi[i % 3], t[i]); }
    const cell = (x, a) => Math.max(0, Math.min(CELLS - 1, Math.floor((x - lo[a]) / Math.max(hi[a] - lo[a], 1e-9) * CELLS)));
    // grid[0]: seen along x (left to right), cells over y and z. grid[1]: seen along z, cells over x and y.
    const grids = [[1, 2, 0], [0, 1, 2]].map(([u, w, along]) => {
      const cells = Array.from({ length: CELLS * CELLS }, () => []);
      for (let i = 0; i < t.length; i += 9) {
        const us = [t[i + u], t[i + 3 + u], t[i + 6 + u]], ws = [t[i + w], t[i + 3 + w], t[i + 6 + w]];
        for (let cu = cell(Math.min(...us), u); cu <= cell(Math.max(...us), u); cu++) for (let cw = cell(Math.min(...ws), w); cw <= cell(Math.max(...ws), w); cw++) cells[cu * CELLS + cw].push(i);
      }
      return { u, w, along, cells };
    });
    // Is skin of this part on both sides of p, along the grid's axis?
    const between = (grid, p) => {
      const { u, w, along } = grid, pu = p[u], pw = p[w];
      let before = false, after = false;
      for (const i of grid.cells[cell(pu, u) * CELLS + cell(pw, w)]) {
        const ax = t[i + u], ay = t[i + w], bx = t[i + 3 + u], by2 = t[i + 3 + w], cx = t[i + 6 + u], cy = t[i + 6 + w];
        const d = (by2 - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(d) < 1e-18) continue;
        const l1 = ((by2 - cy) * (pu - cx) + (cx - bx) * (pw - cy)) / d, l2 = ((cy - ay) * (pu - cx) + (ax - cx) * (pw - cy)) / d, l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        if (l1 * t[i + along] + l2 * t[i + 3 + along] + l3 * t[i + 6 + along] > p[along]) after = true; else before = true;
        if (before && after) return true;
      }
      return false;
    };
    const holds = p => { const q = [p.x, p.y, p.z]; for (let a = 0; a < 3; a++) if (q[a] <= lo[a] || q[a] >= hi[a]) return false; return between(grids[0], q) && between(grids[1], q); };
    boxes.push({ part, bone: by[part], holds, inv: by[part].matrixWorld.clone().invert() });
  }
  const left = by.leftupleg && by.rightupleg ? world(by.leftupleg).sub(world(by.rightupleg)).setY(0).normalize() : new THREE.Vector3(1, 0, 0);
  const front = new THREE.Vector3().crossVectors(left, UP);
  const hipsRest = by.hips.getWorldQuaternion(new THREE.Quaternion()).invert();
  const hands = { left: parts.lefthand || [], right: parts.righthand || [] };
  // The wrist: the half of the forearm's skin nearest the hand.
  const wrists = {};
  for (const side of SIDES) {
    const fore = by[side + 'forearm'], list = parts[side + 'forearm'] || [];
    if (!fore) { wrists[side] = []; continue; }
    const a = world(fore), ax = world(by[side + 'hand']).sub(a), len2 = ax.lengthSq() || 1;
    wrists[side] = list.filter(e => at(e).sub(a).dot(ax) / len2 > 0.5);
  }
  const feet = {};
  for (const side of SIDES) {
    const foot = by[side + 'foot'];
    feet[side] = { list: [...(parts[side + 'foot'] || []), ...(parts[side + 'toebase'] || [])], foot, rest: foot.getWorldQuaternion(new THREE.Quaternion()).invert() };
  }
  const mark = b => b ? +((world(b).y - floor) / height).toFixed(2) : null;
  const body = { head: mark(by.head), shoulders: by.leftarm && by.rightarm ? +((mark(by.leftarm) + mark(by.rightarm)) / 2).toFixed(2) : null, hips: mark(by.hips) };

  // One frame, measured. dots: also keep the hand and wrist points that are inside the body.
  const frame = dots => {
    v.model.updateMatrixWorld(true);
    const q = by.hips.getWorldQuaternion(new THREE.Quaternion()).multiply(hipsRest);
    const lat = left.clone().applyQuaternion(q).setY(0).normalize(), fwd = new THREE.Vector3().crossVectors(lat, UP);
    const hips = world(by.hips);
    const out = { inside: 0, wrist: 0, in: { left: 0, right: 0 }, part: null, lat, fwd, hips, face: Math.atan2(fwd.x, fwd.z) * DEG, pos: {}, dots: dots ? [] : null };
    const carried = boxes.map(b => b.bone.matrixWorld.clone().multiply(b.inv).invert());
    const hit = {};
    const inBody = p => { for (let k = 0; k < boxes.length; k++) if (boxes[k].holds(p.clone().applyMatrix4(carried[k]))) return boxes[k].part; return null; };
    for (const side of SIDES) {
      for (const p of points(hands[side])) {
        const part = inBody(p);
        if (!part) continue;
        out.inside++; out.in[side]++; hit[part] = (hit[part] || 0) + 1;
        if (dots) out.dots.push(p);
      }
      for (const p of points(wrists[side])) {
        if (!inBody(p)) continue;
        out.wrist++;
        if (dots) out.dots.push(p);
      }
      const F = feet[side];
      const p = points(F.list), across = p.map(x => x.dot(lat)), along = p.map(x => x.dot(fwd));
      const low = Math.min(...p.map(x => x.y));
      // How far the foot is turned off the way it stands at rest: the angle of its sole from level.
      const turn = F.foot.getWorldQuaternion(new THREE.Quaternion()).multiply(F.rest);
      const tilt = Math.acos(Math.min(1, Math.max(-1, UP.clone().applyQuaternion(turn).y))) * DEG;
      const toe = front.clone().applyQuaternion(turn).y, edge = left.clone().applyQuaternion(turn).y;
      const on = low < floor + LIMITS.contact * height;
      out[side] = { low, on, across: [Math.min(...across), Math.max(...across)], along: [Math.min(...along), Math.max(...along)],
        tilt: on ? tilt : 0, lean: Math.abs(edge) > Math.abs(toe) ? 'on its edge' : toe > 0 ? 'toes up' : 'heel up' };
      out.pos[side + 'hand'] = world(by[side + 'hand']);
      out.pos[side + 'foot'] = world(F.foot);
    }
    // The parts the hands are in, the fullest first; a part with only a few of the points is left out.
    out.part = Object.keys(hit).sort((a, b) => hit[b] - hit[a]).filter(k => hit[k] >= 0.15 * out.inside).slice(0, 2);
    if (by.head) out.pos.head = world(by.head);
    return out;
  };

  // Put a clip on screen, paused. The viewer's play() does nothing for the clip already on
  // screen, and its action was stopped above, so that one is started again by hand: without
  // this the clip that was playing would be measured standing still and pass with zeros.
  const show = entry => {
    if (v.current === entry) entry.action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    else v.play(entry.clip.name, 0);
    v.setPlaying(false);
  };

  const handPoints = hands.left.length + hands.right.length;
  const r4 = x => +(x / height).toFixed(4);
  const result = { character: v.modelName || '', body, clips: [] };
  for (const entry of v.clips) {
    const name = entry.clip.name;
    if (only && !only.includes(name)) continue;
    show(entry);
    const rows = [];
    for (let f = 0; f <= v.timeInfo().frames; f++) { v.seekFrame(f); rows.push(frame(false)); }
    const n = rows.length, last = n - 1;
    // look: frames that show a problem or a note. keys: frames that show what the motion is.
    const problems = [], notes = [], does = [], look = new Map(), keys = new Map();
    const lookAt = (f, why, into = look) => { if (f < 0) return; if (!into.has(f)) into.set(f, []); if (!into.get(f).includes(why)) into.get(f).push(why); };
    const worst = (fn, ok = () => true) => { let best = -1, val = -Infinity; rows.forEach((r, f) => { if (!ok(r, f)) return; const x = fn(r, f); if (x > val) { val = x; best = f; } }); return { frame: best, value: best < 0 ? 0 : val }; };

    // Hands and wrists inside the body.
    const handRows = rows.filter(r => r.inside > 0).length, wristRows = rows.filter(r => r.wrist > 0).length;
    const hand = worst(r => r.inside), wrist = worst(r => r.wrist);
    const wristPoints = wrists.left.length + wrists.right.length;
    const handShare = handPoints ? hand.value / handPoints : 0, wristShare = wristPoints ? wrist.value / wristPoints : 0;
    const minRows = Math.max(2, Math.ceil(LIMITS.handFrames * n));
    if (handRows >= minRows && handShare >= LIMITS.handShare) {
      const r = rows[hand.frame], which = r.in.left && r.in.right ? 'Both hands go' : `The ${r.in.left ? 'left' : 'right'} hand goes`;
      problems.push(`${which} inside ${[...new Set(r.part.map(k => PART[k]))].join(' and ') || 'the body'}: ${handRows} of ${n} frames, worst at frame ${hand.frame} (${pct(handShare)}% of the hand's points inside).`);
      lookAt(hand.frame, 'hand in body');
    } else if (handRows) {
      notes.push(`A hand touches into the body in ${handRows} of ${n} frames (frame ${hand.frame}): look at the picture.`);
      lookAt(hand.frame, 'hand touches body');
    }
    if (wristRows >= minRows && wristShare >= LIMITS.handShare) {
      problems.push(`A wrist goes inside the body: ${wristRows} of ${n} frames, worst at frame ${wrist.frame} (${pct(wristShare)}% of the wrist's points inside).`);
      lookAt(wrist.frame, 'wrist in body');
    }

    // Feet: through each other, under the floor, off the floor, not flat.
    let overlap = 0, overlapAt = -1;
    rows.forEach((r, f) => {
      const beside = Math.min(r.left.along[1], r.right.along[1]) - Math.max(r.left.along[0], r.right.along[0]);
      if (beside > 0.03 * height && r.left.across[0] + r.left.across[1] > r.right.across[0] + r.right.across[1]) {
        const o = r.right.across[1] - r.left.across[0];
        if (o > overlap) { overlap = o; overlapAt = f; }
      }
    });
    if (overlap > LIMITS.overlap * height) { problems.push(`The feet pass through each other by ${pct(overlap / height)}% of body height (frame ${overlapAt}).`); lookAt(overlapAt, 'feet overlap'); }
    const lowest = worst(r => floor - Math.min(r.left.low, r.right.low));
    const under = Math.max(0, lowest.value), gap = Math.max(0, -lowest.value);
    if (under > LIMITS.under * height) { problems.push(`A foot sinks ${pct(under / height)}% of body height under the floor (frame ${lowest.frame}).`); lookAt(lowest.frame, 'foot under floor'); }
    if (gap > LIMITS.float * height) { problems.push(`The character floats: its feet never come nearer than ${pct(gap / height)}% of body height to the floor.`); lookAt(lowest.frame, 'floats'); }
    const travelOf = side => { const xs = rows.map(r => r.pos[side + 'foot'].x), zs = rows.map(r => r.pos[side + 'foot'].z); return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)); };
    const stepping = SIDES.some(s => travelOf(s) > LIMITS.step * height);
    let soleTilt = 0;
    for (const side of SIDES) {
      const on = rows.map((r, f) => (r[side].on ? f : -1)).filter(f => f >= 0);
      if (!stepping) {
        const share = 1 - on.length / n;
        if (share > LIMITS.lifted) {
          const top = worst(r => r[side].low - floor);
          notes.push(`The ${side} foot is off the floor for ${pct(share)}% of the clip (up to ${pct(top.value / height)}% of body height, frame ${top.frame}). A fault unless the motion is meant to lift it.`);
          lookAt(top.frame, `${side} foot off floor`);
        }
        if (!on.length) continue;
        // The tilt this foot holds: what it keeps to for nine frames in ten.
        const sorted = on.map(f => rows[f][side].tilt).sort((a, b) => a - b), held = sorted[Math.floor(0.9 * (sorted.length - 1))];
        soleTilt = Math.max(soleTilt, held);
        if (held > LIMITS.standTilt) {
          const top = worst(r => r[side].tilt);
          problems.push(`The ${side} foot is not flat on the floor: it stands tilted about ${Math.round(held)} degrees, ${rows[top.frame][side].lean} (${Math.round(top.value)} degrees at frame ${top.frame}).`);
          lookAt(top.frame, `${side} foot not flat`);
        }
      } else {
        // Each time the foot is down, its flattest moment. A step rolls from heel to toe, so
        // only a foot that never comes level during a step is a fault.
        let bad = null;
        for (let i = 0; i < on.length;) {
          let j = i;
          while (j + 1 < on.length && on[j + 1] === on[j] + 1) j++;
          if (j - i >= 2) {
            let best = on[i];
            for (let k = i; k <= j; k++) if (rows[on[k]][side].tilt < rows[best][side].tilt) best = on[k];
            if (!bad || rows[best][side].tilt > rows[bad][side].tilt) bad = best;
          }
          i = j + 1;
        }
        if (bad == null) continue;
        const t = rows[bad][side].tilt;
        soleTilt = Math.max(soleTilt, t);
        if (t > LIMITS.stepTilt) {
          problems.push(`The ${side} foot never comes flat during a step: at its flattest it is still tilted ${Math.round(t)} degrees, ${rows[bad][side].lean} (frame ${bad}).`);
          lookAt(bad, `${side} foot not flat`);
        }
      }
    }
    const air = rows.map((r, f) => (Math.min(r.left.low, r.right.low) > floor + LIMITS.air * height ? f : -1)).filter(f => f >= 0);
    if (air.length && gap <= LIMITS.float * height) {
      notes.push(`Both feet are off the floor in frames ${ranges(air)}. Right for a jump or a run, a fault for anything else.`);
      lookAt(air[Math.floor(air.length / 2)], 'both feet in the air');
    }

    // A hand that jumps, and an end that does not meet the start.
    let jerk = 0, jerkAt = -1;
    for (let f = 2; f < n; f++) for (const s of SIDES) {
      const k = s + 'hand', j = rows[f].pos[k].clone().sub(rows[f - 1].pos[k]).sub(rows[f - 1].pos[k].clone().sub(rows[f - 2].pos[k])).length();
      if (j > jerk) { jerk = j; jerkAt = f; }
    }
    if (jerk > LIMITS.jerk * height) { notes.push(`A hand jumps suddenly at frame ${jerkAt}. A fault unless the motion is a hit or a snap.`); lookAt(jerkAt, 'hand jumps'); }
    let loopGap = Math.abs(rows[last].hips.y - rows[0].hips.y);
    for (const k of Object.keys(rows[0].pos)) loopGap = Math.max(loopGap, rows[last].pos[k].clone().sub(rows[last].hips).sub(rows[0].pos[k].clone().sub(rows[0].hips)).length());
    const loops = loopGap <= LIMITS.loop * height;
    if (!loops) notes.push(`The last frame differs from the first by ${pct(loopGap / height)}% of body height: it jumps if played as a loop. Fine for a motion played once.`);
    if (entry.matched != null && entry.matched < 12) notes.push(`Only ${entry.matched} of this motion's bones matched the character's, so parts of the body may not move.`);

    // What the motion does, to hold against what was asked for.
    does.push(`${(last / 30).toFixed(1)} seconds, ${n} frames.`);
    const move = rows[last].hips.clone().sub(rows[0].hips).setY(0), dist = move.length() / height;
    const ahead = move.dot(rows[0].fwd), aside = move.dot(rows[0].lat);
    does.push(dist < 0.15 ? (stepping ? 'Steps on the spot: it does not travel.' : 'Stands on the spot.')
      : `Travels ${dist.toFixed(1)} body heights ${Math.abs(ahead) >= Math.abs(aside) ? (ahead > 0 ? 'forward' : 'backward') : (aside > 0 ? 'to its left' : 'to its right')}.`);
    const face = rows[0].face, turned = wrap(rows[last].face - face), sideOf = a => (a > 0 ? 'left' : 'right');
    const off = Math.round(Math.abs(face)), screen = face > 0 ? 'right' : 'left';
    const facing = off < 20 ? 'the front' : off < 70 ? `half toward the ${screen} of the front view (${off} degrees off the front)` : off < 110 ? `the ${screen} of the front view, side on` : 'away from the front';
    does.push(`Starts facing ${facing}${Math.abs(turned) > 20 ? `, and ends turned ${Math.round(Math.abs(turned))} degrees to its ${sideOf(turned)}` : ''}.`);
    if (off >= 20) notes.push(`It does not face the front at the start (${off} degrees off). If the model itself is turned, turn it with the face command; if only this motion is, it may not be what was asked for.`);
    const handsDo = {};
    for (const side of SIDES) {
      const k = side + 'hand', ys = rows.map(r => (r.pos[k].y - floor) / height), top = worst(r => r.pos[k].y);
      let path = 0;
      for (let f = 1; f < n; f++) path += rows[f].pos[k].clone().sub(rows[f].hips).sub(rows[f - 1].pos[k].clone().sub(rows[f - 1].hips)).length();
      handsDo[side] = { top: +Math.max(...ys).toFixed(2), topFrame: top.frame, low: +Math.min(...ys).toFixed(2), path: +(path / height).toFixed(2) };
      const h = handsDo[side], headAt = rows[top.frame].pos.head ? (rows[top.frame].pos.head.y - floor) / height : body.head;
      const where = headAt == null ? '' : h.top > headAt + 0.05 ? ', above the head' : h.top > headAt - 0.1 ? ', at head height' : body.shoulders != null && h.top > body.shoulders - 0.08 ? ', at shoulder height' : body.hips != null && h.top < body.hips + 0.08 ? ', at hip height or lower' : ', between hip and shoulder';
      does.push(`${cap(side)} hand: highest at ${pct(h.top)}% of body height${where} (frame ${h.topFrame}), lowest ${pct(h.low)}%, moves ${h.path.toFixed(1)} body heights in all.`);
      if (h.top - h.low > 0.15) lookAt(h.topFrame, `${side} hand highest`, keys);
    }
    // The pose furthest from the first frame: for most motions, the moment of the action itself.
    const apart = f => Object.keys(rows[0].pos).reduce((s, k) => s + rows[f].pos[k].clone().sub(rows[f].hips).sub(rows[0].pos[k].clone().sub(rows[0].hips)).length(), 0);
    const far = worst((r, f) => apart(f));
    if (far.value > 0.15 * height) lookAt(far.frame, 'peak pose', keys);
    does.push(loops ? 'The end meets the start: it can loop.' : 'The end does not meet the start: a motion to play once.');

    const numbers = {
      frames: n,
      handsInBody: handRows, handPointsInBody: Math.max(0, hand.value), handPoints,
      wristsInBody: wristRows, wristPointsInBody: Math.max(0, wrist.value), wristPoints,
      feetOverlap: r4(Math.max(0, overlap)), underFloor: r4(under), offFloor: r4(gap),
      kind: stepping ? 'stepping' : 'standing', soleTilt: +soleTilt.toFixed(1),
      standingTilt: +Math.max(...rows.map(r => Math.max(r.left.tilt, r.right.tilt))).toFixed(1),
      airFrames: air.length, handJerk: r4(jerk), loopGap: r4(loopGap),
      travel: +dist.toFixed(2), facing: Math.round(face), turned: Math.round(turned), hands: handsDo,
    };
    const item = { clip: name, verdict: problems.length ? 'fix' : 'clean', problems, notes, does,
      look_at: [...look, ...[...keys].filter(([f]) => !look.has(f))].sort((a, b) => a[0] - b[0]).map(([f, why]) => ({ frame: f, why: why.join(', ') })), numbers };
    if (pictures) {
      // Six frames across the clip, with the frames to look at put in place of their nearest
      // neighbours: the ones that show a problem first, then the ones that show the action.
      const picks = [0, 0.2, 0.4, 0.6, 0.8, 1].map(t => ({ frame: Math.round(t * last), why: '', bad: false }));
      for (const [f, why, bad] of [...[...look].map(e => [...e, true]), ...[...keys].filter(([k]) => !look.has(k)).map(e => [...e, false])]) {
        const free = picks.filter(p => !p.why);
        if (!free.length) break;
        const near = free.reduce((a, p) => (Math.abs(p.frame - f) < Math.abs(a.frame - f) ? p : a));
        Object.assign(near, { frame: f, why: why.join(', '), bad });
      }
      const seen = new Set();
      const cols = picks.sort((a, b) => a.frame - b.frame).filter(p => !seen.has(p.frame) && seen.add(p.frame));
      item.picture = await sheet(v, { title: `${result.character}  |  ${name}  |  ${item.verdict === 'fix' ? 'FIX: ' + problems.length + ' problem' + (problems.length > 1 ? 's' : '') : 'clean by the numbers'}`, cols, frame, floor, height, fwd: rows[0].fwd, lat: rows[0].lat });
    }
    result.clips.push(item);
    await new Promise(res => setTimeout(res));
  }
  bones.forEach((b, i) => { b.position.copy(was.pose[i][0]); b.quaternion.copy(was.pose[i][1]); });
  const back = v.clips.find(e => e.clip.name === was.clip);
  if (back) { show(back); v.setPlaying(was.playing); }
  const bad = result.clips.filter(c => c.verdict === 'fix').map(c => c.clip);
  result.summary = !result.clips.length ? 'No such animation on this character.'
    : bad.length ? `${bad.length} of ${result.clips.length} to fix: ${bad.join(', ')}.` : `${result.clips.length} of ${result.clips.length} clean by the numbers.`;
  return result;
}

// A sheet of frames of the clip on screen: each column a frame, seen level from the character's
// own front and from its right side (its front to the right), as it faces on the first frame,
// and its feet close up from that side. The floor is the orange line; red dots are hand and
// wrist points inside the body. Drawn in one go, at its own size, so the 3D view does not flicker.
async function sheet(v, { title, cols, frame, floor, height, fwd, lat }) {
  const CW = 260, CH = 300, FH = 160, HEAD = 46;
  const ahead = [fwd.x, 0, fwd.z], beside = [-lat.x, 0, -lat.z];
  const cv = document.createElement('canvas');
  cv.width = CW * cols.length; cv.height = HEAD + CH * 2 + FH;
  const g = cv.getContext('2d');
  g.fillStyle = '#14161a'; g.fillRect(0, 0, cv.width, cv.height);
  const r = v.renderer, pr = r.getPixelRatio();
  const keep = { bg: v.scene.background, hid: [], shown: v.model.visible, size: r.getSize(new THREE.Vector2()) };
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, height * 20);
  v.helpers(false);
  for (const o of v.scene.children) if (o !== v.model && !o.isLight && o.visible) { o.visible = false; keep.hid.push(o); }
  v.model.visible = true;
  v.scene.background = new THREE.Color(0x3b4048);
  r.setPixelRatio(1);
  try {
    cols.forEach((col, c) => {
      v.seekFrame(col.frame);
      const row = frame(true), feetX = (row.pos.leftfoot.x + row.pos.rightfoot.x) / 2, feetZ = (row.pos.leftfoot.z + row.pos.rightfoot.z) / 2;
      const views = [
        { top: HEAD, h: CH, dir: ahead, at: [row.hips.x, floor + 0.605 * height, row.hips.z], half: 0.675 * height },
        { top: HEAD + CH, h: CH, dir: beside, at: [row.hips.x, floor + 0.605 * height, row.hips.z], half: 0.675 * height },
        { top: HEAD + CH * 2, h: FH, dir: beside, at: [feetX, floor + 0.15 * height, feetZ], half: 0.21 * height },
      ];
      for (const w of views) {
        const wide = w.half * CW / w.h, mid = new THREE.Vector3(...w.at);
        r.setSize(CW, w.h, false);
        Object.assign(cam, { left: -wide, right: wide, top: w.half, bottom: -w.half });
        cam.position.copy(mid).addScaledVector(new THREE.Vector3(...w.dir), height * 8);
        cam.lookAt(mid);
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
        r.render(v.scene, cam);
        g.drawImage(r.domElement, c * CW, w.top);
        const px = p => { const q = p.clone().project(cam); return [c * CW + (q.x + 1) / 2 * CW, w.top + (1 - q.y) / 2 * w.h]; };
        const fy = Math.round(px(new THREE.Vector3(w.at[0], floor, w.at[2]))[1]) + 1;
        g.strokeStyle = '#ffaa1e'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(c * CW, fy); g.lineTo((c + 1) * CW, fy); g.stroke();
        g.save();
        g.beginPath(); g.rect(c * CW, w.top, CW, w.h); g.clip();
        g.fillStyle = 'rgba(255,32,32,.85)';
        for (const d of row.dots) { const [x, y] = px(d); g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill(); }
        g.restore();
      }
      g.strokeStyle = '#14161a'; g.lineWidth = 2;
      g.strokeRect(c * CW, HEAD, CW, CH * 2 + FH);
      g.font = '600 14px system-ui, sans-serif'; g.textBaseline = 'middle';
      g.fillStyle = col.bad ? '#ff8a8a' : col.why ? '#8fd0ff' : '#d8dce3';
      g.fillText(`frame ${col.frame}${col.why ? ': ' + col.why : ''}`, c * CW + 8, 34, CW - 14);
    });
  } finally {
    v.scene.background = keep.bg;
    for (const o of keep.hid) o.visible = true;
    v.model.visible = keep.shown;
    r.setPixelRatio(pr);
    r.setSize(keep.size.x, keep.size.y, false);
    v.resize();
    v.helpers(true);
    r.render(v.scene, v.camera);
  }
  g.font = '600 14px system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
  g.fillText(title, 8, 13, cv.width - 16);
  g.font = '12px system-ui, sans-serif';
  ['from its front', 'from its right side (its front is to the right)', 'feet from that side, close up'].forEach((t, i) => {
    const y = HEAD + (i < 2 ? i * CH : CH * 2) + 2;
    g.fillStyle = 'rgba(20,22,26,.8)'; g.fillRect(2, y, g.measureText(t).width + 12, 20);
    g.fillStyle = '#d8dce3'; g.fillText(t, 8, y + 10);
  });
  g.fillStyle = '#ffb020'; g.fillText('orange line: the floor     red dots: hand or wrist points inside the body', cv.width - 440, 13);
  return new Promise(res => cv.toBlob(res, 'image/png'));
}
