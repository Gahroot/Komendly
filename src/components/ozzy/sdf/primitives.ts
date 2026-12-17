/** 2D signed distance primitives (negative inside). Pure math, no DOM. */
export type Vec = readonly [number, number];
export type Sdf = (x: number, y: number) => number;

export const circle = (cx: number, cy: number, r: number): Sdf => (x, y) => {
  const dx = x - cx;
  const dy = y - cy;
  return Math.sqrt(dx * dx + dy * dy) - r;
};

/** Cheap ellipse approximation (good enough at pixel scale). */
export const ellipse = (cx: number, cy: number, rx: number, ry: number, rot = 0): Sdf => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const minR = Math.min(rx, ry);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const u = (dx * c + dy * s) / rx;
    const v = (-dx * s + dy * c) / ry;
    return (Math.sqrt(u * u + v * v) - 1) * minR;
  };
};

/** Tapered capsule from a (radius ra) to b (radius rb). */
export const capsule = (a: Vec, b: Vec, ra: number, rb = ra): Sdf => {
  const ax = a[0];
  const ay = a[1];
  const bx = b[0] - ax;
  const by = b[1] - ay;
  const bb = bx * bx + by * by;
  const dr = rb - ra;
  return (x, y) => {
    const px = x - ax;
    const py = y - ay;
    const h = Math.max(0, Math.min(1, (px * bx + py * by) / bb));
    const dx = px - bx * h;
    const dy = py - by * h;
    return Math.sqrt(dx * dx + dy * dy) - (ra + dr * h);
  };
};

/** Convex or concave polygon, optionally rounded by r. */
export const polygon = (pts: readonly Vec[], r = 0): Sdf => {
  const edges: { px: number; py: number; jy: number; ex: number; ey: number; ee: number }[] = [];
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const pi = pts[i];
    const pj = pts[j];
    if (!pi || !pj) continue;
    const ex = pj[0] - pi[0];
    const ey = pj[1] - pi[1];
    edges.push({ px: pi[0], py: pi[1], jy: pj[1], ex, ey, ee: ex * ex + ey * ey });
  }
  return (x, y) => {
    let d2 = Infinity;
    let inside = false;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]!;
      const wx = x - e.px;
      const wy = y - e.py;
      const h = Math.max(0, Math.min(1, (wx * e.ex + wy * e.ey) / e.ee));
      const dx = wx - e.ex * h;
      const dy = wy - e.ey * h;
      const s2 = dx * dx + dy * dy;
      if (s2 < d2) d2 = s2;
      if (e.py > y !== e.jy > y && x < (e.ex * (y - e.py)) / e.ey + e.px) inside = !inside;
    }
    const d = Math.sqrt(d2);
    return (inside ? -d : d) - r;
  };
};

/** Arc stroke: ring of radius r, thickness t, kept where angle in [a0,a1] (radians, y down). */
export const arc = (cx: number, cy: number, r: number, t: number, a0: number, a1: number): Sdf => {
  const e0x = cx + Math.cos(a0) * r;
  const e0y = cy + Math.sin(a0) * r;
  const e1x = cx + Math.cos(a1) * r;
  const e1y = cy + Math.sin(a1) * r;
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const a = Math.atan2(dy, dx);
    if (a >= a0 && a <= a1) return Math.abs(Math.sqrt(dx * dx + dy * dy) - r) - t;
    const d0x = x - e0x;
    const d0y = y - e0y;
    const d1x = x - e1x;
    const d1y = y - e1y;
    return Math.sqrt(Math.min(d0x * d0x + d0y * d0y, d1x * d1x + d1y * d1y)) - t;
  };
};

export function starPoints(cx: number, cy: number, r: number, inner = 0.45, rot = 0): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i < 10; i++) {
    const a = rot - Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * inner : r;
    out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return out;
}

export const star = (cx: number, cy: number, r: number, rot = 0): Sdf => polygon(starPoints(cx, cy, r, 0.45, rot));

export const union =
  (...fs: Sdf[]): Sdf =>
  (x, y) => {
    let d = Infinity;
    for (const f of fs) d = Math.min(d, f(x, y));
    return d;
  };

export const subtract =
  (a: Sdf, b: Sdf): Sdf =>
  (x, y) =>
    Math.max(a(x, y), -b(x, y));
