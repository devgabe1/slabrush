import * as THREE from 'three';
import type { Vec3 } from '../core/vec';
import { Rng } from '../core/rng';

// The look of a match's dark zone from outside: blocky smoke boiling over the
// edges of its dark cover, so it reads as a cloud and not a box. Only looks:
// the cover and GameRenderer do the hiding, and these puffs are scenery.
//
// Each puff is a tumbling cube on the cover's sides or top. It swells, drifts up
// and shrinks away, then comes back at its spot. The ones on the wall are as thick
// as the cover and its colour, so its straight edges disappear under them; the
// ones further out are thin wisps. A zone's puffs are hidden while the camera
// is inside it (from there you look out, as before).

/** Puffs per square metre of the cover's sides and top. */
const SMOKE_PER_M2 = 0.4;
/** Most puffs on one zone (a huge zone still gets a ragged edge, just sparser). */
const SMOKE_MAX = 500;
/** How far a puff may sit outside the cover, in metres (thick ones stay within SMOKE_SOLID_OUT). */
const SMOKE_OUT = 0.9;
const SMOKE_SOLID_OUT = 0.25;
/** How far a puff rises over its life, in metres, and how long a life lasts, in seconds. */
const SMOKE_RISE = 0.7;
const SMOKE_LIFE: [number, number] = [3.5, 7];
/** How see-through the thin wisps are (0 clear, 1 solid). */
const SMOKE_WISP_OPACITY = 0.35;

type Puff = { x: number; y: number; z: number; size: number; life: number; phase: number; spin: number; tilt: number };

type ZoneSmoke = { min: Vec3; max: Vec3; meshes: THREE.InstancedMesh[]; puffs: Puff[][] };

export class Smoke {
  group = new THREE.Group();
  owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  private zones: ZoneSmoke[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();

  /** `color` and `opacity` are the cover's, which the thick puffs match. */
  constructor(boxes: { min: Vec3; max: Vec3 }[], color: number, opacity: number) {
    const cube = new THREE.BoxGeometry(1, 1, 1);
    // Lit, so a puff's faces shade like any other block; dark enough that its shadowed side matches the cover.
    const solid = new THREE.MeshLambertMaterial({ color: 0x2a2c31, emissive: color, transparent: true, opacity, depthWrite: false });
    const wisp = new THREE.MeshLambertMaterial({ color: 0x2a2c31, emissive: color, transparent: true, opacity: SMOKE_WISP_OPACITY, depthWrite: false });
    this.owned.push(cube, solid, wisp);

    boxes.forEach((b, zi) => {
      const rng = new Rng(0x5e0c3 + zi * 7919);
      const w = b.max.x - b.min.x, h = b.max.y - b.min.y, d = b.max.z - b.min.z;
      // the four sides and the top, each picked by its area
      const faces = [
        { area: d * h, at: () => [b.min.x, rng.range(b.min.y, b.max.y), rng.range(b.min.z, b.max.z)], out: [-1, 0, 0] },
        { area: d * h, at: () => [b.max.x, rng.range(b.min.y, b.max.y), rng.range(b.min.z, b.max.z)], out: [1, 0, 0] },
        { area: w * h, at: () => [rng.range(b.min.x, b.max.x), rng.range(b.min.y, b.max.y), b.min.z], out: [0, 0, -1] },
        { area: w * h, at: () => [rng.range(b.min.x, b.max.x), rng.range(b.min.y, b.max.y), b.max.z], out: [0, 0, 1] },
        { area: w * d, at: () => [rng.range(b.min.x, b.max.x), b.max.y, rng.range(b.min.z, b.max.z)], out: [0, 1, 0] },
      ];
      const total = faces.reduce((a, f) => a + f.area, 0);
      const count = Math.min(SMOKE_MAX, Math.max(24, Math.round(total * SMOKE_PER_M2)));
      const lists: Puff[][] = [[], []];
      for (let i = 0; i < count; i++) {
        let r = rng.next() * total, f = faces[0];
        for (const g of faces) { f = g; if ((r -= g.area) < 0) break; }
        const [x, y, z] = f.at();
        const isSolid = rng.next() < 0.6;
        const out = isSolid ? rng.range(-0.3, SMOKE_SOLID_OUT) : rng.range(0.1, SMOKE_OUT);
        const size = isSolid ? rng.range(0.7, 1.5) : rng.range(0.4, 1.0);
        lists[isSolid ? 0 : 1].push({
          x: x + f.out[0] * out, y: Math.max(b.min.y + size * 0.3, y + f.out[1] * out), z: z + f.out[2] * out,
          size, life: rng.range(SMOKE_LIFE[0], SMOKE_LIFE[1]), phase: rng.next(), spin: rng.range(-0.4, 0.4), tilt: rng.range(-0.5, 0.5),
        });
      }
      const meshes = [solid, wisp].map((mat, k) => {
        const mesh = new THREE.InstancedMesh(cube, mat, Math.max(1, lists[k].length));
        mesh.count = lists[k].length;
        mesh.frustumCulled = false; // puffs move; the zone is small next to the map
        this.group.add(mesh);
        return mesh;
      });
      this.zones.push({ min: b.min, max: b.max, meshes, puffs: lists });
    });
    this.update(0, null);
  }

  /** Move the puffs on, and hide a zone's while the camera is inside it. */
  update(time: number, cam: Vec3 | null): void {
    for (const z of this.zones) {
      const inside = !!cam && cam.x > z.min.x && cam.x < z.max.x && cam.y > z.min.y && cam.y < z.max.y && cam.z > z.min.z && cam.z < z.max.z;
      for (const mesh of z.meshes) mesh.visible = !inside;
      if (inside) continue;
      z.puffs.forEach((list, k) => {
        list.forEach((pf, i) => {
          const t = (time / pf.life + pf.phase) % 1;
          // swell in, hold, shrink away while rising (never quite gone, so the edge never shows bare)
          const grow = 0.35 + 0.65 * Math.sin(Math.PI * t);
          const sz = pf.size * grow;
          this.p.set(pf.x, pf.y + t * SMOKE_RISE, pf.z);
          this.e.set(pf.tilt, pf.phase * 6.28 + time * pf.spin, pf.tilt * 0.5);
          this.q.setFromEuler(this.e);
          this.s.set(sz, sz, sz);
          z.meshes[k].setMatrixAt(i, this.m.compose(this.p, this.q, this.s));
        });
        z.meshes[k].instanceMatrix.needsUpdate = true;
      });
    }
  }
}
