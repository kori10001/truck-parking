# Measures how far the real rear corners of every unit end up from the predicted path lines.
# The game's own frame loop is stopped; the script runs the same per-frame code itself
# (input.update + 4 physics substeps at 60 fps) so every scenario is exact and repeatable.
# Run with the local server on :8766 (cd www && python3 -m http.server 8766).
import asyncio, json, sys
from playwright.async_api import async_playwright

COMBOS = ["rigid", "semi", "double-big-small", "double-small-big", "hct"]

JS = r"""(sc) => {
  const t = window.__test, g = t.game, input = t.input, rig = g.rig, drv = g.drive;
  rig.placeStraight(0, 0, 0);
  // optional pre-articulation: reverse a bit with some steering
  if (sc.preArt) { rig.steer = sc.preArt; for (let i = 0; i < 40; i++) rig.step(-0.25, 1); }
  input.setScheme(sc.scheme); input.wheelReturn = sc.ret;
  input.wheelDeg = sc.wheel; input.held.left = !!sc.left; input.held.right = !!sc.right;
  input.wheelHeld = !!sc.hold;
  input.pedal.gas = 0; input.pedal.brake = 0; input.throttle = 0; input.brake = 0;
  rig.steer = sc.steer ?? (sc.wheel / input.maxWheelDeg) * rig.maxSteer;
  drv.parkingBrake = false; drv.v = 0; drv.select(sc.dir < 0 ? "R" : "D", true);
  if (sc.v0) { drv.v = sc.dir * sc.v0; }
  input.pedalCtl = { gas: { analog: true, target: sc.noGasYet ? 0 : sc.gas }, brake: { analog: true, target: 0 } };
  input.ctl = { left: !!sc.left, right: !!sc.right, padSteer: null, keyTurn: false, held: !!sc.hold };
  const all = rig.units.map((_, i) => i);
  const pred = rig.predictUnits(sc.dir, sc.dist, 0.25, all, t.steerSimulator(sc.dir < 0));
  // drive
  input.pedal.gas = sc.gas;
  const dt = 1 / 60;
  let travelled = 0, frames = 0, stop = "";
  const act = all.map(() => []);
  const rec = () => rig.bodies().forEach((b, i) => {
    const d = [Math.cos(b.th), Math.sin(b.th)], n = [-d[1], d[0]];
    const rx = b.cx - d[0] * b.hl, ry = b.cy - d[1] * b.hl;
    act[i].push([rx + n[0] * b.hw, ry + n[1] * b.hw, rx - n[0] * b.hw, ry - n[1] * b.hw]);
  });
  rec();
  const predLen = pred[0].left.length;
  while (frames < 60 * 200) {
    input.update(dt, drv.v);
    for (let k = 0; k < 4; k++) t.physics(dt / 4);
    travelled += Math.abs(drv.v) * dt; frames++;
    rec();
    if (rig.jackknifed()) { stop = "jackknife"; break; }
    if (travelled >= sc.dist) { stop = "dist"; break; }
  }
  // error: distance from every actual corner point to the predicted polyline of that corner
  const segDist = (px, py, line) => {
    let best = 1e9;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], vx = b.x - a.x, vy = b.y - a.y;
      const L2 = vx * vx + vy * vy || 1e-12;
      const u = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / L2));
      best = Math.min(best, Math.hypot(px - a.x - u * vx, py - a.y - u * vy));
    }
    return best;
  };
  const errs = all.map((i) => {
    let m = 0;
    for (const p of act[i]) m = Math.max(m, segDist(p[0], p[1], pred[i].left), segDist(p[2], p[3], pred[i].right));
    return m;
  });
  // end-point check: where the predicted line ends vs where the truck really is after the same distance
  return { errs, travelled, stop, speed: Math.abs(drv.v), predPts: predLen, wheelEnd: input.wheelDeg };
}"""

SCEN = [
  # name, settings
  ("hold wheel, reverse",            dict(dir=-1, scheme="wheel", ret="moving", wheel=-200, hold=True, gas=0.5, dist=22)),
  ("hold wheel, forward",            dict(dir=1,  scheme="wheel", ret="moving", wheel=300,  hold=True, gas=0.5, dist=12)),
  ("let go, return while moving, R", dict(dir=-1, scheme="wheel", ret="moving", wheel=-400, hold=False, gas=0.5, dist=22)),
  ("let go, return while moving, D", dict(dir=1,  scheme="wheel", ret="moving", wheel=400,  hold=False, gas=0.6, dist=12)),
  ("let go, return always, R",       dict(dir=-1, scheme="wheel", ret="always", wheel=-400, hold=False, gas=0.5, dist=22)),
  ("no return, R",                   dict(dir=-1, scheme="wheel", ret="off",    wheel=-300, hold=False, gas=0.5, dist=22)),
  ("tyres lagging the wheel, R",     dict(dir=-1, scheme="wheel", ret="off",    wheel=-500, steer=0.0, hold=True, gas=0.5, dist=22)),
  ("arrows held left, R",            dict(dir=-1, scheme="arrows", ret="moving", wheel=0, left=True, gas=0.5, dist=22)),
  ("arrows released, R",             dict(dir=-1, scheme="arrows", ret="moving", wheel=-500, gas=0.5, dist=22)),
  ("arrows+wheel held, R",           dict(dir=-1, scheme="arrowsWheel", ret="off", wheel=0, right=True, gas=0.5, dist=22)),
  ("already articulated, R",         dict(dir=-1, scheme="wheel", ret="off", wheel=100, hold=True, gas=0.5, dist=22, preArt=0.2)),
  ("full pedal, R",                  dict(dir=-1, scheme="wheel", ret="moving", wheel=-300, hold=False, gas=1.0, dist=22)),
  ("light pedal, R",                 dict(dir=-1, scheme="wheel", ret="moving", wheel=-300, hold=False, gas=0.15, dist=22)),
  ("standing, no gas yet (then 0.4)",  dict(dir=-1, scheme="wheel", ret="always", wheel=-400, hold=False, gas=0.4, noGasYet=True, dist=22)),
  ("forward, arrows held right",     dict(dir=1,  scheme="arrows", ret="moving", wheel=0, right=True, gas=0.5, dist=12)),
  ("barely touching gas 0.05, R",    dict(dir=-1, scheme="wheel", ret="moving", wheel=-300, hold=False, gas=0.05, dist=22)),
  ("already moving 2.5 m/s, R",      dict(dir=-1, scheme="wheel", ret="moving", wheel=-300, hold=False, gas=0.9, v0=2.5, dist=22)),
]

async def main():
    combos = sys.argv[1:] or COMBOS
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 844, "height": 390})
        pg = await ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto("http://localhost:8766/index.html"); await pg.wait_for_timeout(300)
        worst = 0
        for ci, combo in enumerate(COMBOS):
            if combo not in combos: continue
            await pg.evaluate("() => { document.querySelector('#hud') }")
            if not await pg.is_visible('#vehicles'): await pg.click('[data-go="vehicles"]')
            await pg.click(f'.vcard >> nth={ci}'); await pg.click('.lcard >> nth=0')
            await pg.wait_for_timeout(200)
            await pg.click('#pauseBtn')  # stop the real loop's physics; we run frames ourselves
            # input.update would still run in the loop: freeze it by swapping it out while we work
            await pg.evaluate("() => { const i = window.__test.input; i._realUpdate = i.update; i.update = () => {}; }")
            print(f"== {combo}")
            for name, sc in SCEN:
                r = await pg.evaluate("(sc) => { const i = window.__test.input; i.update = i._realUpdate; try { return (" + JS + ")(sc); } finally { i.update = () => {}; } }", sc)
                e = max(r["errs"])
                worst = max(worst, e)
                print(f"  {name:34s} max error {e*100:6.1f} cm  per unit {[round(x*100,1) for x in r['errs']]}  ({r['travelled']:.1f} m, {r['stop']}, {r['speed']*3.6:.1f} km/h)")
            await pg.evaluate("() => { const i = window.__test.input; i.update = i._realUpdate; }")
            await pg.click('#quitBtn'); await pg.wait_for_timeout(100)
            await pg.click('#levels .back')
            await pg.wait_for_timeout(100)
        print(f"WORST: {worst*100:.1f} cm", errs or "no errors")
        await b.close()
asyncio.run(main())
