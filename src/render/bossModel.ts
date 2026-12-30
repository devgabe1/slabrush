import * as THREE from 'three';
import type { Vec3 } from '../core/vec';
import { BOSSES, type BossId } from '../config/boss';
import { MORPH_SWITCH, cogAt, fromBossFrame, handAngles, morphK, morphPhases, partAt, partShown, pendulumAt, ringOf, slabAt, spinAngle, squeezeRadius, tideLevel, waveAt, windupOf, type Boss, type Hazard } from '../sim/boss';
import { buildStormwing, drawArcs, morphStorm, transformStorm, type StormwingModel } from './stormwingModel';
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
// 'morph' for its BossDef.morph seconds (nothing hurts it then), and each boss
// changes its own way, its `form` switching to the new look at the height of it
// (MORPH_SWITCH), hidden by what it is doing then:
//   SLAB FOUNDRY - drops to one knee in its pit; pillars of lava burst up round it
//                  and pour over it until it glows white-hot, molten and untouchable;
//                  it rises reforged (its vents blasting fire open, or its core plate
//                  torn off and flung away) and the pillars crash back into the pit.
//   STORMWING    - climbs, wraps its wings round itself and spins inside a storm cloud
//                  that closes round it while lightning pours into it from the sky;
//                  the cloud blows apart and it bursts out, wings flung wide.
//   THE CARILLON - strikes the hour: a clock dial spreads across the floor round it and
//                  counts off twelve, its hands and gears race, the bell swings, and it
//                  turns once on its plinth; its cap or its belfry shutters burst off.
//   TIDECALLER   - coils down low as a waterspout rises from its pool and swallows it;
//                  the spout collapses in a fall of water round it, reared up anew.
// (The poses are partAt's; the rest is drawn here and in each model's own file.)

const FLASH = 0.09; // seconds it flashes white when hit
const HOT = 0xff5a1a, WARN = 0xff3a1e, LAVA = 0xff8a2a;
/** Seconds a client holds the old look waiting for the change to begin (the host starts it once a dive is over), before easing over anyway. */
const HOLD_LOOK = 6;
const CHAR = 0x1c1412; // the FOUNDRY's iron, burnt black in its last stage
const CHAR_COLOR = new THREE.Color(CHAR);
const VIOLET_ARC = new THREE.Color(0xe0c8ff); // the STORMWING's lightning in its last stage
const WHITE_HOT = new THREE.Color(0xfff4d8); // the FOUNDRY at the height of its reforging
/** The FOUNDRY's lava pillars as it is reforged: how many, how far out (m) and how high they burst (m). */
const PILLARS = 7, PILLAR_RING = 6.5, PILLAR_HEIGHT = 13;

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
/** A wall round a circle, 1 m across and high. `gap`: an opening `gap[1]` radians wide, centred on the angle `gap[0]` (from +z towards +x). */
function wallRing(color: number, opacity: number, gap?: [number, number]): THREE.Mesh {
  const geo = gap
    ? new THREE.CylinderGeometry(1, 1, 1, 64, 1, true, gap[0] + gap[1] / 2, Math.PI * 2 - gap[1])
    : new THREE.CylinderGeometry(1, 1, 1, 64, 1, true);
  geo.translate(0, 0.5, 0);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
}

const basic = (color: number, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide });

interface HazardView { root: THREE.Object3D; parts: THREE.Mesh[] }

/** A charged platform: how high its storm cloud hangs (m above the floor), and how many lightning pieces it may draw at once. */
const CHARGE_CLOUD = 12;
const CHARGE_PIECES = 64;
/** The storm cloud's puffs: where each sits (in platform half widths across, metres up) and how big it is. */
const CLOUD_PUFFS = [[0, 0, 0, 1], [0.7, 0.3, 0.2, 0.7], [-0.6, -0.2, 0.4, 0.75], [0.1, 0.25, -0.7, 0.65], [-0.3, 0.6, -0.1, 0.6]] as const;
const Z_AXIS = new THREE.Vector3(0, 0, 1);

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
  /** The FOUNDRY's heat while it is reforged (0..1): white-hot at the switch. */
  private molten = 0;
  /** The FOUNDRY's extras, shown by stage: molten seams, slag horns, a crown of fire, embers; and for its reforging: */
  private forge: {
    seams: { mesh: THREE.Mesh; from: number }[]; horns: THREE.Mesh[]; crown: THREE.Mesh[]; embers: THREE.Mesh[]; eyes: THREE.MeshBasicMaterial[];
    /** Pillars of lava bursting up round it (in the world, round where it stands). */
    pillars: THREE.Mesh[];
    /** Its core plate, torn off and flung away going into CORE (the part itself is gone at once). */
    plate: THREE.Mesh;
    /** Fire blasting up out of its shoulder vents as they burst open going into MELTDOWN. */
    jets: THREE.Mesh[];
  } | null = null;
  /** A swimmer's temple flooding for good, stage by stage (swim.flood): the water's surface, and how high it has risen so far. */
  private flood: THREE.Mesh | null = null;
  private floodAt = 0;
  /** Render-only randomness (the flicker of lightning): never the simulation's. */
  private rand = (): number => (this.seed = (this.seed * 16807) % 2147483647) / 2147483647;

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
    if (def.swim) {
      const geo = new THREE.PlaneGeometry(def.arena.half * 2, def.arena.half * 2);
      geo.rotateX(-Math.PI / 2);
      this.flood = new THREE.Mesh(geo, basic(0x3aa8b8, 0.35));
      this.flood.visible = false;
      this.world.add(this.flood);
    }
    this.slamMark = floorRing(0.82, WARN);
    this.slamMark.scale.setScalar(def.moves.slam?.fist ?? 1);
    this.world.add(this.slamMark);
    this.group.add(this.body);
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
    // Its reforging: pillars of lava, the plate it tears off, fire out of its vents.
    const pillars: THREE.Mesh[] = [];
    for (let i = 0; i < PILLARS; i++) {
      const geo = new THREE.CylinderGeometry(0.7, 1.3, 1, 10, 1, true);
      geo.translate(0, 0.5, 0);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: i % 2 ? LAVA : 0xffb04a, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
      m.visible = false;
      this.world.add(m);
      pillars.push(m);
    }
    const plateDef = def.parts.find((q) => q.name === 'plate')!;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(...plateDef.size), new THREE.MeshLambertMaterial({ color: plateDef.color, emissive: 0x3a1004 }));
    plate.visible = false;
    this.body.add(plate);
    const jets: THREE.Mesh[] = [];
    for (const name of ['ventL', 'ventR']) {
      const v = def.parts.find((q) => q.name === name)!;
      const geo = new THREE.ConeGeometry(0.75, 1, 8, 1, true);
      geo.rotateX(Math.PI); // (wide at the top, flaring out of the vent)
      geo.translate(0, 0.5, 0);
      const jet = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffc04a, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
      jet.position.set(v.at[0], v.at[1] + v.size[1] / 2, -v.at[2]);
      jet.visible = false;
      this.body.add(jet);
      jets.push(jet);
    }
    return { seams, horns, crown, embers, eyes, pillars, plate, jets };
  }

  /**
   * The FOUNDRY being reforged (`k`: how far through, 0..1). Down on one knee (partAt plants its fists),
   * shuddering; pillars of lava burst up round it and its iron heats to white, molten and untouchable;
   * at the switch it rises in its new form, the stage tears open (MELTDOWN: fire blasts out of its vents;
   * CORE: the plate over its core is flung away), the pillars crash back into the pit and it cools.
   */
  private forgeMorph(f: NonNullable<BossView['forge']>, b: Boss, k: number, time: number): number {
    const def = BOSSES[b.kind], { gather: g, release: r } = morphPhases(k);
    const after = k >= MORPH_SWITCH ? (k - MORPH_SWITCH) / (1 - MORPH_SWITCH) : -1; // (0..1 after the switch)
    // Kneeling, then rising up straight and throwing its chest out.
    this.body.position.y -= 1.3 * g;
    this.body.rotation.x = 0.28 * g - 0.12 * r;
    const shake = 0.12 * g * (0.4 + k * 1.2);
    this.body.position.x = shake * Math.sin(time * 61);
    this.body.position.z = shake * Math.cos(time * 53);
    // Pillars of lava round it: bursting up one after another, then all crashing down after the switch.
    f.pillars.forEach((m, i) => {
      const up = Math.max(0, Math.min(1, (k - 0.05 - i * 0.035) / 0.15));
      const down = after < 0 ? 1 : Math.max(0, 1 - after * 3);
      const h = PILLAR_HEIGHT * up * up * down * (0.85 + 0.15 * Math.sin(time * 7 + i));
      m.visible = h > 0.05;
      const a = (i / PILLARS) * Math.PI * 2 + 0.3;
      m.position.set(b.pos.x + Math.cos(a) * PILLAR_RING, def.arena.floor - 1, b.pos.z + Math.sin(a) * PILLAR_RING);
      m.scale.set(1 + (1 - down) * 1.5, h, 1 + (1 - down) * 1.5); // (spreading as it falls)
    });
    // Its vents burst open with fire (into MELTDOWN), or the plate over its core is torn off and flung away (into CORE).
    for (const j of f.jets) {
      const blast = b.stage === 1 && after >= 0 ? Math.sin(Math.min(1, after * 1.4) * Math.PI) : 0;
      j.visible = blast > 0.02;
      j.scale.set(1 + blast * 0.4, 7 * blast * (0.85 + 0.15 * Math.sin(time * 23)), 1 + blast * 0.4);
    }
    const plateDef = def.parts.find((q) => q.name === 'plate')!;
    f.plate.visible = b.stage === 2 && k < 0.95;
    if (f.plate.visible) {
      const t = after < 0 ? 0 : after * BOSSES[b.kind].morph * (1 - MORPH_SWITCH); // seconds since it was torn off
      const [px, py, pz] = plateDef.at;
      f.plate.position.set(px + t * 1.5, py + t * 7 - 4.9 * t * t, -(pz + t * 9));
      f.plate.rotation.set(t * 7, t * 2, after < 0 ? 0.04 * Math.sin(time * 40) : t * 3); // (rattling before it goes)
    }
    // Its heat: rising to white-hot through the gathering, cooling back after.
    return k < MORPH_SWITCH ? (k / MORPH_SWITCH) ** 1.5 : Math.max(0, 1 - (k - MORPH_SWITCH) / 0.3); // (cooling fast once it has risen)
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
    // (It switches over in a moment at MORPH_SWITCH, when each boss's own change hides it best.)
    const morphing = b.attack === 'morph', mk = morphK(b);
    if (this.form < 0) this.form = b.stage - (morphing && mk < MORPH_SWITCH ? 1 : 0);
    if (morphing) {
      const k = Math.max(0, Math.min(1, (mk - MORPH_SWITCH + 0.03) / 0.06));
      this.form = Math.max(this.form, b.stage - 1 + k);
      this.held = 0;
    } else {
      if (this.form < b.stage && (this.held += dt) < HOLD_LOOK) { /* (waiting for it to start changing) */ }
      else this.form += Math.sign(b.stage - this.form) * Math.min(Math.abs(b.stage - this.form), dt);
    }

    const moving = b.attack !== 'idle' && b.attack !== 'recover' && b.attack !== 'down' && b.attack !== 'swoop' && !morphing;
    const warning = moving ? Math.min(1, b.attackT / windupOf(b.kind, b.attack as Exclude<typeof b.attack, 'idle' | 'recover' | 'down' | 'swoop' | 'morph'>)) : 0;
    const pulse = 0.5 + 0.5 * Math.sin(time * 18);
    if (this.storm) this.updateStorm(this.storm, b, time, warning);
    this.custom?.update(b, time, warning, this.flash > 0, this.form, look);
    if (this.forge) this.updateForge(this.forge, time);
    // (the FOUNDRY's pose for its reforging is set below, after its breathing)
    const charred = this.forge ? formIn(this.form, 2) * 0.75 : 0, glowing = this.forge ? formIn(this.form, 1) : 0;
    // Being reforged, it is molten: white-hot at the height of it (forgeMorph says how hot, set last frame).
    const molten = this.molten;
    for (const p of this.parts) {
      const part = def.parts[p.index];
      p.mesh.visible = partShown(part, b.stage, b.attack);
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
        p.mat.color.copy(p.base).lerp(CHAR_COLOR, charred).lerp(WHITE_HOT, molten);
        p.mat.emissive.setRGB(this.flash > 0 ? 0.9 : r + ember + molten * 0.9, this.flash > 0 ? 0.9 : g + ember * 0.2 + molten * 0.55, this.flash > 0 ? 0.9 : bl + molten * 0.2);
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
    this.body.position.x = this.body.position.z = 0;
    this.molten = 0;
    if (this.forge) {
      for (const m of this.forge.pillars) m.visible = false;
      for (const m of this.forge.jets) m.visible = false;
      this.forge.plate.visible = false;
      if (morphing) this.molten = this.forgeMorph(this.forge, b, mk, time);
    }
    // The flood: the water rises slowly to this stage's level, and stays.
    if (this.flood && def.swim) {
      const want = def.swim.flood[b.stage] ?? 0;
      this.floodAt += Math.max(-dt * 0.2, Math.min(dt * 0.2, want - this.floodAt));
      this.flood.visible = this.floodAt > 0.01;
      this.flood.position.set(0, def.arena.floor + this.floodAt, 0);
      (this.flood.material as THREE.MeshBasicMaterial).opacity = 0.32 + 0.05 * Math.sin(time * 1.5);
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
    // Changing form: into its storm cloud and out again (stormwingModel.ts).
    morphStorm(m, b.attack === 'morph' ? morphK(b) : -1, b.stage, time, () => ((this.seed = (this.seed * 16807) % 2147483647) / 2147483647));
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
          a.scale.set(h.size, ringOf(b.kind).height, h.size);
          a.visible = live;
          am.opacity = 0.85 * (1 - Math.min(1, (h.t - h.warn) / 5));
          if (c) {
            // THE CARILLON's: the hour it leaves open, lit on the floor ahead of the ring only (so the
            // strokes' gaps never pile up): faint just before the stroke, brighter as it rolls out.
            const far = half * Math.SQRT2, from = Math.max(h.size, ringOf(b.kind).start);
            c.position.set(h.x, floor + 0.06, h.z);
            c.visible = h.t >= h.warn - 0.8 && from < far - 0.5;
            if (c.visible && Math.abs((c.userData.from ?? -1) - from) > 0.2) {
              // (rebuilt as the ring moves on: its inner edge follows the ring)
              const op = ringOf(b.kind).opening, geo = new THREE.RingGeometry(from, far, 24, 1, h.axis! - Math.PI / 2 - op / 2, op);
              geo.rotateX(-Math.PI / 2);
              c.geometry.dispose();
              c.geometry = geo;
              c.userData.from = from;
            }
            (c.material as THREE.MeshBasicMaterial).opacity = live ? 0.4 : 0.12 + 0.12 * pulse;
          }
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
        case 'charge': // a storm cloud gathering over a platform, sparks crawling on it; then lightning striking it
          this.drawCharge(v, h, floor, live, warnK, time, pulse);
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
        case 'breaker': { // the water churning along the walls while it warns, its line glowing; then the wall of water rolling in
          const bk = BOSSES[b.kind].moves.breaker!, walls = v.parts.slice(0, 4), lines = v.parts.slice(4);
          const at = live ? h.size : half - 0.3, tall = live ? bk.height : 0.4 + 0.5 * warnK * pulse, thick = live ? 1.4 : 0.6;
          walls.forEach((m, i) => {
            const alongX = i < 2, s = i % 2 ? -1 : 1;
            m.position.set(alongX ? 0 : s * at, floor + tall / 2, alongX ? s * at : 0);
            m.scale.set(alongX ? at * 2 : thick, tall, alongX ? thick : at * 2);
            (m.material as THREE.MeshBasicMaterial).opacity = live ? 0.75 : 0.5;
          });
          lines.forEach((m, i) => {
            const alongX = i < 2, s = i % 2 ? -1 : 1;
            m.position.set(alongX ? 0 : s * bk.stop, floor + 0.08, alongX ? s * bk.stop : 0);
            m.scale.set(alongX ? bk.stop * 2 : 0.3, 0.12, alongX ? 0.3 : bk.stop * 2);
            m.visible = h.size > bk.stop + 0.2;
            (m.material as THREE.MeshBasicMaterial).opacity = 0.5 + 0.4 * pulse;
          });
          break;
        }
        case 'lap': { // the ring it will race round, glowing while it warns, fading as it goes
          a.position.set(h.x, floor + 0.07, h.z);
          am.opacity = live ? 0.25 * (1 - Math.min(1, (h.t - h.warn) / Math.max(0.1, h.life))) : (0.2 + 0.4 * warnK) * (0.7 + 0.3 * pulse);
          break;
        }
        case 'tail': { // its tail rising out of its pool while it warns, then slamming down flat
          const [stem, left, right, mark] = v.parts;
          const top = live ? Math.max(0, 6 * (1 - (h.t - h.warn) / 0.25)) : -2 + 8 * Math.min(1, warnK * 1.3);
          const turn = b.yaw;
          stem.position.set(h.x, floor - 2, h.z);
          stem.scale.set(1, Math.max(0.01, top + 2), 1);
          stem.rotation.y = turn;
          for (const f of [left, right]) {
            f.position.set(h.x, floor + top + 0.1, h.z);
            f.rotation.set(0, turn, Math.sin(time * 6) * 0.12 * (live ? 0 : 1)); // (it sways, raised)
          }
          stem.visible = left.visible = right.visible = top > -1.9;
          // Where it comes down.
          mark.position.set(h.x, floor + 0.06, h.z);
          mark.scale.setScalar(h.size);
          (mark.material as THREE.MeshBasicMaterial).opacity = live ? 0 : (0.2 + 0.4 * warnK) * (0.7 + 0.3 * pulse);
          break;
        }
        case 'jet': { // a ring where it will come down; then the jet itself, from its mouth down onto that spot, splashing
          const [fall, splash, mark] = v.parts;
          const jt = BOSSES[b.kind].moves.jet!, lx = h.fx ?? h.x, lz = h.fz ?? h.z;
          const jaw = BOSSES[b.kind].parts.find((q) => q.name === 'jaw')!, [jx, jy, jz] = partAt(b, jaw);
          const mouth = fromBossFrame(b, jx, jy, jz + 1.2);
          const p1 = new THREE.Vector3(lx, h.y + 0.3, lz), from = new THREE.Vector3(mouth.x, mouth.y, mouth.z);
          const d = p1.clone().sub(from), len = d.length();
          fall.position.copy(from);
          fall.quaternion.setFromUnitVectors(Z_AXIS, d.divideScalar(len || 1));
          fall.scale.set(1.1, 1.1, len);
          splash.position.set(lx, h.y, lz);
          splash.scale.set(jt.radius * (0.95 + 0.08 * Math.sin(time * 30 + h.id)), 0.9 + 0.3 * Math.sin(time * 23), jt.radius * (0.95 + 0.08 * Math.sin(time * 27)));
          fall.visible = splash.visible = live;
          (splash.material as THREE.MeshBasicMaterial).opacity = (fall.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.2 * Math.sin(time * 41);
          mark.position.set(lx, h.y + 0.06, lz);
          mark.scale.setScalar(jt.radius);
          (mark.material as THREE.MeshBasicMaterial).opacity = live ? 0.5 : 0.3 + 0.5 * warnK * pulse;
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

  /**
   * A charged platform. While it warns, a dark cloud gathers right over it and
   * sparks crawl over the stone, more and more of them. Once it is live, bolts
   * come down from the cloud onto it, flickering, arcs run across it and the
   * cloud lights up: you can see from anywhere which platforms not to stand on.
   */
  private drawCharge(v: HazardView, h: Hazard, floor: number, live: boolean, warnK: number, time: number, pulse: number): void {
    const [glow, ...rest] = v.parts;
    const puffs = rest.slice(0, CLOUD_PUFFS.length), pieces = rest.slice(CLOUD_PUFFS.length);
    const r = this.rand, top = floor + 0.12;
    const gm = glow.material as THREE.MeshBasicMaterial;
    glow.position.set(h.x, floor + 0.05, h.z);
    glow.scale.set(h.size * 2, 1, h.size * 2);
    gm.color.setHex(live ? 0xd8f4ff : 0x9ae8ff);
    gm.opacity = live ? 0.45 + 0.35 * Math.sin(time * 37 + h.id) : 0.1 + 0.3 * warnK * pulse;
    // The cloud: puffs gathering (growing, darkening) while it warns, lit from inside once it strikes.
    const lit = live && r() < 0.35;
    const grow = 0.5 + 0.5 * warnK;
    puffs.forEach((m, i) => {
      const [ox, oy, oz, size] = CLOUD_PUFFS[i];
      const turn = time * 0.25 + h.id, c = Math.cos(turn), s = Math.sin(turn);
      const px = (ox * c - oz * s) * h.size * grow, pz = (ox * s + oz * c) * h.size * grow;
      m.position.set(h.x + px, floor + CHARGE_CLOUD + oy * 1.5, h.z + pz);
      m.scale.set(h.size * 0.9 * size * grow, 1.3 * size * grow, h.size * 0.9 * size * grow);
      m.rotation.y = turn * (i % 2 ? 1 : -1);
      const pm = m.material as THREE.MeshBasicMaterial;
      pm.color.setHex(lit ? 0xb8dcff : i % 2 ? 0x2e3546 : 0x232836);
      pm.opacity = live ? 0.95 : 0.15 + 0.75 * warnK;
    });

    let used = 0;
    // A jagged line from `a` to `b` in `n` pieces, each a thin box (lines are a pixel wide: lost at the game's low resolution).
    const bolt = (a: THREE.Vector3, b: THREE.Vector3, n: number, jag: number, thick: number) => {
      let prev = a.clone();
      for (let i = 1; i <= n && used < pieces.length; i++) {
        const p = a.clone().lerp(b, i / n);
        if (i < n) { p.x += (r() - 0.5) * jag * 2; p.z += (r() - 0.5) * jag * 2; p.y += (r() - 0.5) * jag * 0.5; }
        const m = pieces[used++], d = p.clone().sub(prev), len = d.length();
        m.position.copy(prev).add(p).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(Z_AXIS, d.divideScalar(len || 1));
        m.scale.set(thick, thick, len);
        m.visible = true;
        prev = p;
      }
    };
    const onTop = (edge = 0.85) => new THREE.Vector3(h.x + (r() - 0.5) * 2 * h.size * edge, top, h.z + (r() - 0.5) * 2 * h.size * edge);
    const spark = (n: number) => {
      for (let k = 0; k < n; k++) {
        const a = onTop(), ang = r() * Math.PI * 2, len = 1 + r() * 2;
        const b = new THREE.Vector3(a.x + Math.cos(ang) * len, top, a.z + Math.sin(ang) * len);
        bolt(a, b, 4, 0.35, 0.07);
      }
    };
    if (!live) {
      // Crackling: a spark now and then at first, a fizz of them just before it goes live.
      if (r() < 0.25 + 0.75 * warnK) spark(1 + Math.floor(warnK * 4));
    } else {
      // Bolts from the cloud down onto the stone (not every frame: lightning flickers), and current across it.
      const strikes = r() < 0.75 ? 1 + Math.floor(r() * 3) : 0;
      for (let k = 0; k < strikes; k++) {
        const from = new THREE.Vector3(h.x + (r() - 0.5) * h.size, floor + CHARGE_CLOUD - 0.5, h.z + (r() - 0.5) * h.size);
        const to = onTop();
        bolt(from, to, 10, 1.1, 0.16);
        // A fork splitting off partway down, dying out in the air.
        const at = from.clone().lerp(to, 0.3 + 0.3 * r());
        bolt(at, at.clone().add(new THREE.Vector3((r() - 0.5) * 6, -3 - r() * 3, (r() - 0.5) * 6)), 4, 0.6, 0.08);
      }
      spark(3);
    }
    for (let i = used; i < pieces.length; i++) pieces[i].visible = false;
  }

  private makeHazard(h: Hazard): HazardView {
    const root = new THREE.Group();
    const parts: THREE.Mesh[] = [];
    switch (h.kind) {
      case 'ring':
        // (the FOUNDRY's shockwave glows hot; the TIDECALLER's is water from its tail)
        if (h.axis === undefined) { parts.push(wallRing(this.kind === 'tidecaller' ? 0xa8eef8 : HOT, 0.85)); break; }
        {
          // THE CARILLON's bell: a ring of sound, pale gold, open at the hour; and that hour lit on the floor
          // (its shape is made as it is drawn: see the ring in drawHazards).
          const rg = ringOf(this.kind);
          parts.push(wallRing(0xfff0b8, 0.85, [h.axis, rg.opening]), new THREE.Mesh(new THREE.BufferGeometry(), basic(0xfff6d8, 0.35)));
        }
        break;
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
        // The glow on the stone, the storm cloud over it, and the pieces its lightning is drawn with.
        const geo = new THREE.PlaneGeometry(1, 1);
        geo.rotateX(-Math.PI / 2);
        parts.push(new THREE.Mesh(geo, basic(0x9ae8ff, 0.3)));
        for (let i = 0; i < CLOUD_PUFFS.length; i++) parts.push(new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), basic(0x262c3a, 0.5)));
        for (let i = 0; i < CHARGE_PIECES; i++) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basic(0xeef8ff, 0.95));
          m.visible = false;
          parts.push(m);
        }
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
      case 'breaker': {
        // Four walls of water (one along each side of the temple's square), and four glowing strips marking its line.
        for (let i = 0; i < 4; i++) parts.push(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basic(0x9ae8f0, 0.7)));
        for (let i = 0; i < 4; i++) parts.push(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basic(0xe8fff8, 0.7)));
        break;
      }
      case 'lap': {
        // The ring it will race round, a band on the floor as wide as it is (its radius never changes).
        const w = BOSSES[this.kind].moves.lap!.width / 2, geo = new THREE.RingGeometry(Math.max(0.1, h.size - w), h.size + w, 96);
        geo.rotateX(-Math.PI / 2);
        parts.push(new THREE.Mesh(geo, basic(0x9ae8f0, 0.4)));
        break;
      }
      case 'tail': {
        // Its tail rising out of the pool behind it: the stem and the flukes swept up and out, as a whale's.
        const stem = new THREE.BoxGeometry(1.1, 1, 1.4);
        stem.translate(0, 0.5, 0);
        const blade = (side: number) => {
          const g = new THREE.BoxGeometry(2.3, 0.32, 1.3);
          g.translate(side * 1.1, 0, 0);
          g.rotateZ(side * 0.4);
          return g;
        };
        parts.push(new THREE.Mesh(stem, basic(0x1e5a5a)), new THREE.Mesh(blade(-1), basic(0x2a7a74)), new THREE.Mesh(blade(1), basic(0x2a7a74)), floorRing(0.75, 0x9ae8f0));
        break;
      }
      case 'jet': {
        // The jet falling from its mouth (a box stretched from there to where it lands), its splash, and a ring where it lands.
        const fall = new THREE.BoxGeometry(1, 1, 1);
        fall.translate(0, 0, 0.5);
        const splash = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true);
        splash.translate(0, 0.5, 0);
        parts.push(new THREE.Mesh(fall, basic(0xd8f8ff, 0.8)), new THREE.Mesh(splash, basic(0xd8f8ff, 0.7)), floorRing(0.8, 0x9ae8f0));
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
