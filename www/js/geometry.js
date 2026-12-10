// Small 2D geometry helpers: oriented boxes (OBB) and circles.
// Box: { cx, cy, hl (half length along heading), hw (half width), th }

export function corners(b) {
  const c = Math.cos(b.th), s = Math.sin(b.th);
  const pts = [];
  for (const [l, w] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
    pts.push({ x: b.cx + c * b.hl * l - s * b.hw * w, y: b.cy + s * b.hl * l + c * b.hw * w });
  }
  return pts;
}

function project(pts, ax) {
  let min = Infinity, max = -Infinity;
  for (const p of pts) {
    const d = p.x * ax.x + p.y * ax.y;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

// Separating axis test between two oriented boxes
export function boxesOverlap(a, b) {
  const pa = corners(a), pb = corners(b);
  const axes = [a.th, a.th + Math.PI / 2, b.th, b.th + Math.PI / 2].map((t) => ({ x: Math.cos(t), y: Math.sin(t) }));
  for (const ax of axes) {
    const [a0, a1] = project(pa, ax), [b0, b1] = project(pb, ax);
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}

export function circleBoxOverlap(cx, cy, r, b) {
  const c = Math.cos(-b.th), s = Math.sin(-b.th);
  const dx = cx - b.cx, dy = cy - b.cy;
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  const qx = Math.max(-b.hl, Math.min(b.hl, lx));
  const qy = Math.max(-b.hw, Math.min(b.hw, ly));
  return (lx - qx) ** 2 + (ly - qy) ** 2 <= r * r;
}

// Point inside oriented box (with optional margin)
export function pointInBox(p, b, margin = 0) {
  const c = Math.cos(-b.th), s = Math.sin(-b.th);
  const dx = p.x - b.cx, dy = p.y - b.cy;
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  return Math.abs(lx) <= b.hl + margin && Math.abs(ly) <= b.hw + margin;
}

// Express a point in a box's local frame (along, across)
export function toLocal(p, b) {
  const c = Math.cos(-b.th), s = Math.sin(-b.th);
  const dx = p.x - b.cx, dy = p.y - b.cy;
  return { along: dx * c - dy * s, across: dx * s + dy * c };
}

// Deterministic pseudo random numbers (for levels and the free-roam world)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
