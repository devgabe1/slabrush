// BOSS rooms: everyone on one side against a giant. Tuning for the bosses
// themselves lives here; what each boss does is in sim/boss.ts.
// Units: metres, seconds, hit points.

import type { WeaponDef } from './weapons';

export type BossId = 'foundry' | 'stormwing' | 'carillon' | 'tidecaller';
export const BOSS_IDS: readonly BossId[] = ['foundry', 'stormwing', 'carillon', 'tidecaller'];
/** What a BOSS room fights: one boss, or every boss back to back (the gauntlet). */
export type BossPick = BossId | 'gauntlet';
export const cleanBossPick = (v: unknown): BossPick => (v === 'gauntlet' || BOSS_IDS.includes(v as BossId) ? v as BossPick : 'foundry');

/**
 * One block of a boss's body, for hit tests and drawing. `at` is the centre of the
 * block in the boss's own frame (x to its right, y up from its feet, z forward);
 * `size` is its full width, height and depth. Hits on a block with `weak` deal that
 * many times the damage (a boss's head or core, its "headshot"). `from` and `until`:
 * the stages it is there in (armour that falls off, vents that open), both included.
 */
export interface BossPart {
  name: string;
  at: [number, number, number];
  size: [number, number, number];
  weak?: number;
  /** Colour the renderer paints it. */
  color: number;
  /** Drawn glowing (molten cracks, eyes). */
  glow?: boolean;
  from?: number;
  until?: number;
  /** Only there while it winds up one of these moves (the TIDECALLER's throat sac, swelling before its jet). */
  during?: BossMove[];
}

/**
 * What a boss can do. Each starts with `windup` seconds of warning (a pose, and
 * marks on the floor), then lets go; after it the boss rests (`BossDef.rest`) before
 * the next one. 'slam' is followed by 'recover' (fists resting on the floor).
 */
export type BossMove = 'slam' | 'throw' | 'wave' | 'tiles' | 'rain' | 'slag' | 'squeeze'
  | 'dive' | 'feathers' | 'lightning' | 'charge' | 'gust' | 'spin'
  | 'hands' | 'toll' | 'pendulum' | 'cogs'
  | 'bite' | 'spit' | 'geyser' | 'tide' | 'whirl' | 'tail' | 'jet' | 'breaker' | 'lap';
export const BOSS_MOVES: readonly BossMove[] = ['slam', 'throw', 'wave', 'tiles', 'rain', 'slag', 'squeeze', 'dive', 'feathers', 'lightning', 'charge', 'gust', 'spin',
  'hands', 'toll', 'pendulum', 'cogs', 'bite', 'spit', 'geyser', 'tide', 'whirl', 'tail', 'jet', 'breaker', 'lap'];

/** The FOUNDRY's moves. Damage is per hit (per `tick` seconds for what burns); counts grow by `more` for every two players after the first. */
export interface FoundryMoves {
  /**
   * Both fists up, then down `reach` m in front of it: everyone within `fist` m of where
   * they land is hit, and a shockwave rolls out along the floor from there (`ring`: how
   * fast, how wide, how high). Jump over it. The fists then rest on the floor for
   * `recover` seconds: the moment to hit them up close.
   */
  slam: { windup: number; recover: number; reach: number; fist: number; damage: number; push: number; lift: number;
    ring: { speed: number; width: number; height: number; damage: number; push: number };
    /** Shockwaves per slam in each stage, `ringGap` seconds apart: one jump does not clear them all. */
    rings: number[]; ringGap: number };
  /** Slabs of hot metal lobbed at players: a mark shows where each lands, `flight` seconds ahead. */
  throw: { windup: number; flight: number; radius: number; damage: number; count: number; more: number };
  /** A wall of lava sweeps across the whole floor (`height` m: jump it). It glows at its wall `warn` seconds first. */
  wave: { windup: number; warn: number; speed: number; width: number; height: number; damage: number;
    /** From this stage on, a second wave crosses the first at right angles, `crossGap` seconds behind it. */
    cross: number; crossGap: number };
  /** Patches of floor glow (`warn`), then burn for `burn` seconds. Square, `size` m across. */
  tiles: { windup: number; warn: number; burn: number; size: number; count: number; more: number; damage: number; tick: number };
  /** Molten drops rain on and around the players, each marked `warn` seconds before it hits, `spacing` apart. */
  rain: { windup: number; warn: number; spacing: number; radius: number; damage: number; count: number; more: number; spread: number };
  /** Blobs of slag that chase a player for `life` seconds (slower than a run). Touch one and it bursts. */
  slag: { windup: number; speed: number; turn: number; life: number; radius: number; damage: number; count: number; more: number };
  /** A ring of fire closes in from the walls to `inner` m (`close` s), holds, and opens again: outside it burns. */
  squeeze: { windup: number; warn: number; close: number; hold: number; open: number; inner: number; damage: number; tick: number };
}

/** The STORMWING's moves. Counts grow by `more` for every two players after the first, as the FOUNDRY's do. */
export interface StormMoves {
  /**
   * A lane is marked on the floor from where it hovers, through a player, and on; then it swoops
   * down it at `height` m, hitting whoever is in the way. It ends perched on a platform for `recover`
   * seconds: the moment to hit it up close.
   */
  dive: { windup: number; swoop: number; recover: number; width: number; height: number; damage: number; push: number };
  /** A fan of `per` feathers shot at each of `count` players, `spread` degrees wide. Each flies straight. */
  feathers: { windup: number; speed: number; spread: number; per: number; count: number; more: number; damage: number; life: number };
  /** A mark follows a player for `track` seconds, stops for `lock`, and lightning strikes it. */
  lightning: { windup: number; track: number; lock: number; radius: number; damage: number; count: number; more: number; spacing: number };
  /** Platforms crackle (`warn`), then are live for `live` seconds: whoever stands on one burns. */
  charge: { windup: number; warn: number; live: number; damage: number; tick: number; count: number; more: number };
  /** A gust across the arena: streaks show which way for `warn` seconds, then it shoves everyone that way (`push` m/s2). */
  gust: { windup: number; warn: number; live: number; push: number };
  /** Arms of lightning sweep round it, out over the platforms (`height` m high: jump them). */
  spin: { windup: number; warn: number; live: number; arms: number; speed: number; inner: number; outer: number; width: number; height: number; damage: number };
}

/** THE CARILLON's moves. Counts grow by `more` for every two players after the first. */
export interface CarillonMoves {
  /**
   * Its clock hands sweep round the plaza from the tower, in opposite directions: the minute
   * hand low (from `low.y0` to `low.y1` m above the floor: jump it), out to `outer`; the hour
   * hand at head height (crouch under it), out to `hourOuter` only. `speed` in radians a second.
   */
  hands: { windup: number; warn: number; live: number; inner: number; outer: number; hourOuter: number; width: number;
    low: { y0: number; y1: number; speed: number }; high: { y0: number; y1: number; speed: number }; damage: number; faster: number[] };
  /**
   * The bell strikes the hour: `strikes[stage]` times, `every` seconds apart. Each strike sends a ring
   * of sound rolling out over the floor from the tower (`speed` m/s, `height` m high, `width` m thick),
   * with a gap `opening` radians wide where the clock's hour points. Jump it, or stand in the gap:
   * either works from anywhere, so it never asks you to be somewhere another move keeps you from.
   * (It replaced a toll that spared only those standing in marked circles: pinned in place, too often
   * the circles lay where the hands, the pendulum or the cogs were.)
   */
  toll: { windup: number; warn: number; strikes: number[]; every: number; speed: number; width: number; height: number;
    opening: number; damage: number; push: number };
  /** A giant pendulum blade swings back and forth across a lane of the plaza (`period` s a swing, `swing` m each way). */
  pendulum: { windup: number; warn: number; live: number; period: number; swing: number; length: number; width: number; damage: number; push: number };
  /** Cog wheels roll out from the tower along marked lines, at `speed` m/s: too tall to jump, sidestep them. */
  cogs: { windup: number; warn: number; speed: number; radius: number; damage: number; count: number; more: number };
}

/** The TIDECALLER's moves, and how it moves between its pools. */
export interface TideMoves {
  /** It rears back while a lane is marked from its pool to a player, then lunges its head down it; its head then rests on the floor. */
  bite: { windup: number; reach: number; width: number; damage: number; push: number; recover: number };
  /** Globs of water spat at players, landing on marks `flight` seconds ahead. */
  /**
   * A volley of water spat at players, landing `flight` seconds later: for each player, `globs` in a line
   * along where they are heading, out to where they will be `lead` seconds on at the speed they are going.
   * Walk on steadily and you walk into them: stop, or turn.
   */
  spit: { windup: number; flight: number; radius: number; damage: number; count: number; more: number; globs: number; lead: number };
  /** Marks under players; then geysers erupt, throwing whoever is on one into the air. */
  geyser: { windup: number; warn: number; radius: number; launch: number; damage: number; count: number; more: number };
  /**
   * The tide comes in: the water rises over `rise` s to the stage's level (`levels`, m above the floor),
   * holds, and drains. Whoever has their feet under it is hurt every `tick` s: get up high.
   */
  tide: { windup: number; warn: number; rise: number; hold: number; fall: number; levels: number[]; damage: number; tick: number };
  /** A whirlpool round its pool drags everyone in (`pull` m/s2 within `radius` m); close to the pool it churns you. */
  whirl: { windup: number; warn: number; live: number; pull: number; radius: number; churn: number; damage: number; tick: number };
  /**
   * It ducks its head and its tail rises out of its own pool behind it (`warn` s), then slams down:
   * whoever is right there is thrown (`splash`), and a ring of water rolls out from its pool over the
   * floor from `start` m (`speed` m/s, `height` m high: jump it).
   */
  tail: { windup: number; warn: number; splash: number; start: number; speed: number; width: number; height: number; damage: number; push: number };
  /**
   * It rears back and its throat sac swells, glowing (the whole `windup`), then sprays a jet of water
   * from its mouth down onto its target, its head following the jet. Where the jet comes down splashes
   * `radius` m round (hurting every `tick` s), anywhere from `near` m out (right at its pool's edge: not
   * safe up close) to `reach` m (high ground too: not safe far off). It is marked where its target
   * stood for `warn` s before it comes, then chases them over the ground at `chase` m/s for the `live`
   * s it blasts: slower than anyone runs, at any distance (a turn rate would sweep faster the further
   * out you are, too fast to outrun far off). Move when the mark appears and it never touches you. Put `crack` damage into
   * the swelling sac first and the jet never comes: it chokes, and its head crashes to the floor for
   * `stun` s (hit it there).
   */
  jet: { windup: number; warn: number; live: number; reach: number; near: number; chase: number; radius: number;
    damage: number; tick: number; crack: number; stun: number };
  /**
   * It rears to its full height and crashes down: the water churns along all four walls for `warn` s, then
   * a wall of water `height` m high (over the altars: no refuge) rolls in from the walls at `speed` m/s
   * until it is `stop` m from the middle (a square, as the temple is; that line glows while it warns),
   * hurting and throwing inward whoever it rolls over. Get inside the line: the edges are not safe.
   */
  breaker: { windup: number; warn: number; speed: number; stop: number; height: number; damage: number; push: number };
  /**
   * From a side pool, once the temple is flooded: it races half way round the temple through the flood to
   * the pool opposite, along a ring marked for `warn` s (through every side pool), at `speed` m/s,
   * running down whoever is on it (swim.ram). Get off the ring: inside it or out beyond it.
   */
  lap: { windup: number; speed: number; width: number };
}

export interface BossMoves extends Partial<FoundryMoves>, Partial<StormMoves>, Partial<CarillonMoves>, Partial<TideMoves> {}

export interface BossDef {
  id: BossId;
  name: string;
  /** Hit points with one player in the fight (see bossHp for more). */
  hp: number;
  /** Share of its hit points left at which each later stage starts: [stage 2, stage 3]. */
  stages: number[];
  /** Each stage's name, shown as it begins. */
  stageNames: string[];
  /**
   * Seconds it takes to change form into a new stage (the 'morph': nothing hurts it then). Each boss
   * changes its own way (its pose in partAt, its drawing in its model), so each takes its own time.
   */
  morph: number;
  /** How much faster it acts in each stage (on top of bossRate). */
  stageRate: number[];
  /** The moves it picks from in each stage, and how often (weights). */
  stageMoves: Partial<Record<BossMove, number>>[];
  /** Seconds it rests between moves (shorter with more players and in later stages). */
  rest: number;
  /**
   * The chance, in each stage, that it goes straight on into another move after one (a combo),
   * only `comboGap` seconds later. Absent: never.
   */
  combo?: number[];
  comboGap?: number;
  /** Radians a second it turns to face its target. */
  turn: number;
  /** It turns to face its target even in the middle of a move (THE CARILLON: its face is always on you). */
  track?: boolean;
  /**
   * Its arena: half its width (m) and the floor's height; the FOUNDRY's pit and corner decks
   * (half widths), or the STORMWING's platforms (centre and half width; the first is the middle one).
   */
  arena: { half: number; floor: number; pit?: number; deck?: number; deckHeight?: number; platforms?: { x: number; z: number; half: number }[] };
  /** How high above its `pos` its chest is (where turrets and bots aim). */
  chest: number;
  /**
   * A flyer: it circles the arena at `radius` m and `height` m (`speed` rad/s) in its first stage,
   * then perches on top of the spire (`perch`); it flies at up to `fly` m/s between the two.
   */
  flight?: { radius: number; height: number; speed: number; fly: number; perch: [number, number, number] };
  /** From stage `from` on, a tornado round its perch pulls everyone in at `pull` m/s2, outside `eye` m. */
  tornado?: { from: number; pull: number; eye: number };
  /**
   * A swimmer (the TIDECALLER): it surfaces in one of `pools` (centre and half width), stays up for
   * `stay` seconds, dives, and is under for `under` seconds (unseen, unhittable) before it comes up in
   * another, bubbles marking where for `emerge` seconds first (whoever is in that pool then is thrown out).
   * Its arena changes for good as it goes: from stage `glideFrom` the floor is flooded (`flood`: how
   * deep, by stage, in m; only drawn, it hurts nobody) and it no longer hides between pools: it swims
   * through the flood to the next one in plain sight, at `glide` m/s, hittable, and whoever is in its
   * way is run down (`ram` damage, thrown). From stage `finale` it swims to the middle pool and stays
   * there, and a whirlpool round it drags everyone in for good (`pull` m/s2 out to `whirl` m, the whole
   * temple: no corner to sit out the end in; the whirl move's churn).
   */
  swim?: { pools: { x: number; z: number; half: number }[]; stay: number; under: number; emerge: number; damage: number;
    flood: number[]; glideFrom: number; glide: number; ram: number; finale: number; pull: number; whirl: number };
  /** High ground (points on top of it) where a bot can wait out a rising tide. */
  refuges?: [number, number, number][];
  parts: BossPart[];
  moves: BossMoves;
}

export const BOSSES: Record<BossId, BossDef> = {
  /**
   * SLAB FOUNDRY: a molten giant rising out of the lava pit in the middle of a foundry.
   *   HAMMERHAND - slams (shockwaves to jump) and thrown slabs; a plate guards its core
   *   MELTDOWN   - lava waves and burning floor too; vents open on its shoulders
   *   CORE       - the plate falls away; molten rain, chasing slag and a closing ring of fire
   */
  foundry: {
    id: 'foundry', name: 'SLAB FOUNDRY',
    hp: 2400,
    stages: [0.66, 0.33],
    morph: 3.2, // it kneels in the lava, is reforged white-hot and rises
    stageNames: ['HAMMERHAND', 'MELTDOWN', 'CORE'],
    stageRate: [1, 1.2, 1.45],
    stageMoves: [
      { slam: 3, throw: 2, tiles: 1 },
      { slam: 2, throw: 1, wave: 2, tiles: 2, rain: 1 },
      { slam: 2, wave: 2, rain: 2, slag: 2, squeeze: 1, tiles: 1 },
    ],
    rest: 1.9,
    combo: [0.15, 0.35, 0.55],
    comboGap: 0.5,
    turn: 1.4,
    arena: { half: 24, pit: 6.5, floor: 0, deck: 7, deckHeight: 2.5 },
    chest: 5,
    parts: [
      { name: 'legs', at: [0, 1.6, 0], size: [4, 3.2, 2.6], color: 0x3a2e2a },
      { name: 'torso', at: [0, 5, 0], size: [5.6, 3.8, 3.2], color: 0x5a4136 },
      { name: 'core', at: [0, 5.2, 1.7], size: [1.8, 1.8, 0.4], weak: 2, color: 0xff7a1a, glow: true },
      { name: 'plate', at: [0, 5.1, 1.95], size: [3, 2.6, 0.5], color: 0x2a2624, until: 1 }, // guards the core until CORE
      { name: 'ventL', at: [-2.1, 7.05, -0.4], size: [1.3, 0.5, 1.3], weak: 1.75, color: 0xffa03a, glow: true, from: 1 },
      { name: 'ventR', at: [2.1, 7.05, -0.4], size: [1.3, 0.5, 1.3], weak: 1.75, color: 0xffa03a, glow: true, from: 1 },
      { name: 'head', at: [0, 7.9, 0.2], size: [2.4, 2, 2.4], weak: 2, color: 0x6b4c3e },
      { name: 'armL', at: [-3.7, 4.6, 0.3], size: [1.7, 4.2, 1.7], color: 0x4a3830 },
      { name: 'armR', at: [3.7, 4.6, 0.3], size: [1.7, 4.2, 1.7], color: 0x4a3830 },
      { name: 'fistL', at: [-3.7, 1.8, 0.6], size: [2.2, 1.8, 2.2], color: 0x2e2420 },
      { name: 'fistR', at: [3.7, 1.8, 0.6], size: [2.2, 1.8, 2.2], color: 0x2e2420 },
    ],
    moves: {
      slam: { windup: 1.05, recover: 1.5, reach: 8.2, fist: 4, damage: 40, push: 9, lift: 7,
        ring: { speed: 10, width: 1.1, height: 0.45, damage: 30, push: 6 }, rings: [1, 2, 3], ringGap: 0.6 },
      throw: { windup: 0.75, flight: 1.2, radius: 3, damage: 40, count: 3, more: 1 },
      wave: { windup: 0.7, warn: 1, speed: 10, width: 1.2, height: 0.9, damage: 35, cross: 2, crossGap: 0.7 },
      tiles: { windup: 0.6, warn: 1.2, burn: 4, size: 4, count: 7, more: 2, damage: 12, tick: 0.5 },
      rain: { windup: 0.8, warn: 0.95, spacing: 0.18, radius: 2.4, damage: 32, count: 12, more: 4, spread: 3 },
      slag: { windup: 0.8, speed: 5.8, turn: 2.8, life: 8, radius: 1, damage: 32, count: 3, more: 1 },
      squeeze: { windup: 0.9, warn: 1.3, close: 4.5, hold: 3, open: 3, inner: 11, damage: 12, tick: 0.5 },
    },
  },

  /**
   * STORMWING: a storm bird over platforms floating in the sky (SKYREACH).
   *   SQUALL      - it circles overhead, dives down marked lanes and shoots fans of feathers
   *   THUNDERHEAD - perched on the spire: lightning that follows you, platforms that crackle
   *   EYE         - a tornado pulls everyone in; arms of lightning sweep round; gusts; its heart lies open
   */
  stormwing: {
    id: 'stormwing', name: 'STORMWING',
    hp: 2200,
    stages: [0.66, 0.33],
    morph: 3, // it wraps itself in a storm cloud, lightning pours in, and it bursts out
    stageNames: ['SQUALL', 'THUNDERHEAD', 'EYE OF THE STORM'],
    stageRate: [1, 1.12, 1.3],
    stageMoves: [
      { dive: 3, feathers: 2 },
      { lightning: 3, charge: 2, feathers: 1 },
      { spin: 2, gust: 2, lightning: 2 },
    ],
    rest: 2.4,
    turn: 2.2,
    arena: {
      half: 20, floor: 0,
      platforms: [
        { x: 0, z: 0, half: 4.5 },
        { x: 15, z: 0, half: 3.5 }, { x: -15, z: 0, half: 3.5 }, { x: 0, z: 15, half: 3.5 }, { x: 0, z: -15, half: 3.5 },
        { x: 15, z: 15, half: 3.5 }, { x: -15, z: 15, half: 3.5 }, { x: 15, z: -15, half: 3.5 }, { x: -15, z: -15, half: 3.5 },
      ],
    },
    chest: 0,
    flight: { radius: 13, height: 11, speed: 0.35, fly: 14, perch: [0, 7.6, 0] },
    tornado: { from: 2, pull: 4, eye: 6 },
    parts: [
      { name: 'body', at: [0, 0, 0], size: [2.6, 2.2, 4.2], color: 0x3a4658 },
      { name: 'head', at: [0, 0.9, 2.7], size: [1.6, 1.6, 1.6], weak: 2, color: 0x4a5a70 },
      { name: 'beak', at: [0, 0.6, 3.9], size: [0.6, 0.6, 1], color: 0xe8c63a },
      { name: 'heart', at: [0, -0.1, 2.15], size: [1.2, 1.2, 0.3], weak: 2, color: 0x9ae8ff, glow: true, from: 2 },
      { name: 'wingL', at: [-4.4, 0.5, 0], size: [6, 0.4, 2.8], color: 0x2e3a4c },
      { name: 'wingR', at: [4.4, 0.5, 0], size: [6, 0.4, 2.8], color: 0x2e3a4c },
      { name: 'tail', at: [0, 0.2, -3.2], size: [2.2, 0.3, 2.4], color: 0x2a3444 },
      { name: 'talons', at: [0, -1.5, 0.4], size: [1.8, 0.9, 1.4], color: 0xc8a43a },
    ],
    moves: {
      dive: { windup: 1.3, swoop: 1.1, recover: 2, width: 3.4, height: 1.6, damage: 35, push: 10 },
      feathers: { windup: 0.8, speed: 21, spread: 26, per: 5, count: 1, more: 1, damage: 14, life: 2.5 },
      lightning: { windup: 0.8, track: 1.2, lock: 0.6, radius: 2.4, damage: 28, count: 2, more: 1, spacing: 0.35 },
      charge: { windup: 0.7, warn: 1.6, live: 3, damage: 10, tick: 0.5, count: 2, more: 1 },
      gust: { windup: 0.6, warn: 1.2, live: 2.5, push: 20 },
      spin: { windup: 0.9, warn: 1.4, live: 6, arms: 3, speed: 0.75, inner: 5, outer: 21, width: 1.2, height: 0.8, damage: 25 }, // (0.8 m: a jump clears it for 0.4 s)
    },
  },

  /**
   * THE CARILLON: a clockwork bell tower that walked, in the middle of a town square (CLOCKWORK SQUARE).
   *   TICK     - its clock hands sweep the square (jump the low one, crouch under the high one); cogs roll out
   *   TOCK     - the bell strikes the hour (rings of sound to jump, or meet at their gap); a pendulum swings; the hub of its clock face opens
   *   MIDNIGHT - all of it, faster; its bell chamber opens and the bell itself can be hit
   */
  carillon: {
    id: 'carillon', name: 'THE CARILLON',
    hp: 2600,
    stages: [0.66, 0.33],
    morph: 3, // its hands race round and it turns once on its plinth while the hour strikes
    stageNames: ['TICK', 'TOCK', 'MIDNIGHT'],
    stageRate: [1, 1.2, 1.45],
    stageMoves: [
      { hands: 3, cogs: 2 },
      { hands: 2, toll: 2, pendulum: 2, cogs: 1 },
      { hands: 2, toll: 2, pendulum: 1, cogs: 2 },
    ],
    rest: 2,
    combo: [0.1, 0.3, 0.5],
    comboGap: 0.6,
    turn: 3.2,
    track: true,
    arena: { half: 22, floor: 0 },
    chest: 6.4,
    // (It stands on top of its plinth, which is part of the arena and 3.2 m high: its foot is a round
    // turntable, so it turns on the plinth rather than through it.)
    parts: [
      { name: 'foot', at: [0, 3.55, 0], size: [6, 0.7, 6], color: 0x4a4038 },
      { name: 'body', at: [0, 6.1, 0], size: [5.6, 4.4, 5.6], color: 0x6a5a48 },
      { name: 'face', at: [0, 6.1, 2.95], size: [4.4, 4.4, 0.35], color: 0xe8dcc0 },
      { name: 'hub', at: [0, 6.1, 3.25], size: [1.1, 1.1, 0.4], weak: 2, color: 0xffc04a, glow: true, from: 1 },
      { name: 'belfry', at: [0, 10, 0], size: [4.8, 3.4, 4.8], color: 0x5a4a3c },
      { name: 'bell', at: [0, 9.9, 0.2], size: [2.8, 2.6, 2.8], weak: 2, color: 0xd8a83a, glow: true, from: 2 },
      { name: 'roof', at: [0, 12.5, 0], size: [5.4, 1.6, 5.4], color: 0x3a3a48 },
      { name: 'spire', at: [0, 14.2, 0], size: [1.2, 1.8, 1.2], color: 0x3a3a48 },
    ],
    moves: {
      hands: { windup: 0.9, warn: 1.3, live: 8, inner: 3.9, outer: 21, hourOuter: 13, width: 1,
        low: { y0: 0, y1: 0.85, speed: 0.8 }, high: { y0: 1.2, y1: 2.1, speed: 0.8 }, damage: 25, faster: [1, 1.15, 1.35] },
      toll: { windup: 1, warn: 1.2, strikes: [3, 3, 4], every: 1.1, speed: 8, width: 1.1, height: 0.5, opening: 0.9, damage: 20, push: 6 },
      pendulum: { windup: 0.8, warn: 1.3, live: 7, period: 2.6, swing: 18, length: 7, width: 1.6, damage: 40, push: 12 },
      cogs: { windup: 0.8, warn: 1.1, speed: 10, radius: 1.5, damage: 30, count: 3, more: 1 },
    },
  },

  /**
   * TIDECALLER: a sea serpent in a flooded temple (SUNKEN ATRIUM). Everything it does, it does with its
   * body: you see it coming. It changes the temple as it goes.
   *   LOW TIDE  - it surfaces in one pool after another: bites down a marked lane, spits volleys along your
   *               path, slams its tail down behind it (a ring of water to jump: out from the middle),
   *               sprays a jet from its mouth (outrun it; shoot the throat sac swelling before it and it
   *               chokes, head on the floor), and crashes down to send a breaker rolling in from the
   *               walls (into the middle: the edges are never safe for long)
   *   HIGH TIDE - the temple floods for good; it swims through the flood from pool to pool in plain sight,
   *               running down whoever is in its way, and races half a lap round the temple along a
   *               marked ring; the tide comes in (up onto the terraces)
   *   MAELSTROM - it takes the middle pool and a whirlpool round it drags everyone in for good; a higher
   *               tide (up to the altars); the lure on its brow can be hit
   */
  tidecaller: {
    id: 'tidecaller', name: 'TIDECALLER',
    hp: 3400,
    stages: [0.66, 0.33],
    morph: 2.8, // a waterspout swallows it, then collapses round its new form
    stageNames: ['LOW TIDE', 'HIGH TIDE', 'MAELSTROM'],
    stageRate: [1, 1.15, 1.35],
    stageMoves: [
      { bite: 2, spit: 2, tail: 2, jet: 2, breaker: 2 },
      { bite: 2, spit: 2, tail: 2, jet: 2, breaker: 2, lap: 2, tide: 1 },
      { bite: 2, spit: 2, tail: 2, jet: 2, breaker: 2, tide: 1 },
    ],
    rest: 2.1,
    combo: [0.1, 0.3, 0.45],
    comboGap: 0.6,
    turn: 1.8,
    arena: { half: 22, floor: 0 },
    chest: 5.5,
    swim: {
      pools: [{ x: 0, z: 0, half: 3 }, { x: 0, z: -14, half: 2.5 }, { x: 0, z: 14, half: 2.5 }, { x: -14, z: 0, half: 2.5 }, { x: 14, z: 0, half: 2.5 }],
      stay: 7, under: 2.2, emerge: 1.3, damage: 30,
      flood: [0, 0.3, 0.3], glideFrom: 1, glide: 6.5, ram: 25, finale: 2, pull: 3, whirl: 34,
    },
    // The corner terraces (1.6 m up) and the altars on them (3.2 m): see the SUNKEN ATRIUM in maps/bossArenas.ts.
    refuges: [[-19, 1.6, -14], [19, 1.6, -14], [-19, 1.6, 14], [19, 1.6, 14], [-19, 3.2, -19], [19, 3.2, -19], [-19, 3.2, 19], [19, 3.2, 19]],
    parts: [
      { name: 'neck1', at: [0, 1.2, 0.3], size: [2.4, 2.6, 2.4], color: 0x1e5a5a },
      { name: 'neck2', at: [0, 3.4, 1], size: [2.1, 2.2, 2.1], color: 0x226464 },
      { name: 'neck3', at: [0, 5.2, 2.2], size: [1.9, 2, 1.9], color: 0x266e6c },
      { name: 'head', at: [0, 6.3, 3.9], size: [2.4, 1.9, 3.2], weak: 2, color: 0x2a7a74 },
      { name: 'jaw', at: [0, 5.3, 4.3], size: [1.9, 0.7, 2.6], color: 0x1a4c4a },
      { name: 'lure', at: [0, 7.9, 3.2], size: [0.8, 0.8, 0.8], weak: 2.5, color: 0x9affd8, glow: true, from: 2 },
      // (its throat, swelling under the jaw while it winds up its jet: shoot it there)
      { name: 'sac', at: [0, 4.3, 3.6], size: [1.5, 1.3, 1.3], weak: 3, color: 0xffd860, glow: true, during: ['jet'] },
    ],
    moves: {
      // (its reach: from a side pool, into the corners, terraces and altars alike)
      bite: { windup: 1.1, reach: 21, width: 2.8, damage: 40, push: 11, recover: 1.7 },
      spit: { windup: 0.7, flight: 1.2, radius: 2, damage: 22, count: 1, more: 1, globs: 3, lead: 1.8 },
      geyser: { windup: 0.6, warn: 1, radius: 1.9, launch: 17, damage: 18, count: 4, more: 1 },
      tide: { windup: 1, warn: 2, rise: 1.6, hold: 4.5, fall: 2, levels: [0.9, 1.1, 2.3], damage: 9, tick: 0.5 },
      whirl: { windup: 0.9, warn: 1.2, live: 6, pull: 7, radius: 15, churn: 3.5, damage: 12, tick: 0.5 },
      tail: { windup: 0.9, warn: 1.1, splash: 30, start: 3, speed: 8, width: 1.1, height: 0.5, damage: 22, push: 7 },
      breaker: { windup: 1.2, warn: 1.6, speed: 7, stop: 9, height: 3.6, damage: 30, push: 9 },
      lap: { windup: 1.4, speed: 11, width: 3 },
      jet: { windup: 1.9, warn: 0.8, live: 3.2, reach: 30, near: 3, chase: 4.5, radius: 2.2, damage: 8, tick: 0.3, crack: 90, stun: 3.5 },
    },
  },
};

export const BOSS = {
  /** BOSS rooms: falling off into the void puts you back on solid ground, this much the worse (it can knock you down). */
  fallDamage: 30,
  /** Each player after the first adds this share of the boss's base hit points (bots count). */
  hpPerPlayer: 0.75,
  /** Each player after the first makes it attack this share faster. */
  ratePerPlayer: 0.08,
  /** A JETHAMMER flying into it at full speed: this much damage, at most once per `jetEvery` seconds per player. */
  jetDamage: 260,
  jetEvery: 0.6,
  /**
   * A REARVIEW catches what a boss throws or shoots (slabs, drops, slag, feathers, spit: things in flight)
   * and sends it back at the boss carrying this many times the damage it would have done.
   */
  reflect: 3,
};

/**
 * Knocked down (BOSS rooms, Rules.downed): what would have killed you puts you on
 * the floor instead. You crawl, cannot shoot, and nothing can hurt you; a teammate
 * holding USE within `reach` for `time` seconds picks you up with `health` HP. Nobody
 * comes for `bleedOut` seconds (the clock stops while someone is picking you up) and you
 * are out until the boss's next stage. Everyone down at once loses the fight.
 */
export const REVIVE = {
  bleedOut: 20, // s on the floor before you bleed out
  time: 3, // s of holding USE beside you to pick you up (let go and it starts over)
  reach: 1.8, // m from the reviver to you
  health: 60, // HP you get up with
  crawl: 0.5, // how much of your movement input counts while crawling (about 0.4 of crouching speed: roughly 1.4 m/s)
};

/** Seconds the fight-lost screen stays up before it starts again. */
export const BOSS_RETRY_DELAY = 4;

/**
 * Weapons a boss arena's spots can roll. Not melee (a boss is far too hard to reach up close),
 * not grenades (anything lobbed that bursts: it bounces off the boss into its pit or the void)
 * and not traps (laid on the floor, they wait for a boss that never walks over them): everything
 * else, by tier weight as anywhere. Rockets and bolts stay.
 */
export function bossWeapon(def: WeaponDef): boolean {
  if (def.kind === 'melee' || def.category === 'trap') return false;
  const pr = def.kind === 'projectile' ? def.projectile : undefined;
  return !(pr && pr.gravity > 0 && pr.splashRadius > 0);
}

/** Seconds the beaten boss topples before the fight is called won. */
export const BOSS_END_DELAY = 3;

/** Its hit points for a fight with `players` on the team. */
export function bossHp(def: BossDef, players: number): number {
  return Math.round(def.hp * (1 + BOSS.hpPerPlayer * Math.max(0, players - 1)));
}

/** How much faster than alone it attacks with `players` on the team (divide the gaps between attacks by this). */
export function bossRate(players: number): number {
  return 1 + BOSS.ratePerPlayer * Math.max(0, players - 1);
}
