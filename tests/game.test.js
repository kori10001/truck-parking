// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { Rig, COMBOS, comboById } from "../www/js/vehicles.js";
import { Drivetrain } from "../www/js/drivetrain.js";
import { buildLevel, levelSpecs, randomSpec } from "../www/js/levels.js";
import { boxesOverlap, circleBoxOverlap, corners, pointInBox } from "../www/js/geometry.js";

const deg = (r) => (r * 180) / Math.PI;

test("rig lengths are realistic", () => {
  const len = (id) => new Rig(comboById(id)).length();
  assert.ok(len("rigid") > 9 && len("rigid") < 11);
  assert.ok(len("semi") > 16 && len("semi") < 17); // EU max 16.5 m
  assert.ok(len("hct") > 30 && len("hct") < 35);
});

test("driving forward, the trailer straightens out behind the truck", () => {
  const r = new Rig(comboById("semi"));
  r.steer = 0.3;
  r.step(5, 8);
  assert.ok(Math.abs(deg(r.articulation()[0])) > 15);
  r.steer = 0;
  r.step(5, 20);
  assert.ok(Math.abs(deg(r.articulation()[0])) < 1);
});

test("reversing straight is unstable: a small kink grows", () => {
  const r = new Rig(comboById("semi"));
  r.units[1].y += 0.1; // nudge the trailer axle sideways
  r.step(-0.01, 0.01); // re-sync
  const before = Math.abs(r.articulation()[0]);
  r.step(-2, 10);
  assert.ok(Math.abs(r.articulation()[0]) > before * 3);
});

test("A-double reverses into a jackknife if nobody steers", () => {
  const r = new Rig(comboById("hct"));
  r.units[3].y += 0.1;
  r.step(-0.01, 0.01);
  let t = 0;
  while (!r.jackknifed() && t < 120) { r.step(-2, 0.5); t += 0.5; }
  assert.ok(r.jackknifed());
});

test("gearbox: 10 km/h max in reverse and no direction change while rolling", () => {
  const d = new Drivetrain({ mass: 40000, torque: 2500 });
  d.parkingBrake = false;
  d.select("R", true);
  for (let i = 0; i < 2000; i++) d.update(0.02, 1, 0);
  assert.ok(d.v < 0 && d.kmh > 9 && d.kmh < 11, `${d.kmh}`);
  assert.equal(d.select("D", false), false);
  assert.equal(d.selector, "R");
});

test("gearbox: no creep - stays put without gas, parking brake holds", () => {
  const d = new Drivetrain({ mass: 40000, torque: 2500 });
  d.select("D", true);
  for (let i = 0; i < 500; i++) d.update(0.02, 1, 0);
  assert.equal(d.v, 0, "parking brake should hold");
  d.togglePark();
  for (let i = 0; i < 1000; i++) d.update(0.02, 0, 0);
  assert.equal(d.v, 0, "should not move without gas");
});

test("releasing the gas brings the truck to a stop by itself", () => {
  const d = new Drivetrain({ mass: 40000, torque: 2500 });
  d.parkingBrake = false;
  d.select("R", true);
  for (let i = 0; i < 500; i++) d.update(0.02, 1, 0);
  assert.ok(d.kmh > 8);
  let t = 0;
  while (d.v !== 0 && t < 20) { d.update(0.02, 0, 0); t += 0.02; }
  assert.equal(d.v, 0);
  assert.ok(t < 8, `took ${t.toFixed(1)} s`);
});

test("light gas gives slow, controllable reversing", () => {
  const d = new Drivetrain({ mass: 40000, torque: 2500 });
  d.parkingBrake = false;
  d.select("R", true);
  for (let i = 0; i < 150; i++) d.update(0.02, 0.15, 0); // 3 s of light pedal
  assert.ok(d.kmh > 0.5 && d.kmh < 8, `${d.kmh}`);
});

test("gearbox shifts up under acceleration", () => {
  const d = new Drivetrain({ mass: 40000, torque: 2500 });
  d.parkingBrake = false;
  d.select("D", true);
  for (let i = 0; i < 2500; i++) d.update(0.02, 1, 0);
  assert.ok(d.gear >= 4, `gear ${d.gearLabel}`);
});

test("every level: start is clear and the rig fits in the bay", () => {
  for (const c of COMBOS) {
    const specs = [...levelSpecs(c.id)];
    for (let s = 1; s < 60; s++) specs.push(randomSpec(c.id, s));
    assert.ok(levelSpecs(c.id).length >= 5, `${c.id} needs levels`);
    for (const spec of specs) {
      const L = buildLevel(spec, c.id);
      const r = new Rig(c);
      r.placeStraight(L.start.x, L.start.y, L.start.th);
      for (const b of r.bodies()) {
        for (const o of L.obstacles) {
          const hit = o.type === "box" ? boxesOverlap(b, o) : circleBoxOverlap(o.x, o.y, o.r, b);
          assert.ok(!hit, `${c.id} ${spec.id}: start touches ${o.kind || "cone"}`);
        }
      }
      const p = new Rig(c);
      const th = L.bay.th;
      p.placeStraight(L.bay.cx + Math.cos(th) * (L.bay.hl - 0.5), L.bay.cy + Math.sin(th) * (L.bay.hl - 0.5), th);
      assert.ok(p.bodies().every((b) => corners(b).every((q) => pointInBox(q, L.bay, 0.01))), `${c.id} ${spec.id}: doesn't fit`);
    }
  }
});

test("every hand-made level is solvable (reverse of a forward exit path exists)", async () => {
  const { solveLevel } = await import("../www/js/solver.js");
  for (const c of COMBOS) {
    for (const spec of levelSpecs(c.id)) {
      const r = solveLevel(buildLevel(spec, c.id), c);
      assert.ok(r.ok, `${c.id} ${spec.id} "${spec.name}" not solvable: ${r.reason}`);
    }
  }
});

test("random levels are solvable", async () => {
  const { solveLevel } = await import("../www/js/solver.js");
  for (const c of COMBOS) {
    for (let s = 100; s < 110; s++) {
      const r = solveLevel(buildLevel(randomSpec(c.id, s), c.id), c);
      assert.ok(r.ok, `${c.id} random ${s}: ${r.reason}`);
    }
  }
});

test("the reverse path ends parked inside the bay", async () => {
  const { solveLevel, reversePath } = await import("../www/js/solver.js");
  const c = comboById("semi");
  const L = buildLevel(levelSpecs("semi")[3], "semi");
  const sol = solveLevel(L, c);
  const path = reversePath(L, c, sol);
  const r = new Rig(c);
  r.units = path.poses.at(-1).map((u) => ({ ...u }));
  assert.ok(r.bodies().every((b) => corners(b).every((q) => pointInBox(q, L.bay, 0.05))));
});
