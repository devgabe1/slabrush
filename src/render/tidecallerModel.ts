import * as THREE from 'three';
import { BOSSES } from '../config/boss';
import { MORPH_SWITCH, morphK, morphPhases, partAt, type Boss } from '../sim/boss';
import { formIn, type CustomBossModel } from './carillonModel';

// The TIDECALLER, drawn: a sea serpent rising out of its pool. Its neck is a chain of
// scaled segments laid along a curve through the very points its hit boxes are at
// (partAt), so it rears back before a bite and lies stretched along the floor after
// one exactly where you can hit it. Dark teal scales over a pale banded belly, glowing
// fins down its back, a heavy head with swept horns and fin-frills, burning eyes and a
// jaw of teeth that gapes as it bites; in its last stage a lure glows on a stalk over
// its brow. Before its jet, a sac in its throat swells and glows (its hit box: shoot it).
// Swimming through the flood it runs low, only its back and head above the water. A
// ring of ripples where it breaks the water. Under water, it is not drawn.
//
// Its stages change it. HIGH TIDE: glowing spots light up down its neck and its fins
// grow tall. MAELSTROM: its scales go black as the deep, its belly bands and eyes
// burn, a second pair of horns sweeps up, and a whirlpool turns round it.
//
// It changes into each stage inside a waterspout: it coils down low (partAt) as a
// twisting column of water rises out of its pool round it and swallows it, spray
// spiralling up the sides; at the switch the spout collapses, water falling away
// all round in a splash, and it rears up out of it, roaring (the spout is clear
// sea-green going into HIGH TIDE, dark and churning going into MAELSTROM).

const PAL = { scale: 0x1e5a5a, scaleDark: 0x123a3c, belly: 0x9ac8b0, fin: 0x3ae8c8, horn: 0xd8d0b0, eye: 0xd8fff0, tooth: 0xf0ecdc, mouth: 0x3a0e14 };
/** MAELSTROM's colours: scales black as the deep, a belly and eyes that burn. */
const ABYSS = new THREE.Color(0x061418), BELLY_GLOW = new THREE.Color(0x4affd0), EYE_BURN = new THREE.Color(0xff3a3a);
const BELLY_HALO = BELLY_GLOW.clone().multiplyScalar(0.5);
const SEGMENTS = 14;
/** Changing form: the waterspout's height and radius (m), and the spray drops spiralling up it. */
const SPOUT_HEIGHT = 15, SPOUT_RADIUS = 3.6, SPRAY = 48;
const AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_Z = new THREE.Vector3(0, 0, 1);

export function buildTidecaller(): CustomBossModel {
  const lit: THREE.MeshLambertMaterial[] = [], glow: { mat: THREE.MeshBasicMaterial; own: THREE.Color }[] = [];
  const L = (c: number) => { const m = new THREE.MeshLambertMaterial({ color: c, emissive: 0x000000 }); m.userData.base = new THREE.Color(c).multiplyScalar(0.12); lit.push(m); return m; };
  const G = (c: number) => { const m = new THREE.MeshBasicMaterial({ color: c }); glow.push({ mat: m, own: new THREE.Color(c) }); return m; };
  const M = { scale: L(PAL.scale), scaleDark: L(PAL.scaleDark), belly: L(PAL.belly), horn: L(PAL.horn), tooth: L(PAL.tooth), mouth: L(PAL.mouth), fin: G(PAL.fin), eye: G(PAL.eye) };
  const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const spike = (r: number, len: number, m: THREE.Material) => {
    const geo = new THREE.ConeGeometry(r, len, 4);
    geo.translate(0, len / 2, 0);
    return new THREE.Mesh(geo, m);
  };
  const root = new THREE.Group();

  // ---- the neck: segments, each a scaled block with a belly plate and a dorsal fin
  const segs: THREE.Group[] = [], fins: THREE.Mesh[] = [], spots: THREE.Mesh[] = [];
  const spotMat = G(0x8affe8);
  for (let i = 0; i < SEGMENTS; i++) {
    const k = i / (SEGMENTS - 1), w = 2.5 - k * 0.7;
    const g = new THREE.Group();
    root.add(g);
    g.add(box(w, w * 0.92, 1.05, i % 2 ? M.scale : M.scaleDark));
    g.add(box(w * 0.7, 0.2, 0.95, M.belly, 0, -w * 0.46, 0)); // belly plate (on the underside of the curve)
    const fin = spike(0.18, 0.7 + (1 - Math.abs(k - 0.5)) * 0.5, M.fin);
    fin.position.set(0, w * 0.46, 0);
    fin.rotation.x = -0.5;
    g.add(fin);
    fins.push(fin);
    // Glowing spots down its flanks (HIGH TIDE on).
    if (i % 2 === 0) for (const sx of [-1, 1]) {
      const spot = box(0.06, 0.34, 0.34, spotMat, sx * (w / 2 + 0.02), 0.1, 0);
      g.add(spot);
      spots.push(spot);
    }
    segs.push(g);
  }

  // ---- the head
  const head = new THREE.Group();
  root.add(head);
  head.add(box(2.4, 1.5, 3.2, M.scale, 0, 0.15, -0.2)); // skull
  head.add(box(2, 0.9, 1.6, M.scale, 0, 0.05, -2.2)); // snout
  for (const sx of [-1, 1]) {
    head.add(box(0.5, 0.35, 1.6, M.scaleDark, sx * 0.85, 0.95, -0.6)); // brow ridges
    head.add(box(0.45, 0.22, 0.1, M.eye, sx * 0.85, 0.65, -1.42)); // eyes, burning under them
    const horn = spike(0.25, 2, M.horn);
    horn.position.set(sx * 0.8, 0.9, 0.6);
    horn.rotation.set(1.9, 0, sx * -0.35); // swept back
    head.add(horn);
    for (let f = 0; f < 3; f++) {
      // Fin-frills fanning from the jaw hinge.
      const fr = box(0.08, 0.5, 1.2 - f * 0.2, M.fin, sx * (1.25 + f * 0.08), 0.1 - f * 0.35, 0.6);
      fr.rotation.set(0.35 * f, 0, sx * (0.5 + f * 0.25));
      head.add(fr);
    }
  }
  // A second pair of horns, sweeping up off the brow (MAELSTROM).
  const horns2: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const horn = spike(0.2, 1.6, M.horn);
    horn.position.set(sx * 0.55, 1.05, -0.4);
    horn.rotation.set(0.9, 0, sx * -0.6);
    head.add(horn);
    horns2.push(horn);
  }
  // The jaw, hinged at the back; teeth along the upper and lower jaw.
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.55, 0.6);
  head.add(jaw);
  jaw.add(box(1.8, 0.45, 3.4, M.scaleDark, 0, -0.1, -1.6));
  jaw.add(box(1.4, 0.12, 3, M.mouth, 0, 0.14, -1.6)); // the inside of its mouth
  for (let i = 0; i < 6; i++) {
    for (const sx of [-1, 1]) {
      const lo = spike(0.08, 0.35, M.tooth);
      lo.position.set(sx * 0.7, 0.12, -0.4 - i * 0.5);
      jaw.add(lo);
      const up = spike(0.08, 0.35, M.tooth);
      up.position.set(sx * 0.75, -0.38, -1.1 - i * 0.42);
      up.rotation.x = Math.PI;
      head.add(up);
    }
  }
  // The lure (its last stage's weak spot): a glowing orb on a stalk over the brow.
  const lure = new THREE.Group();
  head.add(lure);
  const stalk = box(0.12, 1.4, 0.12, M.scaleDark, 0, 1.4, -0.4);
  stalk.rotation.x = 0.4;
  lure.add(stalk);
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), G(0xb8fff0));
  orb.position.set(0, 2.1, -0.75);
  lure.add(orb);

  // ---- its throat sac, swelling before a jet (where its 'sac' hit box is)
  const sac = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 0), G(0xffd860));
  root.add(sac);

  // ---- ripples where it breaks the water
  const ripple = new THREE.Mesh(new THREE.RingGeometry(1.6, 2.1, 32), new THREE.MeshBasicMaterial({ color: 0x7affe8, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
  ripple.rotation.x = -Math.PI / 2;
  root.add(ripple);
  // A whirlpool round it (MAELSTROM): broken rings turning, the inner faster.
  const whirl = new THREE.Group();
  root.add(whirl);
  for (const [inner, outer, arc] of [[3, 4.2, 1.5], [5, 6, 1.7], [6.8, 7.6, 1.3]] as const) {
    const r = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 40, 1, 0, Math.PI * arc), new THREE.MeshBasicMaterial({ color: 0x9affef, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }));
    r.rotation.x = -Math.PI / 2;
    whirl.add(r);
  }

  // ---- changing form: the waterspout (three twisting sheets of water, one inside another), its spray and its splash
  const spout = new THREE.Group();
  spout.visible = false;
  root.add(spout);
  const sheets: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.CylinderGeometry(SPOUT_RADIUS * (0.85 + i * 0.18), SPOUT_RADIUS * (0.55 + i * 0.12), 1, 7 + i * 2, 1, true);
    geo.translate(0, 0.5, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x7ae8f0, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    spout.add(m);
    sheets.push(m);
  }
  const spray: THREE.Mesh[] = [];
  for (let i = 0; i < SPRAY; i++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), new THREE.MeshBasicMaterial({ color: 0xd8ffff, transparent: true, opacity: 0.9, depthWrite: false }));
    root.add(d);
    d.visible = false;
    spray.push(d);
  }
  const splash = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: 0xd8ffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }));
  splash.rotation.x = -Math.PI / 2;
  splash.visible = false;
  root.add(splash);

  const def = BOSSES.tidecaller, part = (name: string) => def.parts.find((p) => p.name === name)!;
  const pt = (b: Boss, name: string) => { const [x, y, z] = partAt(b, part(name)); return new THREE.Vector3(x, y, -z); }; // (three's -z is its forward)
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
  let sink = 0, low = 0;

  /** The waterspout at `k` (0..1 through changing form; below 0: none), round its base at `at`. */
  const drawSpout = (k: number, stage: number, time: number, at: THREE.Vector3) => {
    spout.visible = splash.visible = false;
    for (const d of spray) d.visible = false;
    if (k < 0) return;
    const ease = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c); };
    const after = k >= MORPH_SWITCH ? (k - MORPH_SWITCH) * BOSSES.tidecaller.morph : -1; // (seconds since it collapsed)
    const rise = ease(k / 0.3), fall = after < 0 ? 0 : ease(after / 0.5);
    const color = stage >= 2 ? 0x1e6070 : 0x7ae8f0, sprayColor = stage >= 2 ? 0x6affd0 : 0xd8ffff;
    // The spout: rising round it, twisting; collapsing from the top down, spreading as it falls.
    spout.visible = fall < 1;
    spout.position.set(at.x, -1, at.z);
    sheets.forEach((m, i) => {
      m.scale.set(1 + fall * (1.5 + i * 0.4), Math.max(0.01, (SPOUT_HEIGHT + 1) * rise * (1 - fall)), 1 + fall * (1.5 + i * 0.4));
      m.rotation.y = time * (2.4 - i * 0.7) * (i % 2 ? -1 : 1);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(color);
      mat.opacity = (0.38 + i * 0.1) * (1 - fall);
    });
    // Spray: spiralling up its sides while it stands; flung out and falling as it collapses.
    spray.forEach((d, i) => {
      const a0 = i * 2.39996, u = (i + 0.5) / SPRAY; // (each drop's place round and up the spout)
      let x: number, y: number, z: number;
      if (after < 0) {
        const up = ((time * 0.7 + u) % 1) * SPOUT_HEIGHT * rise, a = a0 + time * 4;
        const r = SPOUT_RADIUS * (1.05 + 0.25 * (up / SPOUT_HEIGHT));
        x = Math.cos(a) * r; y = up; z = Math.sin(a) * r;
      } else {
        const h0 = u * SPOUT_HEIGHT, v = 5 + (i % 5);
        x = Math.cos(a0) * (SPOUT_RADIUS + v * after); y = h0 + 3 * after - 9.8 * after * after; z = Math.sin(a0) * (SPOUT_RADIUS + v * after);
      }
      d.visible = y > -1;
      d.position.set(at.x + x, y, at.z + z);
      (d.material as THREE.MeshBasicMaterial).color.setHex(sprayColor);
    });
    // The splash: a ring of water racing out across the pool as it comes down.
    splash.visible = after >= 0 && after < 1;
    if (splash.visible) {
      splash.position.set(at.x, 0.1, at.z);
      splash.scale.setScalar(SPOUT_RADIUS + after * 12);
      (splash.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - after);
    }
  };

  return {
    root,
    update(b, time, warning, flash, form) {
      const high = formIn(form, 1), deep = formIn(form, 2);
      M.scale.color.setHex(PAL.scale).lerp(ABYSS, deep * 0.8);
      M.scaleDark.color.setHex(PAL.scaleDark).lerp(ABYSS, deep);
      M.belly.color.setHex(PAL.belly).lerp(BELLY_GLOW, deep);
      M.belly.userData.base.setHex(PAL.belly).multiplyScalar(0.12).lerp(BELLY_HALO, deep); // (its belly lights up)
      glow.find((g) => g.mat === M.eye)!.own.setHex(PAL.eye).lerp(EYE_BURN, deep);
      for (const s of spots) { s.visible = high > 0.01; s.scale.setScalar(high); }
      for (const f of fins) f.scale.set(1, 1 + high * 0.7, 1 + high * 0.3);
      for (const h of horns2) { h.visible = deep > 0.01; h.scale.set(1, deep, 1); }
      whirl.visible = deep > 0.01;
      whirl.children.forEach((r, i) => { r.rotation.z = time * (1.2 + i * 0.6) * (i % 2 ? -1 : 1); ((r as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.4 * deep; });
      // Diving: it sinks away, then is gone until it comes up again.
      const under = b.hidden || b.attack === 'submerge' || b.attack === 'emerge';
      sink = under ? Math.min(1, sink + 0.05) : Math.max(0, sink - 0.08);
      // Swimming through the flood: low in the water, its back and head showing, cutting through it.
      low = b.attack === 'glide' ? Math.min(1, low + 0.06) : Math.max(0, low - 0.04);
      root.visible = sink < 1;
      root.position.y = -sink * 9 - low * 3.4;
      // The neck: from deep in the pool, through its three neck points, to the back of the head.
      const h = pt(b, 'head'), sway = Math.sin(time * 1.4) * 0.25;
      const pts = [new THREE.Vector3(0, -2, 0.6), pt(b, 'neck1'), pt(b, 'neck2'), pt(b, 'neck3'), h.clone().add(new THREE.Vector3(0, -0.2, 1.3))];
      pts.forEach((p, i) => { p.x += sway * (i / 4); });
      curve.points = pts;
      for (let i = 0; i < SEGMENTS; i++) {
        const u = i / (SEGMENTS - 1), p = curve.getPointAt(u), tan = curve.getTangentAt(u);
        segs[i].position.copy(p);
        // Its length along the curve, its fin to the back (or up, where the neck runs along the floor), its belly the other way.
        const ref = Math.abs(tan.y) > 0.9 ? AXIS_Z : AXIS_Y;
        const xAxis = new THREE.Vector3().crossVectors(ref, tan).normalize(), yAxis = new THREE.Vector3().crossVectors(tan, xAxis);
        segs[i].quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, tan));
      }
      // The head: where its hit box is, looking along the end of the neck (down at the floor after a bite).
      head.position.copy(h);
      head.position.x += sway;
      const resting = b.attack === 'recover';
      head.rotation.set(resting ? -0.15 : -0.25 + low * 0.35 + Math.sin(time * 1.1) * 0.08, Math.sin(time * 0.8) * 0.15, 0);
      // The jaw gapes as a bite winds up, snaps shut on it.
      jaw.rotation.x = b.attack === 'bite' ? 0.7 * warning : resting ? 0.15 : 0.1 + Math.sin(time * 2) * 0.05;
      // Changing form: inside the waterspout, then rearing up out of it with a roar.
      const k = b.attack === 'morph' ? morphK(b) : -1;
      if (k >= 0) {
        const { gather: g, release: r } = morphPhases(k);
        jaw.rotation.x = 0.1 + 0.95 * r * (0.85 + 0.15 * Math.sin(time * 30));
        head.rotation.x += 0.5 * g - 0.6 * r; // (tucked down in the spout; thrown back as it bursts out)
      }
      drawSpout(k, b.stage, time, pt(b, 'neck1'));
      lure.visible = b.stage >= 2;
      // The sac swells with the warning, throbbing harder as the jet comes.
      sac.visible = b.attack === 'jet';
      if (sac.visible) {
        sac.position.copy(pt(b, 'sac'));
        sac.scale.setScalar(0.5 + 0.8 * warning + 0.08 * Math.sin(time * (8 + warning * 16)));
      }
      orb.rotation.y = time * 2;
      // Flash when hit; its fins and eyes flare as it winds up.
      for (const m of lit) { const base = m.userData.base as THREE.Color; m.emissive.setRGB(flash ? 0.85 : base.r, flash ? 0.85 : base.g + warning * 0.1, flash ? 0.85 : base.b + warning * 0.12); }
      const flare = 0.8 + 0.2 * Math.sin(time * 4) + warning * 0.8 * (0.6 + 0.4 * Math.sin(time * 24));
      for (const g of glow) g.mat.color.copy(g.own).multiplyScalar(flash ? 1.6 : flare);
      ripple.position.set(pts[1].x, 0.05 + (def.swim!.flood[b.stage] ?? 0) + sink * 9 + low * 3.4, pts[1].z); // (on the flood, once there is one)
      whirl.position.copy(ripple.position);
      ripple.scale.setScalar(1 + 0.15 * Math.sin(time * 3) + low * 0.8);
    },
    dispose() {
      root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    },
  };
}
