// Vehicle combinations and their kinematics (no DOM code, testable in Node).
//
// Coordinates: metres, x to the right, y up. Heading th in radians, 0 = +x.
// Every unit has a reference point (x, y):
//   - truck / tractor: centre of the rear axle
//   - trailer / dolly: centre of its axle group
// Each trailer is pulled at its kingpin (or drawbar eye), which sits on the hitch of
// the unit in front. Wheels don't slip sideways, so the trailer axle simply follows the
// hitch: that's the classic "tractrix" behaviour that makes reversing hard.

const DEG = Math.PI / 180;

// ---- Unit types (real-world dimensions, EU) ----
export const UNITS = {
  rigid: {
    kind: "truck", name: "Box truck", width: 2.55,
    wheelbase: 5.2, frontOverhang: 1.4, rearOverhang: 3.0, cabLength: 2.3,
    maxSteer: 45 * DEG, hitchBack: 0,
    axles: [{ at: 0, dual: true }],
    color: "#d9d9d9", cabColor: "#2f6fd6",
  },
  tractor: {
    kind: "truck", name: "Tractor 4x2", width: 2.5,
    wheelbase: 3.7, frontOverhang: 1.45, rearOverhang: 1.0, cabLength: 2.3,
    maxSteer: 45 * DEG, hitchBack: -0.55, // fifth wheel 55 cm ahead of the rear axle
    axles: [{ at: 0, dual: true }],
    color: "#30343a", cabColor: "#c62f2f",
  },
  semi: {
    kind: "trailer", name: "Semi-trailer 13.6 m", width: 2.55, length: 13.6,
    kingpinToAxle: 7.75, kingpinFront: 1.6, hitchBack: 4.55, // rear coupling for doubles
    axles: [{ at: 1.31 }, { at: 0 }, { at: -1.31 }],
    color: "#e9e6dc",
  },
  short: {
    kind: "trailer", name: "Semi-trailer 7.8 m", width: 2.55, length: 7.82,
    kingpinToAxle: 4.9, kingpinFront: 1.0, hitchBack: 2.25,
    axles: [{ at: 0.655 }, { at: -0.655 }],
    color: "#e3c84b",
  },
  // B-double lead trailers: fifth wheel at the rear, just behind the axle group,
  // so the second semi couples straight on (no dolly), like the ETS2 doubles.
  leadLong: {
    kind: "trailer", name: "B-double lead trailer 11.5 m", width: 2.55, length: 11.5,
    kingpinToAxle: 8.4, kingpinFront: 1.6, hitchBack: 0.5,
    axles: [{ at: 1.31 }, { at: 0 }, { at: -1.31 }], fifthWheel: true,
    color: "#e9e6dc",
  },
  leadShort: {
    kind: "trailer", name: "B-double lead trailer 7 m", width: 2.55, length: 7.0,
    kingpinToAxle: 4.6, kingpinFront: 1.0, hitchBack: 0.5,
    axles: [{ at: 0.655 }, { at: -0.655 }], fifthWheel: true,
    color: "#e3c84b",
  },
  dolly: {
    kind: "dolly", name: "Converter dolly", width: 2.5, length: 2.4,
    kingpinToAxle: 3.6, hitchBack: 0, // fifth wheel over the axle group
    axles: [{ at: 0.65 }, { at: -0.65 }],
    color: "#555b63",
  },
};

// ---- Combinations offered in the game ----
export const COMBOS = [
  {
    id: "rigid", name: "Box truck", units: ["rigid"],
    blurb: "Rigid 2-axle truck, no trailer. Learn the basics.",
    mass: 14000, engine: { torque: 1600, hp: 320 },
  },
  {
    id: "semi", name: "Tractor + semi-trailer", units: ["tractor", "semi"],
    blurb: "The classic 16.5 m artic. One pivot, easy to read.",
    mass: 40000, engine: { torque: 2500, hp: 500 },
  },
  {
    id: "double-big-small", name: "Double: long + short", units: ["tractor", "leadLong", "short"],
    blurb: "B-double: long lead trailer with a short semi coupled straight on. Two pivots.",
    mass: 52000, engine: { torque: 3000, hp: 620 },
  },
  {
    id: "double-small-big", name: "Double: short + long", units: ["tractor", "leadShort", "semi"],
    blurb: "B-double: short lead trailer, full 13.6 m semi behind it. Two pivots.",
    mass: 56000, engine: { torque: 3000, hp: 620 },
  },
  {
    id: "hct", name: "HCT A-double", units: ["tractor", "semi", "dolly", "semi"],
    blurb: "Two 13.6 m semis with a dolly, 74 t. The hardest one.",
    mass: 74000, engine: { torque: 3600, hp: 770 },
  },
];

export const comboById = (id) => COMBOS.find((c) => c.id === id);

const dir = (th) => ({ x: Math.cos(th), y: Math.sin(th) });
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Distances along a unit, measured from its reference point (positive = forward)
export function unitExtents(spec) {
  if (spec.kind === "truck") {
    return { front: spec.wheelbase + spec.frontOverhang, rear: -spec.rearOverhang };
  }
  if (spec.kind === "dolly") return { front: spec.length / 2, rear: -spec.length / 2 };
  const front = spec.kingpinToAxle + spec.kingpinFront;
  return { front, rear: front - spec.length };
}

export const JACKKNIFE_LIMIT = 85 * DEG; // about where the cab hits the trailer

export class Rig {
  constructor(combo) {
    this.combo = combo;
    this.specs = combo.units.map((u) => UNITS[u]);
    this.units = this.specs.map(() => ({ x: 0, y: 0, th: 0 }));
    this.steer = 0; // road wheel angle, rad
    this.placeStraight(0, 0, 0);
  }

  get maxSteer() { return this.specs[0].maxSteer; }

  // Put the whole rig in a straight line with the FRONT bumper at (fx, fy).
  placeStraight(fx, fy, th) {
    const d = dir(th);
    const s0 = this.specs[0];
    const ext0 = unitExtents(s0);
    this.units[0] = { x: fx - d.x * ext0.front, y: fy - d.y * ext0.front, th };
    for (let i = 1; i < this.units.length; i++) {
      const h = this.hitchPoint(i - 1);
      const L = this.specs[i].kingpinToAxle;
      this.units[i] = { x: h.x - d.x * L, y: h.y - d.y * L, th };
    }
    this.steer = 0;
  }

  // Total length when straight, front bumper to rear end
  length() {
    const saved = this.units.map((u) => ({ ...u }));
    this.placeStraight(0, 0, 0);
    const last = this.units.length - 1;
    const rearX = this.units[last].x + unitExtents(this.specs[last]).rear;
    this.units = saved;
    return -rearX;
  }

  hitchPoint(i) {
    const u = this.units[i], d = dir(u.th), hb = this.specs[i].hitchBack;
    return { x: u.x - d.x * hb, y: u.y - d.y * hb };
  }
  kingpin(i) {
    const u = this.units[i], d = dir(u.th), L = this.specs[i].kingpinToAxle;
    return { x: u.x + d.x * L, y: u.y + d.y * L };
  }

  // Move the rig. v = signed speed of the first unit's rear axle (m/s).
  // The truck follows the bicycle model; each trailer's axle is pulled after its hitch point
  // (no sideways slip). Sub-steps of at most 1 cm keep the trailers accurate. Headings of the
  // trailers are carried as cos/sin inside the loop (no trig per sub-step) for speed: the path
  // prediction runs this a few thousand times per frame.
  step(v, dt) {
    const n = Math.max(1, Math.ceil((Math.abs(v) * dt) / 0.01)); // <= 1 cm per sub-step
    const h = dt / n;
    const U = this.units, S = this.specs, N = U.length;
    const c = new Array(N), sn = new Array(N);
    for (let i = 0; i < N; i++) { c[i] = Math.cos(U[i].th); sn[i] = Math.sin(U[i].th); }
    const u = U[0], k0 = (v / S[0].wheelbase) * Math.tan(this.steer) * h;
    for (let k = 0; k < n; k++) {
      const mid = u.th + k0 / 2;
      u.x += v * Math.cos(mid) * h;
      u.y += v * Math.sin(mid) * h;
      u.th = wrapAngle(u.th + k0);
      c[0] = Math.cos(u.th); sn[0] = Math.sin(u.th);
      for (let i = 1; i < N; i++) {
        const p = U[i - 1], hb = S[i - 1].hitchBack;
        const px = p.x - c[i - 1] * hb, py = p.y - sn[i - 1] * hb;
        const a = U[i];
        const dx = px - a.x, dy = py - a.y;
        const len = Math.hypot(dx, dy) || 1e-9;
        const L = S[i].kingpinToAxle;
        c[i] = dx / len; sn[i] = dy / len;
        a.x = px - c[i] * L;
        a.y = py - sn[i] * L;
      }
    }
    for (let i = 1; i < N; i++) U[i].th = Math.atan2(sn[i], c[i]);
  }

  // Articulation angles between consecutive units (rad, + = trailer swung left)
  articulation() {
    const out = [];
    for (let i = 1; i < this.units.length; i++) out.push(wrapAngle(this.units[i - 1].th - this.units[i].th));
    return out;
  }
  jackknifed() {
    return this.articulation().some((a) => Math.abs(a) > JACKKNIFE_LIMIT);
  }

  // Oriented boxes for collision and drawing: {cx, cy, hw, hl, th, unit}
  bodies() {
    return this.units.map((u, i) => {
      const s = this.specs[i];
      const e = unitExtents(s);
      const mid = (e.front + e.rear) / 2;
      const d = dir(u.th);
      return {
        cx: u.x + d.x * mid, cy: u.y + d.y * mid,
        hl: (e.front - e.rear) / 2, hw: s.width / 2, th: u.th, unit: i,
      };
    });
  }

  // Wheel positions for drawing: {x, y, th, steered}
  wheels() {
    const out = [];
    this.units.forEach((u, i) => {
      const s = this.specs[i], d = dir(u.th), n = { x: -d.y, y: d.x };
      const track = s.width / 2 - 0.3;
      const axles = s.kind === "truck"
        ? [{ at: s.wheelbase, steer: true }, ...s.axles]
        : s.axles;
      for (const ax of axles) {
        for (const side of [-1, 1]) {
          out.push({
            x: u.x + d.x * ax.at + n.x * track * side,
            y: u.y + d.y * ax.at + n.y * track * side,
            th: u.th + (ax.steer ? this.steer : 0),
            dual: !!ax.dual,
            unit: i,
            steer: !!ax.steer,
          });
        }
      }
    });
    return out;
  }

  clone() {
    const r = new Rig(this.combo);
    r.units = this.units.map((u) => ({ ...u }));
    r.steer = this.steer;
    return r;
  }

  // Role of each unit for the path lines: "truck" (tractor), "trailer1" (front trailer of a
  // double), "dolly", "last" (rearmost unit; for the rigid truck that's the truck itself).
  roles() {
    const n = this.units.length;
    return this.specs.map((s, i) => (i === n - 1 ? "last" : i === 0 ? "truck" : s.kind === "dolly" ? "dolly" : "trailer1"));
  }

  // Predicted path of the rear corners of the last unit if the current steering is held.
  predictRear(direction, distance = 25, step = 0.5) {
    const all = this.predictUnits(direction, distance, step, [this.units.length - 1]);
    return all[0];
  }

  // Predicted rear-corner paths of the chosen units (indices), in one simulation run.
  // sim(rig), if given, advances everything else by one small time step (steering wheel,
  // power steering, pedals, gearbox) exactly like the game does, and returns {v, dt} for the
  // move, or null when the truck would stop. Without it, the current steering is held.
  // Points are recorded about every `step` metres.
  predictUnits(direction, distance = 25, step = 0.5, which = null, sim = null) {
    const idx = which || this.units.map((_, i) => i);
    const r = this.clone();
    const out = idx.map((i) => ({ unit: i, left: [], right: [] }));
    const record = () => {
      const bodies = r.bodies();
      idx.forEach((i, k) => {
        const b = bodies[i];
        const d = dir(b.th), n = { x: -d.y, y: d.x };
        const rx = b.cx - d.x * b.hl, ry = b.cy - d.y * b.hl;
        out[k].left.push({ x: rx + n.x * b.hw, y: ry + n.y * b.hw });
        out[k].right.push({ x: rx - n.x * b.hw, y: ry - n.y * b.hw });
      });
    };
    record();
    let travelled = 0, nextRecord = step, nextCheck = 0.05;
    for (let guard = 0; guard < 20000 && travelled < distance; guard++) {
      let v = direction, dt = 0.05; // default: 5 cm steps with the steering held
      if (sim) {
        const m = sim(r);
        if (!m) break;
        ({ v, dt } = m);
      }
      r.step(v, dt);
      travelled += Math.abs(v * dt);
      if (travelled >= nextCheck) {
        nextCheck = travelled + 0.05;
        if (r.jackknifed()) { record(); return out; }
      }
      if (travelled >= nextRecord) { record(); nextRecord += step; }
    }
    record();
    return out;
  }
}
