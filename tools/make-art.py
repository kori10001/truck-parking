# Renders the app icon and splash with the game's own renderer.
# Needs: python3 + playwright + chrome, and the game served at http://localhost:8766
#   (cd www && python3 -m http.server 8766) & python3 tools/make-art.py
# Then resize for Android with tools/make-android-art.py
import asyncio, base64
from playwright.async_api import async_playwright
JS = r"""
async ({size, kind}) => {
  const V = await import('./js/vehicles.js');
  const R = await import('./js/render.js');
  const c = document.createElement('canvas');
  const W = kind === 'splash' ? 1920 : size, H = kind === 'splash' ? 1080 : size;
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  // background
  if (kind !== 'foreground') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2a2f36'); g.addColorStop(1, '#16191d');
    ctx.fillStyle = g;
    if (kind === 'round') { ctx.beginPath(); ctx.arc(W/2, H/2, W/2, 0, Math.PI*2); ctx.fill(); ctx.save(); ctx.clip(); }
    else ctx.fillRect(0, 0, W, H);
  }
  // scene in metres: a bay pointing up, semi reversing into it with a kink
  const G = await import('./js/geometry.js');
  const bay = { cx: 0, cy: 6, hl: 9.5, hw: 2.0, th: Math.PI / 2 };
  const rig = new V.Rig(V.comboById('semi'));
  const th1 = -Math.PI / 2 + 0.12;                    // trailer: kingpin end points down-ish
  rig.units[1] = { x: 0.1, y: 5.2, th: th1 };
  const kp = rig.kingpin(1);
  const th0 = th1 + 0.62;                              // tractor kinked
  rig.units[0] = { x: kp.x - Math.cos(th0) * 0.55, y: kp.y - Math.sin(th0) * 0.55, th: th0 };
  rig.steer = -0.45;
  const pts = [...G.corners(bay), ...rig.bodies().flatMap(G.corners)];
  const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x));
  const minY = Math.min(...pts.map(p => p.y)), maxY = Math.max(...pts.map(p => p.y));
  const area = kind === 'foreground' ? 0.56 : kind === 'splash' ? 0.62 : 0.78; // adaptive icons: safe zone
  const boxH = kind === 'splash' ? H * 0.7 : H;
  const s = Math.min(W * area / (maxX - minX), boxH * area / (maxY - minY));
  const cx = W / 2 - s * (minX + maxX) / 2, cy = (kind === 'splash' ? H * 0.4 : H / 2) + s * (minY + maxY) / 2;
  ctx.setTransform(s, 0, 0, -s, cx, cy);
  ctx.save();
  ctx.translate(bay.cx, bay.cy); ctx.rotate(bay.th);
  ctx.fillStyle = 'rgba(242,178,51,0.14)'; ctx.fillRect(-bay.hl, -bay.hw, bay.hl*2, bay.hw*2);
  ctx.strokeStyle = '#f2b233'; ctx.lineWidth = 0.45; ctx.setLineDash([1.1, 0.75]);
  ctx.strokeRect(-bay.hl, -bay.hw, bay.hl*2, bay.hw*2);
  ctx.setLineDash([]);
  ctx.strokeStyle = '#e5483f'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(bay.hl, -bay.hw); ctx.lineTo(bay.hl, bay.hw); ctx.stroke();
  ctx.restore();
  R.drawRig(ctx, rig, { reversing: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (kind === 'round') ctx.restore();
  if (kind === 'splash') {
    ctx.fillStyle = '#f2b233'; ctx.font = '900 120px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('TRUCK PARKING', W / 2, H * 0.9);
  }
  return c.toDataURL('image/png');
}
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page()
        await pg.goto("http://localhost:8766/index.html"); await pg.wait_for_timeout(300)
        for kind, size in [("square",1024),("round",1024),("foreground",1024),("splash",0)]:
            url = await pg.evaluate(JS, {"size": size, "kind": kind})
            open(f"assets/{kind}.png","wb").write(base64.b64decode(url.split(",")[1]))
        await b.close()
asyncio.run(main())
