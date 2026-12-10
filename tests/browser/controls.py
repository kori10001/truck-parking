import asyncio, json
from playwright.async_api import async_playwright
FAKEPAD = """
window.__pad = { axes:[0,0,0,0], buttons: Array.from({length:17}, () => ({pressed:false, value:0})), connected:true, id:'fake' };
navigator.getGamepads = () => [window.__pad];
window.__press = (i, v=1) => { window.__pad.buttons[i] = {pressed: v>0.5, value: v}; };
"""
async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        async def newpage(settings):
            ctx = await b.new_context(viewport={"width":844,"height":390}, device_scale_factor=2, is_mobile=True, has_touch=True)
            pg = await ctx.new_page()
            pg.errs = []
            pg.on("pageerror", lambda e: pg.errs.append(str(e)))
            pg.on("console", lambda m: pg.errs.append(m.text) if m.type=="error" else None)
            await pg.add_init_script(FAKEPAD + f"localStorage.setItem('truck-parking-settings-v1', JSON.stringify({json.dumps(settings)}))")
            await pg.goto("http://localhost:8766/index.html"); await pg.wait_for_timeout(300)
            return ctx, pg
        async def start(pg, veh, lvl):
            await pg.click('[data-go="vehicles"]'); await pg.click(f'.vcard >> nth={veh}'); await pg.click(f'.lcard >> nth={lvl}')
            await pg.wait_for_timeout(300)
        G = "window.__test.game"
        # 1. controller
        ctx, pg = await newpage({"scheme":"controller"})
        await start(pg, 1, 1)
        vis = await pg.evaluate("[...document.querySelectorAll('#driveArea,#wheelWrap,#arrowBtns')].map(e=>getComputedStyle(e).display)")
        await pg.evaluate("__press(2)"); await pg.wait_for_timeout(100); await pg.evaluate("__press(2,0)")   # X = park brake off
        await pg.evaluate("__press(5)"); await pg.wait_for_timeout(100); await pg.evaluate("__press(5,0)")   # RB: N -> D
        await pg.evaluate("window.__pad.axes[0] = -0.7"); await pg.evaluate("__press(7, 0.5)")
        await pg.wait_for_timeout(2500)
        r = await pg.evaluate(f"({{sel:{G}.drive.selector, park:{G}.drive.parkingBrake, v:{G}.drive.v, steer:window.__test.input.steer}})")
        print("controller: touch controls", vis, "|", r)
        await pg.evaluate("__press(7,0)"); await pg.evaluate("__press(6,1)"); await pg.wait_for_timeout(2500)
        await pg.evaluate("__press(4)"); await pg.wait_for_timeout(100); await pg.evaluate("__press(4,0)")
        await pg.evaluate("__press(4)"); await pg.wait_for_timeout(100); await pg.evaluate("__press(4,0)")
        r = await pg.evaluate(f"({{sel:{G}.drive.selector, v:{G}.drive.v}})")
        print("controller after brake + LB LB:", r, pg.errs or "")
        await ctx.close()
        # 2. wheel drag
        ctx, pg = await newpage({"scheme":"wheel"})
        await start(pg, 1, 1)
        box = await pg.locator('#wheelWrap').bounding_box()
        cx, cy = box["x"]+box["width"]/2, box["y"]+box["height"]/2
        cdp = await ctx.new_cdp_session(pg)
        import math
        pts = [(cx + 70*math.cos(a), cy + 70*math.sin(a)) for a in [ -math.pi/2 + k*0.2 for k in range(0, 16)]]
        await cdp.send("Input.dispatchTouchEvent", {"type":"touchStart","touchPoints":[{"x":pts[0][0],"y":pts[0][1]}]})
        for (x,y) in pts[1:]:
            await cdp.send("Input.dispatchTouchEvent", {"type":"touchMove","touchPoints":[{"x":x,"y":y}]})
            await pg.wait_for_timeout(16)
        await cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
        await pg.wait_for_timeout(1500)
        r = await pg.evaluate(f"({{wheelDeg: window.__test.input.wheelDeg, roadDeg: {G}.rig.steer*180/Math.PI}})")
        print("wheel drag clockwise 3 rad:", r, "(expect about -172 deg wheel, negative road angle)", pg.errs or "")
        await ctx.close()
        # 3. arrows + wheel: press left 1 s, release, value should stay
        ctx, pg = await newpage({"scheme":"arrowsWheel"})
        await start(pg, 1, 1)
        await pg.locator('#leftBtn').dispatch_event("pointerdown", {"pointerId":3})
        await pg.wait_for_timeout(1000)
        await pg.locator('#leftBtn').dispatch_event("pointerup", {"pointerId":3})
        a = await pg.evaluate("window.__test.input.wheelDeg"); await pg.wait_for_timeout(1000)
        bb = await pg.evaluate("window.__test.input.wheelDeg")
        await pg.click('#centerBtn'); c = await pg.evaluate("window.__test.input.wheelDeg")
        print("arrows+wheel: after 1s left", round(a), "-> 1s later", round(bb), "-> center", c, pg.errs or "")
        await ctx.close()
        # 4. arrows: self-centre
        ctx, pg = await newpage({"scheme":"arrows"})
        await start(pg, 1, 1)
        await pg.locator('#rightBtn').dispatch_event("pointerdown", {"pointerId":3})
        await pg.wait_for_timeout(600)
        await pg.locator('#rightBtn').dispatch_event("pointerup", {"pointerId":3})
        a = await pg.evaluate("window.__test.input.wheelDeg"); await pg.wait_for_timeout(1200)
        bb = await pg.evaluate("window.__test.input.wheelDeg")
        print("arrows: after 0.6s right", round(a), "-> 1.2s after release", round(bb), pg.errs or "")
        await ctx.close()
        # 5. free roam: park in practice bay, knock a cone
        ctx, pg = await newpage({"scheme":"wheel"})
        await start(pg, 0, 0)
        await pg.click('#parkBtn')
        await pg.evaluate(f"""() => {{ const g={G}; const ch=g.chunks.get('0,0'); const b=ch.bays[2];
            g.rig.placeStraight(b.cx+Math.cos(b.th)*(b.hl-0.4), b.cy+Math.sin(b.th)*(b.hl-0.4), b.th); }}""")
        await pg.wait_for_timeout(200)
        await pg.click('#parkBtn'); await pg.wait_for_timeout(300)
        t = await pg.text_content('#toast')
        print("free roam practice bay toast:", t)
        # find a chunk with cones and drive into it
        r = await pg.evaluate(f"""() => {{ const g={G};
            for (let ix=-3; ix<=3; ix++) for (let iy=-3; iy<=3; iy++) {{
              const key=ix+','+iy; if(!g.chunks.has(key)) continue; const ch=g.chunks.get(key);
              if (ch.cones.length) {{ const c=ch.cones[0]; g.rig.placeStraight(c.x+0.5, c.y, 0); return key; }} }}
            return null; }}""")
        await pg.click('#parkBtn'); await pg.wait_for_timeout(400)
        k = await pg.evaluate(f"{G}.knocked")
        print("cone chunk", r, "knocked:", k, pg.errs or "")
        await ctx.close()
        # 6. level: hit a cone (back template has cones at the slot opening) and jackknife
        ctx, pg = await newpage({"scheme":"wheel"})
        await start(pg, 1, 1)
        await pg.click('#parkBtn')
        await pg.evaluate(f"""() => {{ const g={G}; const c=g.level.obstacles.find(o=>o.type==='cone'); g.rig.placeStraight(c.x+1.0, c.y, 0); }}""")
        await pg.wait_for_timeout(400)
        print("level cone:", await pg.text_content('#resTitle'), pg.errs or "")
        await pg.click('#resRetry'); await pg.wait_for_timeout(300)
        await pg.click('#parkBtn'); await pg.click('[data-sel="R"]')
        await pg.evaluate("window.__test.input.wheelDeg = 540")
        await pg.keyboard.down("KeyW"); await pg.wait_for_timeout(9000); await pg.keyboard.up("KeyW")
        print("level full-lock reverse:", await pg.text_content('#resTitle'), pg.errs or "")
        await ctx.close()
        # 7. performance: HCT expert level, mirrors on, measure frame time
        ctx, pg = await newpage({"scheme":"wheel"})
        await start(pg, 4, 7)
        ms = await pg.evaluate("""() => new Promise(res => { const t=[]; let last=performance.now();
            function f(now){ t.push(now-last); last=now; if(t.length<120) requestAnimationFrame(f); else res(t.slice(10).reduce((a,b)=>a+b)/110); }
            requestAnimationFrame(f); })""")
        print(f"avg frame time HCT + mirrors (headless, 2 CPU, no GPU): {ms:.1f} ms")
        await ctx.close()
        await b.close()
asyncio.run(run())
