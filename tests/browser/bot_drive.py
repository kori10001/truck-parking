import asyncio
from playwright.async_api import async_playwright
BOT = r"""
() => new Promise((resolve) => {
  const T = window.__test, input = T.input;
  const toLocal = (p, b) => { const c = Math.cos(-b.th), s = Math.sin(-b.th); const dx = p.x - b.cx, dy = p.y - b.cy; return { along: dx*c - dy*s, across: dx*s + dy*c }; };
  const start = performance.now();
  let parkedClicked = false;
  function tick() {
    const g = T.game;
    if (!g) return resolve("no game");
    if (g.status !== "driving") return resolve(g.status);
    if (performance.now() - start > 90000) return resolve("timeout");
    const rig = g.rig, bay = g.level.bay, last = rig.units.length - 1, u = rig.units[last];
    const loc = toLocal(u, bay);
    const headErr = Math.atan2(Math.sin(u.th - bay.th), Math.cos(u.th - bay.th));
    const want = Math.max(-0.5, Math.min(0.5, 0.25 * loc.across));
    const e = headErr - want;
    let steer;
    if (last === 0) steer = Math.atan(1.8 * e * rig.specs[0].wheelbase);
    else { const art = rig.articulation()[0]; const wantArt = Math.max(-0.6, Math.min(0.6, -2.0 * e)); steer = Math.max(-0.7, Math.min(0.7, -3.0 * (wantArt - art))); }
    input.wheelDeg = Math.max(-1, Math.min(1, steer / rig.maxSteer)) * input.maxWheelDeg;
    const bodies = rig.bodies();
    const corners = (b) => { const c = Math.cos(b.th), s = Math.sin(b.th); return [[1,1],[1,-1],[-1,-1],[-1,1]].map(([l,w]) => ({ x: b.cx + c*b.hl*l - s*b.hw*w, y: b.cy + s*b.hl*l + c*b.hw*w })); };
    const inside = bodies.every((b) => corners(b).every((p) => { const q = toLocal(p, bay); return Math.abs(q.along) <= bay.hl && Math.abs(q.across) <= bay.hw; }));
    const rear = toLocal(rig.hitchPoint(last), bay).along;
    const stopNow = inside && rear < -bay.hl + 3.5;
    input.pedal.gas = stopNow ? 0 : 0.55;
    input.pedal.brake = stopNow ? 1 : 0;
    if (stopNow && g.drive.v === 0 && !parkedClicked) { parkedClicked = true; document.querySelector('#parkBtn').click(); }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for veh, lvl in [(0, 1), (0, 2), (1, 1)]:
            ctx = await b.new_context(viewport={"width":844,"height":390}, device_scale_factor=1, is_mobile=True, has_touch=True)
            pg = await ctx.new_page()
            errs=[]
            pg.on("pageerror", lambda e: errs.append(str(e)))
            await pg.goto("http://localhost:8766/index.html"); await pg.wait_for_timeout(300)
            await pg.click('[data-go="vehicles"]'); await pg.click(f'.vcard >> nth={veh}'); await pg.click(f'.lcard >> nth={lvl}')
            await pg.wait_for_timeout(300)
            await pg.click('#parkBtn'); await pg.click('[data-sel="R"]')
            status = await pg.evaluate(BOT)
            await pg.wait_for_timeout(800)
            title = await pg.text_content('#resTitle')
            det = (await pg.inner_text('#resDetails')).replace("\n", " / ")
            print(f"vehicle {veh} level {lvl}: status={status} | {title} | {det}", errs or "")
            if veh == 1: await pg.screenshot(path="/tmp/bot_semi.png")
            await ctx.close()
        await b.close()
asyncio.run(main())
