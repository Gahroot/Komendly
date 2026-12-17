/** Rasterize a rigged SDF part list into lit, quantized, outlined pixel art. Pure, no DOM. */
import { hexToRgb, MATERIALS, OUTLINE, type Material } from "./materials";
import type { Part } from "./model";
import { solveRig, type Pose } from "./rig";

export interface Frame {
  size: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
  /** Emissive pixels only (for bloom). */
  glow: Uint8ClampedArray<ArrayBuffer>;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const RAMPS = Object.fromEntries(
  Object.entries(MATERIALS).map(([k, v]) => [k, v.ramp.map(hexToRgb)]),
) as Record<Material, [number, number, number][]>;
const OUT = hexToRgb(OUTLINE);
// Key light top-left-front, bounce from bottom-right.
const L = norm3(-0.55, -0.65, 0.55);
const B = norm3(0.6, 0.7, 0.2);

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

export function rasterize(parts: readonly Part[], pose: Pose, size = 64): Frame {
  const inv = solveRig(pose);
  const sorted = [...parts].sort((a, b) => b.z - a.z || (a.id < b.id ? -1 : 1));
  const n = size * size;
  const owner = new Int16Array(n).fill(-1);
  const tone = new Float32Array(n);
  const k = 64 / size;
  const invK = size / 64;

  for (let pi = 0; pi < sorted.length; pi++) {
    const p = sorted[pi];
    if (!p) continue;
    const m = inv[p.bone];
    const a = m[0], b = m[1], c = m[2], d = m[3], tx = m[4], ty = m[5];
    const det = a * d - b * c;
    let cx0 = 0, cy0 = 0, cx1 = size - 1, cy1 = size - 1;
    if (Math.abs(det) > 1e-9) {
      const invDet = 1 / det;
      const bx0 = p.box[0] - tx, by0 = p.box[1] - ty;
      const bx1 = p.box[2] - tx, by1 = p.box[3] - ty;
      const wx00 = (d * bx0 - c * by0) * invDet, wy00 = (-b * bx0 + a * by0) * invDet;
      const wx10 = (d * bx1 - c * by0) * invDet, wy10 = (-b * bx1 + a * by0) * invDet;
      const wx01 = (d * bx0 - c * by1) * invDet, wy01 = (-b * bx0 + a * by1) * invDet;
      const wx11 = (d * bx1 - c * by1) * invDet, wy11 = (-b * bx1 + a * by1) * invDet;
      const wxMin = Math.min(wx00, wx10, wx01, wx11);
      const wxMax = Math.max(wx00, wx10, wx01, wx11);
      const wyMin = Math.min(wy00, wy10, wy01, wy11);
      const wyMax = Math.max(wy00, wy10, wy01, wy11);
      cx0 = Math.max(0, Math.floor(wxMin * invK - 1));
      cx1 = Math.min(size - 1, Math.ceil(wxMax * invK));
      cy0 = Math.max(0, Math.floor(wyMin * invK - 1));
      cy1 = Math.min(size - 1, Math.ceil(wyMax * invK));
      if (cx0 > cx1 || cy0 > cy1) continue;
    }

    const dxStep = a * k;
    const dyStep = b * k;
    const wxStart = (cx0 + 0.5) * k;
    const flat = MATERIALS[p.mat].flat;
    const invDome = 1 / (p.dome ?? 6);
    const sdf = p.sdf;
    const box0 = p.box[0], box1 = p.box[1], box2 = p.box[2], box3 = p.box[3];

    for (let cy = cy0; cy <= cy1; cy++) {
      const wy = (cy + 0.5) * k;
      let x = a * wxStart + c * wy + tx;
      let y = b * wxStart + d * wy + ty;
      const rowBase = cy * size;
      for (let cx = cx0; cx <= cx1; cx++, x += dxStep, y += dyStep) {
        const i = rowBase + cx;
        if (owner[i] >= 0) continue;
        if (x < box0 || x > box2 || y < box1 || y > box3) continue;
        const dist = sdf(x, y);
        if (dist >= 0) continue;
        owner[i] = pi;
        if (flat) continue;
        const gx = sdf(x + 0.5, y) - sdf(x - 0.5, y);
        const gy = sdf(x, y + 0.5) - sdf(x, y - 0.5);
        const gl = Math.sqrt(gx * gx + gy * gy) || 1;
        const h = Math.min(1, -dist * invDome);
        const dome = Math.sqrt(1 - (1 - h) * (1 - h));
        const s = Math.sqrt(Math.max(0, 1 - dome * dome));
        const invGlS = s / gl;
        const nx = gx * invGlS;
        const ny = gy * invGlS;
        const nz = dome;
        const key = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
        const bounce = Math.max(0, nx * B[0] + ny * B[1] + nz * B[2]);
        tone[i] = 0.18 + key * 0.85 + bounce * 0.12;
      }
    }
  }

  const rgba = new Uint8ClampedArray(n * 4);
  const glow = new Uint8ClampedArray(n * 4);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= size || y >= size ? -1 : (owner[y * size + x] ?? -1));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const o = owner[i] ?? -1;
      let c: readonly number[] | undefined;
      let emit = false;
      if (o < 0) {
        if (at(x - 1, y) >= 0 || at(x + 1, y) >= 0 || at(x, y - 1) >= 0 || at(x, y + 1) >= 0) c = OUT;
      } else {
        const p = sorted[o];
        if (!p) continue;
        const def = MATERIALS[p.mat];
        const ramp = RAMPS[p.mat];
        const last = ramp.length - 1;
        if (def.flat) c = ramp[0];
        else {
          const dith = ((BAYER[(y & 3) * 4 + (x & 3)] ?? 0) / 16 - 0.5) * 0.5;
          let t = (1 - Math.min(1, tone[i] ?? 0)) * (last + 0.6) + dith;
          // Rim: cells on the silhouette facing away from the key light get a lift.
          if (at(x + 1, y) < 0 || at(x, y + 1) < 0) t -= 0.6;
          // Sel-out inner line where a line-flagged/higher part sits over a different material.
          const q0 = sorted[at(x + 1, y)];
          const q1 = sorted[at(x - 1, y)];
          const q2 = sorted[at(x, y + 1)];
          const q3 = sorted[at(x, y - 1)];
          if (
            (q0 && q0 !== p && q0.z > p.z && q0.mat !== p.mat && q0.line) ||
            (q1 && q1 !== p && q1.z > p.z && q1.mat !== p.mat && q1.line) ||
            (q2 && q2 !== p && q2.z > p.z && q2.mat !== p.mat && q2.line) ||
            (q3 && q3 !== p && q3.z > p.z && q3.mat !== p.mat && q3.line)
          ) t = last + 1;
          c = ramp[Math.max(0, Math.min(last, Math.round(t)))];
        }
        emit = !!def.emissive;
      }
      if (!c) continue;
      const j = i * 4;
      rgba[j] = c[0] ?? 0;
      rgba[j + 1] = c[1] ?? 0;
      rgba[j + 2] = c[2] ?? 0;
      rgba[j + 3] = 255;
      if (emit) {
        glow[j] = c[0] ?? 0;
        glow[j + 1] = c[1] ?? 0;
        glow[j + 2] = c[2] ?? 0;
        glow[j + 3] = 255;
      }
    }
  }
  return { size, rgba, glow };
}
