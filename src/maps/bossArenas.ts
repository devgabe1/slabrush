import { BOSSES, bossWeapon, type BossId } from '../config/boss';
import { LEGENDARIES, WEAPONS, WEAPON_TIERS, type WeaponId } from '../config/weapons';
import { v3, type Vec3 } from '../core/vec';
import { box, ramp, type LifeDef, type MapDef, type Palette, type Solid } from '../sim/map';

// BOSS rooms are fought in hand-built arenas, one per boss, never generated.
// The weapon spots are fixed, but what lies in them is rolled afresh each time
// one fills (BOSS_POOL, by tier weight: TIER_WEIGHT, legendaries rarer still),
// so a fight never settles into the same few guns: nothing is guaranteed.
//
//   SLAB FOUNDRY - a square foundry floor round a lava pit; the giant stands in the pit
//   SKYREACH     - nine stone platforms floating in a storm, a spire in the middle (STORMWING)
//   CLOCKWORK SQUARE - a town square at dusk round the clock tower that walked (THE CARILLON)
//   SUNKEN ATRIUM    - a flooded temple court with five pools, terraces and altars (TIDECALLER)

export interface BossArena {
  id: BossId;
  /** Builds the arena; `seed` only decides the weapons. Deterministic: every peer builds the same map. */
  build(seed: number): MapDef;
  /** Where the boss stands (its feet) and which way it faces at the start. */
  boss: { pos: Vec3; yaw: number };
}

/** The map id a boss arena is played under (MatchState.mapId), so clients know what to build. */
export const arenaMapId = (id: BossId): string => `boss:${id}`;

/** The arena for a map id from the network, if it is one. */
export function bossArena(mapId: string | undefined): BossArena | undefined {
  return Object.values(BOSS_ARENAS).find((a) => mapId === arenaMapId(a.id));
}

/**
 * The weapons a boss arena's spots fill with: only those that are some use against a boss
 * (bossWeapon: no melee, no grenades, no traps), the legendaries among them.
 */
export const BOSS_POOL: WeaponId[] = [...WEAPON_TIERS.flat(), ...LEGENDARIES].filter((w) => bossWeapon(WEAPONS[w]));

/**
 * The weapon spots: every one 'random', so it rolls afresh from BOSS_POOL (by tier weight) each time it
 * fills, in the simulation (GameSim.spawnFromSpawner): a fight never settles into the same few guns.
 */
function rollSpots(_seed: number, _id: string, spots: Vec3[], _prize: number): MapDef['pickups'] {
  return spots.map((pos) => ({ pos, weapon: 'random' as const }));
}

// ------------------------------------------------------------ SLAB FOUNDRY

const FOUNDRY_PALETTE: Palette = {
  sky: 0x2a1a16, fogNear: 40, fogFar: 140, sun: 0xffb27a, ambientSky: 0xc89078, ambientGround: 0x5a2a1a,
  mats: {
    concrete: '#8a7a6c', concreteDark: '#4a403a', tile: '#6a3a2a', metal: '#5a5550', hazard: '#d9a520', ice: '#a9d4e2', conveyor: '#3a3430', lava: '#ff6a1a',
    basalt: '#2e2a2a', iron: '#6a5a50', ember: '#ff8a2a',
  },
};

/** Half the width of the foundry floor (m), and of the lava pit in its middle. */
const F = 24, PIT = 6.5;

function foundry(seed: number): MapDef {
  const solids: Solid[] = [];
  const add = (...s: Solid[]) => solids.push(...s);
  const LAVA = 0xff7a2a;

  // The floor, all round the pit (its top at y 0), and the pit: lava 1.5 m down.
  add(
    box(-F, -3, -F, F, 0, -PIT, 'concreteDark'), box(-F, -3, PIT, F, 0, F, 'concreteDark'),
    box(-F, -3, -PIT, -PIT, 0, PIT, 'concreteDark'), box(PIT, -3, -PIT, F, 0, PIT, 'concreteDark'),
    box(-PIT, -3, -PIT, PIT, -1.5, PIT, 'lava', 'deadly'),
  );
  // A knee-high rail round the pit: nobody walks in by accident (a leap still takes you over).
  const R = PIT + 0.4;
  add(
    box(-R, 0, -R, R, 0.9, -PIT, 'iron'), box(-R, 0, PIT, R, 0.9, R, 'iron'),
    box(-R, 0, -PIT, -PIT, 0.9, PIT, 'iron'), box(PIT, 0, -PIT, R, 0.9, PIT, 'iron'),
  );
  // The foundry's walls.
  add(
    box(-F - 1, 0, -F - 1, F + 1, 8, -F, 'basalt'), box(-F - 1, 0, F, F + 1, 8, F + 1, 'basalt'),
    box(-F - 1, 0, -F, -F, 8, F, 'basalt'), box(F, 0, -F, F + 1, 8, F, 'basalt'),
  );
  // A raised casting deck in each corner, reached by a ramp: the high ground for a shot at its head.
  const DECK = 2.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x0 = sx > 0 ? F - 7 : -F, x1 = sx > 0 ? F : -F + 7;
      const z0 = sz > 0 ? F - 7 : -F, z1 = sz > 0 ? F : -F + 7;
      add(box(x0, 0, z0, x1, DECK, z1, 'metal'));
      // The ramp runs along x towards the middle line, its high end at the deck.
      const rx0 = sx > 0 ? F - 13 : -F + 7, rx1 = sx > 0 ? F - 7 : -F + 13;
      const rz0 = sz > 0 ? F - 4 : -F + 1, rz1 = sz > 0 ? F - 1 : -F + 4;
      add(ramp(rx0, 0, rz0, rx1, DECK, rz1, sx > 0 ? '+x' : '-x', 'iron'));
    }
  }
  // Ingot stacks for cover, on the four sides between the pit and the walls.
  for (const [x, z] of [[0, -16], [0, 16], [-16, 0], [16, 0]]) {
    const along = x === 0;
    const hw = along ? 2.5 : 1, hd = along ? 1 : 2.5;
    add(box(x - hw, 0, z - hd, x + hw, 1.4, z + hd, 'iron'));
    add(box(x - hw * 0.6, 1.4, z - hd * 0.6, x + hw * 0.6, 2.2, z + hd * 0.6, 'iron'));
  }

  // Spawns: a ring round the pit, everyone facing the boss.
  const spawns: MapDef['spawns'] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.sin(a) * 19, z = Math.cos(a) * 19;
    spawns.push({ pos: v3(x, 0, z), yaw: Math.atan2(x, z) }); // facing (-sin, -cos): towards the middle
  }
  // Weapon spots: one on each deck, one behind each ingot stack. The first deck's is the prize spot.
  const spots = [
    v3(-F + 3.5, DECK, -F + 3.5), v3(F - 3.5, DECK, -F + 3.5), v3(-F + 3.5, DECK, F - 3.5), v3(F - 3.5, DECK, F - 3.5),
    v3(0, 0, -19.5), v3(0, 0, 19.5), v3(-19.5, 0, 0), v3(19.5, 0, 0),
  ];

  // The pit glows; embers rise from it; braziers burn on the decks.
  const decor: NonNullable<MapDef['decor']> = [
    { min: v3(-PIT, -1.49, -PIT), max: v3(PIT, -1.45, PIT), color: LAVA },
    ...[-1, 1].flatMap((s) => [
      { min: v3(-F + 0.05, 5.5, s * 6 - 2), max: v3(-F + 0.15, 6, s * 6 + 2), color: LAVA },
      { min: v3(F - 0.15, 5.5, s * 6 - 2), max: v3(F - 0.05, 6, s * 6 + 2), color: LAVA },
    ]),
  ];
  const life: LifeDef[] = [
    { kind: 'swarm', center: v3(0, 2, 0), spread: 7, count: 40, colors: [0xff8a2a, 0xffc04a, 0xff5a1a], size: 0.12, glow: true },
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]): LifeDef => ({ kind: 'flame', pos: v3(sx * (F - 1.5), DECK + 0.2, sz * (F - 1.5)), size: 1 })),
  ];

  return {
    name: 'SLAB FOUNDRY', seed: seed >>> 0, solids, triggers: [], spawns,
    pickups: rollSpots(seed, 'foundry', spots, 0),
    bots: [], killY: -12, palette: FOUNDRY_PALETTE, extent: F, decor, life, pool: BOSS_POOL,
  };
}

// --------------------------------------------------------------- SKYREACH

const SKY_PALETTE: Palette = {
  sky: 0x4a5a78, fogNear: 50, fogFar: 190, sun: 0xc8d8f0, ambientSky: 0xb8c8e8, ambientGround: 0x3a4458,
  mats: {
    concrete: '#8a8e96', concreteDark: '#4e535c', tile: '#3a5a7a', metal: '#5a6068', hazard: '#d9c020', ice: '#a8d8ec', conveyor: '#33383d', lava: '#ff6a1a',
    stone: '#7c828c', basalt: '#3a3e46', iron: '#6a7078', crystal: '#9ae8ff',
  },
};

/**
 * SKYREACH: the STORMWING's arena, laid out as BOSSES.stormwing.arena.platforms says. The
 * middle platform carries the spire it perches on; eight more stand round it, the four on the
 * sides joined to the four corners by narrow bridges (a ring you can run all the way round), and
 * to the middle by four more. Everything is walkable: no pads to misjudge (a pad here only carries
 * on the run you bring, and walking onto one dropped you into the gap). Knocked or blown off, the
 * storm puts you back on a platform (BOSS.fallDamage).
 */
function skyreach(seed: number): MapDef {
  const solids: Solid[] = [];
  const add = (...s: Solid[]) => solids.push(...s);
  const ps = BOSSES.stormwing.arena.platforms!;
  const GLOW = 0x9ae8ff;
  const decor: NonNullable<MapDef['decor']> = [];
  const triggers: MapDef['triggers'] = [];

  // The platforms: a slab of stone each, a rougher block hanging under it.
  for (const q of ps) {
    add(box(q.x - q.half, -1.2, q.z - q.half, q.x + q.half, 0, q.z + q.half, 'stone'));
    add(box(q.x - q.half * 0.6, -3.5, q.z - q.half * 0.6, q.x + q.half * 0.6, -1.2, q.z + q.half * 0.6, 'basalt'));
    decor.push({ min: v3(q.x - q.half, -0.05, q.z - q.half - 0.02), max: v3(q.x + q.half, 0.02, q.z - q.half + 0.06), color: GLOW });
  }
  // The spire in the middle, where it perches.
  add(box(-1.2, 0, -1.2, 1.2, 5.4, 1.2, 'basalt'));
  decor.push({ min: v3(-1.25, 1, -1.25), max: v3(1.25, 1.2, 1.25), color: GLOW }, { min: v3(-1.25, 3.5, -1.25), max: v3(1.25, 3.7, 1.25), color: GLOW });
  // Bridges: each side platform to its two corners (along the outer square), and to the middle.
  // (A box's min must be its smaller corner: one built the other way round is drawn but not solid.)
  const S = 15, H = 3.5, W = 1, M = ps[0].half;
  const span = (a: number, b: number): [number, number] => [Math.min(a, b), Math.max(a, b)];
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      const [a0, a1] = span(t * H, t * (S - H));
      add(box(s * S - W, -0.5, a0, s * S + W, 0, a1, 'iron')); // along z on the x sides
      add(box(a0, -0.5, s * S - W, a1, 0, s * S + W, 'iron')); // along x on the z sides
    }
    add(box(Math.min(s * M, s * (S - H)), -0.5, -W, Math.max(s * M, s * (S - H)), 0, W, 'iron')); // to the middle, along x
    add(box(-W, -0.5, Math.min(s * M, s * (S - H)), W, 0, Math.max(s * M, s * (S - H)), 'iron')); // to the middle, along z
    for (const along of [true, false]) {
      // A glowing rail down each side of the bridges to the middle (scenery: not solid).
      const a0 = Math.min(s * M, s * (S - H)), a1 = Math.max(s * M, s * (S - H));
      for (const e of [-W, W - 0.08]) decor.push(along
        ? { min: v3(a0, 0, e), max: v3(a1, 0.06, e + 0.08), color: GLOW }
        : { min: v3(e, 0, a0), max: v3(e + 0.08, 0.06, a1), color: GLOW });
    }
  }

  // Spawns: one on each of the eight outer platforms, facing the spire.
  const spawns: MapDef['spawns'] = ps.slice(1).map((q) => ({ pos: v3(q.x * 0.93, 0, q.z * 0.93), yaw: Math.atan2(q.x, q.z) }));
  // Weapons: one on each outer platform (off its middle), and the prize by the spire.
  const spots = [v3(2.9, 0, 2.9), ...ps.slice(1).map((q) => v3(q.x + (q.z ? 1.8 : 0), 0, q.z + (q.x ? 1.8 : 0)))];

  // A sea of cloud well below the platforms, and a few high ones (never down where the bird flies).
  const life: LifeDef[] = [
    { kind: 'clouds', x0: -160, x1: 160, speed: 5, boxes: Array.from({ length: 26 }, (_, i) => ({
      x: -150 + ((i * 53) % 300), y: -34 + ((i * 7) % 8), z: -120 + ((i * 37) % 240), w: 18 + (i % 5) * 6, d: 12 + (i % 3) * 8 })) },
    { kind: 'clouds', x0: -200, x1: 200, speed: 2, boxes: Array.from({ length: 7 }, (_, i) => ({
      x: -180 + ((i * 71) % 360), y: 62 + (i % 3) * 6, z: -150 + ((i * 59) % 300), w: 24 + (i % 3) * 6, d: 12 + (i % 2) * 4 })) },
    { kind: 'flock', center: v3(0, 18, 0), radius: 30, count: 9, color: 0x2a3040, size: 0.6, speed: 0.4 },
  ];

  return {
    name: 'SKYREACH', seed: seed >>> 0, solids, triggers, spawns,
    pickups: rollSpots(seed, 'skyreach', spots, 0),
    bots: [], killY: -25, palette: SKY_PALETTE, extent: 20, decor, life, pool: BOSS_POOL,
  };
}

// -------------------------------------------------------- CLOCKWORK SQUARE

const SQUARE_PALETTE: Palette = {
  sky: 0x5a4a78, fogNear: 45, fogFar: 170, sun: 0xffc89a, ambientSky: 0xc8b0d8, ambientGround: 0x4a3a40,
  mats: {
    concrete: '#8e8478', concreteDark: '#5a524a', tile: '#7a5a48', metal: '#6a6058', hazard: '#d9a520', ice: '#a9d4e2', conveyor: '#3a3430', lava: '#ff6a1a',
    stone: '#8a8070', planks: '#6a4a32', iron: '#4a4a52', sandstone: '#b89870',
  },
};

/**
 * CLOCKWORK SQUARE: THE CARILLON's arena. An open cobbled square at dusk, ringed by the fronts of
 * old houses; the tower stands on its plinth in the middle (the plinth is solid, the tower over it
 * is the boss). Twelve brass marks round the square, as on a clock face. Its hands reach out to
 * 21 m, so the four corners are out of reach of them (but not of anything else).
 */
function clockworkSquare(seed: number): MapDef {
  const H = 22, solids: Solid[] = [], add = (...s: Solid[]) => solids.push(...s);
  const BRASS = 0xffc04a, LAMP = 0xffd890;
  add(box(-H, -1, -H, H, 0, H, 'stone'));
  add(box(-3.6, 0, -3.6, 3.6, 3.2, 3.6, 'sandstone')); // the plinth the tower stands on
  // House fronts all round, and their roofs.
  for (const [x0, z0, x1, z1] of [[-H - 1, -H - 1, H + 1, -H], [-H - 1, H, H + 1, H + 1], [-H - 1, -H, -H, H], [H, -H, H + 1, H]]) {
    add(box(x0, 0, z0, x1, 7, z1, 'planks'));
  }
  const decor: NonNullable<MapDef['decor']> = [];
  const life: LifeDef[] = [];
  for (let i = 0; i < 12; i++) {
    // The hours, in brass, round the square (twelve at the north).
    const a = (i / 12) * Math.PI * 2, x = Math.sin(a) * 18.5, z = -Math.cos(a) * 18.5, big = i % 3 === 0;
    decor.push({ min: v3(x - (big ? 0.5 : 0.25), 0.01, z - 0.9), max: v3(x + (big ? 0.5 : 0.25), 0.05, z + 0.9), color: BRASS });
  }
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    // A lamp post in each corner, out of the hands' reach.
    add(box(s * 19.8 - 0.2, 0, t * 19.8 - 0.2, s * 19.8 + 0.2, 4.2, t * 19.8 + 0.2, 'iron'));
    life.push({ kind: 'flame', pos: v3(s * 19.8, 4.4, t * 19.8), size: 0.7 });
    decor.push({ min: v3(s * 19.8 - 0.35, 4.2, t * 19.8 - 0.35), max: v3(s * 19.8 + 0.35, 4.9, t * 19.8 + 0.35), color: LAMP });
  }
  // Lit windows in the house fronts.
  for (let i = -3; i <= 3; i++) {
    for (const f of [-1, 1]) {
      decor.push({ min: v3(i * 6 - 0.8, 3, f * (H - 0.06) - 0.02), max: v3(i * 6 + 0.8, 4.4, f * (H - 0.06) + 0.02), color: LAMP });
      decor.push({ min: v3(f * (H - 0.06) - 0.02, 3, i * 6 - 0.8), max: v3(f * (H - 0.06) + 0.02, 4.4, i * 6 + 0.8), color: LAMP });
    }
  }
  life.push({ kind: 'flock', center: v3(0, 22, 0), radius: 26, count: 10, color: 0x2a2030, size: 0.5, speed: 0.5 });
  const spawns: MapDef['spawns'] = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = Math.sin(a) * 15, z = Math.cos(a) * 15;
    return { pos: v3(x, 0, z), yaw: Math.atan2(x, z) };
  });
  const spots = [v3(0, 0, -10), v3(0, 0, 10), v3(-10, 0, 0), v3(10, 0, 0), v3(-18, 0, -18), v3(18, 0, -18), v3(-18, 0, 18), v3(18, 0, 18), v3(7.5, 0, 7.5)];
  return {
    name: 'CLOCKWORK SQUARE', seed: seed >>> 0, solids, triggers: [], spawns,
    pickups: rollSpots(seed, 'clockwork', spots, 8),
    bots: [], killY: -10, palette: SQUARE_PALETTE, extent: H, decor, life, pool: BOSS_POOL,
  };
}

// ----------------------------------------------------------- SUNKEN ATRIUM

const ATRIUM_PALETTE: Palette = {
  sky: 0x2a5a6a, fogNear: 30, fogFar: 140, sun: 0xb8f0e8, ambientSky: 0x9ad8d0, ambientGround: 0x1e3a40,
  mats: {
    concrete: '#7a8a86', concreteDark: '#4a5a58', tile: '#3a6a68', metal: '#4a5a58', hazard: '#d9a520', ice: '#a9d4e2', conveyor: '#33383d', lava: '#ff6a1a',
    stone: '#6e8480', moonstone: '#a8c8c0', water: '#2a8a9a', basalt: '#2e3e40',
  },
};

/** A floor at height `y` over the square (-h..h), with square holes cut in it: boxes tiling the rest. */
function floorWithHoles(h: number, y0: number, y1: number, holes: { x: number; z: number; half: number }[], mat: 'stone'): Solid[] {
  const xs = [...new Set([-h, h, ...holes.flatMap((q) => [q.x - q.half, q.x + q.half])])].sort((a, b) => a - b);
  const out: Solid[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i], x1 = xs[i + 1], mx = (x0 + x1) / 2;
    // The holes this strip of x crosses, as z ranges; the floor is what lies between them.
    const cuts = holes.filter((q) => mx > q.x - q.half && mx < q.x + q.half).map((q) => [q.z - q.half, q.z + q.half]).sort((a, b) => a[0] - b[0]);
    let z = -h;
    for (const [c0, c1] of cuts) {
      if (c0 > z) out.push(box(x0, y0, z, x1, y1, c0, mat));
      z = Math.max(z, c1);
    }
    if (z < h) out.push(box(x0, y0, z, x1, y1, h, mat));
  }
  return out;
}

/**
 * SUNKEN ATRIUM: the TIDECALLER's arena. A temple court open to a sea-green sky, its floor broken by
 * five pools (the middle one and one to each side) where the serpent comes up. In each corner a terrace
 * (1.6 m up, a ramp from the court) with an altar on it (3.2 m, a ramp from the terrace): the high
 * ground when the tide comes in. Broken columns round the middle for cover.
 */
function sunkenAtrium(seed: number): MapDef {
  const H = 22, sw = BOSSES.tidecaller.swim!, solids: Solid[] = [], add = (...s: Solid[]) => solids.push(...s);
  const GLOW = 0x5affd8, decor: NonNullable<MapDef['decor']> = [];
  add(...floorWithHoles(H, -1, 0, sw.pools, 'stone'));
  for (const q of sw.pools) {
    // Each pool: a basin 1.2 m deep (jump out), the water a glowing sheet just under the rim.
    add(box(q.x - q.half, -2, q.z - q.half, q.x + q.half, -1.2, q.z + q.half, 'basalt'));
    decor.push({ min: v3(q.x - q.half + 0.02, -0.42, q.z - q.half + 0.02), max: v3(q.x + q.half - 0.02, -0.38, q.z + q.half - 0.02), color: 0x1e8a90 });
    for (const [x0, z0, x1, z1] of [[-1, -1, 1, -1], [-1, 1, 1, 1], [-1, -1, -1, 1], [1, -1, 1, 1]]) {
      // A glowing rim round it.
      decor.push({ min: v3(q.x + x0 * q.half - 0.05, 0, q.z + z0 * q.half - 0.05), max: v3(q.x + x1 * q.half + 0.05, 0.05, q.z + z1 * q.half + 0.05), color: GLOW });
    }
  }
  // The court's walls.
  for (const [x0, z0, x1, z1] of [[-H - 1, -H - 1, H + 1, -H], [-H - 1, H, H + 1, H + 1], [-H - 1, -H, -H, H], [H, -H, H + 1, H]]) add(box(x0, 0, z0, x1, 8, z1, 'moonstone'));
  // Terraces, altars and their ramps, in each corner.
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    const span = (a: number, b: number): [number, number] => [Math.min(a, b), Math.max(a, b)];
    const [tx0, tx1] = span(s * 12, s * 22), [tz0, tz1] = span(t * 12, t * 22);
    add(box(tx0, 0, tz0, tx1, 1.6, tz1, 'stone')); // the terrace
    const [rz0, rz1] = span(t * 6, t * 12), [rx0, rx1] = span(s * 13, s * 15);
    add(ramp(rx0, 0, rz0, rx1, 1.6, rz1, t > 0 ? '+z' : '-z', 'stone')); // up to it from the court
    const [ax0, ax1] = span(s * 17, s * 21), [az0, az1] = span(t * 17, t * 21);
    add(box(ax0, 1.6, az0, ax1, 3.2, az1, 'moonstone')); // the altar
    const [qx0, qx1] = span(s * 13, s * 17), [qz0, qz1] = span(t * 18, t * 20);
    add(ramp(qx0, 1.6, qz0, qx1, 3.2, qz1, s > 0 ? '+x' : '-x', 'moonstone')); // up to it from the terrace
    decor.push({ min: v3(ax0, 3.2, az0), max: v3(ax1, 3.25, az0 + 0.1), color: GLOW }, { min: v3(ax0, 3.2, az1 - 0.1), max: v3(ax1, 3.25, az1), color: GLOW });
  }
  // Broken columns round the middle.
  for (const [x, z, hgt] of [[-7, -7, 5], [7, -7, 3.2], [-7, 7, 2.4], [7, 7, 5.5]]) add(box(x - 0.7, 0, z - 0.7, x + 0.7, hgt, z + 0.7, 'moonstone'));
  const life: LifeDef[] = [
    { kind: 'swarm', center: v3(0, 3, 0), spread: 16, count: 50, colors: [0x5affd8, 0x9affff, 0x3ac8e8], size: 0.1, glow: true },
    { kind: 'fall', min: v3(-6, 0, H - 0.6), max: v3(6, 8, H - 0.3), color: 0x3aa8b8, speed: 3 },
    { kind: 'fall', min: v3(-6, 0, -H + 0.3), max: v3(6, 8, -H + 0.6), color: 0x3aa8b8, speed: 3 },
  ];
  const spawns: MapDef['spawns'] = [[9, 4], [-9, 4], [9, -4], [-9, -4], [4, 9], [-4, 9], [4, -9], [-4, -9]].map(([x, z]) => ({ pos: v3(x, 0, z), yaw: Math.atan2(x, z) }));
  const spots = [v3(19, 1.6, 14), v3(-19, 1.6, 14), v3(19, 1.6, -14), v3(-19, 1.6, -14), v3(9, 0, 9), v3(-9, 0, -9), v3(9, 0, -9), v3(-9, 0, 9), v3(19, 3.2, 19)];
  return {
    name: 'SUNKEN ATRIUM', seed: seed >>> 0, solids, triggers: [], spawns,
    pickups: rollSpots(seed, 'atrium', spots, 8),
    bots: [], killY: -12, palette: ATRIUM_PALETTE, extent: H, decor, life, pool: BOSS_POOL,
  };
}

export const BOSS_ARENAS: Record<BossId, BossArena> = {
  foundry: { id: 'foundry', build: foundry, boss: { pos: v3(0, -1.5, 0), yaw: 0 } },
  stormwing: { id: 'stormwing', build: skyreach, boss: { pos: v3(13, 11, 0), yaw: Math.PI / 2 } },
  carillon: { id: 'carillon', build: clockworkSquare, boss: { pos: v3(0, 0, 0), yaw: 0 } },
  tidecaller: { id: 'tidecaller', build: sunkenAtrium, boss: { pos: v3(0, 0, 0), yaw: 0 } },
};
