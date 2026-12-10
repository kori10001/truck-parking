import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width":844,"height":390}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pg = await ctx.new_page()
        errs=[]
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        await pg.goto("http://localhost:8766/index.html"); await pg.wait_for_timeout(300)
        await pg.click('[data-go="vehicles"]'); await pg.click('.vcard >> nth=1'); await pg.click('.lcard >> nth=1')
        await pg.wait_for_timeout(400)
        # release brake, teleport rig straight into bay, then set the parking brake
        await pg.click('#parkBtn')
        await pg.evaluate("""() => { const g = window.__test.game; const b = g.level.bay;
           g.rig.placeStraight(b.cx + Math.cos(b.th)*(b.hl-0.4), b.cy + Math.sin(b.th)*(b.hl-0.4), b.th); g.time = 30; }""")
        await pg.wait_for_timeout(300)
        await pg.click('#parkBtn'); await pg.wait_for_timeout(1200)
        title = await pg.text_content('#resTitle'); det = await pg.inner_text('#resDetails')
        stars = await pg.evaluate("document.querySelectorAll('#resStars span:not(.off)').length")
        print("result:", title, "| stars:", stars, "|", det.replace("\n"," / "))
        await pg.screenshot(path="/tmp/f_result.png")
        # next level
        await pg.click('#resNext'); await pg.wait_for_timeout(400)
        print("next level:", await pg.text_content('#hudName'))
        # back button (history) -> pause, then back again -> level list
        await pg.go_back(); await pg.wait_for_timeout(300)
        print("after back: paused =", await pg.evaluate("!document.querySelector('#pause').classList.contains('hidden')"))
        await pg.go_back(); await pg.wait_for_timeout(300)
        print("after 2nd back: levels visible =", await pg.evaluate("!document.querySelector('#levels').classList.contains('hidden')"))
        stars_txt = await pg.inner_text('.lcard >> nth=1')
        print("level 1 card:", stars_txt.replace("\n"," / "))
        print(errs or "no errors")
        await b.close()
asyncio.run(main())
