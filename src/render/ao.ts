import * as THREE from 'three';
import { AO } from '../config/graphics';
import type { Vec3 } from '../core/vec';
import type { Solid } from '../sim/map';

// Ambient occlusion, worked out once when a map loads: how covered each spot of
// each surface is by the solids round it. It goes in one small texture (an atlas
// with a patch per face, on the meshes' second UVs) that dims the sky's light
// (three.js `aoMap`), so it costs next to nothing per frame.
//
// A spot looks out along its normal at the distances in AO.reach and asks how far
// the nearest solid is from there. In the open that is the distance back to its
// own surface; anything nearer covers it. So a flush neighbour never darkens a
// seam, and a face needs no special case for the solid it belongs to.

/** Distance from (x, y) to a right triangle with corners (0,0), (w,0), (w,h): negative inside. */
function triangle(x: number, y: number, w: number, h: number): number {
  const seg = (ax: number, ay: number, bx: number, by: number) => {
    const ex = bx - ax, ey = by - ay, px = x - ax, py = y - ay;
    const t = Math.max(0, Math.min(1, (px * ex + py * ey) / (ex * ex + ey * ey)));
    return Math.hypot(px - ex * t, py - ey * t);
  };
  const d = Math.min(seg(0, 0, w, 0), seg(w, 0, w, h), seg(0, 0, w, h));
  return y > 0 && x < w && y * w < x * h ? -d : d;
}

/** Distance from a point to a solid's surface (0 inside it). */
export function distanceTo(s: Solid, x: number, y: number, z: number): number {
  const { min: lo, max: hi } = s;
  if (s.type === 'box') {
    const dx = Math.max(lo.x - x, x - hi.x, 0), dy = Math.max(lo.y - y, y - hi.y, 0), dz = Math.max(lo.z - z, z - hi.z, 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  // A ramp: a triangle seen from the side, drawn out along the other axis.
  const alongX = s.high === '+x' || s.high === '-x';
  const run = alongX ? hi.x - lo.x : hi.z - lo.z;
  const a = s.high === '+x' ? x - lo.x : s.high === '-x' ? hi.x - x : s.high === '+z' ? z - lo.z : hi.z - z;
  const side = alongX ? Math.max(lo.z - z, z - hi.z, 0) : Math.max(lo.x - x, x - hi.x, 0);
  return Math.hypot(Math.max(0, triangle(a, y - lo.y, run, hi.y - lo.y)), side);
}

const FAR = Math.max(...AO.reach);
const CELL = 8; // m
const cellKey = (x: number, z: number) => x * 65536 + z; // (maps are far smaller than 32768 squares)
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

export class AoBaker {
  private density = AO.density;
  private patches: { w: number; h: number; light: Uint8Array }[] = [];
  /** The solids by the square of ground they stand on (CELL metres a side), so a face only asks its neighbours. */
  private cells = new Map<number, number[]>();
  /** Solids over a great many squares (floors, seas): every face asks these. */
  private wide: number[] = [];
  /** The last face that looked at each solid, so one in several squares is looked at once. */
  private asked: Int32Array;
  private faces = 0;
  /** Faces that found the atlas full (none should, on our own maps). */
  dropped = 0;

  /** `solids`: what covers things (the ones that stand still). */
  constructor(private solids: Solid[]) {
    this.asked = new Int32Array(solids.length);
    // Thin the texels out until every face that could need a patch (all but the undersides) would fit.
    const need = () => solids.reduce((sum, s) => {
      const w = this.texels(s.max.x - s.min.x), h = this.texels(s.max.y - s.min.y), d = this.texels(s.max.z - s.min.z);
      return sum + w * d + 2 * h * (w + d);
    }, 0);
    while (this.density > 0.5 && need() > AO.atlasWidth * AO.atlasMaxHeight * 0.95) this.density *= 0.9;
    solids.forEach((s, i) => {
      const x0 = Math.floor(s.min.x / CELL), x1 = Math.floor(s.max.x / CELL), z0 = Math.floor(s.min.z / CELL), z1 = Math.floor(s.max.z / CELL);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 64) { this.wide.push(i); return; }
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const key = cellKey(x, z), list = this.cells.get(key);
        if (list) list.push(i); else this.cells.set(key, [i]);
      }
    });
  }

  /** How many texels a patch has along `len` metres. */
  private texels(len: number): number {
    return Math.min(AO.patch, Math.max(2, Math.ceil(len * this.density) + 1));
  }

  /** The solids within reach of a box (roughly: face() looks closer). */
  private around(lo: Vec3, hi: Vec3): Solid[] {
    const out: Solid[] = [], face = ++this.faces, R = FAR * 2;
    const ask = (i: number) => {
      if (this.asked[i] === face) return;
      this.asked[i] = face;
      const s = this.solids[i];
      if (s.max.x > lo.x - R && s.min.x < hi.x + R && s.max.y > lo.y - R && s.min.y < hi.y + R && s.max.z > lo.z - R && s.min.z < hi.z + R) out.push(s);
    };
    this.wide.forEach(ask);
    const x0 = Math.floor((lo.x - R) / CELL), x1 = Math.floor((hi.x + R) / CELL), z0 = Math.floor((lo.z - R) / CELL), z1 = Math.floor((hi.z + R) / CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > this.cells.size) for (const list of this.cells.values()) list.forEach(ask);
    else for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) this.cells.get(cellKey(x, z))?.forEach(ask);
    return out;
  }

  /**
   * Bake one flat face: its patch, and each corner's place in it (in texels), for
   * finish(). Null if nothing covers any of it.
   */
  face(verts: Vec3[], n: Vec3): { patch: number; at: [number, number][] } | null {
    if (n.y < -0.5) return null; // undersides are dimmed as a whole already (mapMesh.ts)
    const o = verts[0], base = dot(o, n);
    // Two directions along the face: one level, one up it.
    const flat = Math.hypot(n.x, n.z);
    const u: Vec3 = flat < 1e-4 ? { x: 1, y: 0, z: 0 } : { x: n.z / flat, y: 0, z: -n.x / flat };
    const v: Vec3 = { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x };
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    const lo = { ...o }, hi = { ...o };
    for (const p of verts) {
      lo.x = Math.min(lo.x, p.x); lo.y = Math.min(lo.y, p.y); lo.z = Math.min(lo.z, p.z);
      hi.x = Math.max(hi.x, p.x); hi.y = Math.max(hi.y, p.y); hi.z = Math.max(hi.z, p.z);
      const a = dot(p, u), b = dot(p, v);
      u0 = Math.min(u0, a); u1 = Math.max(u1, a);
      v0 = Math.min(v0, b); v1 = Math.max(v1, b);
    }
    const w = this.texels(u1 - u0);
    const h = this.texels(v1 - v0);
    const du = (u1 - u0) / (w - 1), dv = (v1 - v0) / (h - 1);

    // For each reach, the nearest solid to every texel's lookout point.
    let near: Float32Array | null = null;
    for (const s of this.around(lo, hi)) {
      // Where the solid is, seen from the face (its bounding box along n, u and v).
      const c = { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2, z: (s.min.z + s.max.z) / 2 };
      const e = { x: (s.max.x - s.min.x) / 2, y: (s.max.y - s.min.y) / 2, z: (s.max.z - s.min.z) / 2 };
      const half = (d: Vec3) => Math.abs(d.x) * e.x + Math.abs(d.y) * e.y + Math.abs(d.z) * e.z;
      const cn = dot(c, n) - base, en = half(n);
      if (cn + en < 0.01 || cn - en > FAR * 2) continue; // behind the face (or flush with it), or too far in front
      const cu = dot(c, u), eu = half(u) + FAR, cv = dot(c, v), ev = half(v) + FAR;
      const i0 = Math.max(0, Math.ceil((cu - eu - u0) / du)), i1 = Math.min(w - 1, Math.floor((cu + eu - u0) / du));
      const j0 = Math.max(0, Math.ceil((cv - ev - v0) / dv)), j1 = Math.min(h - 1, Math.floor((cv + ev - v0) / dv));
      if (i0 > i1 || j0 > j1) continue;
      if (!near) {
        near = new Float32Array(w * h * AO.reach.length);
        for (let k = 0; k < near.length; k++) near[k] = AO.reach[k % AO.reach.length];
      }
      for (let j = j0; j <= j1; j++) {
        const b = v0 + j * dv;
        for (let i = i0; i <= i1; i++) {
          const a = u0 + i * du;
          const x = u.x * a + v.x * b + n.x * base, y = u.y * a + v.y * b + n.y * base, z = u.z * a + v.z * b + n.z * base;
          for (let r = 0; r < AO.reach.length; r++) {
            const k = (j * w + i) * AO.reach.length + r, d = AO.reach[r];
            const sd = distanceTo(s, x + n.x * d, y + n.y * d, z + n.z * d);
            if (sd < near[k]) near[k] = sd;
          }
        }
      }
    }
    if (!near) return null;

    const light = new Uint8Array(w * h);
    let covered = false;
    for (let k = 0; k < light.length; k++) {
      let open = 0;
      for (let r = 0; r < AO.reach.length; r++) open += AO.weight[r] * (near[k * AO.reach.length + r] / AO.reach[r]);
      light[k] = Math.round(open * 255);
      if (light[k] < 250) covered = true;
    }
    if (!covered) return null;
    this.patches.push({ w, h, light });
    // Corners sit on the middles of the patch's outermost texels, so neighbours in the atlas never bleed in.
    return {
      patch: this.patches.length - 1,
      at: verts.map((p) => [0.5 + (du ? (dot(p, u) - u0) / du : 0), 0.5 + (dv ? (dot(p, v) - v0) / dv : 0)]),
    };
  }

  /**
   * Pack every patch into the atlas: tallest first, side by side in rows, which
   * wastes little. `uv` then turns a corner from face() into its second UV.
   */
  finish(): { tex: THREE.DataTexture; uv(patch: number, x: number, y: number): [number, number] } {
    const W = AO.atlasWidth;
    // Texel (0, 0) stays white: open faces, and meshes with nothing baked (moving solids), point at it.
    const at: ([number, number] | undefined)[] = [];
    let x = 1, y = 0, row = 1, rows = 1;
    const order = this.patches.map((_, i) => i).sort((a, b) => this.patches[b].h - this.patches[a].h);
    for (const i of order) {
      const p = this.patches[i];
      if (x + p.w > W) { x = 0; y += row; row = 0; }
      if (y + p.h > AO.atlasMaxHeight) { this.dropped++; continue; }
      at[i] = [x, y];
      x += p.w;
      row = Math.max(row, p.h);
      rows = Math.max(rows, y + row);
    }
    const data = new Uint8Array(W * rows).fill(255);
    this.patches.forEach((p, i) => {
      const a = at[i];
      if (a) for (let j = 0; j < p.h; j++) data.set(p.light.subarray(j * p.w, (j + 1) * p.w), (a[1] + j) * W + a[0]);
    });
    const tex = new THREE.DataTexture(data, W, rows, THREE.RedFormat);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.channel = 1; // the meshes' second UVs
    tex.needsUpdate = true;
    return { tex, uv: (i, px, py) => { const a = at[i]; return a ? [(a[0] + px) / W, (a[1] + py) / rows] : [0, 0]; } };
  }
}
