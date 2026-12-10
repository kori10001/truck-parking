import asyncio, json
from playwright.async_api import async_playwright
SIZES=[(640,360),(720,360),(780,360),(844,390),(915,412),(1024,600),(1280,800)]
SCHEMES=["wheel","arrows","arrowsWheel","controller"]
JS='''(scheme)=>{
 const vis=e=>{if(!e)return null;const r=e.getBoundingClientRect();const st=getComputedStyle(e);if(st.display==="none"||r.width===0)return null;return {x:r.left,y:r.top,w:r.width,h:r.height}};
 const W=innerWidth,H=innerHeight;
 const mr=window.__mirrorRects(W,H); const ml=mr.find(m=>m.side==="left"), mR=mr.find(m=>m.side==="right");
 const items={
   top:vis(document.querySelector('.hud-top')),
   info:vis(document.querySelector('.hud-info')),
   wheel:vis(document.querySelector('#wheelWrap')),
   arrows:vis(document.querySelector('#arrowBtns')),
   padhint:vis(document.querySelector('#padHint')),
   dash:vis(document.querySelector('.dash')),
   drive:vis(document.querySelector('#driveArea')),
   mirL:ml||null, mirR:mR||null,
 };
 const out=[];
 const names=Object.keys(items).filter(k=>items[k]&&k!=="top"&&k!=="info");
 for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){const a=items[names[i]],b=items[names[j]];
   const ox=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x), oy=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);
   if(ox>2&&oy>2) out.push(`${names[i]}x${names[j]} (${Math.round(ox)}x${Math.round(oy)})`);}
 for(const k of names){const a=items[k]; if(a.x<0||a.y<0||a.x+a.w>W+1||a.y+a.h>H+1) out.push(k+" offscreen");}
 // top bar vs mirrors
 const t=items.top; if(t){ for(const m of ["mirL","mirR"]){const a=items[m]; if(t.y+t.h>a.y+2 && false) out.push("top overlaps "+m);} }
 return out;
}'''
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for (w,h) in SIZES:
            for sc in SCHEMES:
                ctx = await b.new_context(viewport={"width":w,"height":h}, device_scale_factor=2, is_mobile=True, has_touch=True)
                pg = await ctx.new_page()
                await pg.add_init_script(f"localStorage.setItem('truck-parking-settings-v1', JSON.stringify({{scheme:'{sc}'}}))")
                await pg.goto("http://localhost:8766/index.html")
                await pg.wait_for_timeout(300)
                await pg.click('[data-go="vehicles"]'); await pg.click('.vcard >> nth=1'); await pg.click('.lcard >> nth=1')
                await pg.wait_for_timeout(400)
                res = await pg.evaluate(JS, sc)
                mir = await pg.evaluate("window.__mirrorRects(innerWidth,innerHeight).map(m=>m.side[0]+':'+Math.round(m.w)+'x'+Math.round(m.h)).join(' ')")
                print(f"{w}x{h} {sc:12s}", "OK" if not res else res, "| mirrors", mir)
                if (w,h)==(640,360) and sc=="wheel": await pg.screenshot(path="/tmp/l_640_wheel.png")
                if (w,h)==(640,360) and sc=="arrowsWheel": await pg.screenshot(path="/tmp/l_640_aw.png")
                await ctx.close()
        await b.close()
asyncio.run(main())
