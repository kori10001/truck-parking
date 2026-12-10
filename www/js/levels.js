// Modular level generator. A level is built from a template + a few parameters,
// sized automatically for the vehicle, so new levels are one line each.
//
// Templates:
//   back  - reverse straight back into a slot (optionally from a side offset / angle)
//   bay   - drive past a bay at the road edge and reverse in. angle 90 = alley dock,
//           45 / 30 = angled bays (easier). side "sight" = driver's side (left),
//           "blind" = right side, which you can only see in the right mirror.
//
// Output (all metres, heading in radians, y up):
//   { id, name, start: {x, y, th} (front bumper), bay: box, obstacles: [...],
//     paint: [[{x,y},{x,y}], ...], par: {time, pullups}, bounds }
// Obstacle: { type: "box", cx, cy, hl, hw, th, kind } or { type: "cone", x, y, r }

import { Rig, comboById } from "./vehicles.js";
import { rng, corners } from "./geometry.js";

const W = 2.55; // vehicle width
const DEG = Math.PI / 180;
const TRAILER_COLORS = ["#c9ccd1", "#2f5f9e", "#b43b2f", "#2e7d4f", "#d9a21b", "#6b4ea0", "#e8e4d8"];

function box(cx, cy, hl, hw, th, kind, extra = {}) {
  return { type: "box", cx, cy, hl, hw, th, kind, ...extra };
}

function rigLength(comboId) {
  return new Rig(comboById(comboId)).length();
}

// ---------- templates ----------
function buildBack(p, L, rand) {
  const bayW = p.bayWidth, bayLen = L + p.margin;
  const bay = { cx: -bayLen / 2, cy: 0, hl: bayLen / 2, hw: bayW / 2, th: 0 };
  const obstacles = [], paint = [];
  // parked trailers on both sides of the slot, set back from the opening
  const sideY = bayW / 2 + 0.7 + W / 2;
  for (const s of [-1, 1]) {
    const len = Math.min(bayLen, 13.6);
    obstacles.push(box(-len / 2 - 0.4, s * sideY, len / 2, W / 2, 0, "trailer", { color: TRAILER_COLORS[Math.floor(rand() * 7)] }));
    obstacles.push(box(-len / 2 - 0.4, s * (sideY + W + 1.4), len / 2, W / 2, 0, "trailer", { color: TRAILER_COLORS[Math.floor(rand() * 7)] }));
  }
  // loading dock wall at the end of the slot
  obstacles.push(box(-bayLen - 2.5, 0, 2, 30, 0, "building"));
  // yard fences
  const yardHalf = 22 + Math.abs(p.offset || 0);
  const farX = L + p.gap + 60;
  obstacles.push(box(farX / 2 - bayLen / 2, yardHalf, (farX + bayLen) / 2 + 4, 0.25, 0, "fence"));
  obstacles.push(box(farX / 2 - bayLen / 2, -yardHalf, (farX + bayLen) / 2 + 4, 0.25, 0, "fence"));
  obstacles.push(box(farX + 4, 0, 0.25, yardHalf, 0, "fence"));
  // cones at the slot opening
  obstacles.push({ type: "cone", x: 0.6, y: bayW / 2 + 0.35, r: 0.22 });
  obstacles.push({ type: "cone", x: 0.6, y: -bayW / 2 - 0.35, r: 0.22 });
  const th = (p.angle || 0) * DEG;
  const rearX = p.gap, rearY = p.offset || 0;
  const start = { x: rearX + Math.cos(th) * L, y: rearY + Math.sin(th) * L, th };
  return { bay, obstacles, paint, start, bounds: { minX: -bayLen - 6, maxX: farX + 6, minY: -yardHalf - 2, maxY: yardHalf + 2 } };
}

function buildBay(p, L, rand) {
  const a = p.angle * DEG;
  const bayW = p.bayWidth, bayLen = L + p.margin;
  const d = { x: Math.cos(a), y: Math.sin(a) };
  const n = { x: -d.y, y: d.x };
  // the bay's opening centre sits on the road edge (y = 0); it extends down into the dock area
  const open = { x: 0, y: 0 };
  // shift so that the whole opening is below the road edge
  const lift = Math.abs(n.y) * bayW / 2;
  const bay = { cx: open.x - d.x * bayLen / 2, cy: open.y - d.y * bayLen / 2 - lift, hl: bayLen / 2, hw: bayW / 2, th: a };
  const obstacles = [], paint = [];
  // neighbouring bays with parked trailers (and some empty ones)
  const pitch = bayW + 1.1;
  for (const s of [-1, 1]) {
    for (let k = 1; k <= 3; k++) {
      if (k === 1 || rand() < 0.75) {
        const off = s * (pitch * (k - 1) + bayW / 2 + 0.55 + W / 2);
        const len = Math.min(bayLen, 13.6);
        let cx = bay.cx + n.x * off + d.x * (bayLen / 2 - len / 2 - 0.4);
        let cy = bay.cy + n.y * off + d.y * (bayLen / 2 - len / 2 - 0.4);
        // keep parked trailers behind the road edge (matters for angled bays)
        const top = Math.max(...corners({ cx, cy, hl: len / 2, hw: W / 2, th: a }).map((q) => q.y));
        if (top > -0.4 && d.y > 0.05) {
          const back = (top + 0.4) / d.y;
          cx -= d.x * back;
          cy -= d.y * back;
        }
        obstacles.push(box(cx, cy, len / 2, W / 2, a, "trailer", { color: TRAILER_COLORS[Math.floor(rand() * 7)] }));
      }
    }
  }
  // dock building behind the bays
  const deepest = bay.cy - Math.abs(d.y) * bayLen / 2 - Math.abs(n.y) * bayW / 2;
  obstacles.push(box(0, deepest - 3, 70, 2.5, 0, "building"));
  // the other side of the road: fence/buildings
  obstacles.push(box(0, p.roadWidth + 0.3, 75, 0.3, 0, "fence"));
  // ends of the road
  obstacles.push(box(-72, (p.roadWidth + deepest) / 2, 0.3, (p.roadWidth - deepest) / 2, 0, "fence"));
  obstacles.push(box(72, (p.roadWidth + deepest) / 2, 0.3, (p.roadWidth - deepest) / 2, 0, "fence"));
  // road edge line
  paint.push([{ x: -70, y: 0.15 }, { x: 70, y: 0.15 }]);
  // start: driving along the road (+x), rear end a little before the bay
  const lane = Math.min(p.roadWidth * 0.4, 6);
  const rearX = -(bayW / 2 + (p.startBefore ?? 6));
  const start = { x: rearX + L, y: lane, th: 0 };
  return { bay, obstacles, paint, start, bounds: { minX: -72, maxX: 72, minY: deepest - 6, maxY: p.roadWidth + 2 } };
}

function mirrorY(level) {
  const flipBox = (b) => ({ ...b, cy: -b.cy, th: -b.th });
  level.bay = flipBox(level.bay);
  level.obstacles = level.obstacles.map((o) => (o.type === "cone" ? { ...o, y: -o.y } : flipBox(o)));
  level.paint = level.paint.map((seg) => seg.map((pt) => ({ x: pt.x, y: -pt.y })));
  level.start = { ...level.start, y: -level.start.y, th: -level.start.th };
  const b = level.bounds;
  level.bounds = { ...b, minY: -b.maxY, maxY: -b.minY };
  return level;
}

const DEFAULTS = { margin: 2.0, bayWidth: 3.8, gap: 8, offset: 0, angle: 0, roadWidth: 18 };

// Build one level from a spec for a given vehicle
export function buildLevel(spec, comboId) {
  const p = { ...DEFAULTS, ...spec };
  const L = rigLength(comboId);
  const rand = rng(hashString(comboId + ":" + (spec.id || "") + ":" + (spec.seed || 0)));
  let lvl = p.template === "back" ? buildBack(p, L, rand) : buildBay(p, L, rand);
  // bay templates are generated on the right (blind) side; mirror for the driver's side
  if (p.template === "bay" && p.side !== "blind") lvl = mirrorY(lvl);
  const pull = { back: 0, bay: p.angle >= 80 ? 2 : 1 }[p.template] + (L > 20 ? 1 : 0) + (p.offset ? 1 : 0);
  const time = Math.round((45 + L * 2.5) * (p.template === "bay" ? (p.angle >= 80 ? 2 : 1.6) : 1) * (p.offset ? 1.4 : 1));
  return {
    id: spec.id, name: spec.name, desc: spec.desc || "", comboId, length: L, night: !!spec.night,
    ...lvl, par: { time: spec.parTime ?? time, pullups: spec.parPullups ?? pull },
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------- level packs (one line per level) ----------
const PACKS = {
  rigid: [
    { id: "r1", name: "Straight back", template: "back", gap: 6, bayWidth: 3.9 },
    { id: "r2", name: "Next lane over", template: "back", gap: 8, offset: 4.5, bayWidth: 3.7 },
    { id: "r3", name: "Angled bay", template: "bay", angle: 45, roadWidth: 13, bayWidth: 3.7 },
    { id: "r4", name: "Alley dock", template: "bay", angle: 90, roadWidth: 13, bayWidth: 3.6 },
    { id: "r5", name: "Blind side", template: "bay", angle: 90, side: "blind", roadWidth: 13, bayWidth: 3.5 },
    { id: "r6", name: "Tight yard", template: "bay", angle: 90, roadWidth: 10, bayWidth: 3.25, margin: 1.2 },
    { night: true, id: "r7", name: "Back alley", template: "bay", angle: 90, side: "blind", roadWidth: 9.2, bayWidth: 3.15, margin: 1.0 },
  ],
  semi: [
    { id: "s1", name: "Straight back", template: "back", gap: 8, bayWidth: 3.9 },
    { id: "s2", name: "Next lane over", template: "back", gap: 10, offset: 4.5, bayWidth: 3.7 },
    { id: "s3", name: "Angled bay", template: "bay", angle: 45, roadWidth: 18, bayWidth: 3.7 },
    { id: "s4", name: "Alley dock", template: "bay", angle: 90, roadWidth: 21, bayWidth: 3.6 },
    { id: "s5", name: "Blind side", template: "bay", angle: 90, side: "blind", roadWidth: 21, bayWidth: 3.6 },
    { id: "s6", name: "Tight yard", template: "bay", angle: 90, roadWidth: 17, bayWidth: 3.35, margin: 1.4 },
    { id: "s7", name: "Long way back", template: "back", gap: 45, angle: 8, bayWidth: 3.4, margin: 1.2 },
    { night: true, id: "s8", name: "Night shift", template: "bay", angle: 90, side: "blind", roadWidth: 13.5, bayWidth: 3.2, margin: 1.0 },
  ],
  "double-big-small": [
    { id: "d1", name: "Straight back", template: "back", gap: 10, bayWidth: 4.0 },
    { id: "d2", name: "Next lane over", template: "back", gap: 14, offset: 4.5, bayWidth: 3.9 },
    { id: "d3", name: "Shallow angle", template: "bay", angle: 30, roadWidth: 20, bayWidth: 3.9 },
    { id: "d4", name: "Angled bay", template: "bay", angle: 45, roadWidth: 23, bayWidth: 3.8 },
    { id: "d5", name: "Alley dock", template: "bay", angle: 90, roadWidth: 28, bayWidth: 3.8 },
    { id: "d6", name: "Long way back", template: "back", gap: 50, angle: 6, bayWidth: 3.6, margin: 1.5 },
    { night: true, id: "d7", name: "Tight dock (expert)", template: "bay", angle: 90, side: "blind", roadWidth: 15, bayWidth: 3.4, margin: 1.2 },
  ],
  "double-small-big": [
    { id: "e1", name: "Straight back", template: "back", gap: 10, bayWidth: 4.0 },
    { id: "e2", name: "Next lane over", template: "back", gap: 14, offset: 4.5, bayWidth: 3.9 },
    { id: "e3", name: "Shallow angle", template: "bay", angle: 30, roadWidth: 21, bayWidth: 3.9 },
    { id: "e4", name: "Angled, blind side", template: "bay", angle: 45, side: "blind", roadWidth: 24, bayWidth: 3.8 },
    { id: "e5", name: "Alley dock", template: "bay", angle: 90, roadWidth: 29, bayWidth: 3.8 },
    { id: "e6", name: "Long way back", template: "back", gap: 50, angle: -6, bayWidth: 3.6, margin: 1.5 },
    { night: true, id: "e7", name: "Tight dock (expert)", template: "bay", angle: 90, roadWidth: 16, bayWidth: 3.4, margin: 1.2 },
  ],
  hct: [
    { id: "h1", name: "Straight back", template: "back", gap: 12, bayWidth: 4.0 },
    { id: "h2", name: "Small angle", template: "back", gap: 14, angle: 6, bayWidth: 4.0 },
    { id: "h3", name: "Next lane over", template: "back", gap: 18, offset: 4.5, bayWidth: 3.9 },
    { id: "h4", name: "Shallow angle", template: "bay", angle: 30, roadWidth: 30, bayWidth: 3.9 },
    { id: "h5", name: "Nordic nightmare", template: "bay", angle: 60, roadWidth: 40, bayWidth: 3.9 },
    { id: "h6", name: "Long way back", template: "back", gap: 60, angle: 5, bayWidth: 3.7, margin: 1.5 },
    { night: true, id: "h7", name: "Arctic dock (insane)", template: "bay", angle: 90, roadWidth: 17, bayWidth: 3.6, margin: 1.5 },
  ],
};

export function levelSpecs(comboId) {
  return PACKS[comboId] || [];
}

// A random level that fits the vehicle. Same seed = same level.
export function randomSpec(comboId, seed) {
  const r = rng(seed);
  const L = rigLength(comboId);
  const long = L > 20;
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const night = r() < 0.25;
  if (r() < 0.35) {
    return {
      id: "random-" + seed, name: "Random #" + (seed % 1000) + (night ? " (night)" : ""), template: "back", seed, night,
      gap: 6 + r() * 10, offset: pick([0, 0, 3.5, 4.5, -4.5]), angle: long ? pick([0, 5, -5]) : pick([0, 10, -10]),
      bayWidth: 3.4 + r() * 0.6,
    };
  }
  const angle = long ? pick([30, 30, 45, 60]) : pick([45, 60, 90, 90]);
  return {
    id: "random-" + seed, name: "Random #" + (seed % 1000) + (night ? " (night)" : ""), template: "bay", seed, night,
    angle, side: r() < 0.6 ? "sight" : "blind",
    roadWidth: Math.max(10, L * (angle >= 80 ? 1.2 : angle >= 55 ? 1.05 : 0.9) * (0.9 + r() * 0.3)),
    bayWidth: 3.3 + r() * 0.6, margin: 1.2 + r() * 1.2,
  };
}

// ---------- free roam: an endless lot built from 80 m chunks ----------
export const CHUNK = 80;
export function freeRoamChunk(ix, iy) {
  const r = rng(hashString(`chunk:${ix}:${iy}`));
  const ox = ix * CHUNK, oy = iy * CHUNK;
  const cones = [], bays = [], paint = [];
  if (ix === 0 && iy === 0) {
    // spawn area: a row of practice bays and a cone gate
    for (let k = 0; k < 6; k++) bays.push({ cx: ox - 20 + k * 4.4, cy: oy - 22, hl: 10, hw: 1.9, th: Math.PI / 2 });
    return { cones, bays, paint };
  }
  const kind = r();
  if (kind < 0.35) {
    // painted bay row
    const th = (r() < 0.5 ? 90 : 45) * DEG * (r() < 0.5 ? 1 : -1) + (r() < 0.5 ? 0 : Math.PI);
    const len = 12 + Math.floor(r() * 3) * 8;
    for (let k = 0; k < 5; k++) {
      const off = (k - 2) * 4.6;
      bays.push({ cx: ox + 40 + Math.cos(th + Math.PI / 2) * off, cy: oy + 40 + Math.sin(th + Math.PI / 2) * off, hl: len / 2, hw: 1.9, th });
    }
  } else if (kind < 0.6) {
    // cone slalom
    const th = r() * Math.PI;
    for (let k = 0; k < 8; k++) {
      cones.push({ x: ox + 40 + Math.cos(th) * (k - 4) * 9, y: oy + 40 + Math.sin(th) * (k - 4) * 9, r: 0.22, id: `${ix}:${iy}:${k}` });
    }
  } else if (kind < 0.8) {
    // cone box: a parking box made of cones
    const th = r() * Math.PI * 2, len = 14 + r() * 14, w = 4.2;
    const d = { x: Math.cos(th), y: Math.sin(th) }, n = { x: -d.y, y: d.x };
    let k = 0;
    for (let s = -len / 2; s <= len / 2; s += 3.5) {
      for (const side of [-1, 1]) {
        cones.push({ x: ox + 40 + d.x * s + n.x * side * w / 2, y: oy + 40 + d.y * s + n.y * side * w / 2, r: 0.22, id: `${ix}:${iy}:${k++}` });
      }
    }
    bays.push({ cx: ox + 40, cy: oy + 40, hl: len / 2, hw: w / 2 - 0.3, th: th + Math.PI });
  }
  return { cones, bays, paint };
}
