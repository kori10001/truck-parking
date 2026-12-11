// Top-down canvas renderer: world, vehicles, cameras and mirror views.
import { corners } from "./geometry.js";
import { CHUNK } from "./levels.js";

const ASPHALT = "#3b3f44";

// Build a world -> screen transform.
// Top-down: north up. Chase: the truck's heading points up the screen.
export function cameraTransform(cam, w, h) {
  const s = cam.scale;
  const a = cam.rot; // world angle that should point up the screen
  const alpha = Math.PI / 2 - a;
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  // X = s*(ca*dx - sa*dy) + w/2 ; Y = -s*(sa*dx + ca*dy) + h*cam.anchorY
  const A = s * ca, C = -s * sa, B = -s * sa, D = -s * ca;
  const E = w * (cam.anchorX ?? 0.5) - (A * cam.x + C * cam.y);
  const F = h * (cam.anchorY ?? 0.5) - (B * cam.x + D * cam.y);
  return [A, B, C, D, E, F];
}

// Mirror view: looking back along the side of the cab, image flipped like a real mirror.
// Screen up = backwards from the cab, screen right = the truck's right-hand side.
export function mirrorTransform(rig, side, rect, scale) {
  const u = rig.units[0], s0 = rig.specs[0];
  const d = { x: Math.cos(u.th), y: Math.sin(u.th) };
  const right = { x: d.y, y: -d.x };
  const front = s0.wheelbase + 0.3;
  const lateral = (s0.width / 2 + 0.35) * (side === "left" ? -1 : 1);
  const m = { x: u.x + d.x * front + right.x * lateral, y: u.y + d.y * front + right.y * lateral };
  const A = scale * right.x, C = scale * right.y, B = scale * d.x, D = scale * d.y;
  const ox = rect.x + rect.w * (side === "left" ? 0.72 : 0.28);
  const oy = rect.y + rect.h - 8;
  return [A, B, C, D, ox - (A * m.x + C * m.y), oy - (B * m.x + D * m.y)];
}

function poly(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

function fillBox(ctx, b, fill, stroke, lw = 0.08) {
  poly(ctx, corners(b));
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

// Draw in the unit's local frame (x along heading, y left) at a given reference point
function withLocal(ctx, cx, cy, th, fn) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(th);
  fn();
  ctx.restore();
}

// ---------- world ----------
// Noise textures, generated once (no image files needed)
const patterns = new WeakMap();
function noiseTile(base, spread, specks) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);
  const img = g.getImageData(0, 0, 128, 128);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * spread;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < specks; i++) {
    g.fillStyle = rnd() < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)";
    g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  return c;
}
function pattern(ctx, kind) {
  let p = patterns.get(ctx);
  if (!p) {
    const mk = (tile, metres) => {
      const pat = ctx.createPattern(tile, "repeat");
      pat.setTransform(new DOMMatrix().scale(metres / 128));
      return pat;
    };
    p = {
      asphalt: mk(noiseTile("#3d4146", 18, 500), 8),
      grass: mk(noiseTile("#4c6a3a", 34, 900), 10),
    };
    patterns.set(ctx, p);
  }
  return p[kind];
}

// Trees and bushes around a level, generated once per level
const decorCache = new WeakMap();
function levelDecor(level) {
  let d = decorCache.get(level);
  if (d) return d;
  const b = level.bounds;
  let seed = 99991;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const trees = [];
  for (let i = 0; i < 160; i++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd();
    const out = 4 + rnd() * 30;
    let x, y;
    if (side === 0) { x = b.minX + t * (b.maxX - b.minX); y = b.maxY + out; }
    else if (side === 1) { x = b.minX + t * (b.maxX - b.minX); y = b.minY - out; }
    else if (side === 2) { x = b.minX - out; y = b.minY + t * (b.maxY - b.minY); }
    else { x = b.maxX + out; y = b.minY + t * (b.maxY - b.minY); }
    trees.push({ x, y, r: 1.6 + rnd() * 2.4, shade: rnd() });
  }
  // yard lamps along the edges of the yard (used at night)
  const lamps = [];
  const inset = 1.5;
  for (let x = b.minX + 8; x < b.maxX - 4; x += 28) {
    lamps.push({ x, y: b.maxY - inset }, { x, y: b.minY + inset });
  }
  for (let y = b.minY + 14; y < b.maxY - 4; y += 28) {
    lamps.push({ x: b.minX + inset, y }, { x: b.maxX - inset, y });
  }
  d = { trees, lamps };
  decorCache.set(level, d);
  return d;
}

function drawGround(ctx, view, level) {
  const { minX, maxX, minY, maxY } = view;
  if (level && level.bounds) {
    ctx.fillStyle = pattern(ctx, "grass");
    ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
    const b = level.bounds;
    ctx.fillStyle = "#2f3236"; // kerb
    ctx.fillRect(b.minX - 0.4, b.minY - 0.4, b.maxX - b.minX + 0.8, b.maxY - b.minY + 0.8);
    ctx.fillStyle = pattern(ctx, "asphalt");
    ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
  } else {
    ctx.fillStyle = pattern(ctx, "asphalt");
    ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
  }
  // concrete slab joints
  ctx.strokeStyle = "rgba(255,255,255,0.035)";
  ctx.lineWidth = 0.06;
  const g = 6;
  const x0 = level?.bounds ? Math.max(minX, level.bounds.minX) : minX, x1 = level?.bounds ? Math.min(maxX, level.bounds.maxX) : maxX;
  const y0 = level?.bounds ? Math.max(minY, level.bounds.minY) : minY, y1 = level?.bounds ? Math.min(maxY, level.bounds.maxY) : maxY;
  ctx.beginPath();
  for (let x = Math.ceil(x0 / g) * g; x <= x1; x += g) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
  for (let y = Math.ceil(y0 / g) * g; y <= y1; y += g) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  ctx.stroke();
}

function drawTrees(ctx, level, view) {
  for (const t of levelDecor(level).trees) {
    if (t.x < view.minX - 5 || t.x > view.maxX + 5 || t.y < view.minY - 5 || t.y > view.maxY + 5) continue;
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath(); ctx.arc(t.x + 0.6, t.y - 0.7, t.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = t.shade < 0.5 ? "#2f5a2a" : "#3a6b30";
    ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath(); ctx.arc(t.x - t.r * 0.3, t.y + t.r * 0.3, t.r * 0.55, 0, Math.PI * 2); ctx.fill();
  }
}

// Soft shadow of a box (sun from the top-left)
const SHADOW = { x: 0.35, y: -0.45 };
let lite = false; // mirrors: skip shadows and decoration
function shadowBox(ctx, b, alpha = 0.28) {
  if (lite) return;
  poly(ctx, corners({ ...b, cx: b.cx + SHADOW.x, cy: b.cy + SHADOW.y }));
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.fill();
}

// Dock doors along the side of a building that faces the bay, lined up with the bays
function drawDockDoors(ctx, o, bay, inside) {
  const c = Math.cos(-o.th), sn = Math.sin(-o.th);
  const dx = bay.cx - o.cx, dy = bay.cy - o.cy;
  const lx = dx * c - dy * sn, ly = dx * sn + dy * c; // bay centre in the building's frame
  const longX = o.hl >= o.hw; // doors run along the long side
  const along = longX ? lx : ly;
  const side = Math.sign(longX ? ly : lx) || 1;
  const half = longX ? o.hl : o.hw, edge = longX ? o.hw : o.hl;
  const pitch = bay.hw * 2 + 1.1;
  withLocal(ctx, o.cx, o.cy, o.th, () => {
    const rect = (a, b, w, h) => (longX ? ctx.fillRect(a, b, w, h) : ctx.fillRect(b, a, h, w));
    const start = along - Math.floor((along + half - 2) / pitch) * pitch;
    for (let a = start; a < half - 1.6; a += pitch) {
      ctx.fillStyle = "#33373c";
      rect(a - 1.6, side * edge - side * 0.05, 3.2, -side * 0.6);
      ctx.fillStyle = "#c9a227"; // rubber dock bumpers
      rect(a - 1.75, side * edge, 0.25, side * 0.3);
      rect(a + 1.5, side * edge, 0.25, side * 0.3);
      if (Math.abs(a - along) < 0.5) {
        ctx.fillStyle = inside ? "#46c46e" : "#e5483f"; // dock light
        const px = a + 2.1, py = side * edge - side * 0.3;
        ctx.beginPath();
        longX ? ctx.arc(px, py, 0.22, 0, Math.PI * 2) : ctx.arc(py, px, 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

function drawBay(ctx, bay, state) {
  const inside = state === "inside";
  if (inside) fillBox(ctx, bay, "rgba(70, 196, 110, 0.28)");
  else fillBox(ctx, bay, "rgba(242, 178, 51, 0.08)");
  ctx.setLineDash([0.9, 0.6]);
  fillBox(ctx, bay, null, inside ? "#46c46e" : "#f2b233", 0.15);
  ctx.setLineDash([]);
  // stop line at the back of the bay
  const d = { x: Math.cos(bay.th), y: Math.sin(bay.th) };
  const n = { x: -d.y, y: d.x };
  const bx = bay.cx - d.x * bay.hl, by = bay.cy - d.y * bay.hl;
  ctx.strokeStyle = "#e5483f";
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  ctx.moveTo(bx + n.x * bay.hw, by + n.y * bay.hw);
  ctx.lineTo(bx - n.x * bay.hw, by - n.y * bay.hw);
  ctx.stroke();
}

function drawPaintBay(ctx, b, active) {
  const c = corners(b); // front-left, front-right, back-right, back-left
  ctx.strokeStyle = active ? "#46c46e" : "rgba(255,255,255,0.75)";
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.moveTo(c[0].x, c[0].y); ctx.lineTo(c[3].x, c[3].y); ctx.lineTo(c[2].x, c[2].y); ctx.lineTo(c[1].x, c[1].y);
  ctx.stroke();
}

function drawObstacle(ctx, o) {
  if (o.type === "cone") return drawCone(ctx, o);
  if (o.kind === "building") {
    shadowBox(ctx, { ...o, cx: o.cx + 0.6, cy: o.cy - 0.8 }, 0.32);
    fillBox(ctx, o, "#6a6f77", "#2c2f33", 0.2);
    // roof panels
    withLocal(ctx, o.cx, o.cy, o.th, () => {
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      for (let x = -o.hl + 3; x < o.hl; x += 3) { ctx.moveTo(x, -o.hw); ctx.lineTo(x, o.hw); }
      ctx.stroke();
    });
  } else if (o.kind === "fence") {
    shadowBox(ctx, o, 0.18);
    fillBox(ctx, o, "#8d949c", "#5e646b", 0.05);
  } else if (o.kind === "trailer") {
    drawParkedTrailer(ctx, o);
  } else {
    fillBox(ctx, o, "#666", "#333");
  }
}

function drawParkedTrailer(ctx, o) {
  shadowBox(ctx, o);
  fillBox(ctx, o, o.color || "#ccc", "rgba(0,0,0,0.45)", 0.1);
  withLocal(ctx, o.cx, o.cy, o.th, () => {
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (let x = -o.hl + 1.2; x < o.hl; x += 1.2) { ctx.moveTo(x, -o.hw); ctx.lineTo(x, o.hw); }
    ctx.stroke();
  });
}

function drawCone(ctx, c) {
  ctx.save();
  ctx.translate(c.x, c.y);
  if (c.down) {
    ctx.rotate(c.down);
    ctx.fillStyle = "#f07a22";
    ctx.fillRect(-0.35, -0.13, 0.7, 0.26);
  } else {
    ctx.fillStyle = "#f07a22";
    ctx.beginPath(); ctx.arc(0, 0, 0.24, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.06;
    ctx.beginPath(); ctx.arc(0, 0, 0.14, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

// ---------- vehicles ----------
export function drawRig(ctx, rig, opts = {}) {
  const bodies = rig.bodies();
  const wheels = rig.wheels();
  for (const b of bodies) shadowBox(ctx, b);
  // wheels first (visible at the edges), then bodies, last unit at the bottom
  ctx.fillStyle = "#111";
  for (const w of wheels) {
    withLocal(ctx, w.x, w.y, w.th, () => {
      ctx.fillRect(-0.5, -0.17, 1.0, 0.34);
    });
  }
  // drawbars of dollies
  for (let i = 1; i < rig.units.length; i++) {
    if (rig.specs[i].kind !== "dolly") continue;
    const kp = rig.kingpin(i), b = bodies[i];
    const fx = b.cx + Math.cos(b.th) * b.hl, fy = b.cy + Math.sin(b.th) * b.hl;
    ctx.strokeStyle = "#2a2d31";
    ctx.lineWidth = 0.2;
    ctx.beginPath(); ctx.moveTo(kp.x, kp.y); ctx.lineTo(fx, fy); ctx.stroke();
  }
  // draw from front to back so trailers cover the tractor chassis / dolly fifth wheels
  for (let i = 0; i < rig.units.length; i++) {
    const s = rig.specs[i], b = bodies[i];
    if (s.kind === "truck") drawTruck(ctx, rig, i, b, s);
    else if (s.kind === "dolly") fillBox(ctx, b, s.color, "#222", 0.06);
    else {
      drawTrailer(ctx, b, s, opts.trailerAlpha ?? 1, i === rig.units.length - 1 ? opts : {});
      if (s.fifthWheel) {
        const h = rig.hitchPoint(i);
        ctx.fillStyle = "#1c1c1c";
        ctx.beginPath(); ctx.arc(h.x, h.y, 0.55, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  // highlighted axles (colour per unit, matching its path line), drawn on top of the bodies
  if (opts.wheelColors) {
    for (const w of wheels) {
      const col = opts.wheelColors[w.unit];
      if (!col || w.steer) continue;
      withLocal(ctx, w.x, w.y, w.th, () => {
        ctx.fillStyle = `rgb(${col})`;
        ctx.fillRect(-0.55, -0.19, 1.1, 0.38);
        ctx.strokeStyle = "#1a1a1a";
        ctx.lineWidth = 0.07;
        ctx.strokeRect(-0.55, -0.19, 1.1, 0.38);
      });
    }
  }
  // steered front wheels on top so you can see the steering angle
  if (opts.steerGuide) drawSteerGuide(ctx, rig, opts.dir || 0);
  for (const w of wheels.slice(0, 2)) {
    withLocal(ctx, w.x, w.y, w.th, () => {
      if (opts.steerGuide) {
        // highlighted: bright tyre with a dark outline, slightly bigger so it reads at any zoom
        ctx.fillStyle = "#ffd23f";
        ctx.fillRect(-0.6, -0.21, 1.2, 0.42);
        ctx.strokeStyle = "#1a1a1a";
        ctx.lineWidth = 0.08;
        ctx.strokeRect(-0.6, -0.21, 1.2, 0.42);
      } else {
        ctx.fillStyle = "#151515";
        ctx.fillRect(-0.5, -0.17, 1.0, 0.34);
      }
    });
  }
}

// Steering guide. Driving forward (or in N): a curved arrow showing where the cab will go.
// Reversing: a straight arrow at the front bumper pointing exactly where the front wheels
// point (the trailer's path is shown by the blue prediction lines).
function drawSteerGuide(ctx, rig, dir) {
  const s0 = rig.specs[0], u = rig.units[0];
  const bumper = s0.wheelbase + s0.frontOverhang + 0.3;
  let pts;
  if (dir < 0) {
    const th = u.th + rig.steer;
    const sx = u.x + Math.cos(u.th) * bumper, sy = u.y + Math.sin(u.th) * bumper;
    pts = [];
    for (let i = 0; i <= 8; i++) pts.push({ x: sx + Math.cos(th) * i * 0.45, y: sy + Math.sin(th) * i * 0.45 });
  } else {
    const r = rig.clone();
    pts = [];
    for (let i = 0; i <= 14; i++) {
      const v = r.units[0];
      pts.push({ x: v.x + Math.cos(v.th) * bumper, y: v.y + Math.sin(v.th) * bumper });
      r.step(0.45, 1);
    }
  }
  ctx.save();
  ctx.globalAlpha = dir === 0 ? 0.35 : 0.95;
  // dark outline under the yellow so it shows on light trailers and at night
  for (const [col, w] of [["rgba(0,0,0,0.55)", 0.55], ["#ffd23f", 0.32]]) {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
  const a = pts[pts.length - 1], b = pts[pts.length - 3];
  const ang = Math.atan2(a.y - b.y, a.x - b.x);
  ctx.fillStyle = "#ffd23f";
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.moveTo(a.x + Math.cos(ang) * 1.0, a.y + Math.sin(ang) * 1.0);
  ctx.lineTo(a.x + Math.cos(ang + 2.5) * 1.0, a.y + Math.sin(ang + 2.5) * 1.0);
  ctx.lineTo(a.x + Math.cos(ang - 2.5) * 1.0, a.y + Math.sin(ang - 2.5) * 1.0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawTruck(ctx, rig, i, b, s) {
  const u = rig.units[i];
  withLocal(ctx, u.x, u.y, u.th, () => {
    const front = s.wheelbase + s.frontOverhang, rear = -s.rearOverhang, hw = s.width / 2;
    if (rig.specs.length === 1) {
      // box body
      ctx.fillStyle = s.color;
      ctx.fillRect(rear, -hw, front - s.cabLength - 0.15 - rear, hw * 2);
      ctx.strokeStyle = "rgba(0,0,0,0.4)"; ctx.lineWidth = 0.08;
      ctx.strokeRect(rear, -hw, front - s.cabLength - 0.15 - rear, hw * 2);
    } else {
      // tractor chassis + fifth wheel
      ctx.fillStyle = s.color;
      ctx.fillRect(rear, -0.55, front - rear, 1.1);
      ctx.fillStyle = "#1c1c1c";
      ctx.beginPath(); ctx.arc(-s.hitchBack, 0, 0.55, 0, Math.PI * 2); ctx.fill();
    }
    // cab
    const cabX = front - s.cabLength;
    ctx.fillStyle = s.cabColor;
    ctx.fillRect(cabX, -hw, s.cabLength, hw * 2);
    // roof: slightly lighter, with a hatch and an air horn
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(cabX + 0.3, -hw + 0.25, s.cabLength - 0.8, hw * 2 - 0.5);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(cabX + 0.9, -0.35, 0.6, 0.7);
    ctx.fillStyle = "#f2b233"; // amber beacons
    ctx.fillRect(front - 0.62, -hw + 0.2, 0.18, 0.25);
    ctx.fillRect(front - 0.62, hw - 0.45, 0.18, 0.25);
    // exhaust stack behind the cab
    ctx.fillStyle = "#9aa0a6";
    ctx.beginPath(); ctx.arc(cabX - 0.25, hw - 0.35, 0.16, 0, Math.PI * 2); ctx.fill();
    // windscreen
    ctx.fillStyle = "#9fc3e6";
    ctx.fillRect(front - 0.35, -hw + 0.15, 0.25, hw * 2 - 0.3);
    // mirrors
    ctx.fillStyle = "#111";
    ctx.fillRect(front - 0.7, hw, 0.25, 0.35);
    ctx.fillRect(front - 0.7, -hw - 0.35, 0.25, 0.35);
  });
}

function drawTrailer(ctx, b, s, alpha, lights = {}) {
  ctx.globalAlpha = alpha;
  fillBox(ctx, b, s.color, "rgba(0,0,0,0.5)", 0.1);
  withLocal(ctx, b.cx, b.cy, b.th, () => {
    // roof bows of a curtainsider
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (let x = -b.hl + 1.2; x < b.hl; x += 1.2) { ctx.moveTo(x, -b.hw); ctx.lineTo(x, b.hw); }
    ctx.stroke();
    // a little shading towards the edges
    ctx.fillStyle = "rgba(0,0,0,0.07)";
    ctx.fillRect(-b.hl, -b.hw, b.hl * 2, 0.3);
    ctx.fillRect(-b.hl, b.hw - 0.3, b.hl * 2, 0.3);
    // rear lights (+ glow when braking / reversing)
    if (lights.braking || lights.reversing) {
      for (const y of [-b.hw + 0.3, b.hw - 0.3]) {
        const g = ctx.createRadialGradient(-b.hl - 0.2, y, 0.05, -b.hl - 0.2, y, 1.6);
        g.addColorStop(0, lights.reversing ? "rgba(255,255,230,0.55)" : "rgba(255,40,40,0.6)");
        g.addColorStop(1, "rgba(255,40,40,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(-b.hl - 0.2, y, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.fillStyle = lights.braking ? "#ff3b3b" : "#a51f1f";
    ctx.fillRect(-b.hl - 0.05, -b.hw + 0.1, 0.12, 0.4);
    ctx.fillRect(-b.hl - 0.05, b.hw - 0.5, 0.12, 0.4);
    if (lights.reversing) {
      ctx.fillStyle = "#fffbe6";
      ctx.fillRect(-b.hl - 0.05, -b.hw + 0.55, 0.12, 0.2);
      ctx.fillRect(-b.hl - 0.05, b.hw - 0.75, 0.12, 0.2);
    }
  });
  ctx.globalAlpha = 1;
}

export const PATH_COLORS = {
  last: "93, 200, 255",     // blue
  truck: "120, 235, 120",   // green
  trailer1: "255, 160, 60", // orange
  dolly: "240, 110, 230",   // pink
};

// pred: a single {left, right} (old style, blue) or an array of {left, right, role}.
function drawPrediction(ctx, pred) {
  const list = Array.isArray(pred) ? pred : [{ ...pred, role: "last" }];
  ctx.lineWidth = 0.12;
  ctx.setLineDash([0.6, 0.5]);
  // Draw front units first so the rear trailer's line ends up on top.
  for (const p of list) {
    ctx.strokeStyle = `rgba(${PATH_COLORS[p.role] || PATH_COLORS.last}, 0.85)`;
    for (const line of [p.left, p.right]) {
      ctx.beginPath();
      line.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
}

// ---------- full scene ----------
// scene: { rig, level, freeRoam: {chunks, cones}, bayState, prediction, activeBay }
export function drawScene(ctx, T, w, h, scene) {
  ctx.setTransform(...T);
  // visible world rectangle (rough, generous)
  const inv = invert(T);
  const R = scene.nightRect;
  const pts = (R ? [[R.x, R.y], [R.x + R.w, R.y], [R.x, R.y + R.h], [R.x + R.w, R.y + R.h]] : [[0, 0], [w, 0], [0, h], [w, h]])
    .map(([x, y]) => apply(inv, x, y));
  const view = {
    minX: Math.min(...pts.map((p) => p.x)) - 2, maxX: Math.max(...pts.map((p) => p.x)) + 2,
    minY: Math.min(...pts.map((p) => p.y)) - 2, maxY: Math.max(...pts.map((p) => p.y)) + 2,
  };
  lite = !!scene.lite;
  drawGround(ctx, view, scene.level);
  if (scene.level?.bounds && !lite) drawTrees(ctx, scene.level, view);

  if (scene.level) {
    const L = scene.level;
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 0.15;
    for (const seg of L.paint) {
      ctx.beginPath(); seg.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    }
    drawBay(ctx, L.bay, scene.bayState);
    for (const o of L.obstacles) if (o.type !== "cone") drawObstacle(ctx, o);
    for (const o of L.obstacles) if (o.kind === "building") drawDockDoors(ctx, o, L.bay, scene.bayState === "inside");
    for (const o of L.obstacles) if (o.type === "cone") drawCone(ctx, scene.coneState?.get(o) || o);
  }
  if (scene.freeRoam) {
    for (const ch of scene.freeRoam.chunks) {
      for (const b of ch.bays) drawPaintBay(ctx, b, b === scene.activeBay);
    }
    for (const c of scene.freeRoam.cones) drawCone(ctx, c);
  }
  if (scene.prediction) drawPrediction(ctx, scene.prediction);
  if (scene.ghost) drawGhost(ctx, scene.ghost);
  drawRig(ctx, scene.rig, { ...(scene.lights || {}), steerGuide: scene.steerGuide && !lite, dir: scene.dir, wheelColors: lite ? null : scene.wheelColors });
  if (scene.particles && !lite) drawParticles(ctx, scene.particles);
  if (scene.level?.night) drawNight(ctx, T, scene);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// rect in CSS pixels; the context is expected to be scaled by dpr already
export function drawMirror(ctx, rig, side, rect, scene, dpr, rigLength) {
  ctx.save();
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
  ctx.clip();
  const scale = (rect.h - 12) / (rigLength + 10);
  const T = mirrorTransform(rig, side, rect, scale).map((v) => v * dpr);
  const nightRect = { x: rect.x * dpr, y: rect.y * dpr, w: rect.w * dpr, h: rect.h * dpr };
  drawScene(ctx, T, ctx.canvas.width, ctx.canvas.height, { ...scene, prediction: null, nightRect, lite: true });
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 4;
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
  ctx.stroke();
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
function apply([a, b, c, d, e, f], x, y) {
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

// ---------- night ----------
// Darkness on an offscreen layer; lights are "cut out" of it, then it's laid over the scene.
// For mirrors only a small layer the size of the mirror is used (rect, in device pixels).
const nightLayers = new Map();
function drawNight(ctx, T, scene) {
  const R = scene.nightRect || { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height };
  const Q = 0.5; // the darkness is soft anyway: render it at half resolution
  const W = Math.max(1, Math.ceil(R.w * Q)), H = Math.max(1, Math.ceil(R.h * Q));
  const key = scene.nightRect ? "mirror" + Math.round(R.x) : "main";
  let nightLayer = nightLayers.get(key);
  if (!nightLayer) { nightLayer = document.createElement("canvas"); nightLayers.set(key, nightLayer); }
  if (nightLayer.width !== W || nightLayer.height !== H) { nightLayer.width = W; nightLayer.height = H; }
  const n = nightLayer.getContext("2d");
  n.setTransform(1, 0, 0, 1, 0, 0);
  n.globalCompositeOperation = "source-over";
  n.clearRect(0, 0, W, H);
  n.fillStyle = "rgba(4, 8, 22, 0.86)";
  n.fillRect(0, 0, W, H);
  n.setTransform(T[0] * Q, T[1] * Q, T[2] * Q, T[3] * Q, (T[4] - R.x) * Q, (T[5] - R.y) * Q);
  n.globalCompositeOperation = "destination-out";
  const glow = (x, y, r, a) => {
    const g = n.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    n.fillStyle = g;
    n.beginPath(); n.arc(x, y, r, 0, Math.PI * 2); n.fill();
  };
  // yard lamps
  for (const l of levelDecor(scene.level).lamps) glow(l.x, l.y, 14, 0.8);
  const rig = scene.rig;
  // headlights: two beams ahead of the cab
  const u = rig.units[0], s0 = rig.specs[0];
  const d = { x: Math.cos(u.th), y: Math.sin(u.th) }, nn = { x: -d.y, y: d.x };
  const fx = u.x + d.x * (s0.wheelbase + s0.frontOverhang), fy = u.y + d.y * (s0.wheelbase + s0.frontOverhang);
  for (const side of [-1, 1]) {
    const ox = fx + nn.x * side * 0.9, oy = fy + nn.y * side * 0.9;
    const g = n.createRadialGradient(ox, oy, 0, ox, oy, 26);
    g.addColorStop(0, "rgba(0,0,0,0.95)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    n.fillStyle = g;
    n.beginPath();
    n.moveTo(ox, oy);
    n.lineTo(ox + d.x * 26 + nn.x * (side * 3 + 7), oy + d.y * 26 + nn.y * (side * 3 + 7));
    n.lineTo(ox + d.x * 26 + nn.x * (side * 3 - 7), oy + d.y * 26 + nn.y * (side * 3 - 7));
    n.closePath();
    n.fill();
  }
  glow(fx, fy, 4, 0.6);
  // the rig itself stays faintly visible (marker lights)
  for (const b of rig.bodies()) glow(b.cx, b.cy, b.hl + 1.5, 0.35);
  // reverse lights: a wide pool behind the last trailer
  const bodies = rig.bodies(), last = bodies[bodies.length - 1];
  const rx = last.cx - Math.cos(last.th) * last.hl, ry = last.cy - Math.sin(last.th) * last.hl;
  if (scene.lights?.reversing) glow(rx - Math.cos(last.th) * 3, ry - Math.sin(last.th) * 3, 9, 0.85);
  // dock light over the target bay door
  const bay = scene.level.bay;
  glow(bay.cx - Math.cos(bay.th) * bay.hl, bay.cy - Math.sin(bay.th) * bay.hl, 7, 0.75);
  n.globalCompositeOperation = "source-over";
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(nightLayer, R.x, R.y, R.w, R.h);
  // coloured glows on top (additive)
  ctx.setTransform(...T);
  ctx.globalCompositeOperation = "lighter";
  const tint = (x, y, r, col) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  };
  for (const l of levelDecor(scene.level).lamps) tint(l.x, l.y, 5, "rgba(255, 190, 110, 0.35)");
  const nb = { x: -Math.sin(last.th), y: Math.cos(last.th) };
  for (const side of [-1, 1]) {
    tint(rx + nb.x * side * (last.hw - 0.3), ry + nb.y * side * (last.hw - 0.3), scene.lights?.braking ? 2.2 : 1.2, "rgba(255, 40, 30, 0.6)");
  }
  tint(fx, fy, 2.5, "rgba(255, 250, 220, 0.5)");
  ctx.globalCompositeOperation = "source-over";
}

function drawParticles(ctx, list) {
  for (const p of list) {
    ctx.fillStyle = `rgba(90, 94, 100, ${0.35 * (p.life / p.max)})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
}

// Semi-transparent "ghost" rig showing how it's done
function drawGhost(ctx, ghost) {
  ctx.save();
  ctx.globalAlpha = 0.45;
  for (const b of ghost.bodies()) fillBox(ctx, b, "#7fd3ff", "#1d6fa3", 0.12);
  ctx.restore();
}

// Small side view of a combination for the vehicle cards
export function drawRigPreview(canvas, rig) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const L = rig.length();
  rig.placeStraight(L / 2, 0, 0);
  const s = Math.min((w - 16) / L, (h - 8) / 3);
  ctx.setTransform(s * dpr, 0, 0, -s * dpr, (w / 2) * dpr, (h / 2) * dpr);
  drawRig(ctx, rig);
}

export { CHUNK };
