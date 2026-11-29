import * as THREE from 'three';
import type { Vec3 } from '../core/vec';
import { toBossFrame, type Boss } from '../sim/boss';

// THE CARILLON, drawn: a clock tower that came alive. It stands on top of its stone
// plinth (part of the arena) on a round turntable, so it turns on the plinth, never
// through it. Its front clock face is its face: two glowing eyes whose pupils follow
// the nearest player, its clock hands become heavy brass brows, its hub a nose (it glows
// once it opens, in TOCK), and below it a grinning mouth of brass teeth that gapes as it
// winds up an attack and roars open as the bell tolls. Clock faces on its other sides,
// clockwork gears turning on its flanks (faster each stage); in the belfry the bell hangs
// behind wooden shutters, gone in MIDNIGHT (the bell itself is then a weak spot), and it
// swings when it tolls. A slate spire and a weathervane on top.
//
// Its own frame, as three sees it: x right, y up from the floor, -z forward. The hit boxes
// are BossDef.parts (config/boss.ts); this fills them.

const PAL = {
  stone: 0x6a5e52, stoneDark: 0x4a4038, brick: 0x7a5a46, wood: 0x5a3e2a, slate: 0x3a3a4a,
  face: 0xe8dcc0, numeral: 0x2a2420, brass: 0xc89a3a, gold: 0xe0b040, eye: 0xffb030, hub: 0xffc04a, mouth: 0x1a1210,
};

/** A crafted boss model: what BossView needs to draw and animate it. */
export interface CustomBossModel {
  root: THREE.Group;
  /** `look`: where the nearest player is (in the world), for eyes that follow them. */
  update(b: Boss, time: number, warning: number, flash: boolean, look?: Vec3): void;
  dispose(): void;
}

const FACE_Y = 6.1, FACE_Z = -2.92;

export function buildCarillon(): CustomBossModel {
  const lit: THREE.MeshLambertMaterial[] = [], glow: { mat: THREE.MeshBasicMaterial; own: THREE.Color }[] = [];
  const L = (c: number) => { const m = new THREE.MeshLambertMaterial({ color: c, emissive: 0x000000 }); lit.push(m); return m; };
  const G = (c: number) => { const m = new THREE.MeshBasicMaterial({ color: c }); glow.push({ mat: m, own: new THREE.Color(c) }); return m; };
  const M = {
    stone: L(PAL.stone), stoneDark: L(PAL.stoneDark), brick: L(PAL.brick), wood: L(PAL.wood), slate: L(PAL.slate),
    face: L(PAL.face), numeral: L(PAL.numeral), brass: L(PAL.brass), gold: L(PAL.gold), mouth: L(PAL.mouth),
    eye: G(PAL.eye), hub: G(PAL.hub), pupil: new THREE.MeshBasicMaterial({ color: 0x140a04 }),
  };
  const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // ---- the turntable it stands on, on top of its plinth: round, so it turns without a seam
  const turntable = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.7, 24), M.stoneDark);
  turntable.position.y = 3.55;
  body.add(turntable);
  const band = new THREE.Mesh(new THREE.TorusGeometry(3.25, 0.12, 6, 24), M.brass);
  band.rotation.x = Math.PI / 2;
  band.position.y = 3.9;
  body.add(band);

  // ---- the tower: brick, with stone pilasters at the corners and bands of stone
  body.add(box(5.6, 4.4, 5.6, M.brick, 0, 6.1, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.add(box(0.7, 4.6, 0.7, M.stone, sx * 2.75, 6.1, sz * 2.75));
  body.add(box(6, 0.4, 6, M.stone, 0, 8.4, 0), box(6, 0.4, 6, M.stone, 0, 4.0, 0));

  // ---- clock faces on all four sides (the front one is its face)
  const faceGeo = new THREE.CylinderGeometry(2.05, 2.05, 0.25, 32);
  faceGeo.rotateX(Math.PI / 2);
  const sideHands: { hp: THREE.Group; mp: THREE.Group }[] = [];
  for (let side = 0; side < 4; side++) {
    const f = new THREE.Group();
    f.rotation.y = (side * Math.PI) / 2;
    body.add(f);
    const face = new THREE.Mesh(faceGeo, M.face);
    face.position.set(0, FACE_Y, FACE_Z);
    f.add(face);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.16, 6, 32), M.brass);
    rim.position.set(0, FACE_Y, FACE_Z - 0.1);
    f.add(rim);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, big = i % 3 === 0;
      const m = box(big ? 0.16 : 0.1, big ? 0.42 : 0.26, 0.06, M.numeral, Math.sin(a) * 1.78, FACE_Y + Math.cos(a) * 1.78, FACE_Z - 0.15);
      m.rotation.z = -a;
      f.add(m);
    }
    if (side === 0) continue; // (the front: its face, below)
    const hands = new THREE.Group();
    hands.position.set(0, FACE_Y, FACE_Z - 0.18);
    f.add(hands);
    const hp = new THREE.Group(), mp = new THREE.Group();
    hp.add(box(0.18, 1.1, 0.05, M.numeral, 0, 0.5, 0));
    mp.add(box(0.12, 1.6, 0.05, M.numeral, 0, 0.75, 0));
    hands.add(hp, mp);
    sideHands.push({ hp, mp });
  }

  // ---- its face, on the front clock face
  const face = new THREE.Group();
  face.position.set(0, FACE_Y, FACE_Z - 0.16);
  body.add(face);
  const eyes: { pupil: THREE.Mesh; ball: THREE.Mesh }[] = [];
  for (const sx of [-1, 1]) {
    face.add(box(1.05, 0.72, 0.08, M.mouth, sx * 0.78, 0.72, 0)); // the socket
    const ball = box(0.88, 0.56, 0.06, M.eye, sx * 0.78, 0.72, -0.05);
    face.add(ball);
    const pupil = box(0.26, 0.4, 0.05, M.pupil, sx * 0.78, 0.72, -0.1);
    face.add(pupil);
    eyes.push({ pupil, ball });
    // Its brows: the clock's own hands, heavy brass, slanting down to the middle: a scowl.
    const brow = box(1.25, 0.2, 0.1, M.brass, sx * 0.8, 1.2, -0.08);
    brow.rotation.z = sx * -0.32;
    face.add(brow);
  }
  // The nose: the hub (its weak spot once it opens), under a brass cap until then.
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.36, 16).rotateX(Math.PI / 2), M.hub);
  hub.position.set(0, 0, -0.12);
  face.add(hub);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.38, 16).rotateX(Math.PI / 2), M.brass);
  cap.position.set(0, 0, -0.13);
  face.add(cap);
  // The mouth: a dark grin, a row of brass teeth above and below, its corners turned up. It opens (scales) as it roars.
  const mouth = new THREE.Group();
  mouth.position.set(0, -0.95, 0);
  face.add(mouth);
  mouth.add(box(2.2, 0.5, 0.08, M.mouth, 0, 0, -0.02));
  for (const sx of [-1, 1]) {
    const corner = box(0.45, 0.3, 0.08, M.mouth, sx * 1.2, 0.18, -0.02);
    corner.rotation.z = sx * 0.6;
    mouth.add(corner);
  }
  const upper = new THREE.Group(), lower = new THREE.Group();
  mouth.add(upper, lower);
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.3;
    upper.add(box(0.2, 0.2, 0.06, M.brass, x, 0.17, -0.06));
    lower.add(box(0.2, 0.2, 0.06, M.brass, x, -0.17, -0.06));
  }

  // ---- clockwork gears on its flanks, turning
  const gears: THREE.Group[] = [];
  for (const sx of [-1, 1]) for (const [y, r, z] of [[5.3, 1.3, 0.6], [7.2, 0.9, -1]] as const) {
    const g = new THREE.Group();
    g.position.set(sx * 2.95, y, z);
    g.rotation.y = Math.PI / 2;
    body.add(g);
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 16).rotateX(Math.PI / 2), M.brass));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, t = box(0.3, 0.38, 0.3, M.brass, Math.cos(a) * (r + 0.14), Math.sin(a) * (r + 0.14), 0);
      t.rotation.z = a;
      g.add(t);
    }
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.3, r * 0.3, 0.4, 8).rotateX(Math.PI / 2), M.gold));
    g.userData.dir = (y > 6 ? -1 : 1) * sx;
    gears.push(g);
  }

  // ---- the belfry: four corner piers and a lintel; the bell inside; shutters in the arches until MIDNIGHT
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) body.add(box(0.9, 3.4, 0.9, M.stone, sx * 2.1, 10.3, sz * 2.1));
  body.add(box(5, 0.5, 5, M.stone, 0, 12.05, 0));
  body.add(box(4.6, 0.3, 4.6, M.stoneDark, 0, 8.75, 0));
  const bellPivot = new THREE.Group();
  bellPivot.position.set(0, 11.6, -0.2);
  body.add(bellPivot);
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.45, 2.3, 16, 1, true), M.gold);
  M.gold.side = THREE.DoubleSide;
  bell.position.y = -1.6;
  bellPivot.add(bell);
  bellPivot.add(box(1.4, 0.5, 1.4, M.gold, 0, -0.35, 0));
  const lip = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.14, 6, 16), M.gold);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = -2.75;
  bellPivot.add(lip);
  const clapper = box(0.32, 0.32, 0.32, M.hub, 0, -2.6, 0);
  bellPivot.add(clapper);
  const shutters = new THREE.Group();
  body.add(shutters);
  for (let side = 0; side < 4; side++) {
    const s = new THREE.Group();
    s.rotation.y = (side * Math.PI) / 2;
    shutters.add(s);
    for (let i = -2; i <= 2; i++) s.add(box(0.62, 2.6, 0.12, M.wood, i * 0.66, 10.2, -2.1));
  }

  // ---- roof and spire, a weathervane on top
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.9, 3, 4), M.slate);
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 13.8;
  body.add(roof);
  body.add(box(0.5, 1.6, 0.5, M.brass, 0, 15.9, 0));
  const vane = new THREE.Group();
  vane.position.y = 16.6;
  body.add(vane);
  vane.add(box(1.6, 0.08, 0.06, M.brass, 0.3, 0, 0), box(0.4, 0.4, 0.06, M.brass, 1.05, 0, 0));

  let gape = 0;
  return {
    root,
    update(b, time, warning, flash, look) {
      const stage = b.stage, toll = b.attack === 'toll';
      for (const m of lit) m.emissive.setRGB(flash ? 0.85 : warning * 0.22, flash ? 0.85 : warning * 0.12, flash ? 0.85 : 0);
      const blaze = 0.8 + 0.2 * Math.sin(time * 5) + warning * 0.9 * (0.6 + 0.4 * Math.sin(time * 26));
      for (const g of glow) g.mat.color.copy(g.own).multiplyScalar(flash ? 1.6 : blaze);
      for (const g of gears) g.rotation.z += 0.012 * (1 + stage) * (g.userData.dir as number);
      for (const h of sideHands) { h.mp.rotation.z = -time * 0.5; h.hp.rotation.z = -time * 0.04; }
      // Its eyes follow the nearest player: the pupils slide towards them (it turns its whole self to them too).
      if (look) {
        const l = toBossFrame(b, look), eyeY = FACE_Y, dist = Math.max(1, Math.hypot(l.x, l.z));
        const px = Math.max(-0.26, Math.min(0.26, (-l.x / Math.max(1, l.z)) * 0.5)); // (three's x runs the other way round its face)
        const py = Math.max(-0.11, Math.min(0.11, ((l.y + 1.5 - eyeY) / dist) * 0.5));
        eyes.forEach((e, i) => e.pupil.position.set((i ? 1 : -1) * 0.78 - px, 0.72 + py, -0.1));
      }
      // The mouth gapes as a move winds up, and roars wide as the bell tolls.
      const want = toll ? 0.4 + warning * 1.4 : warning * 0.8;
      gape += (want - gape) * 0.2;
      upper.position.y = gape * 0.18;
      lower.position.y = -gape * 0.3;
      mouth.children[0].scale.y = 1 + gape * 1.6;
      hub.visible = stage >= 1;
      cap.visible = stage < 1;
      shutters.visible = stage < 2;
      bellPivot.rotation.x = toll ? Math.sin(time * 7) * 0.45 * warning : Math.sin(time * 1.3) * 0.03;
      clapper.position.z = toll ? Math.sin(time * 7 + 0.6) * 0.5 * warning : 0;
      vane.rotation.y = Math.sin(time * 0.4) * 1.5;
    },
    dispose() {
      root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    },
  };
}
