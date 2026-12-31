import * as THREE from 'three';
import { SHADOW, type ShadowMode } from '../config/graphics';
import type { MapDef } from '../sim/map';

/**
 * Mark everything lit under `root` as casting a shadow. Glowing and see-through
 * things cast none. Only the map receives them (`receive`): characters and
 * pickups stay as bright in the shade as in the sun, so nobody can hide there.
 */
export function castShadows(root: THREE.Object3D, receive = false): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshLambertMaterial) || o.material.transparent) return;
    o.castShadow = true;
    if (receive) o.receiveShadow = true;
  });
}

/**
 * The sun's shadow map. An arena fits in it whole, so it never moves. A parkour
 * course does not: there it follows the camera, in steps of one texel so that
 * edges do not crawl.
 */
export class SunShadow {
  private mode: ShadowMode = 'off';
  /** The light's own axes: across, up, and towards the sun. */
  private right: THREE.Vector3;
  private up: THREE.Vector3;
  private fixed = false;
  private half = SHADOW.maxHalf;
  private depth = SHADOW.depth;
  private middle = new THREE.Vector3();
  private ahead = new THREE.Vector3();

  constructor(private sun: THREE.DirectionalLight, private dir: THREE.Vector3) {
    this.right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    this.up = dir.clone().cross(this.right);
    sun.shadow.intensity = SHADOW.intensity;
    sun.shadow.radius = 0; // crisp edges, to go with the blocks
  }

  setMode(mode: ShadowMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.sun.castShadow = mode !== 'off';
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null; // (three.js makes the next one, at the new size)
    if (mode !== 'off') this.sun.shadow.mapSize.setScalar(SHADOW.size[mode]);
    this.fit();
  }

  /** Cover the whole map if it fits, or get ready to follow the camera. */
  setMap(map: MapDef): void {
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
    const p = new THREE.Vector3();
    for (const s of map.solids) {
      for (let i = 0; i < 8; i++) {
        p.set(i & 1 ? s.max.x : s.min.x, i & 2 ? s.max.y : s.min.y, i & 4 ? s.max.z : s.min.z);
        p.set(p.dot(this.right), p.dot(this.up), p.dot(this.dir));
        lo.min(p);
        hi.max(p);
      }
    }
    const half = Math.max(hi.x - lo.x, hi.y - lo.y) / 2 + 1;
    this.fixed = map.solids.length > 0 && half <= SHADOW.maxHalf;
    this.half = this.fixed ? half : SHADOW.maxHalf;
    this.depth = this.fixed ? (hi.z - lo.z) / 2 + 10 : SHADOW.depth;
    if (this.fixed) this.aim((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2);
    this.fit();
  }

  private fit(): void {
    const { shadow } = this.sun, c = shadow.camera;
    c.left = c.bottom = -this.half;
    c.right = c.top = this.half;
    c.near = 0;
    c.far = this.depth * 2;
    c.updateProjectionMatrix();
    shadow.bias = -SHADOW.bias / c.far;
    shadow.normalBias = (SHADOW.normalBias * this.half * 2) / shadow.mapSize.x;
  }

  /** Point the light at a spot given along its own axes. */
  private aim(x: number, y: number, z: number): void {
    this.sun.target.position.set(0, 0, 0).addScaledVector(this.right, x).addScaledVector(this.up, y).addScaledVector(this.dir, z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.dir, this.depth);
    this.sun.target.updateMatrixWorld();
  }

  /** Once a frame, before drawing. */
  update(camera: THREE.Camera): void {
    if (this.mode === 'off' || this.fixed) return;
    // Most of what you see is in front of you, so most of the map goes there.
    camera.getWorldDirection(this.ahead);
    this.middle.copy(camera.position).addScaledVector(this.ahead.setY(0), this.half * SHADOW.lead);
    const texel = (this.half * 2) / this.sun.shadow.mapSize.x;
    const snap = (v: number) => Math.round(v / texel) * texel;
    this.aim(snap(this.middle.dot(this.right)), snap(this.middle.dot(this.up)), snap(this.middle.dot(this.dir)));
  }
}
