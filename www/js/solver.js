// Level solver, using the fact that the no-slip trailer model is reversible:
// if the rig can drive FORWARD out of the bay into the open without touching anything,
// then reversing along exactly the same path (same steering, in reverse order) parks it.
// Driving forward is stable, so a small beam search finds such paths quickly.
//
// Used by the tests (every level must be solvable) and by the in-game "show me" ghost.

import { Rig, wrapAngle } from "./vehicles.js";
import { boxesOverlap, circleBoxOverlap, toLocal } from "./geometry.js";

const STEERS = [-1, -0.6, -0.3, 0, 0.3, 0.6, 1];

function collides(rig, obstacles) {
  for (const b of rig.bodies()) {
    for (const o of obstacles) {
      if (o.type === "cone" ? circleBoxOverlap(o.x, o.y, o.r, b) : boxesOverlap(b, o)) return true;
    }
  }
  return false;
}

// How far the rearmost point of the rig is out of the bay, along the bay's axis
function progress(rig, bay) {
  const bodies = rig.bodies();
  const last = bodies[bodies.length - 1];
  const rear = { x: last.cx - Math.cos(last.th) * last.hl, y: last.cy - Math.sin(last.th) * last.hl };
  return toLocal(rear, bay).along - bay.hl; // > 0 once the rear has left the bay opening
}

// Rig parked straight in the bay (front bumper just inside the opening)
export function parkedRig(combo, bay) {
  const rig = new Rig(combo);
  const th = bay.th;
  rig.placeStraight(bay.cx + Math.cos(th) * (bay.hl - 0.3), bay.cy + Math.sin(th) * (bay.hl - 0.3), th);
  return rig;
}

// Returns { ok, segments: [{steer, dist}], exitRig } or { ok: false }
export function solveLevel(level, combo, opts = {}) {
  const segLen = opts.segLen ?? 2.5;
  const beam = opts.beam ?? 40;
  const maxDepth = opts.maxDepth ?? Math.ceil((level.length * 4 + 60) / segLen);
  const clear = opts.clear ?? 3; // metres the rear must be past the opening
  const goalTh = level.start.th;
  const start = parkedRig(combo, level.bay);
  if (collides(start, level.obstacles)) return { ok: false, reason: "parked pose collides" };
  let frontier = [{ rig: start, segs: [], score: progress(start, level.bay) }];
  for (let depth = 0; depth < maxDepth; depth++) {
    const next = [];
    for (const node of frontier) {
      for (const st of STEERS) {
        const r = node.rig.clone();
        r.steer = st * r.maxSteer;
        let bad = false;
        // move in small steps so we don't tunnel through thin fences
        for (let s = 0; s < segLen; s += 0.5) {
          r.step(0.5, 1);
          if (r.jackknifed() || collides(r, level.obstacles)) { bad = true; break; }
        }
        if (bad) continue;
        const p = progress(r, level.bay);
        const segs = [...node.segs, { steer: st, dist: segLen }];
        // goal: out of the bay AND the whole rig lined up with the way you start the level
        // (so you can get there just by driving along the road)
        const headErr = Math.max(...r.units.map((u) => Math.abs(wrapAngle(u.th - goalTh))));
        if (p > clear && headErr < 0.2) return { ok: true, segments: segs, exitRig: r, depth: depth + 1 };
        // prefer progress out of the bay, then turning towards the road direction
        const art = r.articulation().reduce((a, x) => a + Math.abs(x), 0);
        const out = Math.min(p, clear + 2);
        next.push({ rig: r, segs, score: out * 2 - headErr * (p > 0 ? 8 : 1) - art * 0.5 - (st !== (node.segs.at(-1)?.steer ?? 0) ? 0.05 : 0) });
      }
    }
    if (!next.length) return { ok: false, reason: "boxed in" };
    // keep the best, but also keep diversity in heading so we don't all hug one wall
    next.sort((a, b) => b.score - a.score);
    const kept = [];
    const seen = new Set();
    for (const n of next) {
      const u = n.rig.units[0];
      const key = `${Math.round(u.x / 1.5)}:${Math.round(u.y / 1.5)}:${Math.round(u.th / 0.2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(n);
      if (kept.length >= beam) break;
    }
    frontier = kept;
  }
  return { ok: false, reason: "no path found" };
}

// Turn a forward exit path into the reverse parking path: a list of rig poses
// from outside the bay to the parked position (for the ghost demo).
export function reversePath(level, combo, solution, step = 0.5) {
  const rig = parkedRig(combo, level.bay);
  const poses = [rig.units.map((u) => ({ ...u }))];
  const steers = [0];
  for (const seg of solution.segments) {
    rig.steer = seg.steer * rig.maxSteer;
    for (let s = 0; s < seg.dist; s += step) {
      rig.step(step, 1);
      poses.push(rig.units.map((u) => ({ ...u })));
      steers.push(rig.steer);
    }
  }
  return { poses: poses.reverse(), steers: steers.reverse() };
}
