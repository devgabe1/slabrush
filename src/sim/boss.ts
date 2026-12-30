import { BOSSES, BOSS_MOVES, bossHp, bossRate, type BossId, type BossMove, type BossPart, type CarillonMoves, type FoundryMoves, type StormMoves, type TideMoves } from '../config/boss';
import { DT, PLAYER } from '../config/game';
import { v3, vcopy, type Vec3 } from '../core/vec';
import type { Rng } from '../core/rng';
import type { Player, SimEvent } from './types';

// BOSS rooms: the boss itself. It is not a player: it has a body made of blocks
// (BossDef.parts) that every weapon can hit (GameSim.bossRay / bossNear /
// hurtBoss), it decides what to do with the simulation's seeded random numbers
// (so it is the same on every run from the same seed), and only the host runs it.
// Clients draw it, and the hazards it makes, from the snapshot (SnapBoss).
//
// Every move warns before it hurts: a pose (fists up, wings raised), then marks
// (a ring, a glowing patch, a lane, a mark that follows you) for long enough to
// get out of the way. The hazards are plain data (Hazard), stepped here; nothing
// about them is solid, so movement and its prediction never change. The one
// thing that moves players is wind (gusts, the tornado): that goes into pmove as
// Player.wind, which the snapshot carries, so it is predicted like anything else.
//
//   SLAB FOUNDRY - stands in its lava pit; slams, throws, lava waves, burning floor, rain, slag, a ring of fire
//   STORMWING    - circles overhead, then perches on the spire; dives, feathers, lightning, charged platforms,
//                  gusts, sweeping arms of lightning, and a tornado in its last stage
//   THE CARILLON - a clockwork bell tower: clock hands sweeping the square (jump the low one, crouch under
//                  the high one), the bell striking the hour (rings of sound to jump), a pendulum, rolling cogs
//   TIDECALLER   - a sea serpent that dives and resurfaces in its pools (unhittable under water): bites down
//                  a marked lane, spits, raises geysers, floods the floor with the tide, whirlpools

/**
 * What it is doing: one of its moves (the warning pose, then it lets go), 'swoop' down a dive's lane,
 * 'recover' after a slam, a dive or a bite, 'submerge' (a swimmer, under water) and 'emerge' (coming up:
 * bubbles mark where), 'idle' between moves, 'morph' changing form into a new stage (nothing hurts it),
 * 'down' when beaten.
 */
export type BossAttack = 'idle' | BossMove | 'swoop' | 'recover' | 'submerge' | 'emerge' | 'glide' | 'morph' | 'down';
export const BOSS_ATTACKS: readonly BossAttack[] = ['idle', ...BOSS_MOVES, 'swoop', 'recover', 'submerge', 'emerge', 'glide', 'morph', 'down'];

/**
 * Something the boss set loose. Harmless while `t < warn` (only its mark shows),
 * then live for `life` seconds.
 *   ring     - a shockwave rolling out over the floor from (x, z); `size` is its radius. THE CARILLON's
 *              (its bell's sound) has a gap where `axis` points (see ringOf)
 *   slab     - a slab in the air from (fx, y, fz), landing on (x, z) at `warn`; `size` its blast
 *   wave     - a wall of lava sweeping the floor along `axis` (0 +x, 1 -x, 2 +z, 3 -z)
 *   tile     - a square of floor that burns, `size` across, centred on (x, z)
 *   drop     - a molten drop falling on (x, z) at `warn`; `size` its splash
 *   slag     - a blob chasing player `target`, at (x, y, z)
 *   squeeze  - a ring of fire round (x, z) closing in; `size` is how far it is now
 *   lane     - a dive's lane, from (fx, fz) to (x, z), `size` wide; live while the boss swoops down it
 *   feather  - a feather flying at (vx, vy, vz) from (x, y, z)
 *   bolt     - a mark following player `target` until `warn` minus the lock time; lightning strikes it, `size` across
 *   charge   - a platform crackling, then live: `size` is its half width
 *   gust     - wind across the arena, towards `axis` radians (the game's yaw)
 *   spin     - arms of lightning sweeping round (x, z)
 *   tornado  - a tornado round (x, z), pulling everyone in, as long as the stage lasts
 */
export type HazardKind = 'ring' | 'slab' | 'wave' | 'tile' | 'drop' | 'slag' | 'squeeze' | 'lane' | 'feather' | 'bolt' | 'charge' | 'gust' | 'spin' | 'tornado'
  | 'hands' | 'pendulum' | 'cog' | 'geyser' | 'tide' | 'whirl' | 'bubbles' | 'tail' | 'jet' | 'breaker' | 'lap';
export const HAZARD_KINDS: readonly HazardKind[] = ['ring', 'slab', 'wave', 'tile', 'drop', 'slag', 'squeeze', 'lane', 'feather', 'bolt', 'charge', 'gust', 'spin', 'tornado',
  'hands', 'pendulum', 'cog', 'geyser', 'tide', 'whirl', 'bubbles', 'tail', 'jet', 'breaker', 'lap'];
//   hands    - THE CARILLON's clock hands round (x, z): `axis` is where they start (radians), `size` how fast (its stage's `faster`)
//   pendulum - a blade swinging along x (`axis` 0, in the lane at z) or along z (`axis` 1, in the lane at x)
//   cog      - a cog wheel rolling from (fx, fz) towards (x, z), `size` its radius
//   geyser   - a mark at (x, z); at `warn` a geyser throws whoever is on it into the air
//   tide     - the water rising to `size` m above the floor, holding, draining (see tideLevel)
//   whirl    - a whirlpool round (x, z) dragging everyone in
//   bubbles  - where a swimmer is about to come up (at `warn`)
//   tail     - its tail rising out of its pool at (x, z), `size` across where it lands; it slams down at `warn`
//   breaker  - a wall of water rolling in from the walls: `size` is how far out it is (square: max of |x| and |z|)
//   lap      - the ring it is about to race round (centre (x, z), radius `size`), from where it is to the pool opposite
//   jet      - a jet of water from its pool at (x, z), after player `target`: it comes down at (fx, fz), on ground `y`
//              m high (`axis` and `size`: which way and how far that is from the pool)

export interface Hazard {
  id: number;
  kind: HazardKind;
  x: number; y: number; z: number;
  fx?: number; fz?: number; // slab: where it was thrown from; lane: where it starts
  /** The height of the surface it lands on or burns (the FOUNDRY's floor, or up on a corner deck). Absent: the arena's floor. */
  ground?: number;
  t: number; // seconds since it appeared
  warn: number;
  life: number;
  size: number;
  axis?: number; // wave: which way; gust: the yaw it blows towards
  target?: number; // slag, bolt
  vx?: number; vy?: number; vz?: number; // slag, feather
  /** Players it has already hurt (a shockwave, a wave, a dive: each player once). */
  hit?: number[];
  /** Arms of lightning: when each player was last hurt by them (seconds into it), so a pass hurts once. */
  hitT?: Record<number, number>;
  /** Seconds to its next burn (tiles, the ring of fire, a live platform). */
  tick?: number;
  /** Damage it does, where it is not the move's own (water spat by the TIDECALLER rides as a slab). */
  damage?: number;
}

export interface Boss {
  kind: BossId;
  pos: Vec3; // its feet (the FOUNDRY), the middle of its body (the STORMWING)
  yaw: number; // the game's yaw: facing (-sin, -cos)
  hp: number;
  maxHp: number;
  /** 0, 1 or 2: which of its stages it is in (BossDef.stages). */
  stage: number;
  attack: BossAttack;
  /** Seconds into the current attack. */
  attackT: number;
  /** Seconds until it starts its next move. */
  cooldown: number;
  /** Id of the player it is turned towards, -1 = nobody. */
  target: number;
  /** How many were on the team when the fight started (it was made this strong). */
  players: number;
  /** What it has set loose. */
  hazards: Hazard[];
  nextHazard: number;
  /** The last moves it made (it never makes the same one three times running). */
  last: BossMove[];
  /** A flyer: how far round its circle it is (radians). */
  angle: number;
  /** A flyer's dive: from (ax, ay, az) to (bx, bz). */
  dive?: { ax: number; ay: number; az: number; bx: number; bz: number };
  /** A swimmer: under water, out of sight and out of reach. */
  hidden?: boolean;
  /** A swimmer: which of its pools it is in, and seconds it has been up in it. */
  pool?: number;
  poolT?: number;
  /** It has crossed into a new stage and changes form as soon as it can ('morph'); nothing hurts it meanwhile. */
  morphDue?: boolean;
  /** The TIDECALLER's bite: how far its head lunges (m). */
  reach?: number;
  /** The TIDECALLER swimming through the flood to another pool (its 'glide'): from, to, how long it takes, and who it has run down. */
  glide?: { fx: number; fz: number; tx: number; tz: number; to: number; arc: boolean; dur: number; hit: number[]; sweep?: number };
  /** Damage put into its swelling throat sac during this windup (see choke). */
  crack?: number;
}

export function makeBoss(kind: BossId, pos: Vec3, yaw: number, players: number): Boss {
  const def = BOSSES[kind];
  const hp = bossHp(def, players);
  return {
    kind, pos: vcopy(pos), yaw, hp, maxHp: hp, stage: 0, attack: 'idle', attackT: 0,
    cooldown: def.rest, target: -1, players, hazards: [], nextHazard: 1, last: [],
    angle: Math.atan2(pos.z, pos.x),
    ...(def.swim ? { pool: 0, poolT: 0 } : {}),
  };
}

/** The stage it is in at this many hit points. */
export function bossStage(b: Pick<Boss, 'kind' | 'hp' | 'maxHp'>): number {
  const left = b.hp / b.maxHp;
  return BOSSES[b.kind].stages.filter((s) => left <= s).length;
}

/** Is this part of its body there in this stage (armour falls off, vents open, its heart lies bare)? */
export function partShown(part: BossPart, stage: number, attack?: BossAttack): boolean {
  if (part.during && !(attack && (part.during as BossAttack[]).includes(attack))) return false; // (only while it winds up that)
  return stage >= (part.from ?? 0) && stage <= (part.until ?? Infinity);
}

/** Can nothing hurt it right now: changing form, or about to? */
export function bossShielded(b: Pick<Boss, 'attack' | 'morphDue'>): boolean {
  return b.attack === 'morph' || !!b.morphDue;
}

/** How long a move's warning pose lasts. */
export function windupOf(kind: BossId, move: BossAttack): number {
  return (BOSSES[kind].moves[move as BossMove] as { windup: number } | undefined)?.windup ?? 1; // (not a move: a second)
}

const foundry = (kind: BossId) => BOSSES[kind].moves as FoundryMoves;
const storm = (kind: BossId) => BOSSES[kind].moves as StormMoves;
const carillon = (kind: BossId) => BOSSES[kind].moves as CarillonMoves;
const tide = (kind: BossId) => BOSSES[kind].moves as TideMoves;

/**
 * A ring rolling out over the floor: the FOUNDRY's slam shockwave, or THE CARILLON's bell striking
 * the hour. Where it starts (m from the centre), how fast it rolls, how thick and high it is, what it
 * does, and the gap it leaves (radians across, 0 for none).
 */
export function ringOf(kind: BossId): { start: number; speed: number; width: number; height: number; damage: number; push: number; opening: number } {
  if (kind === 'tidecaller') {
    const tl = tide(kind).tail; // (its tail slamming down into its pool)
    return { start: tl.start, speed: tl.speed, width: tl.width, height: tl.height, damage: tl.damage, push: tl.push, opening: 0 };
  }
  if (kind === 'carillon') {
    const tl = carillon(kind).toll;
    return { start: carillon(kind).hands.inner, speed: tl.speed, width: tl.width, height: tl.height, damage: tl.damage, push: tl.push, opening: tl.opening };
  }
  const sl = foundry(kind).slam;
  return { start: sl.reach, ...sl.ring, opening: 0 };
}

/** Is (x, z) in a ring's gap? The gap is centred on the ring's `axis` (an angle from +z towards +x). */
export function inRingGap(h: Hazard, opening: number, x: number, z: number): boolean {
  if (h.axis === undefined || opening <= 0) return false;
  const a = Math.atan2(x - h.x, z - h.z) - h.axis;
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) <= opening / 2;
}

/**
 * Where a part of its body is right now, in its own frame (x right, y up, z forward):
 * the FOUNDRY's fists and arms take up each move's pose in its warning, and rest on
 * the floor in front of it after a slam; the STORMWING's wings rise, sweep back or
 * reach forward. The hit boxes and the drawing both follow this, so what you see is
 * what you can hit.
 */
export function partAt(b: Pick<Boss, 'kind' | 'attack' | 'attackT' | 'pos'> & { reach?: number }, part: BossPart): [number, number, number] {
  const [x, y, z] = part.at;
  if (b.kind === 'tidecaller') {
    // Rearing back before a bite; then the head down on the floor at the end of it, the neck stretched along.
    const head = part.name === 'head' || part.name === 'jaw' || part.name === 'lure' || part.name === 'sac';
    if (b.attack === 'jet') {
      // Rearing up and back, throat out, as the sac swells.
      const k = Math.min(1, b.attackT / (windupOf(b.kind, 'jet') * 0.4));
      if (head) return [x, y + 1.4 * k, z - 1.2 * k];
      if (part.name === 'neck3') return [x, y + 0.7 * k, z - 0.6 * k];
      return [x, y, z];
    }
    if (b.attack === 'breaker') {
      // Rearing to its full height, to crash down.
      const k = Math.min(1, b.attackT / (windupOf(b.kind, 'breaker') * 0.7));
      if (head) return [x, y + 2.6 * k, z - 1.2 * k];
      if (part.name === 'neck3') return [x, y + 1.8 * k, z - 0.8 * k];
      if (part.name === 'neck2') return [x, y + 0.9 * k, z - 0.4 * k];
      return [x, y, z];
    }
    if (b.attack === 'tail') {
      // Head down and forward, as its tail comes up behind it.
      const k = Math.min(1, b.attackT / (windupOf(b.kind, 'tail') * 0.6));
      if (head) return [x, y - 1.6 * k, z + 1.4 * k];
      if (part.name === 'neck3') return [x, y - 0.8 * k, z + 0.7 * k];
      return [x, y, z];
    }
    if (b.attack === 'bite') {
      const k = Math.min(1, b.attackT / (windupOf(b.kind, 'bite') * 0.6));
      if (head) return [x, y + 1.2 * k, z - 1.6 * k];
      if (part.name === 'neck3') return [x, y + 0.6 * k, z - 0.8 * k];
      return [x, y, z];
    }
    if (b.attack === 'morph') {
      // Changing form: it coils down low, its head drawn to the water as the spout rises round it,
      // then rears to its full height, head thrown back.
      const { gather: g, release: r } = morphPhases(morphK(b));
      if (head) return [x, y - 2.6 * g + 1.8 * r, z - 1.6 * g - 1.4 * r];
      if (part.name === 'neck3') return [x, y - 1.8 * g + 0.9 * r, z - 1.2 * g - 0.7 * r];
      if (part.name === 'neck2') return [x, y - 0.9 * g + 0.4 * r, z - 0.5 * g];
      return [x, y, z];
    }
    if (b.attack === 'recover') {
      const r = Math.max(6, b.reach ?? 10), ground = -b.pos.y;
      switch (part.name) {
        case 'head': return [0, ground + 1, r];
        case 'jaw': return [0, ground + 0.35, r + 0.3];
        case 'lure': return [0, ground + 2.3, r - 0.7];
        case 'neck3': return [0, ground + 2.4, r * 0.68];
        case 'neck2': return [0, ground + 3.2, r * 0.38];
      }
    }
    return [x, y, z];
  }
  if (part.name.startsWith('wing')) {
    // Wings: raised over its back to call lightning or wind, swept back in a dive, folded perched.
    const pose = (dx: number, dy: number, dz: number, k: number): [number, number, number] => [x * (1 - dx * k), y + dy * k, z + dz * k];
    if (b.attack === 'morph') {
      // Changing form: wings wrapped forward round itself (a cocoon in the storm cloud), then flung up and wide.
      const { gather: g, release: r } = morphPhases(morphK(b));
      return [x * (1 - 0.55 * g + 0.1 * r), y - 0.4 * g + 2.8 * r, z + 1.6 * g - 0.6 * r];
    }
    const k = b.attack === 'swoop' || b.attack === 'recover' || b.attack === 'idle' || b.attack === 'down' ? 1
      : Math.min(1, b.attackT / (windupOf(b.kind, b.attack) * 0.6));
    switch (b.attack) {
      case 'dive': case 'swoop': return pose(0.35, 0.3, -1.4, k);
      case 'recover': return pose(0.45, 0.6, -0.4, 1);
      case 'feathers': return pose(-0.1, 0.4, 1.2, k);
      case 'lightning': case 'charge': case 'spin': return pose(0.3, 2.4, -0.3, k);
      case 'gust': return pose(-0.15, 0.6, 1.8, k);
    }
    return [x, y, z];
  }
  const fist = part.name.startsWith('fist'), arm = part.name.startsWith('arm');
  if (!fist && !arm) return [x, y, z];
  const mv = foundry(b.kind);
  if (b.attack === 'recover') {
    // The fist's middle sits just above the floor (y 0 in the world; the boss's feet may be lower).
    return fist ? [x, 0.9 - b.pos.y, mv.slam.reach] : [x, (y + 0.9 - b.pos.y) / 2 + 1.5, mv.slam.reach / 2];
  }
  if (b.attack === 'idle' || b.attack === 'down' || b.attack === 'swoop') return [x, y, z];
  const right = x > 0, a = fist ? 1 : 0.5; // an arm goes half as far as its fist
  if (b.attack === 'morph') {
    // Changing form: down on one knee, fists planted in the lava either side of it while it is reforged;
    // then up, arms flung high and wide.
    const { gather: g, release: r } = morphPhases(morphK(b));
    return [x * (1 + 0.25 * a * g + 0.35 * a * r), y - 1.6 * a * g + 4.2 * a * r, z + 0.6 * a * g - 0.5 * a * r];
  }
  // Into the pose over the first part of the warning, held until it lets go.
  const k = Math.min(1, b.attackT / (windupOf(b.kind, b.attack) * 0.6));
  switch (b.attack) {
    case 'slam': return [x, y + 4.5 * a * k, z];
    case 'throw': return right ? [x - 0.6 * a * k, y + 5.5 * a * k, z - 1.6 * a * k] : [x, y, z]; // the right arm drawn back over its shoulder
    case 'wave': return [x, y - 1.2 * a * k, z + 3 * a * k]; // both hands scooping into the lava in front
    case 'tiles': return [x, y + 2 * a * k, z + 0.8 * a * k]; // fists up, about to pound the pit's edge
    case 'rain': return [x * (1 - 0.4 * k), y + 6.5 * a * k, z]; // both arms high over its head
    case 'slag': return [x * (1 + 0.4 * a * k), y + 1 * a * k, z + 1.2 * a * k]; // arms out, offering up the core
    case 'squeeze': return [x * (1 + 0.6 * a * k), y + 3 * a * k, z]; // arms spread wide
  }
  return [x, y, z];
}

/** How far through changing form it is (0..1; 0 when it is not changing). */
export function morphK(b: Pick<Boss, 'kind' | 'attack' | 'attackT'>): number {
  return b.attack === 'morph' ? Math.min(1, b.attackT / BOSSES[b.kind].morph) : 0;
}

/** Where its new look takes over, as a share of changing form: between the gathering and the release. */
export const MORPH_SWITCH = 0.5;

/**
 * The two halves of changing form, each 0..1 (`k`: morphK): `gather`, drawing in on itself (in over the
 * first fifth, held, out just before the switch), then `release`, bursting out in its new form (in just
 * after the switch, held, eased out over the last part).
 */
export function morphPhases(k: number): { gather: number; release: number } {
  const ease = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c); };
  return {
    gather: Math.min(ease(k / 0.2), ease((MORPH_SWITCH + 0.04 - k) / 0.1)),
    release: Math.min(ease((k - MORPH_SWITCH + 0.02) / 0.1), ease((1 - k) / 0.25)),
  };
}

/**
 * A point (or, with `dir`, a direction) in the world, in the boss's own frame:
 * x to its right, y up from its feet, z forward. Shots and blasts are tested
 * against its parts in this frame, where each part is the true size and turned
 * as the boss is turned.
 */
export function toBossFrame(b: Pick<Boss, 'pos' | 'yaw'>, v: Vec3, dir = false): Vec3 {
  const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
  const x = dir ? v.x : v.x - b.pos.x, y = dir ? v.y : v.y - b.pos.y, z = dir ? v.z : v.z - b.pos.z;
  // right is (cos, -sin), forward is (-sin, -cos)
  return v3(x * c - z * s, y, -x * s - z * c);
}

/** A point in its own frame, back in the world. */
export function fromBossFrame(b: Pick<Boss, 'pos' | 'yaw'>, x: number, y: number, z: number): Vec3 {
  const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
  return v3(b.pos.x + x * c - z * s, b.pos.y + y, b.pos.z - x * s - z * c);
}

/** Each part of its body there now, as a box in its own frame (see toBossFrame). */
export function bossParts(b: Boss): { min: Vec3; max: Vec3; weak: number; name: string }[] {
  if (b.hidden) return []; // under water: nothing to hit
  return BOSSES[b.kind].parts.filter((p) => partShown(p, b.stage, b.attack)).map((p) => {
    const [x, y, z] = partAt(b, p);
    const [w, h, d] = p.size;
    return { min: v3(x - w / 2, y - h / 2, z - d / 2), max: v3(x + w / 2, y + h / 2, z + d / 2), weak: p.weak ?? 1, name: p.name };
  });
}

/** Each part of its body there now, as a box in the world, boxed square on the world's axes (a little generous when it is turned). */
export function bossBoxes(b: Boss): { min: Vec3; max: Vec3; weak: number; name: string }[] {
  if (b.hidden) return [];
  return BOSSES[b.kind].parts.filter((p) => partShown(p, b.stage, b.attack)).map((p) => {
    const [rx, up, fw] = partAt(b, p);
    const c = fromBossFrame(b, rx, up, fw);
    // A turned block, boxed square on the world's axes: wide enough whichever way it faces.
    const hw = Math.max(p.size[0], p.size[2]) / 2;
    return {
      min: v3(c.x - hw, c.y - p.size[1] / 2, c.z - hw),
      max: v3(c.x + hw, c.y + p.size[1] / 2, c.z + hw),
      weak: p.weak ?? 1, name: p.name,
    };
  });
}

/** Where to aim at it (its chest), for bots and turrets. */
export function bossCentre(b: Boss): Vec3 {
  return v3(b.pos.x, b.pos.y + BOSSES[b.kind].chest, b.pos.z);
}

/** Where a slab is (it flies on an arc, highest midway) `t` seconds into its flight. For drawing it. */
export function slabAt(h: Hazard): Vec3 {
  const k = Math.min(1, h.t / h.warn), fx = h.fx ?? h.x, fz = h.fz ?? h.z;
  return v3(fx + (h.x - fx) * k, h.y * (1 - k) + (h.ground ?? 0) * k + 9 * 4 * k * (1 - k), fz + (h.z - fz) * k);
}

/** A ring of fire's radius `t` seconds in: from the corners in, held, back out. */
export function squeezeRadius(kind: BossId, h: Pick<Hazard, 't' | 'warn'>): number {
  const def = BOSSES[kind], sq = foundry(kind).squeeze, outer = def.arena.half * Math.SQRT2 + 1;
  const t = h.t - h.warn;
  if (t <= 0) return outer;
  if (t < sq.close) return outer + (sq.inner - outer) * (t / sq.close);
  if (t < sq.close + sq.hold) return sq.inner;
  return sq.inner + (outer - sq.inner) * Math.min(1, (t - sq.close - sq.hold) / sq.open);
}

/** Where a lava wave's crest is along its axis (from one wall to the other), `t` seconds in. */
export function waveAt(kind: BossId, h: Pick<Hazard, 't' | 'warn'>): number {
  return -BOSSES[kind].arena.half + Math.max(0, h.t - h.warn) * foundry(kind).wave.speed;
}

/**
 * Is this hazard something the boss threw or shot that is still in flight (a REARVIEW can catch it)?
 * Where it is now, how it is moving (m/s), how big it is, and the damage it would do. Null: it is not
 * (a mark on the floor, a wave, lightning: nothing to catch).
 */
export function bossShot(b: Boss, h: Hazard): { at: Vec3; vel: Vec3; size: number; damage: number } | null {
  const def = BOSSES[b.kind];
  if ((h.kind === 'slab' || h.kind === 'drop') && h.t < h.warn) {
    const mv = def.moves;
    const dmg = h.damage ?? (h.kind === 'slab' ? mv.throw?.damage ?? 30 : mv.rain?.damage ?? 30);
    if (h.kind === 'slab') {
      const at = slabAt(h), next = slabAt({ ...h, t: h.t + DT });
      return { at, vel: v3((next.x - at.x) / DT, (next.y - at.y) / DT, (next.z - at.z) / DT), size: 0.9, damage: dmg };
    }
    // A drop falls from high above its mark (as it is drawn): catchable once it is low enough to reach.
    const k = h.t / h.warn, g = h.ground ?? def.arena.floor, y = g + 22 * (1 - k) * (1 - k);
    return { at: v3(h.x, y, h.z), vel: v3(0, -44 * (1 - k) / h.warn, 0), size: 0.5, damage: dmg };
  }
  if (h.kind === 'slag' && h.t >= h.warn) return { at: v3(h.x, h.y, h.z), vel: v3(h.vx ?? 0, 0, h.vz ?? 0), size: h.size, damage: (def.moves.slag?.damage ?? 30) };
  if (h.kind === 'feather') return { at: v3(h.x, h.y, h.z), vel: v3(h.vx ?? 0, h.vy ?? 0, h.vz ?? 0), size: 0.3, damage: def.moves.feathers?.damage ?? 14 };
  return null;
}

/** THE CARILLON's clock hands `t` seconds in: the angle (radians, from +x towards +z) of the low (minute) and high (hour) hand. */
export function handAngles(kind: BossId, h: Pick<Hazard, 't' | 'warn' | 'axis' | 'size'>): { low: number; high: number } {
  // Both turn the same way at the same speed, half a turn apart: they never cross, so it is always one or the
  // other coming at you (jump the low one, crouch under the high one), never both at once.
  const hd = (BOSSES[kind].moves as CarillonMoves).hands, run = Math.max(0, h.t - h.warn) * (h.size || 1);
  const a = (h.axis ?? 0) + hd.low.speed * run;
  return { low: a, high: a + Math.PI };
}

/** THE CARILLON's pendulum: where its blade is along its swing (m from the middle), `t` seconds in. */
export function pendulumAt(kind: BossId, h: Pick<Hazard, 't' | 'warn'>): number {
  const pd = (BOSSES[kind].moves as CarillonMoves).pendulum;
  return pd.swing * Math.sin((Math.max(0, h.t - h.warn) / pd.period) * Math.PI * 2);
}

/** A rolling cog: where it is now. */
export function cogAt(kind: BossId, h: Pick<Hazard, 't' | 'warn' | 'x' | 'z' | 'fx' | 'fz'>): { x: number; z: number } {
  const sp = (BOSSES[kind].moves as CarillonMoves).cogs.speed, fx = h.fx ?? 0, fz = h.fz ?? 0;
  const dx = h.x - fx, dz = h.z - fz, d = Math.hypot(dx, dz) || 1, s = Math.max(0, h.t - h.warn) * sp;
  return { x: fx + (dx / d) * s, z: fz + (dz / d) * s };
}

/** The tide: how high the water is (m), `t` seconds in. Below the floor while it warns. */
export function tideLevel(kind: BossId, h: Pick<Hazard, 't' | 'warn' | 'size'>): number {
  const td = (BOSSES[kind].moves as TideMoves).tide, low = BOSSES[kind].arena.floor - 0.6;
  const t = h.t - h.warn;
  if (t <= 0) return low;
  if (t < td.rise) return low + (h.size - low) * (t / td.rise);
  if (t < td.rise + td.hold) return h.size;
  return h.size + (low - h.size) * Math.min(1, (t - td.rise - td.hold) / td.fall);
}

/** Arms of lightning: the angle of the first arm `t` seconds in (the others are evenly spaced). */
export function spinAngle(kind: BossId, h: Pick<Hazard, 't' | 'warn'>): number {
  return Math.max(0, h.t - h.warn) * storm(kind).spin.speed;
}

/**
 * The wind on a player from what the boss has set loose (gusts, the tornado), in m/s²
 * along x and z. GameSim puts it in Player.wind each tick; pmove applies it, and the
 * snapshot carries it so a client predicts it.
 */
export function bossWind(b: Boss, p: Pick<Player, 'pos'>): { x: number; z: number } {
  let x = 0, z = 0;
  for (const h of b.hazards) {
    if (h.t < h.warn) continue;
    if (h.kind === 'gust') {
      const push = storm(b.kind).gust.push;
      x += -Math.sin(h.axis!) * push;
      z += -Math.cos(h.axis!) * push;
    } else if (h.kind === 'whirl') {
      // (its last stage's, there for good, pulls more gently: swim.pull)
      const wh = (BOSSES[b.kind].moves as TideMoves).whirl, dx = h.x - p.pos.x, dz = h.z - p.pos.z, d = Math.hypot(dx, dz);
      const pull = h.life >= FOREVER ? BOSSES[b.kind].swim!.pull : wh.pull;
      if (d < h.size && d > 0.5) { x += (dx / d) * pull; z += (dz / d) * pull; } // (`size`: its reach)
    } else if (h.kind === 'tornado') {
      const tor = BOSSES[b.kind].tornado!, dx = h.x - p.pos.x, dz = h.z - p.pos.z, d = Math.hypot(dx, dz);
      if (d > tor.eye) { x += (dx / d) * tor.pull; z += (dz / d) * tor.pull; }
    }
  }
  return { x, z };
}

/** What the boss needs from the simulation each tick. */
export interface BossWorld {
  players: Player[];
  rng: Rng;
  events: SimEvent[];
  /** Hurt a player (`at`: where the hit lands; `push`: the shove). */
  hurt(p: Player, dmg: number, at: Vec3, push: Vec3): void;
  /** The height of the ground at (x, z): the top of whatever stands there (terraces, altars) or the floor. */
  ground(x: number, z: number): number;
}

const standing = (p: Player) => p.alive && p.downT <= 0;
/** A hazard's life that never runs out (a last stage's tornado or whirlpool). */
const FOREVER = 1e6;

/** Where a jet may come down: towards (x, z) from its pool, but no nearer than `near` m and no further than `reach` m. */
function jetSpot(h: Pick<Hazard, 'x' | 'z'>, jt: TideMoves['jet'], x: number, z: number): { x: number; z: number } {
  const dx = x - h.x, dz = z - h.z, d = Math.hypot(dx, dz) || 1, k = Math.max(jt.near, Math.min(jt.reach, d)) / d;
  return { x: h.x + dx * k, z: h.z + dz * k };
}

/** One tick of the boss (host only): move, turn, make or carry on with a move, and step what it has set loose. */
export function bossStep(b: Boss, w: BossWorld): void {
  if (b.attack === 'down') {
    b.attackT += DT;
    b.hazards.length = 0;
    if (BOSSES[b.kind].flight) b.pos.y = Math.max(-30, b.pos.y - DT * (2 + b.attackT * 10)); // a flyer falls out of the sky
    return;
  }
  const def = BOSSES[b.kind];
  const rate = bossRate(b.players) * (def.stageRate[b.stage] ?? 1);
  // Its last stage's tornado blows for as long as the stage lasts.
  if (def.tornado && b.stage >= def.tornado.from && !b.hazards.some((h) => h.kind === 'tornado')) {
    const [px, , pz] = def.flight!.perch;
    add(b, { kind: 'tornado', x: px, y: def.arena.floor, z: pz, warn: 1.5, life: FOREVER, size: def.tornado.eye });
  }
  // A swimmer's last stage: once it has the middle pool, a whirlpool round it for good.
  const sw = def.swim;
  if (sw && b.stage >= sw.finale && b.pool === 0 && b.attack !== 'glide' && !b.hazards.some((h) => h.kind === 'whirl' && h.life >= FOREVER)) {
    add(b, { kind: 'whirl', x: sw.pools[0].x, y: def.arena.floor, z: sw.pools[0].z, warn: 1.5, life: FOREVER, size: sw.whirl, tick: 0 });
  }
  stepHazards(b, w);
  // Turn to face the nearest player still standing.
  let best = Infinity, target: Player | null = null;
  for (const p of w.players) {
    if (!standing(p)) continue; // (it leaves the fallen alone)
    const d = Math.hypot(p.pos.x - b.pos.x, p.pos.z - b.pos.z);
    if (d < best) { best = d; target = p; }
  }
  b.target = target ? target.id : -1;
  // Spraying its jet: its head follows the jet (the jet does the following).
  const jet = b.hazards.find((h) => h.kind === 'jet');
  if (jet) b.yaw = jet.axis! + Math.PI;
  else if (target && b.attack !== 'swoop' && b.attack !== 'recover' && b.attack !== 'glide' && !(b.attack === 'slam' && def.arena.pit) && !b.hidden) {
    const want = Math.atan2(-(target.pos.x - b.pos.x), -(target.pos.z - b.pos.z));
    let diff = want - b.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const step = def.turn * rate * DT * (b.attack === 'idle' || def.track ? 1 : 0.5); // (one that `track`s keeps its eyes on you, whatever it is doing)
    b.yaw += Math.max(-step, Math.min(step, diff));
  }
  // A new stage: as soon as it is free to (not mid-dive, not swimming between pools, not under water), it drops what it was doing,
  // clears the floor of what it had set loose and changes form. Its tornado stays: that comes with the stage.
  if (b.morphDue && b.attack !== 'swoop' && b.attack !== 'glide' && b.attack !== 'submerge' && b.attack !== 'emerge' && !b.hidden) {
    b.morphDue = false;
    b.attack = 'morph';
    b.attackT = 0;
    b.hazards = b.hazards.filter((h) => h.kind === 'tornado');
  }
  if (b.attack === 'morph') {
    if ((b.attackT += DT) >= def.morph) {
      rest(b, w, rate);
      if (def.swim) b.poolT = 0; // (a swimmer stays up a while longer after)
    }
    return;
  }
  if (def.flight) fly(b, rate);
  if (def.swim && swim(b, w)) return;
  // The FOUNDRY's pit is square: winding up a slam, it squares up to the nearest side of it, so its
  // fists come down on the floor beyond the rail (facing a corner, they would land over the lava).
  if (b.attack === 'slam' && def.arena.pit) {
    const want = Math.round(b.yaw / (Math.PI / 2)) * (Math.PI / 2), step = 3 * DT;
    b.yaw += Math.max(-step, Math.min(step, want - b.yaw));
  }

  if (b.attack === 'swoop') { swoop(b, w, rate); return; }
  if (b.attack === 'recover') {
    // Fists on the floor (the FOUNDRY) or perched on a platform (the STORMWING), getting its breath back: hit it now.
    const wait = def.moves.slam?.recover ?? def.moves.dive?.recover ?? def.moves.bite?.recover ?? 1;
    if ((b.attackT += DT) >= wait) rest(b, w, rate);
    return;
  }
  if (b.attack !== 'idle') {
    b.attackT += DT * Math.min(rate, 1.6); // (its warnings shorten a little as it speeds up, never by much)
    if (b.attackT >= windupOf(b.kind, b.attack)) letGo(b, b.attack as BossMove, w); // (the swimmer's own states are handled in swim)
    return;
  }
  // Not while its jet is still going (its head is busy with that), nor while it holds the tide in: then
  // the high ground is the way out, and on an altar there would be no room to dodge anything else.
  const tideIn = def.moves.tide && b.hazards.some((h) => h.kind === 'tide' && h.t < h.warn + tide(b.kind).tide.rise + tide(b.kind).tide.hold);
  if (target && !jet && !tideIn && (b.cooldown -= DT) <= 0) {
    const move = pickMove(b, w.rng, best);
    b.attack = move;
    b.attackT = 0;
    b.crack = 0;
    b.last = [...b.last.slice(-1), move];
    w.events.push({ t: 'boss', kind: 'windup', move, pos: bossCentre(b) });
    if (move === 'dive') markDive(b, w);
    if (move === 'bite') markBite(b, w, target);
    if (move === 'lap') markLap(b, w);
  }
}

/**
 * A swimmer: up in a pool for a while (it fights from there), then down (`submerge`: out of sight,
 * out of reach), then up in another pool after the bubbles have marked it (`emerge`). True while it
 * is under water (nothing else happens then).
 */
function swim(b: Boss, w: BossWorld): boolean {
  const sw = BOSSES[b.kind].swim!;
  if (b.attack === 'glide') { glide(b, w); return true; }
  if (b.attack === 'submerge') {
    b.hidden = true;
    if ((b.attackT += DT) >= sw.under) {
      // Which pool next: another one, nearest someone (it comes up among them).
      const up = w.players.filter(standing);
      const options = sw.pools.map((q, i) => ({ i, d: Math.min(...up.map((p) => Math.hypot(p.pos.x - q.x, p.pos.z - q.z)), 99) + w.rng.range(0, 8) }))
        .filter((o) => o.i !== b.pool);
      const next = options.sort((a2, c) => a2.d - c.d)[0].i;
      b.pool = next;
      const q = sw.pools[next];
      add(b, { kind: 'bubbles', x: q.x, y: BOSSES[b.kind].arena.floor, z: q.z, warn: sw.emerge, life: 0, size: q.half });
      b.attack = 'emerge';
      b.attackT = 0;
    }
    return true;
  }
  if (b.attack === 'emerge') {
    if ((b.attackT += DT) >= sw.emerge) {
      // Up: whoever is in the pool is thrown out of it.
      const q = sw.pools[b.pool ?? 0];
      b.pos.x = q.x; b.pos.z = q.z;
      b.hidden = false;
      b.poolT = 0;
      b.attack = 'idle';
      b.attackT = 0;
      b.cooldown = 0.9;
      w.events.push({ t: 'boss', kind: 'emerge', pos: v3(q.x, b.pos.y, q.z) });
      for (const p of w.players) {
        if (!standing(p) || Math.abs(p.pos.x - q.x) > q.half + 0.6 || Math.abs(p.pos.z - q.z) > q.half + 0.6 || p.pos.y > b.pos.y + 1) continue;
        const dx = p.pos.x - q.x, dz = p.pos.z - q.z, d = Math.hypot(dx, dz) || 1;
        w.hurt(p, sw.damage, v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3((dx / d) * 8, 11, (dz / d) * 8));
      }
    }
    return true;
  }
  // Its last stage: to the middle pool (in plain sight), and there it stays.
  if (b.stage >= sw.finale) {
    if (b.pool !== 0 && b.attack === 'idle') { startGlide(b, w, 0); return true; }
    return false;
  }
  // Up long enough, and between moves: on to another pool. Once the temple is flooded, through the
  // flood in plain sight; before that, down under the water and up somewhere else.
  if (b.attack === 'idle' && (b.poolT = (b.poolT ?? 0) + DT) >= sw.stay && b.stage >= sw.glideFrom) {
    startGlide(b, w, nextPool(b, w));
    return true;
  }
  if (b.attack === 'idle' && (b.poolT ?? 0) >= sw.stay) {
    b.attack = 'submerge';
    b.attackT = 0;
    w.events.push({ t: 'boss', kind: 'submerge', pos: bossCentre(b) });
    return true;
  }
  return false;
}

/**
 * Where a swimmer goes next through the flood: from the middle, the side pool nearest someone;
 * from a side pool, one of the two either side of it (the nearer someone), round the temple.
 */
function nextPool(b: Boss, w: BossWorld): number {
  const pools = BOSSES[b.kind].swim!.pools, at = pools[b.pool ?? 0];
  const up = w.players.filter(standing);
  const near = (i: number) => Math.min(99, ...up.map((p) => Math.hypot(p.pos.x - pools[i].x, p.pos.z - pools[i].z))) + w.rng.range(0, 6);
  const sides = pools.map((_, i) => i).filter((i) => i !== 0 && i !== b.pool);
  const options = b.pool === 0 ? sides : sides.filter((i) => Math.hypot(pools[i].x - at.x, pools[i].z - at.z) < Math.hypot(at.x, at.z) * 1.6);
  return options.sort((i, j) => near(i) - near(j))[0] ?? 0;
}

/** Off through the flood to pool `to`: round the temple between two side pools, straight to or from the middle. */
function startGlide(b: Boss, w: BossWorld, to: number): void {
  const sw = BOSSES[b.kind].swim!, q = sw.pools[to];
  const arc = (b.pool ?? 0) !== 0 && to !== 0;
  const r = Math.hypot(b.pos.x, b.pos.z);
  const len = arc ? r * Math.abs(angleTo(Math.atan2(b.pos.z, b.pos.x), Math.atan2(q.z, q.x))) : Math.hypot(q.x - b.pos.x, q.z - b.pos.z);
  b.glide = { fx: b.pos.x, fz: b.pos.z, tx: q.x, tz: q.z, to, arc, dur: Math.max(0.5, len / sw.glide), hit: [] };
  b.attack = 'glide';
  b.attackT = 0;
  w.events.push({ t: 'boss', kind: 'submerge', pos: bossCentre(b) });
}

/**
 * A lap's warning: the ring it will race round is marked (through every side pool), and which way it
 * goes: half way round, to the pool opposite, the way that passes nearer someone.
 */
function markLap(b: Boss, w: BossWorld): void {
  const sw = BOSSES[b.kind].swim!, lp = tide(b.kind).lap, r = Math.hypot(b.pos.x, b.pos.z), a0 = Math.atan2(b.pos.z, b.pos.x);
  const across = { x: -b.pos.x, z: -b.pos.z }, to = sw.pools.findIndex((q) => Math.hypot(q.x - across.x, q.z - across.z) < 0.5);
  // Which way round: the half nearer whoever is nearest it (a quarter of the way round each way).
  const p = w.players.filter(standing).sort((a, c) => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) - Math.hypot(c.pos.x - b.pos.x, c.pos.z - b.pos.z))[0];
  const side = (s: number) => ({ x: Math.cos(a0 + s * Math.PI / 2) * r, z: Math.sin(a0 + s * Math.PI / 2) * r });
  const dir = !p ? 1 : Math.hypot(p.pos.x - side(1).x, p.pos.z - side(1).z) <= Math.hypot(p.pos.x - side(-1).x, p.pos.z - side(-1).z) ? 1 : -1;
  b.glide = { fx: b.pos.x, fz: b.pos.z, tx: across.x, tz: across.z, to: to < 0 ? (b.pool ?? 0) : to, arc: true, sweep: dir * Math.PI, dur: (Math.PI * r) / lp.speed, hit: [] };
  add(b, { kind: 'lap', x: 0, y: BOSSES[b.kind].arena.floor, z: 0, axis: dir, warn: lp.windup, life: b.glide.dur, size: r });
}

/** The shortest turn from angle `a` to angle `c`. */
const angleTo = (a: number, c: number) => Math.atan2(Math.sin(c - a), Math.cos(c - a));

/** Where a gliding swimmer is, `k` (0..1) of the way along. */
export function glideAt(g: NonNullable<Boss['glide']>, k: number): { x: number; z: number } {
  if (!g.arc) return { x: g.fx + (g.tx - g.fx) * k, z: g.fz + (g.tz - g.fz) * k };
  // (round the shorter way; a lap goes `sweep` radians round, whichever way that is)
  const r = Math.hypot(g.fx, g.fz), a0 = Math.atan2(g.fz, g.fx), a = a0 + (g.sweep ?? angleTo(a0, Math.atan2(g.tz, g.tx))) * k;
  return { x: Math.cos(a) * r, z: Math.sin(a) * r };
}

/** Swimming through the flood, head low, running down whoever is in the way. */
function glide(b: Boss, w: BossWorld): void {
  const sw = BOSSES[b.kind].swim!, g = b.glide!;
  b.attackT += DT;
  const k = Math.min(1, b.attackT / g.dur), at = glideAt(g, k), ahead = glideAt(g, Math.min(1, k + 0.05));
  if (Math.hypot(ahead.x - at.x, ahead.z - at.z) > 1e-3) b.yaw = Math.atan2(-(ahead.x - at.x), -(ahead.z - at.z));
  b.pos.x = at.x; b.pos.z = at.z;
  for (const p of w.players) {
    if (!standing(p) || g.hit.includes(p.id) || p.pos.y > BOSSES[b.kind].arena.floor + 2.5) continue;
    const dx = p.pos.x - at.x, dz = p.pos.z - at.z, d = Math.hypot(dx, dz) || 1;
    if (d > 2.8) continue;
    g.hit.push(p.id);
    w.hurt(p, sw.ram, v3(p.pos.x, p.pos.y + 0.8, p.pos.z), v3((dx / d) * 9, 7, (dz / d) * 9));
  }
  if (k < 1) return;
  // There: up in the pool, and on with the fight.
  b.pool = g.to;
  b.poolT = 0;
  b.glide = undefined;
  b.attack = 'idle';
  b.attackT = 0;
  b.cooldown = 0.8;
  w.events.push({ t: 'boss', kind: 'emerge', pos: v3(b.pos.x, b.pos.y, b.pos.z) });
}

/**
 * Its throat sac, swelling while it winds up its jet, has taken `dmg`. Enough of it (jet.crack) and
 * the jet never comes: it chokes, and its head crashes down on the floor in front of it for `stun`
 * seconds (as after a bite: hit it there). True if that blow choked it.
 */
export function choke(b: Boss, dmg: number, w: Pick<BossWorld, 'events'>): boolean {
  const jt = (BOSSES[b.kind].moves as TideMoves).jet;
  if (!jt || b.attack !== 'jet') return false;
  b.crack = (b.crack ?? 0) + dmg;
  if (b.crack < jt.crack) return false;
  b.reach = 8;
  b.attack = 'recover';
  b.attackT = (BOSSES[b.kind].moves as TideMoves).bite.recover - jt.stun; // ('recover' ends at the bite's recover: `stun` seconds from now)
  const head = fromBossFrame(b, 0, 0, b.reach);
  w.events.push({ t: 'boss', kind: 'stun', pos: v3(head.x, BOSSES[b.kind].arena.floor, head.z) });
  return true;
}

/** A bite's warning: it turns on its target and a lane is marked from its pool to them (as far as it reaches). */
function markBite(b: Boss, w: BossWorld, target: Player): void {
  const bt = (BOSSES[b.kind].moves as TideMoves).bite;
  const dx = target.pos.x - b.pos.x, dz = target.pos.z - b.pos.z, d = Math.hypot(dx, dz) || 1;
  const reach = Math.max(6, Math.min(bt.reach, d + 1.5));
  b.yaw = Math.atan2(-dx, -dz);
  b.reach = reach;
  add(b, { kind: 'lane', x: b.pos.x + (dx / d) * reach, y: BOSSES[b.kind].arena.floor, z: b.pos.z + (dz / d) * reach, fx: b.pos.x, fz: b.pos.z, warn: bt.windup, life: bt.recover, size: bt.width });
  void w;
}

/**
 * A flyer between moves: circling the arena (its first stage) or settling on its perch
 * (after that), never faster than `fly` m/s. While it warns it hangs where it is.
 */
function fly(b: Boss, rate: number): void {
  const f = BOSSES[b.kind].flight!;
  if (b.attack !== 'idle') return;
  let tx: number, ty: number, tz: number;
  if (b.stage === 0) {
    b.angle += f.speed * rate * DT;
    tx = Math.cos(b.angle) * f.radius; ty = f.height; tz = Math.sin(b.angle) * f.radius;
  } else {
    [tx, ty, tz] = f.perch;
  }
  const dx = tx - b.pos.x, dy = ty - b.pos.y, dz = tz - b.pos.z, d = Math.hypot(dx, dy, dz), step = f.fly * DT;
  if (d <= step) { b.pos.x = tx; b.pos.y = ty; b.pos.z = tz; return; }
  b.pos.x += (dx / d) * step; b.pos.y += (dy / d) * step; b.pos.z += (dz / d) * step;
}

/** A breather after a move. */
function rest(b: Boss, w: BossWorld, rate: number): void {
  const def = BOSSES[b.kind];
  b.attack = 'idle';
  b.attackT = 0;
  // Now and then (more often in its later stages) it goes straight on into another move: a combo.
  const combo = def.combo?.[b.stage] ?? 0;
  b.cooldown = combo > 0 && w.rng.next() < combo ? def.comboGap ?? 0.5 : def.rest * w.rng.range(0.8, 1.2) / rate;
}

/** Its next move: one of this stage's, by weight, never the same three times in a row. */
function pickMove(b: Boss, rng: Rng, nearest = 0): BossMove {
  const table = BOSSES[b.kind].stageMoves[b.stage] ?? BOSSES[b.kind].stageMoves[0];
  const twice = b.last.length === 2 && b.last[0] === b.last[1] ? b.last[0] : undefined;
  // (No bite at someone further than its neck reaches: something that reaches them instead.)
  const bite = (BOSSES[b.kind].moves as TideMoves).bite;
  const outOfReach = (m: BossMove) => (m === 'bite' && !!bite && nearest > bite.reach)
    || (m === 'lap' && (!b.pool || b.attack === 'glide')); // (a lap starts from a side pool)
  let options = (Object.entries(table) as [BossMove, number][]).filter(([m, wgt]) => wgt > 0 && m !== twice && !outOfReach(m));
  if (!options.length) options = (Object.entries(table) as [BossMove, number][]).filter(([m, wgt]) => wgt > 0 && m !== twice);
  const total = options.reduce((s, [, wgt]) => s + wgt, 0);
  let r = rng.next() * total;
  for (const [m, wgt] of options) if ((r -= wgt) < 0) return m;
  return options[options.length - 1][0];
}

/** How many of something, with more for every two players after the first. */
const scaled = (b: Boss, count: number, more: number) => count + more * Math.floor(Math.max(0, b.players - 1) / 2);

/** Players to aim at, one after another round the team (starting with a random one). */
function aims(w: BossWorld, n: number): Player[] {
  const up = w.players.filter(standing);
  if (!up.length) return [];
  const first = w.rng.int(0, up.length - 1);
  return Array.from({ length: n }, (_, i) => up[(first + i) % up.length]);
}

/**
 * A spot on the FOUNDRY's floor, or up on one of its corner decks (no hiding up there): not in
 * the pit, inside the walls, and a mark `margin` m across lies wholly on one or the other, never
 * across a deck's edge. `y` is the height of the surface it is on.
 */
function onFloor(b: Boss, x: number, z: number, margin = 1): { x: number; z: number; y: number } {
  const a = BOSSES[b.kind].arena, lim = a.half - margin;
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  const edge = (a.pit ?? 0) + 1 + margin;
  if (Math.max(Math.abs(x), Math.abs(z)) < edge) {
    // In (or over) the pit: out to its nearest edge.
    if (Math.abs(x) > Math.abs(z)) x = Math.sign(x || 1) * edge; else z = Math.sign(z || 1) * edge;
  }
  if (!a.deck) return { x, z, y: a.floor };
  const d = a.half - a.deck; // where the decks start
  if (Math.abs(x) > d && Math.abs(z) > d) {
    // On a deck: the whole mark on it.
    x = Math.sign(x) * Math.max(Math.abs(x), d + margin);
    z = Math.sign(z) * Math.max(Math.abs(z), d + margin);
    return { x, z, y: a.deckHeight ?? a.floor };
  }
  if (Math.abs(x) > d - margin && Math.abs(z) > d - margin) {
    // On the floor right against a deck: the whole mark on the floor.
    if (Math.abs(x) > d) z = Math.sign(z) * (d - margin); else x = Math.sign(x) * (d - margin);
  }
  return { x, z, y: a.floor };
}

/** The STORMWING's platforms: the one nearest a point (index into arena.platforms). */
function nearestPlatform(b: Boss, x: number, z: number, outerOnly = false): number {
  const ps = BOSSES[b.kind].arena.platforms!;
  let best = outerOnly ? 1 : 0, bd = Infinity;
  ps.forEach((q, i) => {
    if (outerOnly && i === 0) return;
    const d = Math.hypot(q.x - x, q.z - z);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** Standing on a STORMWING platform (feet on its top)? */
function onPlatform(b: Boss, p: Player, i: number): boolean {
  const q = BOSSES[b.kind].arena.platforms![i], floor = BOSSES[b.kind].arena.floor;
  return Math.abs(p.pos.x - q.x) <= q.half && Math.abs(p.pos.z - q.z) <= q.half && p.pos.y >= floor - 0.2 && p.pos.y <= floor + 0.3;
}

function add(b: Boss, h: Omit<Hazard, 'id' | 't'>): void {
  b.hazards.push({ ...h, id: b.nextHazard++, t: 0 });
}

/**
 * A dive's warning: the lane is marked, from straight under it, through the player
 * it is after, on to the platform beyond them (where it will land).
 */
function markDive(b: Boss, w: BossWorld): void {
  const dv = storm(b.kind).dive, a = BOSSES[b.kind].arena;
  const p = aims(w, 1)[0];
  const tx = p?.pos.x ?? 0, tz = p?.pos.z ?? 0;
  const dx = tx - b.pos.x, dz = tz - b.pos.z, d = Math.hypot(dx, dz) || 1;
  // On through them, to the platform nearest a point 6 m past them.
  const land = a.platforms![nearestPlatform(b, tx + (dx / d) * 6, tz + (dz / d) * 6)];
  b.dive = { ax: b.pos.x, ay: b.pos.y, az: b.pos.z, bx: land.x, bz: land.z };
  add(b, { kind: 'lane', x: land.x, y: a.floor, z: land.z, fx: b.pos.x, fz: b.pos.z, warn: dv.windup, life: dv.swoop, size: dv.width, hit: [] });
}

/** Swooping down its lane: low over the platforms, through anyone in the way; it ends perched where the lane ends. */
function swoop(b: Boss, w: BossWorld, rate: number): void {
  const dv = storm(b.kind).dive, d = b.dive!, floor = BOSSES[b.kind].arena.floor;
  b.attackT += DT;
  const k = Math.min(1, b.attackT / dv.swoop);
  const low = floor + dv.height;
  b.pos.x = d.ax + (d.bx - d.ax) * k;
  b.pos.z = d.az + (d.bz - d.az) * k;
  b.pos.y = d.ay + (low - d.ay) * Math.min(1, k * 2.5); // down fast, then skimming along
  const lane = b.hazards.find((h) => h.kind === 'lane');
  for (const p of w.players) {
    if (!standing(p) || lane?.hit?.includes(p.id)) continue;
    if (Math.hypot(p.pos.x - b.pos.x, p.pos.z - b.pos.z) > dv.width / 2 + 0.8 || Math.abs(p.pos.y + 0.9 - b.pos.y) > 1.8) continue;
    lane?.hit?.push(p.id);
    const fx = d.bx - d.ax, fz = d.bz - d.az, fl = Math.hypot(fx, fz) || 1;
    w.hurt(p, dv.damage, v3(p.pos.x, p.pos.y + 1, p.pos.z), v3((fx / fl) * dv.push, 6, (fz / fl) * dv.push));
  }
  if (k >= 1) {
    // Landed on the platform at the end of the lane, wings spread: hit it now.
    b.pos.y = floor + 1.9;
    b.attack = 'recover';
    b.attackT = 0;
    w.events.push({ t: 'boss', kind: 'slam', pos: v3(b.pos.x, floor, b.pos.z) });
    void rate;
  }
}

/** The warning is over: the move happens. */
function letGo(b: Boss, move: BossMove, w: BossWorld): void {
  const def = BOSSES[b.kind], floor = def.arena.floor;
  const rate = bossRate(b.players) * (def.stageRate[b.stage] ?? 1);
  w.events.push({ t: 'boss', kind: 'cast', move, pos: bossCentre(b) });
  switch (move) {
    case 'slam': {
      const sl = foundry(b.kind).slam;
      // Down come the fists, `reach` in front of it: everyone near them is thrown, and a shockwave rolls out.
      const at = fromBossFrame(b, 0, 0, sl.reach);
      w.events.push({ t: 'boss', kind: 'slam', pos: v3(at.x, floor, at.z) });
      for (const p of w.players) {
        if (!standing(p) || p.pos.y > floor + 1.5) continue;
        const dx = p.pos.x - at.x, dz = p.pos.z - at.z, d = Math.hypot(dx, dz);
        if (d > sl.fist) continue;
        const out = d > 0.01 ? v3(dx / d, 0, dz / d) : v3(1, 0, 0);
        w.hurt(p, sl.damage, v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3(out.x * sl.push, sl.lift, out.z * sl.push));
      }
      // One shockwave, or (later stages) a train of them a moment apart: one jump does not clear them all.
      const rings = sl.rings[b.stage] ?? 1;
      for (let i = 0; i < rings; i++) add(b, { kind: 'ring', x: b.pos.x, y: floor, z: b.pos.z, warn: i * sl.ringGap, life: 6, size: ringOf(b.kind).start, hit: [] });
      b.attack = 'recover';
      b.attackT = 0;
      return;
    }
    case 'throw': {
      const th = foundry(b.kind).throw;
      const hand = fromBossFrame(b, 3.4, 9, -1);
      for (const p of aims(w, scaled(b, th.count, th.more))) {
        // Where they will be if they keep going: running in a straight line is not enough.
        const lead = th.flight * 0.85;
        const spot = onFloor(b, p.pos.x + p.vel.x * lead + w.rng.range(-1.2, 1.2), p.pos.z + p.vel.z * lead + w.rng.range(-1.2, 1.2));
        add(b, { kind: 'slab', x: spot.x, y: hand.y, z: spot.z, ground: spot.y, fx: hand.x, fz: hand.z, warn: th.flight, life: 0, size: th.radius });
      }
      break;
    }
    case 'wave': {
      const wv = foundry(b.kind).wave, axis = w.rng.int(0, 3), life = (def.arena.half * 2 + 2) / wv.speed;
      add(b, { kind: 'wave', x: 0, y: floor, z: 0, axis, warn: wv.warn, life, size: wv.width, hit: [] });
      // Later, a second one across it, right behind: where they meet there is no running from both.
      if (b.stage >= wv.cross) {
        add(b, { kind: 'wave', x: 0, y: floor, z: 0, axis: (axis < 2 ? 2 : 0) + w.rng.int(0, 1), warn: wv.warn + wv.crossGap, life, size: wv.width, hit: [] });
      }
      break;
    }
    case 'tiles': {
      const tl = foundry(b.kind).tiles, n = scaled(b, tl.count, tl.more);
      // Some under the players' feet, the rest anywhere on the floor.
      const under = aims(w, Math.ceil(n / 2));
      for (let i = 0; i < n; i++) {
        const p = under[i];
        const spot = p ? onFloor(b, p.pos.x + p.vel.x * 0.4, p.pos.z + p.vel.z * 0.4, tl.size / 2) : onFloor(b, w.rng.range(-def.arena.half, def.arena.half), w.rng.range(-def.arena.half, def.arena.half), tl.size / 2);
        add(b, { kind: 'tile', x: spot.x, y: floor, z: spot.z, ground: spot.y, warn: tl.warn, life: tl.burn, size: tl.size, tick: 0 });
      }
      break;
    }
    case 'rain': {
      const rn = foundry(b.kind).rain, n = scaled(b, rn.count, rn.more), targets = aims(w, n);
      targets.forEach((p, i) => {
        const spot = onFloor(b, p.pos.x + p.vel.x * 0.5 + w.rng.range(-rn.spread, rn.spread), p.pos.z + p.vel.z * 0.5 + w.rng.range(-rn.spread, rn.spread), 0.5);
        add(b, { kind: 'drop', x: spot.x, y: floor, z: spot.z, ground: spot.y, warn: rn.warn + i * rn.spacing, life: 0, size: rn.radius });
      });
      break;
    }
    case 'slag': {
      const sg = foundry(b.kind).slag, core = fromBossFrame(b, 0, 5.2, 2.6);
      aims(w, scaled(b, sg.count, sg.more)).forEach((p, i) => {
        const a = b.yaw + (i - 0.5) * 0.8;
        add(b, { kind: 'slag', x: core.x, y: core.y, z: core.z, target: p.id, vx: -Math.sin(a) * sg.speed, vz: -Math.cos(a) * sg.speed, warn: 0.6, life: sg.life, size: sg.radius });
      });
      break;
    }
    case 'squeeze': {
      const sq = foundry(b.kind).squeeze;
      add(b, { kind: 'squeeze', x: b.pos.x, y: floor, z: b.pos.z, warn: sq.warn, life: sq.close + sq.hold + sq.open, size: squeezeRadius(b.kind, { t: 0, warn: sq.warn }), tick: 0 });
      break;
    }
    case 'dive':
      // Down the lane it marked.
      b.attack = 'swoop';
      b.attackT = 0;
      return;
    case 'feathers': {
      const ft = storm(b.kind).feathers, from = fromBossFrame(b, 0, 0.6, 3);
      for (const p of aims(w, scaled(b, ft.count, ft.more))) {
        // A fan of them, at where the player's middle is.
        const dx = p.pos.x - from.x, dy = p.pos.y + 0.9 - from.y, dz = p.pos.z - from.z, d = Math.hypot(dx, dy, dz) || 1;
        const yaw0 = Math.atan2(dx, dz), pitch = Math.asin(dy / d);
        for (let i = 0; i < ft.per; i++) {
          const yaw = yaw0 + ((i - (ft.per - 1) / 2) / Math.max(1, ft.per - 1)) * (ft.spread * Math.PI / 180);
          add(b, {
            kind: 'feather', x: from.x, y: from.y, z: from.z, warn: 0, life: ft.life, size: 0.5,
            vx: Math.sin(yaw) * Math.cos(pitch) * ft.speed, vy: Math.sin(pitch) * ft.speed, vz: Math.cos(yaw) * Math.cos(pitch) * ft.speed,
          });
        }
      }
      break;
    }
    case 'lightning': {
      const lt = storm(b.kind).lightning;
      aims(w, scaled(b, lt.count, lt.more)).forEach((p, i) => {
        add(b, { kind: 'bolt', x: p.pos.x, y: floor, z: p.pos.z, target: p.id, warn: lt.track + lt.lock + i * lt.spacing, life: 0, size: lt.radius });
      });
      break;
    }
    case 'charge': {
      const ch = storm(b.kind).charge, n = scaled(b, ch.count, ch.more), ps = def.arena.platforms!;
      // The platforms people are standing on first, then others at random (never the middle one: it is the way out).
      const picked: number[] = [];
      for (const p of aims(w, n)) {
        const i = nearestPlatform(b, p.pos.x, p.pos.z, true);
        if (!picked.includes(i)) picked.push(i);
      }
      while (picked.length < Math.min(n, ps.length - 1)) {
        const i = w.rng.int(1, ps.length - 1);
        if (!picked.includes(i)) picked.push(i);
      }
      for (const i of picked) add(b, { kind: 'charge', x: ps[i].x, y: floor, z: ps[i].z, warn: ch.warn, life: ch.live, size: ps[i].half, tick: 0 });
      break;
    }
    case 'gust': {
      const gu = storm(b.kind).gust;
      add(b, { kind: 'gust', x: 0, y: floor, z: 0, axis: w.rng.range(-Math.PI, Math.PI), warn: gu.warn, life: gu.live, size: 0 });
      break;
    }
    case 'spin': {
      const sp = storm(b.kind).spin, [cx, , cz] = def.flight?.perch ?? [b.pos.x, 0, b.pos.z]; // round its perch (the middle of the arena)
      add(b, { kind: 'spin', x: cx, y: floor, z: cz, warn: sp.warn, life: sp.live, size: sp.outer, hitT: {} });
      break;
    }
    case 'hands': {
      const hd = carillon(b.kind).hands;
      add(b, { kind: 'hands', x: b.pos.x, y: floor, z: b.pos.z, axis: w.rng.range(-Math.PI, Math.PI), warn: hd.warn, life: hd.live, size: hd.faster[b.stage] ?? 1, hitT: {} });
      break;
    }
    case 'toll': {
      // The bell strikes the hour: a ring of sound for each stroke, `every` seconds apart. Each leaves a
      // gap where the hour points on the clock, a few hours round from the last: jump the ring, or meet its gap.
      const tl = carillon(b.kind).toll, n = tl.strikes[b.stage] ?? 3;
      let hour = w.rng.int(0, 11);
      for (let i = 0; i < n; i++) {
        add(b, { kind: 'ring', x: b.pos.x, y: floor, z: b.pos.z, axis: (hour * Math.PI) / 6, warn: tl.warn + i * tl.every, life: 6, size: ringOf(b.kind).start, hit: [] });
        hour = (hour + w.rng.int(3, 9)) % 12;
      }
      break;
    }
    case 'pendulum': {
      // Across the lane someone is in (along x or along z).
      const pd = carillon(b.kind).pendulum, p = aims(w, 1)[0], axis = w.rng.int(0, 1), lim = def.arena.half - pd.length / 2;
      const lane = Math.max(-lim, Math.min(lim, p ? (axis === 0 ? p.pos.z : p.pos.x) : 0));
      add(b, { kind: 'pendulum', x: axis === 1 ? lane : 0, y: floor, z: axis === 0 ? lane : 0, axis, warn: pd.warn, life: pd.live, size: pd.length, hitT: {} });
      break;
    }
    case 'cogs': {
      const cg = carillon(b.kind).cogs;
      for (const p of aims(w, scaled(b, cg.count, cg.more))) {
        const a = Math.atan2(p.pos.z - b.pos.z, p.pos.x - b.pos.x) + w.rng.range(-0.12, 0.12);
        const fx = b.pos.x + Math.cos(a) * 4, fz = b.pos.z + Math.sin(a) * 4;
        const far = def.arena.half * 2;
        add(b, { kind: 'cog', x: fx + Math.cos(a) * far, y: floor, z: fz + Math.sin(a) * far, fx, fz, warn: cg.warn, life: far / cg.speed, size: cg.radius, hit: [] });
      }
      break;
    }
    case 'bite': {
      // Down the lane: whoever is in it is struck; the head comes to rest at the end (hit it now).
      const bt = tide(b.kind).bite, lane = b.hazards.find((h) => h.kind === 'lane');
      const ax = b.pos.x, az = b.pos.z, bx = lane?.x ?? ax, bz = lane?.z ?? az;
      const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1, len = Math.sqrt(len2);
      for (const p of w.players) {
        if (!standing(p) || p.pos.y > floor + 3.5) continue;
        const k = Math.max(0, Math.min(1, ((p.pos.x - ax) * dx + (p.pos.z - az) * dz) / len2));
        if (Math.hypot(p.pos.x - (ax + dx * k), p.pos.z - (az + dz * k)) > bt.width / 2 + 0.35) continue;
        w.hurt(p, bt.damage, v3(p.pos.x, p.pos.y + 0.8, p.pos.z), v3((dx / len) * bt.push, 6, (dz / len) * bt.push));
      }
      w.events.push({ t: 'boss', kind: 'slam', pos: v3(bx, w.ground(bx, bz), bz) });
      b.attack = 'recover';
      b.attackT = 0;
      return;
    }
    case 'spit': {
      // A volley: for each player, globs in a line along where they are heading, out to where they will
      // be `lead` s on. Walking steadily on walks into them; stop or turn and they fall ahead of you (stand
      // still all along, and they all come down on you).
      const sp = tide(b.kind).spit, mouth = fromBossFrame(b, 0, 6, 5.2), lim = def.arena.half - 1;
      for (const p of aims(w, scaled(b, sp.count, sp.more))) {
        for (let g = 0; g < sp.globs; g++) {
          const ahead = (sp.lead * (g + 1)) / sp.globs;
          const x = p.pos.x + p.vel.x * ahead, z = p.pos.z + p.vel.z * ahead;
          const cx = Math.max(-lim, Math.min(lim, x)), cz = Math.max(-lim, Math.min(lim, z));
          add(b, { kind: 'slab', x: cx, y: mouth.y, z: cz, ground: w.ground(cx, cz), fx: mouth.x, fz: mouth.z, warn: sp.flight + g * 0.12, life: 0, size: sp.radius, damage: sp.damage });
        }
      }
      break;
    }
    case 'geyser': {
      const gy = tide(b.kind).geyser;
      for (const p of aims(w, scaled(b, gy.count, gy.more))) {
        const x = p.pos.x + p.vel.x * 0.35, z = p.pos.z + p.vel.z * 0.35;
        add(b, { kind: 'geyser', x, y: floor, z, ground: w.ground(x, z), warn: gy.warn, life: 0.8, size: gy.radius, hit: [] });
      }
      break;
    }
    case 'tide': {
      // One tide at a time: a new one replaces any still going.
      const td = tide(b.kind).tide;
      b.hazards = b.hazards.filter((h) => h.kind !== 'tide');
      add(b, { kind: 'tide', x: 0, y: floor, z: 0, warn: td.warn, life: td.rise + td.hold + td.fall, size: floor + (td.levels[b.stage] ?? td.levels[0]), tick: 0 });
      break;
    }
    case 'whirl': {
      const wh = tide(b.kind).whirl;
      add(b, { kind: 'whirl', x: b.pos.x, y: floor, z: b.pos.z, warn: wh.warn, life: wh.live, size: wh.radius, tick: 0 });
      break;
    }
    case 'tail': {
      // Its tail rises out of its own pool, right behind it, and comes down: a ring of water rolls out from the pool.
      const tl = tide(b.kind).tail, back = fromBossFrame(b, 0, 0, -2.2);
      add(b, { kind: 'tail', x: back.x, y: floor, z: back.z, warn: tl.warn, life: 0.6, size: 2.4, hit: [] });
      add(b, { kind: 'ring', x: b.pos.x, y: floor, z: b.pos.z, warn: tl.warn, life: 6, size: tl.start, hit: [] });
      break;
    }
    case 'breaker': {
      // Down it crashes: a wall of water rolls in from the walls.
      const bk = tide(b.kind).breaker;
      add(b, { kind: 'breaker', x: 0, y: floor, z: 0, warn: bk.warn, life: (def.arena.half - bk.stop) / bk.speed + 1, size: def.arena.half, hit: [] });
      break;
    }
    case 'lap': {
      // Off round the ring it marked (see markLap): swimming, as through the flood to another pool.
      b.attack = 'glide';
      b.attackT = 0;
      w.events.push({ t: 'boss', kind: 'submerge', pos: bossCentre(b) });
      return;
    }
    case 'jet': {
      // From its mouth, coming down in front of whoever it was facing (it aims onto them while it warns).
      const jt = tide(b.kind).jet, p = w.players.find((q) => q.id === b.target && standing(q));
      const f = -Math.sin(b.yaw), g = -Math.cos(b.yaw); // (where it faces)
      const at = jetSpot(b.pos, jt, p ? p.pos.x : b.pos.x + f * 8, p ? p.pos.z : b.pos.z + g * 8);
      const axis = Math.atan2(at.x - b.pos.x, at.z - b.pos.z);
      add(b, { kind: 'jet', x: b.pos.x, y: w.ground(at.x, at.z), z: b.pos.z, fx: at.x, fz: at.z, axis, target: p?.id ?? -1, warn: jt.warn, life: jt.live,
        size: Math.hypot(at.x - b.pos.x, at.z - b.pos.z), tick: jt.tick }); // (its first splash a tick after it comes)
      b.yaw = axis + Math.PI; // (its head along the jet from the first moment)
      break;
    }
  }
  rest(b, w, rate);
}

/** One tick of everything the boss has set loose. */
function stepHazards(b: Boss, w: BossWorld): void {
  const def = BOSSES[b.kind], floor = def.arena.floor;
  for (let i = b.hazards.length - 1; i >= 0; i--) {
    const h = b.hazards[i];
    h.t += DT;
    const live = h.t >= h.warn;
    let done = h.t >= h.warn + h.life;
    switch (h.kind) {
      case 'ring': {
        // Rolling out over the floor. On the floor in its band: hit (once). In the air, or up on a deck: it passes under.
        // (THE CARILLON's: in its gap, it passes you by too.)
        const rg = ringOf(b.kind);
        h.size = rg.start + rg.speed * Math.max(0, h.t - h.warn);
        if (!live) break; // (the next in a train of them, not out yet)
        if (b.kind === 'carillon' && h.t - DT < h.warn) w.events.push({ t: 'boss', kind: 'toll', pos: bossCentre(b) }); // the stroke of the bell
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || p.pos.y > floor + rg.height) continue;
          const dx = p.pos.x - h.x, dz = p.pos.z - h.z, d = Math.hypot(dx, dz);
          if (Math.abs(d - h.size) > rg.width / 2 || inRingGap(h, rg.opening, p.pos.x, p.pos.z)) continue;
          h.hit!.push(p.id);
          w.hurt(p, rg.damage, v3(p.pos.x, p.pos.y + 0.3, p.pos.z), v3((dx / d) * rg.push, 5, (dz / d) * rg.push));
        }
        if (h.size > def.arena.half * Math.SQRT2 + 1) done = true;
        break;
      }
      case 'slab':
      case 'drop':
      case 'bolt': {
        // A bolt's mark follows its player until it locks.
        if (h.kind === 'bolt' && h.t < h.warn - storm(b.kind).lightning.lock) {
          const p = w.players.find((q) => q.id === h.target);
          if (p && standing(p)) { h.x = p.pos.x; h.z = p.pos.z; }
        }
        if (!live) break;
        // Landed (struck): a blast where the mark was.
        const dmg = h.damage ?? (h.kind === 'slab' ? foundry(b.kind).throw.damage : h.kind === 'drop' ? foundry(b.kind).rain.damage : storm(b.kind).lightning.damage);
        const g = h.ground ?? floor;
        w.events.push({ t: 'boss', kind: h.kind === 'bolt' ? 'strike' : 'impact', pos: v3(h.x, g, h.z), radius: h.size });
        for (const p of w.players) {
          if (!standing(p) || p.pos.y > g + 2.5 || p.pos.y < g - 0.6) continue; // (on that surface, or just above it)
          const dx = p.pos.x - h.x, dz = p.pos.z - h.z, d = Math.hypot(dx, dz);
          if (d > h.size) continue;
          w.hurt(p, dmg * (0.6 + 0.4 * (1 - d / h.size)), v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3(d > 0.01 ? (dx / d) * 5 : 0, 4, d > 0.01 ? (dz / d) * 5 : 0));
        }
        done = true;
        break;
      }
      case 'wave': {
        if (!live) break;
        // The crest sweeps from one wall to the other; anyone whose feet are below its top as it passes is hit (once).
        const wv = foundry(b.kind).wave, c = waveAt(b.kind, h);
        const sx = h.axis === 1 ? -1 : 1, sz = h.axis === 3 ? -1 : 1, alongX = h.axis! < 2;
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || p.pos.y > floor + wv.height) continue;
          const along = alongX ? p.pos.x * sx : p.pos.z * sz;
          if (Math.abs(along - c) > wv.width / 2 + 0.35) continue;
          h.hit!.push(p.id);
          const push = alongX ? v3(sx * 7, 6, 0) : v3(0, 6, sz * 7);
          w.hurt(p, wv.damage, v3(p.pos.x, p.pos.y + 0.4, p.pos.z), push);
        }
        break;
      }
      case 'tile':
      case 'squeeze':
      case 'charge': {
        // The moment a platform goes live, lightning strikes it: a flash and thunder, so it is plain what happened.
        if (h.kind === 'charge' && live && h.t - DT < h.warn) w.events.push({ t: 'boss', kind: 'strike', pos: v3(h.x, floor, h.z), radius: h.size });
        if (!live) break;
        const cfg = h.kind === 'tile' ? foundry(b.kind).tiles : h.kind === 'squeeze' ? foundry(b.kind).squeeze : storm(b.kind).charge;
        if (h.kind === 'squeeze') h.size = squeezeRadius(b.kind, h);
        if ((h.tick! -= DT) > 0) break;
        h.tick = cfg.tick;
        for (const p of w.players) {
          if (!standing(p)) continue;
          const inside = h.kind === 'tile'
            ? Math.abs(p.pos.x - h.x) <= h.size / 2 && Math.abs(p.pos.z - h.z) <= h.size / 2 && Math.abs(p.pos.y - (h.ground ?? floor)) <= 0.3 // feet on the burning floor (or deck)
            : h.kind === 'charge'
              ? Math.abs(p.pos.x - h.x) <= h.size && Math.abs(p.pos.z - h.z) <= h.size && p.pos.y <= floor + 0.3 && p.pos.y >= floor - 0.3 // feet on the live platform
              : Math.hypot(p.pos.x - h.x, p.pos.z - h.z) > h.size; // outside the ring of fire (decks too)
          if (inside) w.hurt(p, cfg.damage, v3(p.pos.x, p.pos.y + 0.2, p.pos.z), v3());
        }
        break;
      }
      case 'slag': {
        if (!live) {
          // Rising out of the core, then dropping to chest height.
          h.x += h.vx! * DT * 0.3; h.z += h.vz! * DT * 0.3;
          break;
        }
        const sg = foundry(b.kind).slag;
        let target = w.players.find((p) => p.id === h.target);
        if (!target || !standing(target)) {
          // Its player is down or gone: it goes after whoever is nearest.
          target = w.players.filter(standing).sort((p, q) => Math.hypot(p.pos.x - h.x, p.pos.z - h.z) - Math.hypot(q.pos.x - h.x, q.pos.z - h.z))[0];
          h.target = target?.id ?? -1;
        }
        if (target) {
          // Steer towards them, turning at most `turn` radians a second: a sharp sidestep shakes it off.
          const want = Math.atan2(target.pos.x - h.x, target.pos.z - h.z), have = Math.atan2(h.vx!, h.vz!);
          let diff = want - have;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const a = have + Math.max(-sg.turn * DT, Math.min(sg.turn * DT, diff));
          h.vx = Math.sin(a) * sg.speed;
          h.vz = Math.cos(a) * sg.speed;
        }
        h.x += h.vx! * DT;
        h.z += h.vz! * DT;
        h.y += (floor + 1 - h.y) * Math.min(1, DT * 3);
        const lim = def.arena.half - 0.6;
        h.x = Math.max(-lim, Math.min(lim, h.x));
        h.z = Math.max(-lim, Math.min(lim, h.z));
        for (const p of w.players) {
          if (!standing(p)) continue;
          if (Math.hypot(p.pos.x - h.x, p.pos.z - h.z) > h.size + 0.35 || Math.abs(p.pos.y + 0.9 - h.y) > 1.4) continue;
          w.hurt(p, sg.damage, v3(h.x, h.y, h.z), v3(h.vx! * 1.2, 4, h.vz! * 1.2));
          w.events.push({ t: 'boss', kind: 'impact', pos: v3(h.x, h.y, h.z), radius: 1.2 });
          done = true;
          break;
        }
        if (done && h.t >= h.warn + h.life) w.events.push({ t: 'boss', kind: 'fizzle', pos: v3(h.x, h.y, h.z) });
        break;
      }
      case 'lane':
        // Only a mark: the boss itself does the hurting as it swoops (see swoop). Gone once it has landed.
        if (b.attack !== 'dive' && b.attack !== 'swoop' && b.attack !== 'bite') done = true;
        break;
      case 'feather': {
        h.x += h.vx! * DT; h.y += h.vy! * DT; h.z += h.vz! * DT;
        for (const p of w.players) {
          if (!standing(p)) continue;
          if (Math.hypot(p.pos.x - h.x, p.pos.z - h.z) > 0.55 || h.y < p.pos.y - 0.2 || h.y > p.pos.y + 1.9) continue;
          w.hurt(p, storm(b.kind).feathers.damage, v3(h.x, h.y, h.z), v3(h.vx! * 0.15, 1, h.vz! * 0.15));
          done = true;
          break;
        }
        break;
      }
      case 'hands': {
        if (!live) break;
        // The minute hand low (jump it), the hour hand at head height and shorter (crouch under it).
        const hd = carillon(b.kind).hands, ang = handAngles(b.kind, h);
        for (const p of w.players) {
          if (!standing(p)) continue;
          const dx = p.pos.x - h.x, dz = p.pos.z - h.z, r = Math.hypot(dx, dz);
          if (r < hd.inner) continue;
          const pa = Math.atan2(dz, dx), top = p.pos.y - floor + (p.crouched ? PLAYER.crouchHeight : PLAYER.height), bottom = p.pos.y - floor;
          const sweeps: [number, { y0: number; y1: number }, number, number][] = [[ang.low, hd.low, hd.outer, 0], [ang.high, hd.high, hd.hourOuter, 1]];
          for (const [a, band, outer, which] of sweeps) {
            if (r > outer || bottom > band.y1 || top < band.y0) continue; // past its end, over it or under it
            const key = p.id * 2 + which;
            if (h.t - (h.hitT![key] ?? -9) < 1) continue;
            if (Math.abs(Math.atan2(Math.sin(pa - a), Math.cos(pa - a))) * r > hd.width / 2 + 0.35) continue;
            h.hitT![key] = h.t;
            w.hurt(p, hd.damage, v3(p.pos.x, p.pos.y + (band.y0 + band.y1) / 2, p.pos.z), v3((dx / r) * 6, 4, (dz / r) * 6));
          }
        }
        break;
      }
      case 'pendulum': {
        if (!live) break;
        // The blade sweeps back and forth along its axis, `size` m wide across its lane; nothing ducks or jumps it.
        const pd = carillon(b.kind).pendulum, s = pendulumAt(b.kind, h);
        for (const p of w.players) {
          if (!standing(p) || p.pos.y > floor + 5) continue;
          const along = h.axis === 0 ? p.pos.x : p.pos.z, across = h.axis === 0 ? p.pos.z - h.z : p.pos.x - h.x;
          if (Math.abs(across) > h.size / 2 + 0.35 || Math.abs(along - s) > pd.width / 2 + 0.35) continue;
          if (h.t - (h.hitT![p.id] ?? -9) < 0.8) continue;
          h.hitT![p.id] = h.t;
          const dir = Math.sign(along - s) || 1;
          w.hurt(p, pd.damage, v3(p.pos.x, p.pos.y + 1, p.pos.z), h.axis === 0 ? v3(dir * pd.push, 5, 0) : v3(0, 5, dir * pd.push));
        }
        break;
      }
      case 'cog': {
        if (!live) break;
        const at = cogAt(b.kind, h), cg = carillon(b.kind).cogs;
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || p.pos.y > floor + h.size * 2 - 0.2) continue;
          if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) > h.size + 0.35) continue;
          h.hit!.push(p.id);
          const dx = (h.x - (h.fx ?? 0)), dz = (h.z - (h.fz ?? 0)), d = Math.hypot(dx, dz) || 1;
          w.hurt(p, cg.damage, v3(p.pos.x, p.pos.y + 1, p.pos.z), v3((dx / d) * 9, 6, (dz / d) * 9));
        }
        if (Math.abs(at.x) > def.arena.half + 2 || Math.abs(at.z) > def.arena.half + 2) done = true;
        break;
      }
      case 'geyser': {
        if (!live) break;
        // Up it goes: whoever is on the mark is thrown high (and a little hurt). Once.
        const gy = tide(b.kind).geyser, g = h.ground ?? floor;
        if (!h.hit!.length) w.events.push({ t: 'boss', kind: 'geyser', pos: v3(h.x, g, h.z) });
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || Math.abs(p.pos.y - g) > 1.2) continue;
          if (Math.hypot(p.pos.x - h.x, p.pos.z - h.z) > h.size + 0.3) continue;
          h.hit!.push(p.id);
          w.hurt(p, gy.damage, v3(p.pos.x, p.pos.y + 0.3, p.pos.z), v3(0, gy.launch, 0));
        }
        h.hit!.push(-1); // (the eruption is over: what follows is only spray)
        break;
      }
      case 'tide': {
        if (!live) break;
        // Feet under the water: hurt, every `tick` seconds.
        const td = tide(b.kind).tide, level = tideLevel(b.kind, h);
        if ((h.tick! -= DT) > 0) break;
        h.tick = td.tick;
        for (const p of w.players) if (standing(p) && p.pos.y < level - 0.15) w.hurt(p, td.damage, v3(p.pos.x, level, p.pos.z), v3());
        break;
      }
      case 'whirl': {
        if (!live) break;
        // Its pull is wind (bossWind); right at the middle the water churns you.
        const wh = tide(b.kind).whirl;
        if ((h.tick! -= DT) > 0) break;
        h.tick = wh.tick;
        for (const p of w.players) {
          if (standing(p) && Math.hypot(p.pos.x - h.x, p.pos.z - h.z) < wh.churn && p.pos.y < floor + 2) w.hurt(p, wh.damage, v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3());
        }
        break;
      }
      case 'bubbles':
        if (live) done = true; // (the swimmer comes up: see swim)
        break;
      case 'breaker': {
        // Rolling in from the walls to its line (square, as the temple is); whoever it rolls over, on the
        // floor or up on the terraces and altars, is hurt and thrown inward (once).
        const bk = tide(b.kind).breaker;
        h.size = Math.max(bk.stop, def.arena.half - bk.speed * Math.max(0, h.t - h.warn));
        if (!live) break;
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || p.pos.y > floor + bk.height) continue;
          const out = Math.max(Math.abs(p.pos.x), Math.abs(p.pos.z));
          if (out < h.size - 0.5) continue;
          h.hit!.push(p.id);
          const d = Math.hypot(p.pos.x, p.pos.z) || 1;
          w.hurt(p, bk.damage, v3(p.pos.x, p.pos.y + 1, p.pos.z), v3((-p.pos.x / d) * bk.push, 5, (-p.pos.z / d) * bk.push));
        }
        break;
      }
      case 'lap':
        break; // (only its mark: the serpent itself runs down whoever is on it: see glide)
      case 'tail': {
        if (!live) break;
        // Down it slams: whoever is where it lands is hurt and thrown (once); the ring of water is its own hazard.
        const tl = tide(b.kind).tail;
        if (!h.hit!.length) w.events.push({ t: 'boss', kind: 'impact', pos: v3(h.x, floor, h.z), radius: h.size + 1 });
        for (const p of w.players) {
          if (!standing(p) || h.hit!.includes(p.id) || p.pos.y > floor + 3) continue;
          const dx = p.pos.x - h.x, dz = p.pos.z - h.z, d = Math.hypot(dx, dz) || 1;
          if (d > h.size + 0.4) continue;
          h.hit!.push(p.id);
          w.hurt(p, tl.splash, v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3((dx / d) * 9, 9, (dz / d) * 9));
        }
        h.hit!.push(-1);
        break;
      }
      case 'jet': {
        // Where it comes down chases its target over the ground, slower than anyone runs (the same speed
        // near or far: move when the mark appears and it cannot catch you).
        const jt = tide(b.kind).jet, p = w.players.find((q) => q.id === h.target);
        if (b.hidden || b.attack === 'glide' || b.attack === 'recover' || b.attack === 'down') { done = true; break; } // (it dived, swam off, or was knocked down)
        if (p && standing(p)) {
          const want = jetSpot(h, jt, p.pos.x, p.pos.z), dx = want.x - h.fx!, dz = want.z - h.fz!, d = Math.hypot(dx, dz);
          const step = Math.min(d, jt.chase * DT);
          if (d > 1e-6) { h.fx! += (dx / d) * step; h.fz! += (dz / d) * step; }
          const at = jetSpot(h, jt, h.fx!, h.fz!);
          h.fx = at.x; h.fz = at.z;
        }
        h.axis = Math.atan2(h.fx! - h.x, h.fz! - h.z);
        h.size = Math.hypot(h.fx! - h.x, h.fz! - h.z);
        h.y = w.ground(h.fx!, h.fz!);
        if (!live || (h.tick! -= DT) > 0) break;
        h.tick = jt.tick;
        // The splash where it comes down (on the ground there, terrace or altar or floor; the stream overhead hurts nobody).
        for (const q of w.players) {
          if (!standing(q) || q.pos.y > h.y + 2.4 || q.pos.y < h.y - 0.6) continue;
          const dx = q.pos.x - h.fx!, dz = q.pos.z - h.fz!, d = Math.hypot(dx, dz) || 1;
          if (d > jt.radius + 0.35) continue;
          w.hurt(q, jt.damage, v3(q.pos.x, q.pos.y + 0.8, q.pos.z), v3((dx / d) * 4, 1, (dz / d) * 4));
        }
        break;
      }
      case 'gust':
      case 'tornado':
        // Wind: see bossWind (it moves players through pmove).
        if (h.kind === 'tornado' && b.stage < (def.tornado?.from ?? 0)) done = true;
        break;
      case 'spin': {
        if (!live) break;
        // Arms of lightning from `inner` to `outer` m, sweeping round; whoever one passes over on the platforms is hit (once a pass).
        const sp = storm(b.kind).spin, a0 = spinAngle(b.kind, h);
        for (const p of w.players) {
          if (!standing(p) || p.pos.y > floor + sp.height) continue;
          if (h.t - (h.hitT![p.id] ?? -9) < 1) continue;
          const dx = p.pos.x - h.x, dz = p.pos.z - h.z, r = Math.hypot(dx, dz);
          if (r < sp.inner || r > sp.outer) continue;
          const pa = Math.atan2(dz, dx);
          for (let k = 0; k < sp.arms; k++) {
            let diff = pa - (a0 + (k * Math.PI * 2) / sp.arms);
            diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            if (Math.abs(diff) * r > sp.width / 2 + 0.35) continue;
            h.hitT![p.id] = h.t;
            w.hurt(p, sp.damage, v3(p.pos.x, p.pos.y + 0.5, p.pos.z), v3((dx / r) * 4, 5, (dz / r) * 4));
            break;
          }
        }
        break;
      }
    }
    if (done) b.hazards.splice(i, 1);
  }
}

/** For tests and bots: is this player standing on one of the STORMWING's live (charged) platforms? */
export function onChargedPlatform(b: Boss, p: Player): boolean {
  return b.hazards.some((h) => h.kind === 'charge' && h.t >= h.warn && onPlatform(b, p, nearestPlatform(b, h.x, h.z)));
}
