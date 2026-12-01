import * as THREE from 'three';
import type { Vec3 } from '../core/vec';
import { BOSS, BOSSES, type BossId } from '../config/boss';
import { cogAt, fromBossFrame, handAngles, partAt, partShown, pendulumAt, slabAt, spinAngle, squeezeRadius, tideLevel, waveAt, windupOf, type Boss, type Hazard } from '../sim/boss';
import { buildStormwing, drawArcs, transformStorm, type StormwingModel } from './stormwingModel';
import { buildCarillon, formIn, type CustomBossModel } from './carillonModel';
import { buildTidecaller } from './tidecallerModel';

// BOSS rooms: the boss, drawn, and what it sets loose. Every block of its body is
// a part from its BossDef, put where partAt says (the same place the hit boxes
// are), so what you see is exactly what you can hit; armour and vents come and
// go with its stages. Every move shows its warning: the pose, the fists glowing,
// and a mark on the floor where it will land. When it is hurt it flashes;
// beaten, it sinks into its lava.
//
// Each stage also changes how it looks. Crossing into one, the sim puts it in
// 'morph' for BOSS.morph seconds (nothing hurts it then), and this draws the change
// from that: a shield closes round it, it rears up (the pose is partAt's), shudders
// and glows hotter; at the peak it flashes, throws off a ring of light and its
// `form` switches over to the new stage's look; then it settles and the shield
// fades. The FOUNDRY cracks open and chars black, the STORMWING's storm turns violet
// round it, THE CARILLON's face goes dark as midnight, the TIDECALLER glows like
// something from the deep (each model's own file says how).

const FLASH = 0.09; // seconds it flashes white when hit
const HOT = 0xff5a1a, WARN = 0xff3a1e, LAVA = 0xff8a2a;
/** Changing form, as shares of BOSS.morph: the new look grows in between SWITCH_FROM and SWITCH_TO, the flash and ring at BURST. */
const SWITCH_FROM = 0.38, SWITCH_TO = 0.62, BURST = 0.5;
/** Seconds a client holds the old look waiting for the change to begin (the host starts it once a dive is over), before easing over anyway. */
const HOLD_LOOK = 6;
const CHAR = 0x1c1412; // the FOUNDRY's iron, burnt black in its last stage
/** The colour of the ring of light each boss throws off as it changes. */
const CHAR_COLOR = new THREE.Color(CHAR);
const VIOLET_ARC = new THREE.Color(0xe0c8ff); // the STORMWING's lightning in its last stage
const MORPH_COLOR: Record<BossId, number> = { foundry: 0xffa03a, stormwing: 0xb89aff, carillon: 0xffc04a, tidecaller: 0x7affe8 };

/** A flat ring on the floor, radius 1 (scale it). */
function floorRing(inner: number, color: number): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(inner, 1, 64),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
  );
  m.rotation.x = -Math.PI / 2;
  return m;
}

/** An open-ended wall round a circle, radius 1 and height 1 (scale it). */
function wallRing(color: number, opacity: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 64, 1, true);
  geo.translate(0, 0.5, 0);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
}

const basic = (color: number, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide });

interface HazardView { root: THREE.Object3D; parts: THREE.Mesh[] }

export class BossView {
  readonly group = new THREE.Group();
  /** What is drawn in the world rather than on the boss: floor marks and hazards. */
  readonly world = new THREE.Group();
  readonly kind: BossId;
  private body = new THREE.Group();
  private parts: { mesh: THREE.Mesh; mat: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial; base: THREE.Color; index: number }[] = [];
  /** The slam's mark: where the fists will land. */
  private slamMark: THREE.Mesh;
  private hazards = new Map<number, HazardView>();
  private lastHp = -1;
  private flash = 0;
  /** The STORMWING's own crafted model (stormwingModel.ts), drawn instead of its plain blocks. */
  private storm: StormwingModel | null = null;
  /** THE CARILLON's and the TIDECALLER's own crafted models (carillonModel.ts, tidecallerModel.ts). */
  private custom: CustomBossModel | null = null;
  private seed = 1;
  /** Its look, from 0 to its last stage, easing after b.stage (-1 until the first update, which snaps to it). */
  private form = -1;
  private lastStage = -1;
  /** Seconds the old look has been held, waiting for it to start changing form. */
  private held = 0;
  /** Whether this change of form has burst yet (its flash and ring of light). */
  private burst = false;
  private morphRing: THREE.Mesh;
  /** The shield round it while it changes: a shell of light, centred on its body and big enough to hold it. */
  private shield: THREE.Group;
  /** The FOUNDRY's extras, shown by stage: molten seams, slag horns, a crown of fire, embers. */
  private forge: { seams: { mesh: THREE.Mesh; from: number }[]; horns: THREE.Mesh[]; crown: THREE.Mesh[]; embers: THREE.Mesh[]; eyes: THREE.MeshBasicMaterial[] } | null = null;

  constructor(kind: BossId) {
    this.kind = kind;
    const def = BOSSES[kind];
    if (kind === 'stormwing') {
      this.storm = buildStormwing();
      this.body.add(this.storm.root);
    }
    if (kind === 'carillon') this.custom = buildCarillon();
    if (kind === 'tidecaller') this.custom = buildTidecaller();
    if (this.custom) this.body.add(this.custom.root);
    if (!this.storm && !this.custom) def.parts.forEach((p, index) => {
      const mat = p.glow
        ? new THREE.MeshBasicMaterial({ color: p.color })
        : new THREE.MeshLambertMaterial({ color: p.color, emissive: 0x000000 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]), mat);
      this.body.add(mesh);
      this.parts.push({ mesh, mat, base: new THREE.Color(p.color), index });
    });
    // Glowing eyes and molten seams, so it reads as alive from across the arena (the FOUNDRY: the STORMWING has its own).
    const head = this.storm || this.custom ? undefined : def.parts.find((p) => p.name === 'head');
    const eyes: THREE.MeshBasicMaterial[] = [];
    if (head) {
      for (const sx of [-0.5, 0.5]) {
        const mat = new THREE.MeshBasicMaterial({ color: 0xffc04a });
        eyes.push(mat);
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.25, 0.1), mat);
        eye.position.set(sx, head.at[1] + 0.15, -(head.at[2] + head.size[2] / 2 + 0.05));
        this.body.add(eye);
      }
    }
    if (kind === 'foundry') this.forge = this.buildForge(eyes);
    const torso = def.parts.find((p) => p.name === 'torso');
    if (torso) {
      for (const [x, y] of [[-1.9, 1], [1.7, -0.6], [-0.9, -1.3]]) {
        const seam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.2, 0.05), new THREE.MeshBasicMaterial({ color: LAVA }));
        seam.position.set(x, torso.at[1] + y, -(torso.at[2] + torso.size[2] / 2 + 0.03));
        seam.rotation.z = x * 0.3;
        this.body.add(seam);
      }
    }
    this.slamMark = floorRing(0.82, WARN);
    this.slamMark.scale.setScalar(def.moves.slam?.fist ?? 1);
    this.world.add(this.slamMark);
    this.morphRing = wallRing(MORPH_COLOR[kind], 0.7);
    this.morphRing.visible = false;
    this.world.add(this.morphRing);
    this.shield = this.buildShield(kind);
    this.group.add(this.shield);
    this.group.add(this.body);
  }

  /** A shell of light round its whole body (its parts as they stand at rest): a faint skin and a brighter lattice. */
  private buildShield(kind: BossId): THREE.Group {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of BOSSES[kind].parts) for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], p.at[i] - p.size[i] / 2);
      hi[i] = Math.max(hi[i], p.at[i] + p.size[i] / 2);
    }
    const g = new THREE.Group();
    g.position.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, -(lo[2] + hi[2]) / 2); // (three's -z is its forward)
    const r = 0.5 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.8 + 1;
    const color = MORPH_COLOR[kind];
    const skin = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.15, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    const lattice = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(r * 1.01, 1)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false }));
    g.add(skin, lattice);
    g.visible = false;
    return g;
  }

  /**
   * The FOUNDRY's look by stage. MELTDOWN: molten seams split its arms, legs and head, and
   * horns of slag push up from its shoulders. CORE: its iron chars black, the seams blaze
   * white-hot, a crown of fire burns on its head and embers pour off it. Seams and horns
   * hang on the part they crack, so they move with its arms.
   */
  private buildForge(eyes: THREE.MeshBasicMaterial[]): NonNullable<BossView['forge']> {
    const def = BOSSES[this.kind];
    const on = (name: string) => this.parts.find((p) => def.parts[p.index].name === name);
    const seams: { mesh: THREE.Mesh; from: number }[] = [];
    // A seam on the front face of a part, `u` and `v` across it (-0.5..0.5), turned by `tilt`.
    const seam = (name: string, u: number, v: number, len: number, tilt: number, from: number) => {
      const p = on(name);
      if (!p) return;
      const size = def.parts[p.index].size;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, len, 0.05), new THREE.MeshBasicMaterial({ color: LAVA }));
      m.position.set(u * size[0], v * size[1], -(size[2] / 2 + 0.03));
      m.rotation.z = tilt;
      p.mesh.add(m);
      seams.push({ mesh: m, from });
    };
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      seam('arm' + side, 0.15 * s, 0.2, 1.6, 0.4 * s, 1);
      seam('arm' + side, -0.2 * s, -0.25, 1.1, -0.3 * s, 2);
      seam('fist' + side, 0.1 * s, 0.1, 0.9, 0.7, 1);
    }
    seam('legs', -0.25, 0.1, 1.4, 0.3, 1);
    seam('legs', 0.28, -0.1, 1.2, -0.4, 2);
    seam('head', 0.3, 0.35, 0.7, 0.5, 1);
    seam('torso', 0.05, 0.38, 1.0, 1.3, 2);
    seam('torso', 0.38, 0.1, 1.3, -0.2, 2);
    // Horns of slag, on its shoulders: cones that grow up out of the arm blocks.
    const horns: THREE.Mesh[] = [];
    for (const name of ['armL', 'armR']) {
      const p = on(name);
      if (!p) continue;
      const size = def.parts[p.index].size, s = name === 'armL' ? -1 : 1;
      for (const [dx, h, lean] of [[0, 1.6, 0.35], [0.45, 1.0, 0.7]] as const) {
        const geo = new THREE.ConeGeometry(0.32, h, 5);
        geo.translate(0, h / 2, 0);
        const horn = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x2a1e1a, emissive: 0x5a1a04 }));
        horn.position.set(dx * s, size[1] / 2, 0);
        horn.rotation.z = -lean * s;
        p.mesh.add(horn);
        horns.push(horn);
      }
    }
    // A crown of fire round the top of its head: blocks that flicker and lick upwards.
    const crown: THREE.Mesh[] = [];
    const head = on('head');
    if (head) {
      const size = def.parts[head.index].size;
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const geo = new THREE.BoxGeometry(0.42, 1, 0.42);
        geo.translate(0, 0.5, 0);
        const f = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd04a : 0xff6a1a, transparent: true, opacity: 0.9, depthWrite: false }));
        f.position.set(Math.cos(a) * size[0] * 0.42, size[1] / 2, Math.sin(a) * size[2] * 0.42);
        head.mesh.add(f);
        crown.push(f);
      }
    }
    // Embers rising off it (positions set each frame).
    const embers: THREE.Mesh[] = [];
    for (let i = 0; i < 24; i++) {
      const e = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), new THREE.MeshBasicMaterial({ color: i % 3 ? 0xff8a2a : 0xffe08a }));
      this.body.add(e);
      embers.push(e);
    }
    return { seams, horns, crown, embers, eyes };
  }

  /** The FOUNDRY, as far into its stages' looks as `form` says. */
  private updateForge(f: NonNullable<BossView['forge']>, time: number): void {
    const melt = formIn(this.form, 1), core = formIn(this.form, 2);
    const hot = new THREE.Color(LAVA).lerp(new THREE.Color(0xfff0c0), core);
    for (const s of f.seams) {
      const k = formIn(this.form, s.from);
      s.mesh.visible = k > 0.01;
      s.mesh.scale.set(1, k, 1);
      (s.mesh.material as THREE.MeshBasicMaterial).color.copy(hot).multiplyScalar(0.85 + 0.15 * Math.sin(time * 7 + s.mesh.id));
    }
    for (const h of f.horns) { h.visible = melt > 0.01; h.scale.set(1, melt, 1); }
    for (const [i, c] of f.crown.entries()) {
      c.visible = core > 0.01;
      c.scale.set(1, core * (0.9 + 0.7 * Math.abs(Math.sin(time * 9 + i * 1.7))), 1);
    }
    for (const m of f.eyes) m.color.setHex(0xffc04a).lerp(new THREE.Color(0xffffff), core);
    // Embers: a few off its vents in MELTDOWN, a stream of them at its CORE.
    const count = Math.round(f.embers.length * (melt * 0.35 + core * 0.65));
    f.embers.forEach((e, i) => {
      e.visible = i < count;
      if (!e.visible) return;
      const k = (time * 0.45 + i * 0.137) % 1;
      e.position.set(Math.sin(i * 2.4) * 3 + Math.sin(time + i) * 0.4 * k, 6.5 + k * 7, Math.cos(i * 1.9) * 1.6);
      e.scale.setScalar(1 - k);
    });
  }

  /** `look`: where the nearest player is, for a boss whose eyes follow them. */
  update(b: Boss, time: number, dt: number, look?: Vec3): void {
    const def = BOSSES[b.kind];
    this.group.position.set(b.pos.x, b.pos.y, b.pos.z);
    this.group.rotation.y = b.yaw; // three's -z is the boss's forward, as for players
    if (this.lastHp >= 0 && b.hp < this.lastHp) this.flash = FLASH;
    this.lastHp = b.hp;
    this.flash = Math.max(0, this.flash - dt);
    // Its look follows its stage: snapped to it on the first frame (a fight joined late); after that it
    // changes while it is changing form, and the old look is held until then.
    const morphing = b.attack === 'morph', mk = morphing ? Math.min(1, b.attackT / BOSS.morph) : 0;
    if (this.form < 0) this.form = b.stage - (morphing && mk < SWITCH_TO ? 1 : 0);
    if (morphing) {
      const k = Math.max(0, Math.min(1, (mk - SWITCH_FROM) / (SWITCH_TO - SWITCH_FROM)));
      this.form = Math.max(this.form, b.stage - 1 + k * k * (3 - 2 * k));
      if (mk >= BURST && !this.burst) { this.burst = true; this.flash = FLASH * 2.5; }
      this.held = 0;
    } else {
      this.burst = false;
      if (this.form < b.stage && (this.held += dt) < HOLD_LOOK) { /* (waiting for it to start changing) */ }
      else this.form += Math.sign(b.stage - this.form) * Math.min(Math.abs(b.stage - this.form), dt);
    }

    const moving = b.attack !== 'idle' && b.attack !== 'recover' && b.attack !== 'down' && b.attack !== 'swoop' && !morphing;
    // (changing form, its glow builds to the burst and dies away after: the same flare as an attack's warning)
    const warning = morphing ? Math.max(0, Math.min(1, mk / BURST, (1 - mk) / (1 - BURST)))
      : moving ? Math.min(1, b.attackT / windupOf(b.kind, b.attack as Exclude<typeof b.attack, 'idle' | 'recover' | 'down' | 'swoop' | 'morph'>)) : 0;
    const pulse = 0.5 + 0.5 * Math.sin(time * 18);
    if (this.storm) this.updateStorm(this.storm, b, time, warning);
    this.custom?.update(b, time, warning, this.flash > 0, this.form, look);
    if (this.forge) this.updateForge(this.forge, time);
    const charred = this.forge ? formIn(this.form, 2) * 0.75 : 0, glowing = this.forge ? formIn(this.form, 1) : 0;
    for (const p of this.parts) {
      const part = def.parts[p.index];
      p.mesh.visible = partShown(part, b.stage);
      const [x, y, z] = partAt(b, part);
      p.mesh.position.set(x, y, -z);
      // Wings beat (only the drawing: the hit box stays put, a wing's width either way).
      if (part.name.startsWith('wing')) {
        const beat = b.attack === 'idle' ? Math.sin(time * 5) * 0.35 : b.attack === 'recover' ? Math.sin(time * 2) * 0.1 : 0;
        p.mesh.rotation.z = (x > 0 ? 1 : -1) * beat;
      }
      const hand = part.name.startsWith('fist') || part.name.startsWith('arm') || part.name.startsWith('wing');
      if (p.mat instanceof THREE.MeshLambertMaterial) {
        // Hit: a white flash. Its hands in a warning: red-hot, brighter as the move comes.
        const heat = hand ? warning * (0.6 + 0.4 * pulse) * (part.name.startsWith('fist') ? 1 : 0.5) : 0;
        // (red-hot for the FOUNDRY, crackling blue-white for the STORMWING)
        const [r, g, bl] = def.flight ? [heat * 0.35, heat * 0.7, heat] : [heat, heat * 0.25, 0];
        // (the FOUNDRY in its later stages: iron glowing dull red from inside, then burnt black)
        const ember = glowing * (0.1 + 0.04 * Math.sin(time * 2 + p.index));
        p.mat.color.copy(p.base).lerp(CHAR_COLOR, charred);
        p.mat.emissive.setRGB(this.flash > 0 ? 0.9 : r + ember, this.flash > 0 ? 0.9 : g + ember * 0.2, this.flash > 0 ? 0.9 : bl);
      } else {
        // Glowing parts throb; the exposed core in its last stage throbs hard.
        const throb = part.name === 'core' && b.stage >= 2 ? 0.7 + 0.5 * Math.sin(time * 9) : 0.85 + 0.15 * Math.sin(time * 3 + p.index);
        p.mat.color.copy(p.base).multiplyScalar(this.flash > 0 ? 1.6 : throb);
      }
    }

    // The slam's mark: where the fists will come down.
    const mark = this.slamMark.material as THREE.MeshBasicMaterial;
    this.slamMark.visible = b.attack === 'slam';
    if (this.slamMark.visible) {
      const at = fromBossFrame(b, 0, 0, def.moves.slam!.reach);
      this.slamMark.position.set(at.x, def.arena.floor + 0.05, at.z);
      mark.opacity = (0.25 + 0.5 * warning) * (0.7 + 0.3 * pulse);
    }

    // Beaten: it topples back and sinks into the lava (a flyer just falls: the sim drops it).
    if (b.attack === 'down' && def.flight) {
      this.body.rotation.x = Math.min(1.2, b.attackT);
      this.body.rotation.z = b.attackT * 3;
      this.body.position.y = 0;
    } else if (b.attack === 'down') {
      const k = Math.min(1, b.attackT / 3);
      this.body.rotation.x = k * 0.5;
      this.body.position.y = -k * k * 9;
    } else {
      // Breathing, and a lean forward while its fists rest on the floor.
      this.body.position.y = Math.sin(time * (1.6 + b.stage * 0.6)) * 0.08;
      this.body.rotation.x = b.attack === 'recover' ? -0.12 : 0;
    }
    // Changing form: it shudders harder up to the burst, rises a little off the ground and swells
    // as it does, then settles; a ring of light rushes out from the burst across the arena.
    const up = warning * (morphing ? 1 : 0);
    const shake = 0.22 * up;
    this.body.position.x = shake * Math.sin(time * 61);
    this.body.position.z = shake * Math.cos(time * 53);
    if (morphing && !def.flight) this.body.position.y += 0.6 * up;
    this.body.scale.setScalar(1 + 0.06 * up * up);
    const ringK = morphing ? (mk - BURST) / (1 - BURST) : -1;
    this.morphRing.visible = ringK >= 0;
    if (this.morphRing.visible) {
      this.morphRing.position.set(b.pos.x, def.arena.floor, b.pos.z);
      this.morphRing.scale.set(2 + ringK * 24, 7 * (1 - ringK) + 0.5, 2 + ringK * 24);
      (this.morphRing.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - ringK);
    }
    // The shield: snaps shut round it as it starts, shimmers and turns, fades as it settles.
    const shieldK = morphing ? Math.min(1, mk / 0.08, (1 - mk) / 0.15) : 0;
    this.shield.visible = shieldK > 0.01;
    if (this.shield.visible) {
      const [skin, lattice] = this.shield.children as [THREE.Mesh, THREE.LineSegments];
      this.shield.rotation.y = time * 0.8;
      this.shield.scale.setScalar((0.6 + 0.4 * shieldK) * (1 + 0.04 * Math.sin(time * 13)));
      (skin.material as THREE.MeshBasicMaterial).opacity = shieldK * (0.12 + 0.08 * Math.sin(time * 9) + 0.25 * up);
      (lattice.material as THREE.LineBasicMaterial).opacity = shieldK * (0.45 + 0.3 * Math.sin(time * 17));
    }
    this.drawHazards(b, time);
  }

  /**
   * The STORMWING: its wings take the pose the sim gives them (partAt: the same place as their hit
   * boxes), beating while it flies; its head and tail follow; it flashes white when hit, its charge
   * flares and lightning crackles between its wingtips as an attack winds up; its heart shows in its
   * last stage.
   */
  private updateStorm(m: StormwingModel, b: Boss, time: number, warning: number): void {
    const def = BOSSES[b.kind];
    const wingPart = def.parts.find((p) => p.name === 'wingR')!;
    const [cx, cy, cz] = partAt(b, wingPart);
    // The pose, as angles at the shoulder: how far it is raised, and swept back or reaching forward.
    const reach = Math.max(0.5, Math.abs(cx) - 1.25);
    const raise = Math.atan2(cy - wingPart.at[1], reach);
    const sweep = Math.atan2(cz, reach);
    // Beating: big slow strokes in flight, a shiver perched, the outer wing lagging behind the inner.
    const flying = b.attack === 'idle' || b.attack === 'dive' || b.attack === 'feathers';
    const rate = flying ? 4.2 : 2;
    const beat = b.attack === 'swoop' ? 0 : (flying ? 0.42 : 0.08) * Math.sin(time * rate);
    const lag = b.attack === 'swoop' ? 0 : (flying ? 0.32 : 0.05) * Math.sin(time * rate - 0.9);
    const folded = b.attack === 'swoop' ? 0.55 : b.attack === 'recover' ? 0.25 : 0; // tucked for speed, half-folded landed
    for (const w of m.wings) {
      w.shoulder.rotation.set(0, sweep - folded * 0.6, raise + beat);
      w.elbow.rotation.set(0, -folded, -lag - (b.attack === 'lightning' || b.attack === 'spin' || b.attack === 'charge' ? -0.35 * warning : 0));
    }
    // The whole bird: nose down in a dive, upright on a perch, a lift and sink with each wingbeat.
    const pitch = b.attack === 'swoop' ? -0.45 : b.attack === 'dive' ? -0.2 * warning : b.stage > 0 && b.attack !== 'recover' ? 0.18 : -0.05;
    m.pose.rotation.x += (pitch - m.pose.rotation.x) * 0.15;
    m.pose.position.y = flying ? -Math.sin(time * rate) * 0.18 : 0;
    m.head.rotation.set(0.12 * Math.sin(time * 1.3) + (warning > 0 ? -0.25 * warning : 0), 0.15 * Math.sin(time * 0.7), 0);
    m.tail.rotation.set(0.08 * Math.sin(time * rate + 1), 0.12 * Math.sin(time * 1.1), 0);
    // Its stages: a thundercloud, then the eye of a violet storm.
    const cloud = formIn(this.form, 1), eye = formIn(this.form, 2);
    transformStorm(m, cloud, eye, time);
    // Hit: a white flash. Winding up: its charge flares.
    const f = this.flash > 0 ? 0.85 : 0;
    for (const mat of m.lit) {
      const base = mat.userData.base as THREE.Color;
      mat.emissive.setRGB(f + base.r + warning * 0.08, f + base.g + warning * 0.16, f + base.b + warning * 0.24);
    }
    const flare = 0.75 + 0.25 * Math.sin(time * 6) + warning * 0.8 * (0.6 + 0.4 * Math.sin(time * 30));
    for (const mat of m.glow) {
      // (each glow keeps its own hue: charge cyan, eyes white, the eye halo deep blue; turned by its stage in transformStorm)
      mat.color.setHex(mat.userData.tint as number).multiplyScalar(this.flash > 0 ? 1.6 : flare * (1 + cloud * 0.15));
    }
    m.heart.visible = b.stage >= 2;
    m.heart.rotation.y = time * 1.5;
    m.heart.scale.setScalar(1 + 0.15 * Math.sin(time * 9));
    // Lightning over its back: always a flicker in its later stages, a storm of it as an attack comes.
    const crackle = b.attack === 'down' ? 0 : Math.max(warning, 0.08 + cloud * 0.17 + eye * 0.25);
    (m.arcs.material as THREE.LineBasicMaterial).color.setHex(0xd8f8ff).lerp(VIOLET_ARC, eye);
    drawArcs(m, crackle, () => ((this.seed = (this.seed * 16807) % 2147483647) / 2147483647));
  }

  /** Everything it has set loose: a mark while it warns, the thing itself once it is live. */
  private drawHazards(b: Boss, time: number): void {
    const def = BOSSES[b.kind], floor = def.arena.floor, half = def.arena.half;
    const seen = new Set<number>();
    const pulse = 0.5 + 0.5 * Math.sin(time * 16);
    for (const h of b.hazards) {
      seen.add(h.id);
      let v = this.hazards.get(h.id);
      if (!v) { v = this.makeHazard(h); this.hazards.set(h.id, v); this.world.add(v.root); }
      const live = h.t >= h.warn;
      const warnK = h.warn > 0 ? Math.min(1, h.t / h.warn) : 1;
      const [a, c] = v.parts;
      const am = a.material as THREE.MeshBasicMaterial;
      switch (h.kind) {
        case 'ring': // a low glowing wall rolling outwards (the next in a train of them hidden until it goes)
          a.position.set(h.x, floor, h.z);
          a.scale.set(h.size, def.moves.slam!.ring.height, h.size);
          a.visible = live;
          am.opacity = 0.85 * (1 - Math.min(1, (h.t - h.warn) / 5));
          break;
        case 'slab':
        case 'drop': { // the mark where it lands, filling in; the thing itself coming down
          const g = h.ground ?? floor;
          a.position.set(h.x, g + 0.05, h.z);
          a.scale.setScalar(h.size);
          am.opacity = (0.25 + 0.5 * warnK) * (0.7 + 0.3 * pulse);
          const at = h.kind === 'slab' ? slabAt(h) : { x: h.x, y: g + 22 * (1 - warnK) * (1 - warnK), z: h.z };
          c.position.set(at.x, at.y, at.z);
          c.rotation.set(time * 3, time * 2, 0);
          c.visible = h.kind === 'slab' || warnK > 0.45;
          break;
        }
        case 'wave': { // a glowing strip at its wall while it warns; then the wall of lava rolling across
          const alongX = h.axis! < 2, sign = h.axis === 1 || h.axis === 3 ? -1 : 1;
          const pos = live ? waveAt(b.kind, h) : -half;
          a.scale.set(alongX ? h.size : half * 2, live ? def.moves.wave!.height : 0.12, alongX ? half * 2 : h.size);
          a.position.set(alongX ? pos * sign : 0, floor + (live ? def.moves.wave!.height / 2 : 0.06), alongX ? 0 : pos * sign);
          am.opacity = live ? 0.92 : 0.4 + 0.5 * pulse;
          break;
        }
        case 'tile': // a square glowing brighter while it warns, then burning (on the floor, or up on a deck)
          a.position.set(h.x, (h.ground ?? floor) + 0.04, h.z);
          a.scale.set(h.size, 1, h.size);
          am.color.setHex(live ? LAVA : WARN);
          am.opacity = live ? 0.75 + 0.2 * Math.sin(time * 11 + h.id) : 0.15 + 0.4 * warnK * pulse;
          break;
        case 'slag':
          a.position.set(h.x, h.y, h.z);
          a.rotation.set(time * 4, time * 5, 0);
          a.scale.setScalar(0.8 + 0.15 * Math.sin(time * 12 + h.id));
          break;
        case 'lane': { // a dive's lane: a long strip from where it hovers to where it will land
          const dx = h.x - (h.fx ?? h.x), dz = h.z - (h.fz ?? h.z), len = Math.hypot(dx, dz);
          a.position.set(((h.fx ?? h.x) + h.x) / 2, floor + 0.07, ((h.fz ?? h.z) + h.z) / 2);
          a.rotation.y = Math.atan2(dx, dz);
          a.scale.set(h.size, 1, Math.max(1, len));
          am.opacity = live ? 0.2 : (0.2 + 0.45 * warnK) * (0.7 + 0.3 * pulse);
          break;
        }
        case 'feather':
          a.position.set(h.x, h.y, h.z);
          a.rotation.y = Math.atan2(h.vx ?? 0, h.vz ?? 0);
          break;
        case 'bolt': { // the mark that follows you, going white as it locks; then the strike itself (in the effects)
          a.position.set(h.x, floor + 0.07, h.z);
          a.scale.setScalar(h.size);
          am.color.setHex(warnK > 0.66 ? 0xffffff : 0x9ae8ff);
          am.opacity = (0.3 + 0.5 * warnK) * (0.6 + 0.4 * pulse);
          break;
        }
        case 'charge': // a platform crackling, then blazing with current
          a.position.set(h.x, floor + 0.05, h.z);
          a.scale.set(h.size * 2, 1, h.size * 2);
          am.color.setHex(live ? 0xd8f4ff : 0x9ae8ff);
          am.opacity = live ? 0.55 + 0.35 * Math.sin(time * 37 + h.id) : 0.12 + 0.35 * warnK * pulse;
          break;
        case 'gust': { // streaks of wind showing which way it blows
          a.position.set(0, floor + 2, 0);
          a.rotation.y = h.axis ?? 0;
          am.opacity = live ? 0.45 : 0.15 + 0.3 * pulse;
          for (const s of v.root.children.slice(1)) {
            // Each streak runs along the wind (local -z) and wraps round.
            const sp = s.userData as { lane: number; off: number };
            s.position.set(sp.lane, 0, (((sp.off - time * (live ? 30 : 10)) % 50) + 50) % 50 - 25);
            s.visible = true;
          }
          break;
        }
        case 'spin': { // arms of lightning, faint while it warns
          const a0 = live ? -spinAngle(b.kind, h) : 0;
          v.root.position.set(h.x, floor, h.z);
          v.root.rotation.y = a0; // (three turns the other way round: angles grow from +x towards +z)
          for (const m of v.parts) {
            const mat = m.material as THREE.MeshBasicMaterial;
            mat.opacity = live ? 0.65 + 0.3 * Math.sin(time * 40 + m.id) : 0.12 + 0.2 * pulse;
          }
          break;
        }
        case 'tornado': { // a funnel round its perch, turning
          v.root.position.set(h.x, floor - 30, h.z);
          v.root.rotation.y = time * 1.6;
          am.opacity = live ? 0.22 : 0.08 * warnK;
          break;
        }
        case 'hands': { // THE CARILLON's clock hands: faint while they warn, brass once they sweep
          const ang = handAngles(b.kind, h);
          a.position.set(h.x, floor, h.z);
          c.position.set(h.x, floor, h.z);
          a.rotation.y = -ang.low; // (three turns the other way round)
          c.rotation.y = -ang.high;
          for (const m of [am, c.material as THREE.MeshBasicMaterial]) m.opacity = live ? 0.95 : 0.2 + 0.35 * warnK * pulse;
          break;
        }
        case 'quiet': { // a quiet circle: calm light on the floor and a faint column over it
          for (const m of v.parts) m.position.set(h.x, floor, h.z);
          a.scale.setScalar(h.size);
          c.scale.set(h.size, 6, h.size);
          am.opacity = 0.3 + 0.15 * Math.sin(time * 4);
          break;
        }
        case 'pendulum': { // the blade, swinging on its rod from high above; its lane marked on the floor
          const pd = BOSSES[b.kind].moves.pendulum!, s = live ? pendulumAt(b.kind, h) : 0, top = 24, len = top - 3.6;
          const [blade, rod, mark] = v.parts;
          const along = (q: number) => (h.axis === 0 ? [q, h.z] : [h.x, q]);
          const [bx, bz] = along(s), [px, pz] = along(0);
          blade.position.set(bx, floor + 1.8, bz);
          blade.rotation.y = h.axis === 0 ? 0 : Math.PI / 2;
          rod.position.set(px, floor + top, pz);
          rod.rotation.set(h.axis === 0 ? 0 : -Math.atan2(s, len), 0, h.axis === 0 ? Math.atan2(s, len) : 0);
          rod.scale.y = Math.hypot(s, len);
          mark.position.set(h.axis === 0 ? 0 : h.x, floor + 0.06, h.axis === 0 ? h.z : 0);
          mark.scale.set(h.axis === 0 ? pd.swing * 2 + 2 : h.size, 1, h.axis === 0 ? h.size : pd.swing * 2 + 2);
          (mark.material as THREE.MeshBasicMaterial).opacity = live ? 0.12 : (0.15 + 0.4 * warnK) * (0.7 + 0.3 * pulse);
          blade.visible = rod.visible = live || warnK > 0.5;
          break;
        }
        case 'cog': { // a cog rolling out along its marked line
          const [wheel, hubm, mark] = v.parts, at = cogAt(b.kind, h);
          const dx = h.x - (h.fx ?? 0), dz = h.z - (h.fz ?? 0), dir = Math.atan2(dx, dz), len = Math.hypot(dx, dz);
          for (const m of [wheel, hubm]) { m.position.set(at.x, floor + h.size, at.z); m.rotation.set(0, dir, 0); }
          wheel.rotateX(Math.hypot(at.x - (h.fx ?? 0), at.z - (h.fz ?? 0)) / h.size);
          wheel.visible = hubm.visible = live || warnK > 0.6;
          mark.position.set(((h.fx ?? 0) + h.x) / 2, floor + 0.07, ((h.fz ?? 0) + h.z) / 2);
          mark.rotation.y = dir;
          mark.scale.set(h.size * 2, 1, len);
          (mark.material as THREE.MeshBasicMaterial).opacity = live ? 0.1 : (0.2 + 0.4 * warnK) * (0.7 + 0.3 * pulse);
          break;
        }
        case 'geyser': { // a ring of churning water where it will erupt; then the column
          const g = h.ground ?? floor;
          a.position.set(h.x, g + 0.06, h.z);
          a.scale.setScalar(h.size);
          am.opacity = live ? 0 : (0.3 + 0.5 * warnK) * (0.7 + 0.3 * pulse);
          const up = live ? Math.sin(Math.min(1, (h.t - h.warn) / h.life) * Math.PI) : 0;
          c.visible = up > 0.01;
          c.position.set(h.x, g, h.z);
          c.scale.set(h.size, 9 * up + 0.01, h.size);
          break;
        }
        case 'tide': { // the water itself, rising over the court
          const level = tideLevel(b.kind, h), bottom = floor - 1;
          a.visible = c.visible = level > floor - 0.5;
          a.position.set(0, (level + bottom) / 2, 0);
          a.scale.set(half * 2, Math.max(0.01, level - bottom), half * 2);
          c.position.set(0, level + 0.02, 0);
          c.scale.set(half * 2, 1, half * 2);
          (c.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.1 * Math.sin(time * 2);
          break;
        }
        case 'whirl': { // rings of water turning round its pool
          for (const m of v.parts) m.position.set(h.x, floor + 0.12, h.z);
          a.rotation.z = time * 2.5;
          c.rotation.z = -time * 4;
          a.scale.setScalar(h.size);
          c.scale.setScalar(BOSSES[b.kind].moves.whirl!.churn);
          am.opacity = live ? 0.35 : 0.12 * warnK;
          (c.material as THREE.MeshBasicMaterial).opacity = live ? 0.6 : 0.2 * warnK;
          break;
        }
        case 'bubbles': { // bubbles boiling up where it is about to surface
          v.parts.forEach((m, i) => {
            const k = ((time * 1.3 + i * 0.37) % 1);
            m.position.set(h.x + Math.sin(i * 2.3) * h.size * 0.8, floor - 0.4 + k * 1.2, h.z + Math.cos(i * 1.7) * h.size * 0.8);
            m.scale.setScalar(0.5 + warnK);
          });
          break;
        }
        case 'toll':
          a.visible = false; // (the quiet circles are its mark)
          break;
        case 'squeeze': { // a wall of fire round the arena, closing in
          const r = live ? squeezeRadius(b.kind, h) : h.size;
          a.position.set(h.x, floor, h.z);
          a.scale.set(r, 3.5, r);
          am.opacity = live ? 0.55 + 0.15 * pulse : 0.15 + 0.25 * pulse;
          break;
        }
      }
    }
    for (const [id, v] of this.hazards) {
      if (seen.has(id)) continue;
      this.world.remove(v.root);
      for (const m of v.parts) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
      this.hazards.delete(id);
    }
  }

  private makeHazard(h: Hazard): HazardView {
    const root = new THREE.Group();
    const parts: THREE.Mesh[] = [];
    switch (h.kind) {
      case 'ring': parts.push(wallRing(HOT, 0.85)); break;
      case 'slab':
        // (a slab of hot metal; the TIDECALLER's is a glob of water)
        parts.push(this.kind === 'tidecaller'
          ? floorRing(0.7, 0x4ab8e8) : floorRing(0.7, WARN),
        this.kind === 'tidecaller' ? new THREE.Mesh(new THREE.OctahedronGeometry(0.8), basic(0x7ae0f0, 0.8)) : new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, 1.8), basic(0xff9a3a)));
        break;
      case 'drop':
        parts.push(floorRing(0.65, WARN), new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.8), basic(0xffb24a)));
        break;
      case 'wave': parts.push(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basic(LAVA, 0.9))); break;
      case 'tile': {
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        parts.push(new THREE.Mesh(geo, basic(WARN, 0.3)));
        break;
      }
      case 'slag': parts.push(new THREE.Mesh(new THREE.BoxGeometry(2 * h.size * 0.8, 2 * h.size * 0.8, 2 * h.size * 0.8), basic(0xffd04a))); break;
      case 'squeeze': parts.push(wallRing(0xff4a1a, 0.5)); break;
      case 'lane': {
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        parts.push(new THREE.Mesh(geo, basic(WARN, 0.4)));
        break;
      }
      case 'feather': parts.push(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 1.1), basic(0xc8d8f0))); break;
      case 'bolt': parts.push(floorRing(0.7, 0x9ae8ff)); break;
      case 'charge': {
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        parts.push(new THREE.Mesh(geo, basic(0x9ae8ff, 0.3)));
        break;
      }
      case 'gust': {
        // A faint sheet showing the way it blows, and streaks of wind running along it.
        parts.push(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), basic(0xffffff, 0.3)));
        // (thick enough to show at the game's low render resolution)
        for (let i = 0; i < 70; i++) {
          const s = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 4.5), basic(0xf4f8ff, 0.75));
          s.userData = { lane: ((i * 37) % 46) - 23, off: (i * 13) % 50 };
          s.position.y = ((i * 7) % 9) * 0.5 - 1.8;
          parts.push(s);
        }
        break;
      }
      case 'spin': {
        const sp = BOSSES[this.kind].moves.spin!;
        for (let k = 0; k < sp.arms; k++) {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(sp.outer - sp.inner, sp.height, sp.width * 0.6), basic(0xd8f4ff, 0.7));
          const a = (k * Math.PI * 2) / sp.arms;
          // Along +x turned by a (towards +z: three's y turn goes the other way, hence the minus).
          arm.position.set(Math.cos(a) * (sp.inner + sp.outer) / 2, sp.height / 2, Math.sin(a) * (sp.inner + sp.outer) / 2);
          arm.rotation.y = -a;
          parts.push(arm);
        }
        break;
      }
      case 'tornado': {
        const geo = new THREE.CylinderGeometry(22, 3, 60, 32, 1, true);
        geo.translate(0, 30, 0);
        parts.push(new THREE.Mesh(geo, basic(0xb8c8e8, 0.2)));
        break;
      }
      case 'hands': {
        // Each hand a long bar from the tower out to its end, at its height: the minute hand low and long, the hour hand high and short.
        const hd = BOSSES[this.kind].moves.hands!;
        // (bright, unlit and two different colours, so you can tell at a glance which to jump and which to crouch under)
        for (const [band, outer, color] of [[hd.low, hd.outer, 0xffd860], [hd.high, hd.hourOuter, 0xff7a3a]] as const) {
          const geo = new THREE.BoxGeometry(outer - hd.inner, band.y1 - band.y0, hd.width);
          geo.translate((hd.inner + outer) / 2, (band.y0 + band.y1) / 2, 0);
          parts.push(new THREE.Mesh(geo, basic(color, 0.9)));
        }
        break;
      }
      case 'quiet': {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), basic(0xd8f0ff, 0.35));
        const col = wallRing(0xd8f0ff, 0.12);
        parts.push(disc, col, floorRing(0.9, 0xffffff));
        parts[parts.length - 1].scale.setScalar(h.size);
        break;
      }
      case 'toll': parts.push(new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), basic(0xffffff))); break;
      case 'pendulum': {
        const pd = BOSSES[this.kind].moves.pendulum!;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(pd.width, 3.6, h.size), new THREE.MeshLambertMaterial({ color: 0x8a8a96, emissive: 0x2a1a0a }));
        const rodGeo = new THREE.BoxGeometry(0.35, 1, 0.35);
        rodGeo.translate(0, -0.5, 0); // (hangs down from its pivot; scaled to length)
        const rod = new THREE.Mesh(rodGeo, new THREE.MeshLambertMaterial({ color: 0x4a4a52 }));
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), basic(WARN, 0.3));
        parts.push(blade, rod, mark);
        break;
      }
      case 'cog': {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(h.size, h.size, 0.7, 12).rotateZ(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xb08a3a, emissive: 0x2a1a00 }));
        const hubm = new THREE.Mesh(new THREE.CylinderGeometry(h.size * 0.35, h.size * 0.35, 0.9, 8).rotateZ(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x5a4a2a }));
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), basic(WARN, 0.3));
        parts.push(wheel, hubm, mark);
        break;
      }
      case 'geyser': {
        const colGeo = new THREE.CylinderGeometry(1, 0.7, 1, 16, 1, true);
        colGeo.translate(0, 0.5, 0);
        parts.push(floorRing(0.6, 0x5ac8f0), new THREE.Mesh(colGeo, basic(0xb8f4ff, 0.6)));
        break;
      }
      case 'tide': {
        parts.push(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basic(0x1e7a88, 0.45)));
        parts.push(new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), basic(0x7ae8e8, 0.4)));
        break;
      }
      case 'whirl': {
        const outer = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 48, 1, 0, Math.PI * 1.6), basic(0x9ae8f0, 0.35));
        const inner = new THREE.Mesh(new THREE.RingGeometry(0.3, 1, 32, 1, 0, Math.PI * 1.3), basic(0xd8ffff, 0.6));
        outer.rotation.x = inner.rotation.x = -Math.PI / 2;
        parts.push(outer, inner);
        break;
      }
      case 'bubbles':
        for (let i = 0; i < 14; i++) parts.push(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), basic(0xd8ffff, 0.8)));
        break;
    }
    root.add(...parts);
    return { root, parts };
  }

  dispose(): void {
    for (const g of [this.group, this.world]) {
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      });
    }
    this.hazards.clear();
  }
}
