import * as THREE from 'three';

// The STORMWING, drawn. Built of blocks and low-poly spikes like everything else in
// the game, but layered so it reads as a predator: a heavy armoured breast, a
// hooked beak under a brow that shades its glowing slit eyes, a swept crest, a
// ridge of charged spines down its back, wings of fanned feathers that bend at the
// elbow, a fan of tail plumes and taloned feet. Storm-charge glows cyan along its
// feather tips and spines, and lightning flickers between its wingtips, building
// up whenever it is about to strike.
//
// Its stages change it (`transformStorm`). THUNDERHEAD: its crest and the spines
// down its back grow long and charged, and its feathers go dark as a thundercloud.
// EYE OF THE STORM: the storm turns violet, its eyes burn, the plates of its breast
// part round its heart, and a ring of storm-shards wheels round it.
//
// It changes into each stage inside a storm (`morphStorm`): it climbs, wraps its
// wings round itself and spins while a cloud closes in round it and lightning
// strikes down into it from the sky; then the cloud blows apart and it bursts out,
// wings flung wide (the poses are partAt's).
//
// Measurements are in its own frame as three sees it: x to its right, y up, and
// -z forward (its beak points down -z). The middle of its body is the origin, as
// the sim's Boss.pos is. The hit boxes (BossDef.parts in config/boss.ts) are what
// shots are tested against; this is drawn to fill them: the wings span the same
// x as their boxes, the head and beak sit where theirs are.

const PAL = {
  body: 0x2c3448, // storm-slate, near black
  plate: 0x46526c, // armour plates on the breast and shoulders: a shade lighter, so the shapes read
  feather: 0x222b3e, // wing and tail feathers
  under: 0x55668a, // their paler undersides (what you see from the ground)
  beak: 0x8c7e58, // old, dark bone
  beakTip: 0x2a2620,
  claw: 0x1a1714,
  shin: 0xa8945e,
  charge: 0x7fe8ff, // storm charge: feather tips, spines, crest
  eye: 0xe8fbff,
};

/** A wing's moving pieces: the shoulder joint (raised and swept), the elbow (flexed), and its glowing tips. */
export interface StormWing {
  shoulder: THREE.Group;
  elbow: THREE.Group;
}

export interface StormwingModel {
  root: THREE.Group;
  /** Turned as a whole for a dive (nose down) and a perch (upright). */
  pose: THREE.Group;
  wings: [StormWing, StormWing]; // left, right
  head: THREE.Group;
  tail: THREE.Group;
  heart: THREE.Mesh;
  /** Lit materials: they flash white when it is hit. */
  lit: THREE.MeshLambertMaterial[];
  /** Glowing materials (storm charge): they flare before it strikes. */
  glow: THREE.MeshBasicMaterial[];
  /** Lightning between its wingtips (rebuilt each frame by `arcs`). */
  arcs: THREE.LineSegments;
  /** The wingtips in the root's frame, for the arcs. */
  tips: [THREE.Object3D, THREE.Object3D];
  /** What its stages change: the spines and crest that grow, the breast plates that part, the shards that wheel round it. */
  spines: THREE.Object3D[];
  plates: THREE.Mesh[];
  shards: THREE.Group;
  /** Changing form: the storm cloud that closes round it, and the lightning striking down into it. */
  cocoon: THREE.Group;
  strikes: THREE.LineSegments;
}

export function buildStormwing(): StormwingModel {
  const lit: THREE.MeshLambertMaterial[] = [];
  const glow: THREE.MeshBasicMaterial[] = [];
  const spines: THREE.Object3D[] = [], plates: THREE.Mesh[] = [];
  // (Each lit material keeps a faint glow of its own in `userData.base`, so the bird reads against a dark sky from below.)
  const litMat = (color: number) => {
    const m = new THREE.MeshLambertMaterial({ color, emissive: 0x000000 });
    m.userData.base = new THREE.Color(color).multiplyScalar(color === PAL.beak || color === PAL.shin ? 0.06 : 0.12); // (bone glows less)
    lit.push(m);
    return m;
  };
  const glowMat = (color: number) => { const m = new THREE.MeshBasicMaterial({ color }); glow.push(m); return m; };
  const M = {
    body: litMat(PAL.body), plate: litMat(PAL.plate), feather: litMat(PAL.feather), under: litMat(PAL.under),
    beak: litMat(PAL.beak), beakTip: litMat(PAL.beakTip), claw: litMat(PAL.claw), shin: litMat(PAL.shin),
    charge: glowMat(PAL.charge), eye: glowMat(PAL.eye),
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    return m;
  };
  /** A four-sided spike, its base at the origin, pointing along +y (turn it where it should point). */
  const spike = (r: number, len: number, mat: THREE.Material) => {
    const geo = new THREE.ConeGeometry(r, len, 4);
    geo.translate(0, len / 2, 0);
    geo.rotateY(Math.PI / 4);
    return new THREE.Mesh(geo, mat);
  };

  const root = new THREE.Group();
  const pose = new THREE.Group();
  root.add(pose);

  // ---- body: a deep keel of a breast, plated, tapering to the tail
  const body = new THREE.Group();
  pose.add(body);
  body.add(box(2.2, 1.9, 3.6, M.body, 0, 0, 0));
  body.add(box(1.7, 1.2, 1.4, M.body, 0, -0.1, 2.3)); // the narrowing towards the tail
  const keel = box(1.6, 1.6, 1.6, M.plate, 0, -0.35, -1.45);
  keel.rotation.x = 0.55; // the breast juts forward and down, like a prow
  body.add(keel);
  for (let i = 0; i < 4; i++) {
    // Overlapping armour plates down the breast.
    const p = box(1.9 - i * 0.2, 0.32, 0.5, M.plate, 0, 0.45 - i * 0.38, -1.95 + i * 0.18);
    p.rotation.x = 0.35;
    p.userData.x = 0;
    body.add(p);
    plates.push(p);
  }
  for (const s of [-1, 1]) {
    // Heavy shoulders where the wings join.
    const sh = box(1.1, 0.9, 1.6, M.plate, s * 1.15, 0.55, -0.4);
    sh.rotation.z = s * -0.25;
    body.add(sh);
  }
  // A ridge of charged spines down the back.
  for (let i = 0; i < 6; i++) {
    const sp = spike(0.16 - i * 0.015, 0.75 - i * 0.07, i % 2 ? M.plate : M.charge);
    sp.position.set(0, 0.92, -1.1 + i * 0.6);
    sp.rotation.x = 0.75; // raked back
    body.add(sp);
    spines.push(sp);
  }
  // Its heart (the last stage's weak spot): a storm-crystal in the breast, bared when the plates part.
  const heartGeo = new THREE.OctahedronGeometry(0.62);
  const heart = new THREE.Mesh(heartGeo, glowMat(0xbaf4ff));
  heart.position.set(0, -0.1, -2.15);
  heart.visible = false;
  body.add(heart);

  // ---- neck and head
  const neck = box(1.1, 1.1, 1.3, M.body, 0, 0.55, -2.1);
  neck.rotation.x = -0.45;
  body.add(neck);
  const head = new THREE.Group();
  head.position.set(0, 0.9, -2.7);
  pose.add(head);
  head.add(box(1.35, 1.15, 1.5, M.body, 0, 0, 0));
  head.add(box(1.5, 0.35, 0.9, M.plate, 0, 0.5, -0.35)); // the brow: a heavy shelf over the eyes
  for (const s of [-1, 1]) {
    head.add(box(0.42, 0.18, 0.1, M.eye, s * 0.42, 0.2, -0.78)); // slit eyes, glowing under the brow
    const eyeGlow = box(0.7, 0.36, 0.04, glowMat(0x2a8cb8), s * 0.42, 0.2, -0.76); // a cold halo round each
    head.add(eyeGlow);
    head.add(box(0.2, 0.5, 0.9, M.plate, s * 0.68, -0.05, 0.1)); // cheek plates
  }
  // The crest: spines swept back off the crown, the longest in the middle, tipped with charge.
  for (let i = -2; i <= 2; i++) {
    const len = 1.5 - Math.abs(i) * 0.3;
    const sp = spike(0.13, len, M.plate);
    sp.position.set(i * 0.25, 0.6, 0.25);
    sp.rotation.set(1.15, 0, i * -0.22);
    head.add(sp);
    spines.push(sp);
    const tip = spike(0.07, 0.35, M.charge);
    tip.position.set(0, len, 0);
    sp.add(tip);
  }
  // The beak: a raptor's, deep at the base and tapering to a hook, over a slimmer lower bill.
  const bill = spike(0.42, 1.15, M.beak); // the upper bill, short and deep, pointing forward (-z) and down
  bill.scale.set(0.72, 1, 1.25); // narrower than it is deep
  bill.position.set(0, 0.12, -0.7);
  bill.rotation.x = -1.78;
  head.add(bill);
  const hook = spike(0.17, 0.6, M.beakTip); // the hooked tip, curling hard down
  hook.position.set(0, -0.02, -1.72);
  hook.rotation.x = -2.75;
  head.add(hook);
  const lower = spike(0.22, 0.8, M.beak); // the lower bill
  lower.scale.set(0.8, 1, 0.7);
  lower.position.set(0, -0.3, -0.7);
  lower.rotation.x = -1.5;
  head.add(lower);
  head.add(box(0.12, 0.06, 0.4, M.beakTip, 0, -0.15, -0.95)); // the dark gape between them

  // ---- wings: from the shoulder an inner arm (with its secondaries), bending at the elbow into
  // the outer hand (with the long primaries). Built for the right side; the left is its mirror.
  const tips: THREE.Object3D[] = [];
  const wing = (side: number): StormWing => {
    const mirror = new THREE.Group();
    mirror.scale.x = side;
    mirror.position.set(side * 1.25, 0.55, -0.3);
    pose.add(mirror);
    const shoulder = new THREE.Group();
    mirror.add(shoulder);
    shoulder.add(box(2.6, 0.48, 1.1, M.feather, 1.3, 0, -0.25)); // the arm, thick at the shoulder...
    shoulder.add(box(2.5, 0.14, 1.5, M.under, 1.3, -0.24, 0.2)); // ...its pale underside
    for (let i = 0; i < 6; i++) {
      // Coverts: a row of short overlapping feathers along the top of the arm, ragged at the back edge.
      const c = box(0.5, 0.12, 0.9 + (i % 2) * 0.25, M.plate, 0.3 + i * 0.42, 0.26, 0.25);
      c.rotation.y = 0.04 * i;
      shoulder.add(c);
    }
    for (let i = 0; i < 6; i++) {
      // Secondaries: broad blades hanging back off the arm.
      const len = 2.1 + (i % 2) * 0.2;
      const f = box(0.6, 0.08, len, i % 2 ? M.feather : M.under, 0.3 + i * 0.44, -0.08, 0.2 + len / 2);
      f.rotation.y = 0.04 * i;
      shoulder.add(f);
      shoulder.add(box(0.42, 0.09, 0.25, M.charge, f.position.x, -0.08, 0.2 + len - 0.05));
    }
    const elbow = new THREE.Group();
    elbow.position.set(2.55, 0, -0.25);
    shoulder.add(elbow);
    elbow.add(box(2.4, 0.34, 0.75, M.feather, 1.2, 0, 0)); // the hand
    for (let i = 0; i < 4; i++) elbow.add(box(0.5, 0.1, 0.7, M.plate, 0.3 + i * 0.55, 0.2, 0.1)); // its coverts
    const spur = spike(0.12, 0.6, M.charge); // a charged spur at the wrist
    spur.position.set(0.1, 0.12, -0.35);
    spur.rotation.x = -1.4;
    elbow.add(spur);
    for (let i = 0; i < 8; i++) {
      // Primaries: long blades fanning back and out from the hand, the outermost the longest and swept furthest.
      const len = 2.2 + i * 0.28;
      const pivot = new THREE.Group();
      pivot.position.set(0.2 + i * 0.3, -0.04, 0.15);
      pivot.rotation.y = 0.1 + i * 0.15; // (turning +y swings a blade from straight back out towards the tip)
      elbow.add(pivot);
      const blade = box(0.56, 0.07, len, i % 2 ? M.feather : M.under, 0, 0, len / 2);
      pivot.add(blade);
      const tip = box(0.46, 0.09, 0.42, M.charge, 0, 0, len - 0.14);
      pivot.add(tip);
      if (i === 7) tips.push(tip);
    }
    return { shoulder, elbow };
  };
  const wings: [StormWing, StormWing] = [wing(-1), wing(1)];

  // ---- tail: a fan of long plumes off the rump, tipped with charge
  const tail = new THREE.Group();
  tail.position.set(0, 0.1, 2.9);
  pose.add(tail);
  for (let i = -3; i <= 3; i++) {
    const len = 2.6 - Math.abs(i) * 0.25;
    const pivot = new THREE.Group();
    pivot.rotation.y = i * 0.17;
    tail.add(pivot);
    pivot.add(box(0.42, 0.07, len, Math.abs(i) % 2 ? M.feather : M.under, 0, 0, len / 2));
    pivot.add(box(0.34, 0.09, 0.4, M.charge, 0, 0, len - 0.15));
  }

  // ---- legs: feathered thighs, bone shins, three hooked talons forward and one back
  for (const s of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(s * 0.6, -0.8, -0.2);
    pose.add(leg);
    leg.add(box(0.55, 0.75, 0.7, M.body, 0, -0.15, 0));
    leg.add(box(0.26, 0.6, 0.26, M.shin, 0, -0.75, -0.05));
    for (let k = -1; k <= 1; k++) {
      const c = spike(0.08, 0.55, M.claw);
      c.position.set(k * 0.16, -1.05, -0.1);
      c.rotation.set(-1.9, k * 0.3, 0); // hooked forward and down
      leg.add(c);
    }
    const back = spike(0.08, 0.4, M.claw);
    back.position.set(0, -1.02, 0.12);
    back.rotation.x = 1.9;
    leg.add(back);
  }

  // ---- lightning between the wingtips
  const arcGeo = new THREE.BufferGeometry();
  arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_POINTS * 2 * 3 * 2), 3));
  const arcs = new THREE.LineSegments(arcGeo, new THREE.LineBasicMaterial({ color: 0xd8f8ff, transparent: true, opacity: 0.9 }));
  arcs.frustumCulled = false;
  root.add(arcs);

  // ---- storm-shards: crystals of charge that wheel round it in its last stage
  const shards = new THREE.Group();
  shards.visible = false;
  root.add(shards);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.32 + (i % 3) * 0.1), glowMat(0xd8c8ff));
    c.scale.y = 1.8;
    c.position.set(Math.cos(a) * 7.5, (i % 2 ? 0.8 : -0.6), Math.sin(a) * 7.5);
    shards.add(c);
  }

  // ---- changing form: a storm cloud of tumbling blocks, and bolts from the sky
  const cocoon = new THREE.Group();
  cocoon.visible = false;
  root.add(cocoon);
  for (let i = 0; i < COCOON; i++) {
    const s = 1.4 + ((i * 37) % 10) * 0.12;
    const c = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.7, s), new THREE.MeshLambertMaterial({ color: i % 3 ? 0x2a3048 : 0x3c4460, emissive: 0x0a0c18, transparent: true, opacity: 0.92 }));
    // (spread over a sphere: a golden-angle spiral)
    const y = 1 - (2 * (i + 0.5)) / COCOON, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    c.userData.dir = new THREE.Vector3(Math.cos(a) * r, y * 0.8, Math.sin(a) * r);
    c.rotation.set(i, i * 2, 0);
    cocoon.add(c);
  }
  const strikeGeo = new THREE.BufferGeometry();
  strikeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STRIKES * STRIKE_POINTS * 2 * 3), 3));
  const strikes = new THREE.LineSegments(strikeGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 }));
  strikes.frustumCulled = false;
  strikes.visible = false;
  root.add(strikes);

  return { root, pose, wings, head, tail, heart, lit, glow, arcs, tips: [tips[0], tips[1]], spines, plates, shards, cocoon, strikes };
}

const ARC_POINTS = 9;
/** Changing form: blocks in its storm cloud, bolts striking down into it at once and the points in each. */
const COCOON = 56, STRIKES = 3, STRIKE_POINTS = 10;
/** The cloud's radius (m) closed round it, and how far it blows out. */
const COCOON_IN = 4.6, COCOON_OUT = 26;

/**
 * Changing form (`k`: 0..1 through it, below 0 when it is not): it climbs and spins inside a storm cloud
 * that closes round it while lightning strikes down into it (cyan going into THUNDERHEAD, violet into EYE
 * OF THE STORM); just after the switch the cloud blows outward and fades and it is facing you again.
 */
export function morphStorm(m: StormwingModel, k: number, stage: number, time: number, rand: () => number): void {
  m.cocoon.visible = m.strikes.visible = false;
  m.pose.rotation.y = 0;
  if (k < 0) return;
  const close = Math.min(1, k / 0.3), sw = 0.5, blow = k < sw ? 0 : Math.min(1, (k - sw) / 0.3);
  const ease = (v: number) => v * v * (3 - 2 * v);
  // Climbing into it and spinning, three turns, slowing to face front again by the switch.
  const turn = ease(Math.min(1, k / sw));
  m.pose.rotation.y = turn * Math.PI * 6;
  m.pose.position.y += 3.5 * Math.sin(Math.min(1, k / sw) * Math.PI * 0.5) * (1 - blow);
  // The cloud: in from far round it, churning; then blown apart.
  m.cocoon.visible = blow < 1;
  const radius = blow > 0 ? COCOON_IN + (COCOON_OUT - COCOON_IN) * ease(blow) : COCOON_OUT - (COCOON_OUT - COCOON_IN) * ease(close);
  m.cocoon.rotation.y = -time * (1.5 + close * 2.5);
  m.cocoon.position.y = m.pose.position.y;
  m.cocoon.children.forEach((c, i) => {
    const d = c.userData.dir as THREE.Vector3, wob = 1 + 0.08 * Math.sin(time * 5 + i);
    c.position.copy(d).multiplyScalar(radius * wob);
    c.rotation.x += 0.03; c.rotation.z += 0.02;
    const mat = (c as THREE.Mesh).material as THREE.MeshLambertMaterial;
    mat.opacity = 0.92 * Math.min(close * 1.5, 1) * (1 - blow);
    // (lit from within by the lightning: brighter as it is struck)
    const lit = k < sw && rand() < 0.15 ? 0.35 : 0;
    mat.emissive.setRGB(0.04 + lit * (stage >= 2 ? 0.8 : 0.5), 0.05 + lit * (stage >= 2 ? 0.6 : 0.9), 0.09 + lit);
  });
  // Lightning striking down into it from the sky, more of it as the cloud closes; one great bolt at the switch.
  const pour = k > 0.12 && k < sw + 0.03;
  m.strikes.visible = pour && rand() < 0.45 + 0.5 * close;
  if (!m.strikes.visible) return;
  (m.strikes.material as THREE.LineBasicMaterial).color.setHex(stage >= 2 ? 0xe0c8ff : 0xd8f8ff);
  const pos = m.strikes.geometry.getAttribute('position') as THREE.BufferAttribute;
  let n = 0;
  const bolts = k > sw - 0.06 ? STRIKES : 1 + Math.floor(rand() * STRIKES);
  for (let s = 0; s < STRIKES; s++) {
    let px = (rand() - 0.5) * 14, py = 32, pz = (rand() - 0.5) * 14;
    for (let i = 1; i <= STRIKE_POINTS; i++) {
      const f = i / STRIKE_POINTS, last = i === STRIKE_POINTS;
      const tx = last ? 0 : px * (1 - f) + (rand() - 0.5) * 2.4, ty = 32 * (1 - f) + m.pose.position.y, tz = last ? 0 : pz * (1 - f) + (rand() - 0.5) * 2.4;
      const on = s < bolts ? 1 : 0;
      pos.setXYZ(n++, px * on, py * on, pz * on);
      pos.setXYZ(n++, tx * on, ty * on, tz * on);
      px = tx; py = ty; pz = tz;
    }
  }
  pos.needsUpdate = true;
}

/** The colours its stages turn it: feathers dark as a thundercloud, then a storm gone violet. */
const CLOUD = new THREE.Color(0x14182a), VIOLET = new THREE.Color(0xc8a8ff), BURN = new THREE.Color(0xff5ad8);

/**
 * Its look at this `form` (0..2, easing between stages): `cloud` (0..1) how far into
 * THUNDERHEAD, `eye` how far into EYE OF THE STORM. Recolours its materials (each keeps its
 * first colour in `userData.own`), grows its spines, parts its plates and wheels its shards.
 */
export function transformStorm(m: StormwingModel, cloud: number, eye: number, time: number): void {
  for (const mat of m.lit) {
    const own = (mat.userData.ownColor ??= mat.color.clone()) as THREE.Color;
    mat.color.copy(own).lerp(CLOUD, cloud * 0.55);
  }
  for (const mat of m.glow) {
    const hex = (mat.userData.own ??= mat.color.getHex()) as number;
    // (the eyes burn magenta, everything else goes violet)
    mat.userData.tint = new THREE.Color(hex).lerp(hex === PAL.eye ? BURN : VIOLET, eye).getHex();
  }
  for (const s of m.spines) s.scale.set(1 + cloud * 0.3, 1 + cloud * 0.7, 1 + cloud * 0.3);
  m.plates.forEach((p, i) => {
    // The breast plates part to the sides round its heart, alternately.
    p.position.x = (i % 2 ? 1 : -1) * eye * 0.55;
    p.rotation.z = (i % 2 ? -1 : 1) * eye * 0.4;
  });
  m.shards.visible = eye > 0.02;
  m.shards.scale.setScalar(eye);
  m.shards.rotation.y = time * 0.9;
  m.shards.children.forEach((c, i) => { c.rotation.y = time * 3 + i; c.position.y = Math.sin(time * 2 + i) * 0.9; });
}

/**
 * Lightning: two jagged arcs from each wingtip curving in over its back (a new shape every
 * call, so it flickers), shown while `strength` (0..1) is up. Positions are in the root's frame.
 */
export function drawArcs(m: StormwingModel, strength: number, rand: () => number): void {
  m.arcs.visible = strength > 0.05 && rand() < 0.35 + strength * 0.6;
  if (!m.arcs.visible) return;
  m.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(m.root.matrixWorld).invert();
  const a = new THREE.Vector3().setFromMatrixPosition(m.tips[0].matrixWorld).applyMatrix4(inv);
  const b = new THREE.Vector3().setFromMatrixPosition(m.tips[1].matrixWorld).applyMatrix4(inv);
  const pos = m.arcs.geometry.getAttribute('position') as THREE.BufferAttribute;
  let n = 0;
  const jag = 0.35 + strength * 0.6;
  for (const [from, to] of [[a, b], [b, a]] as const) {
    let prev = from.clone();
    for (let i = 1; i <= ARC_POINTS; i++) {
      const k = i / ARC_POINTS;
      const p = from.clone().lerp(to, k);
      p.y += Math.sin(k * Math.PI) * 2.2; // arching up over its back
      if (i < ARC_POINTS) { p.x += (rand() - 0.5) * jag * 2; p.y += (rand() - 0.5) * jag; p.z += (rand() - 0.5) * jag * 2; }
      pos.setXYZ(n++, prev.x, prev.y, prev.z);
      pos.setXYZ(n++, p.x, p.y, p.z);
      prev = p;
    }
  }
  pos.needsUpdate = true;
  (m.arcs.material as THREE.LineBasicMaterial).opacity = 0.45 + 0.5 * strength;
}
