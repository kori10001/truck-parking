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
function drawGround(ctx, view) {
  const { minX, maxX, minY, maxY } = view;
  ctx.fillStyle = ASPHALT;
  ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
  // subtle concrete slabs
  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  ctx.lineWidth = 0.06;
  const g = 6;
  ctx.beginPath();
  for (let x = Math.floor(minX / g) * g; x <= maxX; x += g) { ctx.moveTo(x, minY); ctx.lineTo(x, maxY); }
  for (let y = Math.floor(minY / g) * g; y <= maxY; y += g) { ctx.moveTo(minX, y); ctx.lineTo(maxX, y); }
  ctx.stroke();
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
    fillBox(ctx, o, "#5a5f66", "#2c2f33", 0.2);
    // roof panels
    withLocal(ctx, o.cx, o.cy, o.th, () => {
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      for (let x = -o.hl + 3; x < o.hl; x += 3) { ctx.moveTo(x, -o.hw); ctx.lineTo(x, o.hw); }
      ctx.stroke();
    });
  } else if (o.kind === "fence") {
    fillBox(ctx, o, "#8d949c", "#5e646b", 0.05);
  } else if (o.kind === "trailer") {
    drawParkedTrailer(ctx, o);
  } else {
    fillBox(ctx, o, "#666", "#333");
  }
}

function drawParkedTrailer(ctx, o) {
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
      drawTrailer(ctx, b, s, opts.trailerAlpha ?? 1);
      if (s.fifthWheel) {
        const h = rig.hitchPoint(i);
        ctx.fillStyle = "#1c1c1c";
        ctx.beginPath(); ctx.arc(h.x, h.y, 0.55, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  // steered front wheels on top so you can see the steering angle
  ctx.fillStyle = "#151515";
  for (const w of wheels.slice(0, 2)) {
    withLocal(ctx, w.x, w.y, w.th, () => ctx.fillRect(-0.5, -0.17, 1.0, 0.34));
  }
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
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    ctx.fillRect(cabX + 0.3, -hw + 0.25, s.cabLength - 0.8, hw * 2 - 0.5);
    // windscreen
    ctx.fillStyle = "#9fc3e6";
    ctx.fillRect(front - 0.35, -hw + 0.15, 0.25, hw * 2 - 0.3);
    // mirrors
    ctx.fillStyle = "#111";
    ctx.fillRect(front - 0.7, hw, 0.25, 0.35);
    ctx.fillRect(front - 0.7, -hw - 0.35, 0.25, 0.35);
  });
}

function drawTrailer(ctx, b, s, alpha) {
  ctx.globalAlpha = alpha;
  fillBox(ctx, b, s.color, "rgba(0,0,0,0.5)", 0.1);
  withLocal(ctx, b.cx, b.cy, b.th, () => {
    ctx.strokeStyle = "rgba(0,0,0,0.12)";
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (let x = -b.hl + 1.2; x < b.hl; x += 1.2) { ctx.moveTo(x, -b.hw); ctx.lineTo(x, b.hw); }
    ctx.stroke();
    // rear lights
    ctx.fillStyle = "#d62b2b";
    ctx.fillRect(-b.hl - 0.05, -b.hw + 0.1, 0.12, 0.4);
    ctx.fillRect(-b.hl - 0.05, b.hw - 0.5, 0.12, 0.4);
  });
  ctx.globalAlpha = 1;
}

function drawPrediction(ctx, pred) {
  ctx.lineWidth = 0.12;
  ctx.setLineDash([0.6, 0.5]);
  for (const [line, col] of [[pred.left, "rgba(93, 200, 255, 0.85)"], [pred.right, "rgba(93, 200, 255, 0.85)"]]) {
    ctx.strokeStyle = col;
    ctx.beginPath();
    line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

// ---------- full scene ----------
// scene: { rig, level, freeRoam: {chunks, cones}, bayState, prediction, activeBay }
export function drawScene(ctx, T, w, h, scene) {
  ctx.setTransform(...T);
  // visible world rectangle (rough, generous)
  const inv = invert(T);
  const pts = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => apply(inv, x, y));
  const view = {
    minX: Math.min(...pts.map((p) => p.x)) - 2, maxX: Math.max(...pts.map((p) => p.x)) + 2,
    minY: Math.min(...pts.map((p) => p.y)) - 2, maxY: Math.max(...pts.map((p) => p.y)) + 2,
  };
  drawGround(ctx, view);

  if (scene.level) {
    const L = scene.level;
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 0.15;
    for (const seg of L.paint) {
      ctx.beginPath(); seg.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    }
    drawBay(ctx, L.bay, scene.bayState);
    for (const o of L.obstacles) if (o.type !== "cone") drawObstacle(ctx, o);
    for (const o of L.obstacles) if (o.type === "cone") drawCone(ctx, scene.coneState?.get(o) || o);
  }
  if (scene.freeRoam) {
    for (const ch of scene.freeRoam.chunks) {
      for (const b of ch.bays) drawPaintBay(ctx, b, b === scene.activeBay);
    }
    for (const c of scene.freeRoam.cones) drawCone(ctx, c);
  }
  if (scene.prediction) drawPrediction(ctx, scene.prediction);
  drawRig(ctx, scene.rig);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// rect in CSS pixels; the context is expected to be scaled by dpr already
export function drawMirror(ctx, rig, side, rect, scene, dpr, rigLength) {
  ctx.save();
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
  ctx.clip();
  const scale = (rect.h - 12) / (rigLength + 10);
  const T = mirrorTransform(rig, side, rect, scale).map((v) => v * dpr);
  drawScene(ctx, T, ctx.canvas.width, ctx.canvas.height, { ...scene, prediction: null });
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
