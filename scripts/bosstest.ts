// BOSS mode tests: `npm run test:boss`. The boss's body, its arena, how it scales
// with the team, that every weapon can hurt it, its slam, its stages, and a
// whole fight through a host and a client.
import { BOSS, BOSSES, BOSS_END_DELAY, BOSS_IDS, BOSS_RETRY_DELAY, REVIVE, bossHp, bossRate, type BossId, type BossMove, type CarillonMoves, type FoundryMoves, type StormMoves, type TideMoves } from '../src/config/boss';
import { DT, MATCH, PLAYER, RULES_BOSS } from '../src/config/game';
import { MOVE } from '../src/config/movement';
import { WEAPONS, type WeaponId } from '../src/config/weapons';
import { Rng } from '../src/core/rng';
import { v3, vcopy, vlen, vsub, type Vec3 } from '../src/core/vec';
import { BOSS_ARENAS, arenaMapId, bossArena } from '../src/maps/bossArenas';
import { HULL } from '../src/sim/pmove';
import { bossBoxes, bossCentre, glideAt, fromBossFrame, inRingGap, ringOf, bossParts, bossShot, bossStage, handAngles, partAt, partShown, slabAt, squeezeRadius, windupOf } from '../src/sim/boss';
import { GameSim } from '../src/sim/game';
import { playSolids } from '../src/sim/map';
import { BTN, emptyCmd, type InputCmd, type Player } from '../src/sim/types';
import { World } from '../src/sim/world';
import { ClientSession } from '../src/net/clientSession';
import { HostSession } from '../src/net/hostSession';
import { BOTS } from '../src/config/bots';
import { BOSS_SFX, stageSound } from '../src/audio/bossSfx';
import { memoryPair } from '../src/net/transport';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
  if (!ok) failed++;
}

// ----------------------------------------------------------------- sounds
// Every boss sounds like itself: no sound of its voice, hits, slam, stages or fall is another boss's.
{
  const whose = new Map<string, BossId>();
  const clash: string[] = [];
  for (const id of BOSS_IDS) {
    const bs = BOSS_SFX[id];
    const own = [bs.voice, bs.hit, bs.weak, ...bs.stage, bs.down, ...(bs.slam ? [bs.slam] : [])];
    check(`${id}: its sounds are all different from each other`, new Set(own).size === own.length, own.join(' '));
    check(`${id}: each stage change has its own sound`, stageSound(id, 1) === bs.stage[0] && stageSound(id, 2) === bs.stage[1] && bs.stage[0] !== bs.stage[1]);
    for (const snd of own) {
      const other = whose.get(snd);
      if (other && other !== id) clash.push(`${snd}: ${other} and ${id}`);
      whose.set(snd, id);
    }
  }
  check('no two bosses share a sound', clash.length === 0, clash.join(', '));
}

// ----------------------------------------------------------------- arenas
/** Spacing of the spots stood on to check a floor block: finer on small blocks, coarser on a big one. */
const q2 = (s: { min: { x: number; z: number }; max: { x: number; z: number } }) => ((s.max.x - s.min.x) * (s.max.z - s.min.z) > 400 ? 3.3 : 1.1);
for (const id of BOSS_IDS) {
  const arena = BOSS_ARENAS[id];
  const a = arena.build(1234), b = arena.build(1234);
  check(`${id}: the same seed builds the same arena`, JSON.stringify(a) === JSON.stringify(b));
  check(`${id}: its map id finds it again`, bossArena(arenaMapId(id)) === arena);
  check(`${id}: room for a full team to spawn`, a.spawns.length >= MATCH.maxPlayers, `${a.spawns.length} spawns`);
  const world = new World(playSolids(a), a.triggers);
  const stuck = a.spawns.filter((s) => world.traceBox(v3(s.pos.x, s.pos.y + 0.05, s.pos.z), v3(s.pos.x, s.pos.y + 0.05, s.pos.z), HULL.mins, HULL.stand).startSolid);
  check(`${id}: no spawn point is inside a wall`, stuck.length === 0, `${stuck.length} stuck`);
  const grounded = a.spawns.every((s) => world.traceBox(v3(s.pos.x, s.pos.y + 0.05, s.pos.z), v3(s.pos.x, s.pos.y - 0.5, s.pos.z), HULL.mins, HULL.stand).fraction < 1);
  check(`${id}: every spawn point stands on the floor`, grounded);
  // Every block is the right way round (a min larger than its max is drawn, but walked straight through).
  const inverted = a.solids.filter((s) => s.min.x > s.max.x || s.min.y > s.max.y || s.min.z > s.max.z);
  check(`${id}: every block is solid (none built inside out)`, inverted.length === 0, `${inverted.length} inside out`);
  // Anywhere on the floor (the top of every block at floor height) holds you up.
  let falls = 0, spots = 0;
  const floorTop = BOSSES[id].arena.floor;
  for (const s of a.solids.filter((q) => q.max.y === floorTop && q.max.x - q.min.x < 60)) {
    const step = q2(s); // (coarser over a big floor)
    for (let x = s.min.x + 0.15; x < s.max.x; x += step) for (let z = s.min.z + 0.15; z < s.max.z; z += step) {
      const sim = new GameSim(a, 1, RULES_BOSS);
      const p = sim.addPlayer(1, 'P', 1, null, { pos: v3(x, floorTop + 0.02, z), yaw: 0 }, 0);
      for (let t = 0; t < 20; t++) sim.step();
      spots++;
      if (p.pos.y < floorTop - 0.3 && !world.traceBox(v3(x, floorTop + 0.05, z), v3(x, floorTop + 0.05, z), HULL.mins, HULL.stand).startSolid) falls++;
    }
  }
  check(`${id}: you can stand anywhere on its floor`, falls === 0 && spots > 50, `${falls} of ${spots} spots drop you`);
  // What its spots fill with, refill after refill (as in a fight): the simulation rolls each one afresh.
  const spotSim = new GameSim(a, 99, RULES_BOSS);
  const fill = (i: number) => (spotSim as unknown as { spawnFromSpawner(i: number): void }).spawnFromSpawner(i);
  const byRefill: string[][] = [];
  for (let n = 0; n < 300; n++) {
    a.pickups.forEach((_, i) => fill(i));
    byRefill.push(spotSim.pickups.slice(-a.pickups.length).map((k) => k.weapon.type));
  }
  // No melee weapons, grenades or traps in a boss arena (they are next to no use against a boss).
  const rolled = new Set(byRefill.flat());
  const banned = ['shiv', 'slugger', 'banhammer', 'fish', 'jethammer', 'lobber', 'pineapple', 'pinata', 'potato',
    'clinger', 'snapper', 'popper', 'sentry', 'stinker'];
  check(`${id}: its weapon spots never hold melee weapons, grenades or traps`, banned.every((w) => !rolled.has(w as WeaponId)), [...rolled].filter((w) => banned.includes(w)).join(', '));
  check(`${id}: ...but still rockets, guns and legendaries`, rolled.has('postman') && rolled.has('rivet') && [...rolled].some((w) => WEAPONS[w as WeaponId]?.category === 'legendary'));
  // Every spot rolls afresh each time it fills: a fight never settles into the same few guns.
  const perSpot = a.pickups.map((_, i) => new Set(byRefill.map((r) => r[i])).size);
  check(`${id}: every weapon spot fills with something new, again and again`, a.pickups.every((p) => p.weapon === 'random') && !!a.pool?.length && perSpot.every((n) => n >= 10),
    `${Math.min(...perSpot)}+ different weapons per spot over 300 refills`);
  const counts = new Map<string, number>();
  for (const w of byRefill.flat()) counts.set(w, (counts.get(w) ?? 0) + 1);
  const top = Math.max(...counts.values()) / byRefill.flat().length;
  check(`${id}: ...and no one weapon crowds out the rest`, top < 0.12 && rolled.size >= 25, `${rolled.size} kinds, the commonest ${(top * 100).toFixed(0)}%`);
}

// ---------------------------------------------------------------- scaling
const def = BOSSES.foundry;
const fmv = def.moves as FoundryMoves;
check('one player fights the base boss', bossHp(def, 1) === def.hp);
check('more players: more hit points', bossHp(def, 2) > bossHp(def, 1) && bossHp(def, 6) > bossHp(def, 4), `1:${bossHp(def, 1)} 4:${bossHp(def, 4)} 6:${bossHp(def, 6)}`);
check('more players: it attacks faster', bossRate(1) === 1 && bossRate(6) > bossRate(3));

// ------------------------------------------------------------- a fight
const ARENA = BOSS_ARENAS.foundry;
/** A fight with `n` players standing still on the arena's spawns (the FOUNDRY's unless `kind`); the boss holds back unless `calm` is false. */
function fight(n = 1, calm = true, seed = 7, kind: BossId = 'foundry'): { sim: GameSim; team: Player[] } {
  const arena = BOSS_ARENAS[kind];
  const map = arena.build(seed);
  const sim = new GameSim(map, seed, RULES_BOSS);
  const team: Player[] = [];
  for (let i = 0; i < n; i++) team.push(sim.addPlayer(i + 1, `P${i + 1}`, 0xffffff, null, map.spawns[i], 0));
  sim.startBoss(kind, arena.boss.pos, arena.boss.yaw, n);
  if (calm) sim.boss!.cooldown = 1e9;
  return sim.players.length ? { sim, team } : { sim, team };
}
const aimAt = (p: Player, x: number, y: number, z: number): { yaw: number; pitch: number } => {
  const eyeY = p.pos.y + PLAYER.eyeHeight, dx = x - p.pos.x, dz = z - p.pos.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(y - eyeY, Math.hypot(dx, dz)) };
};
const cmd = (look: { yaw: number; pitch: number }, buttons = 0): InputCmd => ({ ...emptyCmd(), yaw: look.yaw, pitch: look.pitch, buttons });
/** Knock a player down directly (the downed tests also do it the real way). */
const knockDown = (sim: GameSim, p: Player) => (sim as unknown as { knockDown(v: Player, by: number): void }).knockDown(p, -1);
const evs = (sim: GameSim) => { const e = sim.events.slice(); sim.events.length = 0; return e; };

{
  const { sim } = fight(4);
  check('the boss is made as strong as the team that came', sim.boss!.maxHp === bossHp(def, 4));
  const parts = bossBoxes(sim.boss!);
  check('every part of its body there in stage 1 has a box', parts.length === def.parts.filter((q) => partShown(q, 0)).length);
  check('its head is a weak spot', (parts.find((p) => p.name === 'head')?.weak ?? 1) > 1);
}

// Every weapon hurts it. Ranged ones from the rail at its chest; melee ones and traps up
// close at a fist resting on the floor after a slam (the boss stands in the lava pit, so a
// trap thrown at its chest only falls into the lava: it is laid where the fists come down).
// These do no damage at all (they grab, catch, launch or swap) and are left out:
const HARMLESS: WeaponId[] = ['monologue', 'rearview', 'popper'];
const ALL = (Object.keys(WEAPONS) as WeaponId[]).filter((id) => WEAPONS[id].category !== 'vehicle' && !HARMLESS.includes(id));
const missed: string[] = [];
for (const id of ALL) {
  const w = WEAPONS[id];
  const { sim } = fight(1);
  const b = sim.boss!;
  b.yaw = 0; // facing -z: towards the shooter
  const p = sim.players[0];
  // Up close: melee, traps, and lobbed bombs that would only roll off its chest into the lava.
  const melee = w.kind === 'melee' || w.category === 'trap' || (!!w.projectile && !w.projectile.contact);
  const back = fmv.slam.reach + (w.kind === 'melee' ? 2 : 4); // (a trap is laid a step ahead: they bite their owner too)
  // Melee: beside its right fist (at x +3.7, reach in front of it). Ranged: at the rail, its chest ahead.
  p.pos = melee ? v3(3.7, 0.02, -back) : v3(0, 0.02, -9);
  p.weapons = [{ type: id, ammo: w.ammo }, null];
  p.active = 0;
  p.infiniteAmmo = true;
  const start = b.hp;
  for (let t = 0; t < 600 && b.hp === start; t++) {
    if (melee) { b.attack = 'recover'; b.attackT = 0.5; }
    const fist = bossBoxes(b).find((q) => q.name === 'fistR')!;
    const look = melee ? aimAt(p, (fist.min.x + fist.max.x) / 2, (fist.min.y + fist.max.y) / 2, (fist.min.z + fist.max.z) / 2) : aimAt(p, b.pos.x, b.pos.y + 5, b.pos.z);
    // Hold the trigger, let go now and then (charged and thrown weapons go off on release).
    sim.setInput(p.id, { ...cmd(look, t % 90 < 70 ? BTN.FIRE : 0), loud: 1 }); // (loud: the HECKLER is shouted into a microphone)
    p.pos.x = melee ? 3.7 : 0; p.pos.z = melee ? -back : -9; // (recoil and pushes do not walk it away)
    sim.step();
  }
  if (b.hp === start) missed.push(id);
}
check('every weapon can hurt the boss', missed.length === 0, missed.length ? `no damage: ${missed.join(', ')}` : `${ALL.length} weapons`);

{
  // Weak spots: the same shot does more to its head than to its legs.
  const shot = (y: number): number => {
    const { sim } = fight(1);
    const b = sim.boss!, p = sim.players[0];
    b.yaw = 0;
    p.pos = v3(0, 0.02, -9);
    p.weapons = [{ type: 'magnate', ammo: 6 }, null];
    for (let t = 0; t < 40; t++) { sim.setInput(p.id, cmd(aimAt(p, 0, y, 0), t >= 36 ? BTN.FIRE : 0)); sim.step(); } // (once it is drawn: one shot)
    return b.maxHp - b.hp;
  };
  const head = shot(ARENA.boss.pos.y + def.parts.find((q) => q.name === 'head')!.at[1]);
  const legs = shot(ARENA.boss.pos.y + 2.2);
  check('a shot to the head does more than one to the legs', head > legs && legs > 0, `head ${head}, legs ${legs}`);
}

{
  // Stages and the end.
  const { sim } = fight(1);
  const b = sim.boss!;
  check('it starts in stage 1', b.stage === 0 && bossStage(b) === 0);
  const p = sim.players[0];
  p.pos = v3(0, 0.02, -9);
  p.weapons = [{ type: 'needle', ammo: 99 }, null];
  p.infiniteAmmo = true;
  const stages: number[] = [];
  let downed = false;
  for (let t = 0; t < 60 * 60 && !downed; t++) {
    sim.setInput(p.id, cmd(aimAt(p, 0, ARENA.boss.pos.y + 7.9, 0), t % 2 ? 0 : BTN.FIRE));
    sim.step();
    for (const e of sim.events) {
      if (e.t === 'boss' && e.kind === 'stage') stages.push(e.stage!);
      if (e.t === 'boss' && e.kind === 'down') downed = true;
    }
    sim.events.length = 0;
  }
  check('it goes through its stages in order as it is hurt', stages.join() === '1,2', `stages ${stages.join()}`);
  check('at zero it is beaten', downed && b.hp === 0 && b.attack === 'down');
}

{
  // A new stage: it changes form, and nothing hurts it until it is done.
  type Hurt = { hurtBoss(dmg: number, attacker: number, at: Vec3): void };
  for (const kind of BOSS_IDS) {
    const { sim, team: [p] } = fight(1, false, 5, kind);
    const b = sim.boss!, hurt = (dmg: number) => (sim as unknown as Hurt).hurtBoss(dmg, p.id, bossCentre(b));
    p.pos = v3(0, 30, 0); p.vel = v3(); // (out of its way)
    force(sim, Object.keys(BOSSES[kind].stageMoves[0])[0] as BossMove);
    hurt(Math.ceil(b.maxHp * (1 - BOSSES[kind].stages[0])) + 1);
    check(`${kind}: crossing a stage's line starts it changing form`, b.stage === 1 && b.morphDue === true);
    const hp = b.hp;
    hurt(b.maxHp);
    check(`${kind}: nothing hurts it while it is about to change`, b.hp === hp);
    sim.step();
    check(`${kind}: it drops its move and changes form`, b.attack === 'morph' && b.hazards.every((h) => h.kind === 'tornado'), b.attack);
    const ticks = Math.round(BOSSES[kind].morph / DT) - 2;
    for (let t = 0; t < ticks; t++) { sim.step(); hurt(500); }
    check(`${kind}: nothing hurts it while it changes form`, b.hp === hp && b.attack === 'morph', `hp ${b.hp} of ${hp}, ${b.attack}`);
    for (let t = 0; t < 4; t++) sim.step();
    hurt(10);
    check(`${kind}: once changed, it fights on and can be hurt`, b.attack !== 'morph' && !b.morphDue && b.hp === hp - 10, `${b.attack}, hp ${b.hp}`);
  }
  // Each changes its own way: its own time, and (all but THE CARILLON, which turns on its plinth) its own
  // pose, drawn in on itself first and bursting out after: the FOUNDRY kneels, the STORMWING wraps its
  // wings round itself, the TIDECALLER coils down low.
  for (const kind of BOSS_IDS) {
    const bd = BOSSES[kind], b = { kind, attack: 'morph' as const, attackT: 0, pos: v3(0, 0, 0) };
    const mover = bd.parts.find((q) => q.name === ({ foundry: 'fistR', stormwing: 'wingR', tidecaller: 'head' } as Record<string, string>)[kind]) ?? bd.parts[0];
    const at = (k: number) => { b.attackT = k * bd.morph; return partAt(b, mover)[1]; };
    check(`${kind}: it takes its own time to change form`, bd.morph >= 2 && bd.morph <= 4, `${bd.morph} s`);
    if (kind !== 'carillon') check(`${kind}: it draws in on itself, then bursts out in its new form`, at(0.3) < mover.at[1] - 0.3 && at(0.7) > mover.at[1] + 0.3 && Math.abs(at(1) - mover.at[1]) < 0.05,
      `${mover.name} at ${at(0.3).toFixed(2)} then ${at(0.7).toFixed(2)}, at rest ${mover.at[1]}`);
  }
  // A flyer mid-dive finishes the dive first.
  const { sim, team } = fight(1, false, 5, 'stormwing');
  const b = sim.boss!;
  for (let t = 0; t < 120 * 60 && b.attack !== 'swoop'; t++) { for (const p of team) { p.health = PLAYER.maxHealth; p.downT = 0; p.alive = true; } sim.step(); } // (it dives when it chooses to)
  (sim as unknown as Hurt).hurtBoss(Math.ceil(b.maxHp * (1 - BOSSES.stormwing.stages[0])) + 1, -1, bossCentre(b));
  sim.step();
  check('a flyer hit into a new stage mid-dive finishes the dive before it changes', b.attack === 'swoop' && b.morphDue === true, b.attack);
  for (let t = 0; t < 600 && b.attack !== 'morph'; t++) sim.step();
  check('...and then changes form', b.attack === 'morph');
  // A swimmer on its way through the flood gets to its pool first: changing form half way, it would be left stranded between pools.
  {
    const sw = BOSSES.tidecaller.swim!;
    const { sim, team } = fight(1, false, 5, 'tidecaller');
    const b = sim.boss!, whole = () => { for (const p of team) { p.health = PLAYER.maxHealth; p.downT = 0; p.alive = true; } };
    b.stage = 1; b.hp = Math.ceil(b.maxHp * BOSSES.tidecaller.stages[0]) - 1;
    b.pool = 1; b.pos.x = sw.pools[1].x; b.pos.z = sw.pools[1].z; b.poolT = sw.stay;
    for (let t = 0; t < 20; t++) { whole(); sim.step(); }
    const gliding = b.attack === 'glide', to = b.glide?.to ?? -1;
    (sim as unknown as Hurt).hurtBoss(b.hp - Math.floor(b.maxHp * BOSSES.tidecaller.stages[1]) + 1, -1, bossCentre(b));
    sim.step();
    check('a swimmer hit into a new stage mid-swim swims on before it changes', gliding && b.stage === 2 && b.attack === 'glide' && b.morphDue === true, b.attack);
    for (let t = 0; t < 600 && (b.attack as string) !== 'morph'; t++) { whole(); sim.step(); }
    const q = sw.pools[to];
    check('...and then changes form, up in its pool', (b.attack as string) === 'morph' && !!q && b.pool === to && Math.hypot(b.pos.x - q.x, b.pos.z - q.z) < 0.1);
  }
}

{
  // The slam: the warning, then everyone on the ground near it is hurt; anyone in the air is spared.
  const { sim, team } = fight(2, false);
  const b = sim.boss!;
  b.attack = 'slam'; b.attackT = 0; b.yaw = 0; // (facing the one on the ground)
  const [ground, air] = team;
  ground.pos = v3(0, 0.02, -9);
  air.pos = v3(0, 6, 9);
  let slammed = false, ticks = 0;
  for (let t = 0; t < 4 * 60 && !slammed; t++, ticks++) {
    air.pos.y = 6; air.vel = v3(); // held up in the air
    ground.pos.x = 0; ground.pos.z = -9;
    sim.step();
    for (const e of evs(sim)) if (e.t === 'boss' && e.kind === 'slam') slammed = true;
  }
  check('it warns before it slams', slammed && ticks >= fmv.slam.windup * 60 * 0.6, `${(ticks / 60).toFixed(2)} s of warning`);
  check('the slam hurts those on the ground', ground.health < PLAYER.maxHealth, `hp ${ground.health}`);
  check('jumping over it spares you', air.health === PLAYER.maxHealth);
  check('after a slam its fists rest on the floor outside the pit', (b.attack as string) === 'recover'
    && bossBoxes(b).filter((q) => q.name.startsWith('fist')).every((q) => q.min.y >= -0.1 && Math.hypot((q.min.x + q.max.x) / 2, (q.min.z + q.max.z) / 2) > 7));
  check('the drawing and the hit boxes agree on where a fist is', partAt(b, def.parts.find((q) => q.name === 'fistR')!)[2] === fmv.slam.reach);
}

{
  // Facing a corner of its square pit, it squares up before a slam: the fists still land on the floor.
  const { sim, team: [p] } = fight(1);
  const b = sim.boss!;
  b.yaw = Math.PI / 4 + 0.05; // (towards a corner)
  p.pos = v3(-12, 0.02, -12);
  b.attack = 'slam'; b.attackT = 0;
  for (let t = 0; t < fmv.slam.windup * 60 + 1 && b.attack === 'slam'; t++) sim.step();
  const fists = bossBoxes(b).filter((q) => q.name.startsWith('fist'));
  const pit = def.arena.pit! + 0.4; // (the rail)
  check('a slam aimed at a corner still lands its fists on the floor', (b.attack as string) === 'recover'
    && fists.every((q) => Math.max(Math.abs((q.min.x + q.max.x) / 2), Math.abs((q.min.z + q.max.z) / 2)) > pit + 0.5), `yaw ${b.yaw.toFixed(2)}`);
}
{
  // The same seed, the same fight: the boss decides only with the sim's seeded randomness.
  const run = (): string => {
    const { sim, team } = fight(3, false, 99);
    for (let t = 0; t < 30 * 60; t++) {
      team.forEach((p, i) => sim.setInput(p.id, cmd({ yaw: t * 0.01 * (i + 1), pitch: 0 }, 0)));
      sim.step();
    }
    const b = sim.boss!;
    return [b.yaw.toFixed(6), b.cooldown.toFixed(6), b.attack, b.attackT.toFixed(6), team.map((p) => p.health).join()].join('|');
  };
  check('the same seed plays the same fight', run() === run());
}

// -------------------------------------------------- stages and moves
const mv = fmv;
/** Make the boss let go of a move now (its warning over). */
function force(sim: GameSim, move: BossMove): void {
  const b = sim.boss!;
  b.attack = move;
  b.attackT = windupOf(b.kind, move);
  b.cooldown = 1e9;
}
/** Put the boss in a stage (by its hit points, as a fight would). */
function toStage(sim: GameSim, stage: number): void {
  const b = sim.boss!;
  b.hp = Math.floor(b.maxHp * (stage === 0 ? 1 : BOSSES[b.kind].stages[stage - 1]) - 1);
  b.stage = stage;
}
const heal = (team: Player[]) => { for (const p of team) { p.health = PLAYER.maxHealth; p.downT = 0; p.alive = true; } };
/** Run with everyone kept on their feet; returns the events. Unless `free`, the boss starts nothing new (only what was forced plays out). */
function run(sim: GameSim, team: Player[], secs: number, each?: () => void, free = false): ReturnType<typeof evs> {
  const all: ReturnType<typeof evs> = [];
  for (let t = 0; t < secs * 60; t++) {
    heal(team);
    if (!free && sim.boss!.attack === 'idle') sim.boss!.cooldown = 1e9;
    each?.();
    sim.step();
    all.push(...evs(sim));
  }
  return all;
}

for (const kind of BOSS_IDS) {
  const bd = BOSSES[kind];
  for (let stage = 0; stage < 3; stage++) {
    const { sim, team } = fight(3, false, 11 + stage, kind);
    toStage(sim, stage);
    const moves = run(sim, team, 150, undefined, true).filter((e) => e.t === 'boss' && e.kind === 'windup').map((e) => (e as { move: string }).move);
    const want = Object.keys(bd.stageMoves[stage]).sort().join();
    const used = [...new Set(moves)].sort().join();
    check(`${kind} stage ${stage + 1} (${bd.stageNames[stage]}): it uses all of its moves and only those`, used === want, `used ${used}`);
    check(`${kind} stage ${stage + 1}: never the same move three times running`, moves.every((m, i) => i < 2 || !(m === moves[i - 1] && m === moves[i - 2])));
    if (kind === 'foundry') {
      const spots = sim.boss!.hazards; // (whatever is about at the end)
      check(`stage ${stage + 1}: nothing lands in the pit`, spots.filter((h) => h.kind === 'tile' || h.kind === 'drop' || h.kind === 'slab')
        .every((h) => Math.max(Math.abs(h.x), Math.abs(h.z)) > def.arena.pit!));
    }
  }
}

{
  // Its body changes with its stages: the plate guards the core until CORE; the vents open in MELTDOWN.
  const { sim } = fight(1);
  const b = sim.boss!;
  const has = (name: string) => bossParts(b).some((q) => q.name === name);
  check('HAMMERHAND: a plate guards its core, no vents', has('plate') && !has('ventL'));
  toStage(sim, 1);
  check('MELTDOWN: vents open on its shoulders', has('plate') && has('ventL') && has('ventR'));
  toStage(sim, 2);
  check('CORE: the plate is gone', !has('plate') && has('core'));
  const shot = (stage: number): number => {
    const { sim: s2 } = fight(1);
    toStage(s2, stage);
    const b2 = s2.boss!, p = s2.players[0];
    b2.yaw = 0;
    p.pos = v3(0, 0.02, -9);
    p.weapons = [{ type: 'magnate', ammo: 6 }, null];
    const hp0 = b2.hp;
    for (let t = 0; t < 40; t++) { s2.setInput(p.id, cmd(aimAt(p, 0, ARENA.boss.pos.y + 5.2, -1.7), t >= 36 ? BTN.FIRE : 0)); s2.step(); }
    return hp0 - b2.hp;
  };
  const plate = shot(0), core = shot(2);
  check('the same shot at its chest: plate in HAMMERHAND, the bare core (a weak spot) in CORE', core >= plate * 1.9 && plate > 0, `plate ${plate}, core ${core}`);
}

{
  // The shockwave: rolls out over the floor; whoever is on the floor is hit once, whoever is in the air is not.
  const { sim, team } = fight(2, false);
  const [floor, air] = team;
  floor.pos = v3(-14, 0.02, 0); air.pos = v3(14, 0.02, 0);
  force(sim, 'slam');
  let hitsFloor = 0, hitsAir = 0;
  for (let t = 0; t < 3 * 60; t++) {
    air.pos.y = 1; air.vel = v3(); // mid-jump as it passes
    floor.pos.x = -14; floor.pos.z = 0;
    sim.step();
    for (const e of evs(sim)) if (e.t === 'hit') { if (e.victim === floor.id) hitsFloor++; if (e.victim === air.id) hitsAir++; }
  }
  check('the shockwave hits whoever is on the floor, once', hitsFloor === 1, `${hitsFloor} hits`);
  check('jump the shockwave and it passes under you', hitsAir === 0);
}
{
  // The lava wave: the same, and up on a deck you are safe.
  const { sim, team } = fight(3, false);
  const [floor, air, deck] = team;
  floor.pos = v3(-12, 0.02, 12); air.pos = v3(12, 0.02, 12); deck.pos = v3(-21, 2.52, -21);
  force(sim, 'wave');
  const evs1 = run(sim, team, 10, () => { air.pos.y = mv.wave.height + 0.15; air.vel = v3(); floor.pos.x = -12; floor.pos.z = 12; });
  const hits = (p: Player) => evs1.filter((e) => e.t === 'hit' && e.victim === p.id).length;
  check('the lava wave sweeps the floor: hit once', hits(floor) === 1, `${hits(floor)} hits`);
  check('jump the lava wave and you clear it', hits(air) === 0);
  check('up on a deck the lava wave cannot reach you', hits(deck) === 0);
  check('the wave is gone once it has crossed the floor', sim.boss!.hazards.length === 0);
}
{
  // Thrown slabs land on their marks.
  const { sim, team } = fight(5, false);
  team.forEach((p, i) => { p.pos = v3(-15 + i * 6, 0.02, 15); });
  force(sim, 'throw');
  sim.step();
  const slabs = sim.boss!.hazards.filter((h) => h.kind === 'slab').map((h) => ({ x: h.x, z: h.z, at: slabAt({ ...h, t: h.warn }) }));
  check('more players, more slabs', slabs.length === mv.throw.count + mv.throw.more * 2, `${slabs.length} slabs for 5`);
  const landed = run(sim, team, mv.throw.flight + 0.2).filter((e): e is Extract<typeof e, { t: 'boss' }> => e.t === 'boss' && e.kind === 'impact');
  check('every slab lands on its mark', landed.length === slabs.length
    && slabs.every((s) => landed.some((e) => Math.hypot(e.pos.x - s.x, e.pos.z - s.z) < 1e-6) && Math.abs(s.at.y) < 1e-6 && Math.hypot(s.at.x - s.x, s.at.z - s.z) < 1e-6));
}
{
  // Burning floor: harmless while it glows, then it burns whoever stands on it.
  const { sim, team } = fight(1, false);
  const p = team[0];
  p.pos = v3(15, 0.02, 3);
  force(sim, 'tiles');
  sim.step();
  const tile = sim.boss!.hazards.find((h) => h.kind === 'tile' && Math.abs(h.x - p.pos.x) < 1 && Math.abs(h.z - p.pos.z) < 1);
  check('burning floor is marked under a player', !!tile);
  let early = 0, late = 0;
  for (let t = 0; t < (mv.tiles.warn + mv.tiles.burn) * 60; t++) {
    p.health = PLAYER.maxHealth; p.pos.x = 15; p.pos.z = 3;
    sim.step();
    for (const e of evs(sim)) if (e.t === 'hit' && e.victim === p.id) { if (t < mv.tiles.warn * 60 - 1) early++; else late++; }
  }
  check('burning floor: a warning first, then it burns', early === 0 && late >= Math.floor(mv.tiles.burn / mv.tiles.tick) - 1, `${late} burns`);
}
{
  // The ring of fire: outside it burns (up on the decks too); inside, by the pit, you are safe.
  const { sim, team } = fight(2, false);
  const [out, inn] = team;
  out.pos = v3(-21, 2.52, -21); inn.pos = v3(9, 0.02, 0);
  force(sim, 'squeeze');
  const e2 = run(sim, team, mv.squeeze.warn + mv.squeeze.close + mv.squeeze.hold + 0.5, () => { out.pos.x = out.pos.z = -21; inn.pos.x = 9; inn.pos.z = 0; });
  check('the ring of fire burns whoever stays outside it', e2.some((e) => e.t === 'hit' && e.victim === out.id));
  check('inside the ring of fire you are safe', !e2.some((e) => e.t === 'hit' && e.victim === inn.id));
  check('the ring of fire closes in no tighter than it should', squeezeRadius('foundry', { t: mv.squeeze.warn + mv.squeeze.close + 0.1, warn: mv.squeeze.warn }) === mv.squeeze.inner);
}
{
  // Slag chases a player, slower than they run: standing still it catches you; it bursts on touch.
  const { sim, team } = fight(1, false);
  const p = team[0];
  p.pos = v3(16, 0.02, 0);
  force(sim, 'slag');
  const e3 = run(sim, team, mv.slag.life, () => { p.pos.x = 16; p.pos.z = 0; });
  check('slag catches a player who stands still, and bursts', e3.some((e) => e.t === 'hit' && e.victim === p.id) && e3.some((e) => e.t === 'boss' && e.kind === 'impact'));
  check('slag is slower than a run', mv.slag.speed < 8);
}
{
  // Molten rain: more drops with more players, each marked before it falls, not all at once.
  const count = (n: number) => { const { sim } = fight(n, false); force(sim, 'rain'); sim.step(); return sim.boss!.hazards.filter((h) => h.kind === 'drop'); };
  const one = count(1), five = count(5);
  check('molten rain: more drops for more players', one.length === mv.rain.count && five.length === mv.rain.count + mv.rain.more * 2, `${one.length} / ${five.length}`);
  check('molten rain: every drop is marked first, one after another', one.every((h) => h.warn >= mv.rain.warn) && new Set(one.map((h) => h.warn)).size === one.length);
}
{
  // Beaten: everything it set loose goes with it.
  const { sim, team } = fight(2, false);
  force(sim, 'tiles');
  run(sim, team, 0.2);
  const b = sim.boss!;
  const had = b.hazards.length;
  b.hp = 0; b.attack = 'down'; b.attackT = 0;
  run(sim, team, 0.1);
  check('when it falls, its hazards go too', had > 0 && b.hazards.length === 0);
}

{
  // No hiding on the corner decks: burning floor, slabs and molten rain land up there too, and hurt.
  const deckY = def.arena.deckHeight!;
  for (const move of ['tiles', 'throw', 'rain'] as BossMove[]) {
    const { sim, team: [p] } = fight(1, false, 3);
    p.pos = v3(-20.5, deckY + 0.02, -20.5);
    force(sim, move);
    sim.step();
    const up = sim.boss!.hazards.filter((h) => (h.ground ?? 0) === deckY);
    const hurt = run(sim, [p], 6, () => { p.pos.x = -20.5; p.pos.z = -20.5; }).some((e) => e.t === 'hit' && e.victim === p.id);
    check(`the corner decks are not safe: ${move} lands up there and hurts`, up.length > 0 && hurt, `${up.length} on the deck`);
  }
}
{
  // Its slams: one shockwave in the first stage, then a train of them (one jump does not clear them all).
  const count = (stage: number) => { const { sim } = fight(1); toStage(sim, stage); force(sim, 'slam'); sim.step(); return sim.boss!.hazards.filter((h) => h.kind === 'ring').length; };
  check('a slam sends out more shockwaves in later stages', count(0) === fmv.slam.rings[0] && count(1) === fmv.slam.rings[1] && count(2) === fmv.slam.rings[2] && count(2) > 1,
    `${count(0)}, ${count(1)}, ${count(2)}`);
  // ...and in its last stage two lava waves cross the floor at right angles.
  const waves = (stage: number) => { const { sim } = fight(1); toStage(sim, stage); force(sim, 'wave'); sim.step(); return sim.boss!.hazards.filter((h) => h.kind === 'wave'); };
  const late = waves(2);
  check('in CORE two lava waves cross at right angles', waves(1).length === 1 && late.length === 2 && (late[0].axis! < 2) !== (late[1].axis! < 2));
}
{
  // Combos: in its later stages it often goes straight on into another move.
  // (counted as moves starting within the combo gap of the last one ending)
  const quick = (stage: number) => {
    const { sim, team } = fight(3, false, 21);
    toStage(sim, stage);
    let n = 0, idle = 0;
    for (let i = 0; i < 90 * 60; i++) {
      heal(team);
      const was = sim.boss!.attack;
      sim.step();
      evs(sim);
      if (sim.boss!.attack === 'idle') idle++;
      else if (was === 'idle' && idle <= (def.comboGap! + 0.05) * 60) n++;
      if (sim.boss!.attack !== 'idle') idle = 0;
    }
    return n;
  };
  const early = quick(0), late = quick(2);
  check('in its later stages it chains moves into combos', late > early && late >= 5, `combos: HAMMERHAND ${early}, CORE ${late}`);
}

// ---------------------------------------------------------- STORMWING
const SKY = BOSS_ARENAS.stormwing, sw = BOSSES.stormwing, smv = sw.moves as StormMoves;
const PLAT = sw.arena.platforms!;
const onPlat = (p: Player, i: number) => Math.abs(p.pos.x - PLAT[i].x) <= PLAT[i].half && Math.abs(p.pos.z - PLAT[i].z) <= PLAT[i].half && Math.abs(p.pos.y) < 0.1;
{
  // Getting about SKYREACH: bridges everywhere (to the middle, and round the outer ring). Run for `run` seconds, then let go.
  const ride = (from: Vec3, yaw: number, run: number, secs = 2.5): Player => {
    const { sim, team: [p] } = fight(1, true, 3, 'stormwing');
    p.pos = vcopy(from);
    for (let t = 0; t < secs * 60; t++) { sim.setInput(p.id, { ...cmd({ yaw, pitch: 0 }), moveF: t < run * 60 ? 1 : 0 }); sim.step(); }
    return p;
  };
  const inward = ride(v3(15, 0.02, 0.4), Math.PI / 2, 1.3, 1.5); // west along the bridge
  check('a bridge leads from a side platform to the middle one', onPlat(inward, 0), `ended at ${inward.pos.x.toFixed(1)}, ${inward.pos.y.toFixed(1)}`);
  const outward = ride(v3(0.4, 0.02, 2.5), Math.PI, 1.6, 1.6); // north along the bridge
  check('and from the middle back out', onPlat(outward, 3) || (outward.pos.z > 10 && Math.abs(outward.pos.y) < 0.1), `ended at ${outward.pos.z.toFixed(1)}, ${outward.pos.y.toFixed(1)}`);
  check('SKYREACH has no jump pads to misjudge', SKY.build(1).triggers.every((t) => t.type !== 'jumppad'));
  const walked = ride(v3(15, 0.02, 0), Math.PI, 1.5, 1.5); // facing +z, running along the bridge
  check('a bridge joins a side platform to its corner', walked.pos.z > 8 && Math.abs(walked.pos.y) < 0.1, `ended at z ${walked.pos.z.toFixed(1)}, y ${walked.pos.y.toFixed(1)}`);
}
{
  // It flies: circling high in SQUALL, settled on its perch after that.
  const { sim, team } = fight(2, true, 5, 'stormwing');
  run(sim, team, 4);
  const b = sim.boss!;
  check('SQUALL: it circles high over the arena', Math.abs(b.pos.y - sw.flight!.height) < 0.5 && Math.abs(Math.hypot(b.pos.x, b.pos.z) - sw.flight!.radius) < 1);
  toStage(sim, 1);
  run(sim, team, 4);
  const [px, py, pz] = sw.flight!.perch;
  check('THUNDERHEAD: it settles on the spire', Math.hypot(b.pos.x - px, b.pos.y - py, b.pos.z - pz) < 0.1);
  check('perched, its feet are on the spire, not in it', bossBoxes(b).find((q) => q.name === 'talons')!.min.y >= 5.3);
}
{
  // The dive: a lane marked first, through a player; it swoops down it, hits them, and lands, low enough to hit up close.
  const { sim, team } = fight(1, false, 21, 'stormwing');
  const p = team[0];
  const b = sim.boss!;
  let lane = false, hit = false, landed = false;
  for (let t = 0; t < 40 * 60 && !landed; t++) {
    heal(team);
    p.pos.x = 0; p.pos.z = 15; p.vel = v3();
    if (b.attack === 'idle' && b.last.at(-1) !== 'dive') b.cooldown = Math.min(b.cooldown, 0.1);
    sim.step();
    for (const e of evs(sim)) if (e.t === 'hit' && e.victim === p.id && b.attack === 'swoop') hit = true;
    if (b.attack === 'dive' && b.hazards.some((h) => h.kind === 'lane')) lane = true;
    if (lane && (b.attack as string) === 'recover') landed = true;
  }
  check('a dive marks its lane before it comes', lane);
  check('the dive hits whoever stands in its lane', hit);
  check('after a dive it lands on a platform, low enough to hit up close', landed && bossBoxes(b).some((q) => q.min.y < 1.5));
}
{
  // Feathers fly straight at you; lightning follows you, then locks: move and it misses.
  const { sim, team } = fight(1, false, 4, 'stormwing');
  const p = team[0];
  toStage(sim, 1);
  run(sim, team, 4); // (settle on the perch)
  p.pos = v3(15, 0.02, 0);
  force(sim, 'feathers');
  const fe = run(sim, team, 2, () => { p.pos.x = 15; p.pos.z = 0; });
  check('feathers hit a player who stands still', fe.some((e) => e.t === 'hit' && e.victim === p.id));
  force(sim, 'lightning');
  sim.step();
  sim.boss!.hazards = sim.boss!.hazards.filter((h, i, all) => h.kind !== 'bolt' || h === all.find((q) => q.kind === 'bolt')); // (one bolt for this one)
  let struck = false;
  const lt = run(sim, team, smv.lightning.track + smv.lightning.lock + 0.5, () => {
    const bolt = sim.boss!.hazards.find((h) => h.kind === 'bolt');
    // Stay put while it follows, then step away once it has locked.
    if (bolt && bolt.t > smv.lightning.track + 0.05) { p.pos.x = 15 + smv.lightning.radius + 1.5; p.pos.z = 0; } else { p.pos.x = 15; p.pos.z = 0; }
  });
  struck = lt.some((e) => e.t === 'boss' && e.kind === 'strike' && Math.hypot(e.pos.x - 15, e.pos.z) < 0.01);
  check('lightning strikes where it locked on', struck);
  check('step away once it has locked and it misses', !lt.some((e) => e.t === 'hit' && e.victim === p.id));
}
{
  // Charged platforms: the one you stand on crackles, then burns; the middle one never does.
  const { sim, team } = fight(2, false, 6, 'stormwing');
  const [on, mid] = team;
  on.pos = v3(-15, 0.02, 0); mid.pos = v3(2.5, 0.02, 2.5);
  force(sim, 'charge');
  const ch = run(sim, team, smv.charge.warn + smv.charge.live, () => { on.pos.x = -15; on.pos.z = 0; mid.pos.x = 2.5; mid.pos.z = 2.5; });
  check('a charged platform burns whoever stands on it', ch.some((e) => e.t === 'hit' && e.victim === on.id));
  check('the middle platform is never charged', !ch.some((e) => e.t === 'hit' && e.victim === mid.id));
}
{
  // Wind: a gust shoves everyone; the tornado pulls them in. Both through Player.wind, so pmove (and a client) moves them.
  const drift = (gust: boolean): number => {
    const { sim, team: [p] } = fight(1, true, 8, 'stormwing');
    p.pos = v3(-15, 0.02, -15);
    if (gust) { force(sim, 'gust'); sim.step(); sim.boss!.hazards.find((h) => h.kind === 'gust')!.axis = 0; } // blowing towards -z
    for (let t = 0; t < (smv.gust.warn + 1.5) * 60; t++) { sim.setInput(p.id, { ...cmd({ yaw: 0, pitch: 0 }, BTN.JUMP) }); sim.step(); if (p.pos.y < -5) break; }
    return p.pos.z - -15;
  };
  const calm = drift(false), blown = drift(true);
  check('a gust shoves you the way it blows', blown < calm - 1, `moved ${blown.toFixed(2)} m with it, ${calm.toFixed(2)} m without`);
  const { sim, team: [p] } = fight(1, true, 9, 'stormwing');
  toStage(sim, 2);
  run(sim, [p], 3);
  p.pos = v3(15, 0.02, 0);
  sim.step();
  check('EYE OF THE STORM: a tornado pulls you in', sim.boss!.hazards.some((h) => h.kind === 'tornado') && p.wind.x < 0 && Math.abs(p.wind.z) < 1e-9);
}
{
  // Arms of lightning: whoever is on the floor as one passes is hit; jump it and it passes under you.
  const { sim, team } = fight(2, false, 10, 'stormwing');
  const [floor, air] = team;
  toStage(sim, 2);
  force(sim, 'spin');
  const sp = run(sim, team, smv.spin.warn + smv.spin.live, () => {
    floor.pos.x = 15; floor.pos.z = 0; floor.vel = v3();
    air.pos.x = -15; air.pos.z = 0; air.pos.y = smv.spin.height + 0.2; air.vel = v3();
    for (const h of sim.boss!.hazards) if (h.kind === 'tornado') h.t = 0; // (no wind for this one)
  });
  const hits = (p: Player) => sp.filter((e) => e.t === 'hit' && e.victim === p.id).length;
  check('arms of lightning hit whoever is on the floor, once a pass', hits(floor) >= 1 && hits(floor) <= Math.ceil(smv.spin.live * smv.spin.speed / (Math.PI * 2) * smv.spin.arms) + 1, `${hits(floor)} hits`);
  check('jump the arms of lightning and they pass under you', hits(air) === 0);
}
{
  // Fall off: back on a platform, hurt, still in the fight.
  const { sim, team: [p] } = fight(1, true, 2, 'stormwing');
  p.pos = v3(7.5, -30, 7.5);
  sim.step();
  check('falling off puts you back on a platform, the worse for it', p.alive && p.downT === 0 && p.health === PLAYER.maxHealth - BOSS.fallDamage
    && PLAT.some((_, i) => onPlat(p, i) || Math.abs(p.pos.y - 0.02) < 0.05));
}
{
  // It can be hurt: shot perched, and up close when it lands after a dive.
  const { sim, team: [p] } = fight(1, true, 12, 'stormwing');
  toStage(sim, 1);
  run(sim, [p], 4);
  const b = sim.boss!, hp0 = b.hp;
  p.pos = v3(3.5, 0.02, 0);
  p.weapons = [{ type: 'magnate', ammo: 6 }, null];
  for (let t = 0; t < 40; t++) { sim.setInput(p.id, cmd(aimAt(p, b.pos.x, b.pos.y, b.pos.z), t >= 36 ? BTN.FIRE : 0)); sim.step(); }
  check('shot on its perch, it is hurt', b.hp < hp0);
  b.attack = 'recover'; b.attackT = 0; b.pos = v3(15, 1.9, 0); b.yaw = -Math.PI / 2; // (landed on the east platform, facing west)
  p.pos = v3(12.2, 0.02, 2); // (beside it, off the jump pad)
  p.weapons = [{ type: 'shiv', ammo: 20 }, null];
  const hp1 = b.hp;
  for (let t = 0; t < 60 && b.hp === hp1; t++) { b.attack = 'recover'; b.attackT = 0.2; sim.setInput(p.id, cmd(aimAt(p, 13.5, 1.9, 0.6), t % 20 < 10 ? BTN.FIRE : 0)); sim.step(); }
  check('landed after a dive, it can be hit up close', b.hp < hp1);
}

// -------------------------------------------------------- THE CARILLON
const cmv = BOSSES.carillon.moves as CarillonMoves;
/** Hold a player still at (x, z), standing, crouched or in the air at `y`. */
const hold = (p: Player, x: number, z: number, y = 0.02, crouch = false) => { p.pos.x = x; p.pos.z = z; p.pos.y = y; p.vel = v3(); p.crouched = crouch; };
const hitsOn = (events: ReturnType<typeof evs>, p: Player) => events.filter((e) => e.t === 'hit' && e.victim === p.id).length;
{
  // Its clock hands: the low (minute) one hits whoever stands on the floor, not whoever is in the air;
  // the high (hour) one hits whoever stands, not whoever crouches; past the hour hand's end, only the minute hand reaches.
  const { sim, team } = fight(4, false, 2, 'carillon');
  const [stand, air, crouch, far] = team;
  force(sim, 'hands');
  const e = run(sim, team, cmv.hands.warn + cmv.hands.live, () => {
    hold(stand, 9, 0); hold(air, -9, 0, cmv.hands.low.y1 + 0.1); hold(crouch, 0, 9, 0.02, true); hold(far, 0, -17);
    sim.setInput(crouch.id, { ...emptyCmd(), buttons: BTN.DUCK }); // (held down, as a person would)
  });
  check('CARILLON: the clock hands hit whoever just stands there', hitsOn(e, stand) >= 2, `${hitsOn(e, stand)} hits`);
  const lowOnly = (p: Player) => e.filter((x) => x.t === 'hit' && x.victim === p.id && x.pos.y - p.pos.y < 1).length;
  check('CARILLON: in the air over the minute hand, only the hour hand can reach you', lowOnly(air) === 0);
  check('CARILLON: crouched under the hour hand, only the minute hand can reach you',
    e.filter((x) => x.t === 'hit' && x.victim === crouch.id && x.pos.y > 1).length === 0 && hitsOn(e, crouch) >= 1);
  check('CARILLON: past the end of the hour hand, only the minute hand sweeps', e.filter((x) => x.t === 'hit' && x.victim === far.id && x.pos.y > 1).length === 0 && hitsOn(e, far) >= 1);
}
{
  // The bell strikes the hour: a ring of sound rolls out for each stroke, with a gap at its hour.
  // On the floor it hits you; jump it, or stand in its gap, and it passes you by.
  const { sim, team } = fight(3, false, 4, 'carillon');
  const [still, air, gap] = team;
  force(sim, 'toll');
  sim.step();
  const rings = sim.boss!.hazards.filter((h) => h.kind === 'ring');
  check('CARILLON: the bell strikes the hour, a ring of sound for each stroke', rings.length === cmv.toll.strikes[0], `${rings.length} rings`);
  check('CARILLON: each ring leaves a gap at a different hour from the last',
    rings.every((h, i) => h.axis !== undefined && (i === 0 || Math.abs(Math.sin((h.axis - rings[i - 1].axis!) / 2)) > 0.2)));
  const R = 12, rg = ringOf('carillon');
  const at = (a: number) => [R * Math.sin(a), R * Math.cos(a)] as const;
  let away = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.05) {
    const [x, z] = at(a);
    if (rings.every((h) => !inRingGap(h, rg.opening + 0.3, x, z))) { away = a; break; }
  }
  const [sx, sz] = at(away), [ax, az] = at(away + 0.15), [gx, gz] = at(rings[0].axis!);
  // Until the first ring is past them (the second is not out that far yet).
  const e = run(sim, team, rings[0].warn + (R + 1 - rg.start) / rg.speed, () => {
    hold(still, sx, sz); hold(air, ax, az, rg.height + 0.15); hold(gap, gx, gz);
  });
  check('CARILLON: on the floor, the ring of sound hits you', hitsOn(e, still) === 1, `${hitsOn(e, still)} hits`);
  check('CARILLON: jump the ring and it passes under you', hitsOn(e, air) === 0);
  check('CARILLON: stand in its gap and it passes you by', hitsOn(e, gap) === 0);
  const rest = run(sim, team, 8);
  check('CARILLON: the bell sounds once for each stroke', e.concat(rest).filter((x) => x.t === 'boss' && x.kind === 'toll').length === rings.length);
  check('CARILLON: the rings are gone once they have crossed the square', !sim.boss!.hazards.some((h) => h.kind === 'ring'));
}
{
  // The pendulum sweeps its lane, and only its lane.
  const { sim, team } = fight(2, false, 5, 'carillon');
  const [inLane, beside] = team;
  force(sim, 'pendulum');
  sim.step();
  const pd = sim.boss!.hazards.find((h) => h.kind === 'pendulum')!;
  const at = (lat: number) => (pd.axis === 0 ? [10, pd.z + lat] : [pd.x + lat, 10]);
  const e = run(sim, team, cmv.pendulum.warn + cmv.pendulum.live, () => {
    const [ax, az] = at(0), [bx, bz] = at(pd.size / 2 + 2.5);
    hold(inLane, ax, az); hold(beside, bx, bz);
  });
  check('CARILLON: the pendulum hits whoever is in its lane', hitsOn(e, inLane) >= 1);
  check('CARILLON: beside its lane you are safe', hitsOn(e, beside) === 0);
}
{
  // Cogs roll out along their lines: too tall to jump; a step to the side and they miss.
  const { sim, team } = fight(1, false, 6, 'carillon');
  const [p] = team;
  p.pos = v3(12, 0.02, 0);
  force(sim, 'cogs');
  sim.step();
  const cog = sim.boss!.hazards.find((h) => h.kind === 'cog')!;
  const dx = cog.x - cog.fx!, dz = cog.z - cog.fz!, d = Math.hypot(dx, dz);
  const onLine = (off: number) => [cog.fx! + (dx / d) * 10 + (-dz / d) * off, cog.fz! + (dz / d) * 10 + (dx / d) * off];
  const [lx, lz] = onLine(0);
  const e1 = run(sim, team, cmv.cogs.warn + 2.5, () => hold(p, lx, lz, 1.2));
  check('CARILLON: a cog runs over whoever is on its line, even jumping', hitsOn(e1, p) >= 1);
  const { sim: s2, team: [q] } = fight(1, false, 6, 'carillon');
  q.pos = v3(12, 0.02, 0);
  force(s2, 'cogs');
  s2.step();
  // (all of them aimed at the one player, a little apart: a few steps clear the lot)
  const [sx, sz] = onLine(cmv.cogs.radius + 3.5);
  check('CARILLON: a few steps aside and they roll past', hitsOn(run(s2, [q], cmv.cogs.warn + 2.5, () => hold(q, sx, sz)), q) === 0);
}
{
  // Fair: its two clock hands never cross (one is always half a turn from the other), so it is never jump-and-crouch at once.
  const { sim, team } = fight(1, false, 7, 'carillon');
  force(sim, 'hands');
  let worst = Math.PI;
  run(sim, team, cmv.hands.warn + cmv.hands.live, () => {
    const h = sim.boss!.hazards.find((q) => q.kind === 'hands');
    if (h) { const a = handAngles('carillon', h); worst = Math.min(worst, Math.abs(Math.atan2(Math.sin(a.high - a.low), Math.cos(a.high - a.low)))); }
  });
  check('CARILLON: its clock hands never cross', worst > Math.PI - 0.01, `closest ${worst.toFixed(2)} rad apart`);
}
{
  // Fair: the bell asks nothing of where you stand (a jump clears every ring anywhere), it strikes more
  // often later on, and its gaps are wide enough to stand in out on the square.
  const counts = new Set<number>();
  let narrowest = Infinity;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { sim } = fight(2, false, seed, 'carillon');
    toStage(sim, 2);
    force(sim, 'toll');
    sim.step();
    counts.add(sim.boss!.hazards.filter((h) => h.kind === 'ring').length);
    narrowest = Math.min(narrowest, 8 * ringOf('carillon').opening);
  }
  check('CARILLON: at MIDNIGHT the bell strikes more often', counts.size === 1 && counts.has(cmv.toll.strikes[2]) && cmv.toll.strikes[2] > cmv.toll.strikes[0]);
  check('CARILLON: a ring is low enough to jump', ringOf('carillon').height < 0.7);
  check('CARILLON: its gap is wide enough to stand in, 8 m out', narrowest >= 3, `${narrowest.toFixed(1)} m`);
}
{
  // It stands on its plinth, not in it: nothing of it below the plinth's top (it turns on a round turntable there).
  const map = BOSS_ARENAS.carillon.build(1);
  const plinth = map.solids.find((s) => Math.abs(s.min.x + 3.6) < 0.01 && s.max.y > 1)!;
  const low = Math.min(...BOSSES.carillon.parts.map((q) => q.at[1] - q.size[1] / 2));
  check('CARILLON: it stands on top of its plinth, not inside it', low >= plinth.max.y - 0.01, `lowest part at ${low.toFixed(2)} m, the plinth ${plinth.max.y} m`);
  // ...and it keeps its face on you: it turns to follow a player even in the middle of a move.
  const { sim, team: [p] } = fight(1, false, 2, 'carillon');
  force(sim, 'hands');
  p.pos = v3(-14, 0.02, 0);
  run(sim, [p], 1.5, () => { p.pos.x = -14; p.pos.z = 0; });
  const b = sim.boss!, want = Math.atan2(-(p.pos.x - b.pos.x), -(p.pos.z - b.pos.z));
  check('CARILLON: it turns to face you, even mid-move', Math.abs(Math.atan2(Math.sin(want - b.yaw), Math.cos(want - b.yaw))) < 0.1);
}
{
  // Its weak spots open as it goes: the hub of its clock face in TOCK, the bell itself in MIDNIGHT.
  const { sim } = fight(1, true, 1, 'carillon');
  const has = (n: string) => bossParts(sim.boss!).some((q) => q.name === n);
  check('CARILLON: TICK has no weak spot open', !has('hub') && !has('bell'));
  toStage(sim, 1);
  check('CARILLON: TOCK opens the hub of its clock face', has('hub') && !has('bell'));
  toStage(sim, 2);
  check('CARILLON: MIDNIGHT opens the bell', has('hub') && has('bell'));
}

// ---------------------------------------------------------- TIDECALLER
const tmv = BOSSES.tidecaller.moves as TideMoves, swm = BOSSES.tidecaller.swim!;
{
  // It dives (out of sight, out of reach), bubbles mark where it will come up (another pool), and whoever is in it then is thrown out.
  const { sim, team: [p, shooter] } = fight(2, true, 3, 'tidecaller');
  const b = sim.boss!;
  b.poolT = swm.stay; // (time to go down)
  run(sim, [p, shooter], 0.1);
  check('TIDECALLER: it dives, out of sight', b.hidden === true && bossParts(b).length === 0);
  // Under water, shots go nowhere near it.
  shooter.pos = v3(5, 0.02, 5);
  shooter.weapons = [{ type: 'magnate', ammo: 6 }, null];
  const hp0 = b.hp;
  for (let t = 0; t < 40; t++) { sim.setInput(shooter.id, cmd(aimAt(shooter, 0, 3, 0), t >= 36 ? BTN.FIRE : 0)); sim.step(); }
  check('TIDECALLER: under water it cannot be hit', b.hp === hp0);
  let bubbles = b.hazards.find((h) => h.kind === 'bubbles');
  for (let t = 0; t < 4 * 60 && !bubbles; t++) { sim.step(); bubbles = b.hazards.find((h) => h.kind === 'bubbles'); }
  check('TIDECALLER: bubbles mark where it will come up, another pool', !!bubbles && (bubbles.x !== 0 || bubbles.z !== 0));
  const e = run(sim, [p, shooter], swm.emerge + 0.3, () => hold(p, bubbles!.x + 0.5, bubbles!.z + 0.5, -1.18));
  check('TIDECALLER: it comes up there, throwing out whoever is in the pool', !b.hidden && b.pos.x === bubbles!.x && b.pos.z === bubbles!.z && hitsOn(e, p) === 1);
}
{
  // The bite: down the marked lane; whoever is in it is struck; its head rests at the end, low enough to hit.
  const { sim, team: [p, off] } = fight(2, true, 4, 'tidecaller');
  const b = sim.boss!;
  // (the lane is marked as the bite is picked: for this one, bites are all it picks)
  const moves = BOSSES.tidecaller.stageMoves[0];
  BOSSES.tidecaller.stageMoves[0] = { bite: 1 };
  b.cooldown = 0;
  let lane = false, hit = false;
  for (let t = 0; t < 6 * 60 && !hit; t++) {
    hold(p, 0, -9); hold(off, 9, 9);
    sim.step();
    if (b.hazards.some((h) => h.kind === 'lane')) lane = true;
    for (const x of evs(sim)) if (x.t === 'hit' && x.victim === p.id && (b.attack as string) === 'recover') hit = true;
  }
  BOSSES.tidecaller.stageMoves[0] = moves;
  check('TIDECALLER: a bite marks its lane first, then strikes whoever is in it', lane && hit);
  check('TIDECALLER: after a bite its head rests on the floor, within reach', (b.attack as string) === 'recover' && bossBoxes(b).some((q) => q.name === 'head' && q.min.y < 1.5));
}
{
  // The tide: feet under the water hurt; up on a terrace in HIGH TIDE you are dry; in MAELSTROM only the altars are.
  const tideRun = (stage: number, y: number, x: number, z: number) => {
    const { sim, team: [p] } = fight(1, true, 5, 'tidecaller');
    toStage(sim, stage);
    force(sim, 'tide');
    return hitsOn(run(sim, [p], tmv.tide.warn + tmv.tide.rise + 2, () => hold(p, x, z, y)), p);
  };
  check('TIDECALLER: the tide hurts whoever stays on the floor', tideRun(1, 0.02, 8, 8) > 0);
  check('TIDECALLER: in HIGH TIDE a terrace keeps you dry', tideRun(1, 1.62, 19, 14) === 0);
  check('TIDECALLER: in MAELSTROM the terraces flood too', tideRun(2, 1.62, 19, 14) > 0);
  check('TIDECALLER: ...but the altars stay dry', tideRun(2, 3.22, 19, 19) === 0);
}
{
  // Geysers throw you into the air; the whirlpool drags you towards its pool.
  const { sim, team: [p] } = fight(1, true, 6, 'tidecaller');
  p.pos = v3(9, 0.02, 9);
  force(sim, 'geyser');
  let flung = 0;
  run(sim, [p], tmv.geyser.warn + 0.4, () => { if (p.vel.y > flung) flung = p.vel.y; if (sim.tick % 1 === 0 && p.pos.y < 0.5) { p.pos.x = 9; p.pos.z = 9; } });
  check('TIDECALLER: a geyser throws you into the air', flung > 10, `up at ${flung.toFixed(1)} m/s`);
  const { sim: s2, team: [q] } = fight(1, true, 6, 'tidecaller');
  q.pos = v3(8, 0.02, 3);
  force(s2, 'whirl');
  run(s2, [q], tmv.whirl.warn + 0.2, () => { q.pos.x = 8; q.pos.z = 3; });
  check('TIDECALLER: a whirlpool drags you towards its pool', q.wind.x < 0 && q.wind.z < 0);
}
{
  // Its tail: it ducks its head and its own tail rises out of its pool behind it, then slams down;
  // a ring of water rolls out from its pool (jump it).
  const { sim, team } = fight(3, false, 4, 'tidecaller');
  const [behind, still, air] = team;
  const b = sim.boss!;
  b.poolT = -99; // (it stays put meanwhile)
  force(sim, 'tail');
  sim.step();
  const tail = b.hazards.find((h) => h.kind === 'tail'), back = fromBossFrame(b, 0, 0, -2.2);
  check('TIDECALLER: its tail rises right behind it, in its own pool', !!tail && Math.hypot(tail.x - back.x, tail.z - back.z) < 0.3);
  if (tail) {
    const e = run(sim, team, tmv.tail.warn + (10 - tmv.tail.start) / tmv.tail.speed, () => {
      hold(behind, tail.x + 0.4, tail.z); hold(still, b.pos.x + 9, b.pos.z + 0.5); hold(air, b.pos.x - 9, b.pos.z + 0.5, tmv.tail.height + 0.15);
    });
    check('TIDECALLER: the tail slams down on whoever is under it', hitsOn(e, behind) >= 1);
    check('TIDECALLER: its ring of water hits whoever stands on the floor', hitsOn(e, still) === 1);
    check('TIDECALLER: ...and passes under whoever jumps it', hitsOn(e, air) === 0);
  }
}
{
  // Its jet: from its mouth, its head following the jet, which follows its target. Stand in it and it
  // keeps hurting; run across it and it cannot keep up.
  const jetRun = (running: boolean) => {
    const { sim, team: [p] } = fight(1, true, 9, 'tidecaller');
    const b = sim.boss!;
    b.poolT = -99;
    p.pos = v3(0, 0.02, 10);
    b.target = p.id;
    force(sim, 'jet');
    let a = Math.PI / 2, faced = true; // (round the middle pool, 10 m out)
    const e = run(sim, [p], tmv.jet.warn + tmv.jet.live, () => {
      const j = sim.boss!.hazards.find((h) => h.kind === 'jet');
      if (j && j.t >= j.warn - 0.3 && running) a += (8 / 10) * DT;
      if (j && Math.abs(Math.atan2(Math.sin(b.yaw - j.axis! - Math.PI), Math.cos(b.yaw - j.axis! - Math.PI))) > 0.01) faced = false;
      hold(p, Math.cos(a) * 10 * (running ? 1 : 0), Math.sin(a) * 10);
    });
    return { hits: hitsOn(e, p), faced };
  };
  const still = jetRun(false), moving = jetRun(true);
  check('TIDECALLER: its jet keeps hurting whoever stands in it', still.hits >= 5, `${still.hits} hits`);
  check('TIDECALLER: its head follows its jet', still.faced && moving.faced);
}
{
  // No corner to sit the fight out in: up on a terrace or an altar, its jet comes down on you, its bite
  // reaches you from a side pool, and in MAELSTROM its whirlpool drags at you. (High ground is still the
  // way out of the tide.) It never wastes a bite on someone out of reach.
  const sw = BOSSES.tidecaller.swim!;
  const place = (sim: GameSim, pool: number) => { const b = sim.boss!; b.pool = pool; b.pos.x = sw.pools[pool].x; b.pos.z = sw.pools[pool].z; b.poolT = -99; return b; };
  const corners: [string, number, number, number][] = [['terrace', 15, 1.62, 15], ['altar', 19, 3.22, 19]];
  for (const [name, x, y, z] of corners) {
    const { sim, team: [p] } = fight(1, true, 9, 'tidecaller');
    const b = place(sim, 4); // (the east pool, the nearest to that corner)
    b.target = p.id;
    hold(p, x, z, y);
    force(sim, 'jet');
    const jetHits = hitsOn(run(sim, [p], tmv.jet.warn + 1.5, () => hold(p, x, z, y)), p);
    check(`TIDECALLER: on ${name === 'altar' ? 'an altar' : 'a corner terrace'} its jet still comes down on you`, jetHits >= 2, `${jetHits} hits`);
    // Its bite, made the way it makes one (only bites to pick from), at someone up there.
    const { sim: s2, team: [q] } = fight(1, false, 9, 'tidecaller');
    const b2 = place(s2, 4);
    const moves = BOSSES.tidecaller.stageMoves[0], saved = { ...moves };
    for (const k of Object.keys(moves)) delete (moves as Record<string, number>)[k];
    moves.bite = 1;
    b2.cooldown = 0;
    const be = run(s2, [q], tmv.bite.windup + 0.5, () => { hold(q, x, z, y); s2.boss!.poolT = -99; }, true);
    for (const k of Object.keys(moves)) delete (moves as Record<string, number>)[k];
    Object.assign(moves, saved);
    check(`TIDECALLER: its bite reaches ${name === 'altar' ? 'an altar' : 'a corner terrace'} from the nearest pool`, hitsOn(be, q) >= 1);
  }
  {
    // Under the falling stream, between its pool and where the jet comes down, you are not hit.
    const { sim, team: [target, under] } = fight(2, true, 9, 'tidecaller');
    const b = place(sim, 0);
    b.target = target.id;
    hold(target, 0, 19.5); hold(under, 0, 5); // (past the south pool, on the floor)
    force(sim, 'jet');
    sim.step();
    // (It aims at the nearest: here, at whoever stands further out.)
    const jet = b.hazards.find((h) => h.kind === 'jet')!;
    jet.target = target.id; jet.fx = 0; jet.fz = 19.5;
    const e = run(sim, [target, under], tmv.jet.warn + 1.5, () => { hold(target, 0, 19.5); hold(under, 0, 5); });
    check('TIDECALLER: the jet comes down where its target is, not on whoever stands under it', hitsOn(e, target) >= 2 && hitsOn(e, under) === 0, `${hitsOn(e, target)} / ${hitsOn(e, under)}`);
  }
  {
    // MAELSTROM: its whirlpool reaches the altars.
    const { sim, team: [p] } = fight(1, true, 7, 'tidecaller');
    place(sim, 0);
    toStage(sim, 2);
    run(sim, [p], 3, () => hold(p, 19, 19, 3.22));
    check('TIDECALLER: in MAELSTROM its whirlpool drags at you even on an altar', p.wind.x < 0 && p.wind.z < 0);
  }
  {
    // Out of its neck's reach, it does something else.
    const { sim, team: [p] } = fight(1, false, 3, 'tidecaller');
    place(sim, 0);
    const e = run(sim, [p], 60, () => { hold(p, 19, 19, 3.22); sim.boss!.poolT = -99; }, true);
    const ups = e.filter((x) => x.t === 'boss' && x.kind === 'windup'), moves = ups.length, bites = ups.filter((x) => (x as { move?: string }).move === 'bite').length;
    check('TIDECALLER: it never bites at someone out of its reach', moves >= 5 && bites === 0, `${bites} bites in ${moves} moves`);
  }
}
{
  // Its jet can be outrun anywhere: where it comes down chases you slower than you run, as slowly far off
  // as close up. And close up is no hiding place: right by its pool, stand still and it comes down on you.
  /** A player at (x, z) facing its jet, then running straight along +x at `speed` once the jet comes (0: standing still). */
  const chase = (x: number, z: number, speed: number) => {
    const { sim, team: [p] } = fight(1, true, 9, 'tidecaller');
    const b = sim.boss!;
    b.poolT = -99;
    hold(p, x, z);
    b.target = p.id;
    force(sim, 'jet');
    let t = 0;
    return hitsOn(run(sim, [p], tmv.jet.warn + tmv.jet.live, () => {
      const j = sim.boss!.hazards.find((h) => h.kind === 'jet');
      if (j) t += DT; // (off as soon as its mark appears)
      hold(p, x + speed * Math.min(t, 2.5), z);
    }), p);
  };
  const run90 = MOVE.runSpeed * 0.9;
  check('TIDECALLER: right by its pool, standing still, its jet comes down on you', chase(0, 4, 0) >= 5);
  check('TIDECALLER: right by its pool, run and it cannot catch you', chase(0, 4, run90) <= 2);
  check('TIDECALLER: far off, run and it cannot catch you either', chase(0, 20, run90) <= 2);
}
{
  // While it holds the tide in, it makes no other move: the high ground (an altar, in MAELSTROM) has no
  // room to dodge a jet or spit, so the tide is all there is to get away from.
  const { sim, team: [p] } = fight(1, false, 5, 'tidecaller');
  const b = sim.boss!;
  toStage(sim, 2);
  b.poolT = -99;
  force(sim, 'tide');
  sim.step();
  b.cooldown = 0;
  const e = run(sim, [p], tmv.tide.warn + tmv.tide.rise + tmv.tide.hold - 0.2, () => { hold(p, 19, 19, 3.22); b.poolT = -99; }, true);
  const ups = e.filter((x) => x.t === 'boss' && x.kind === 'windup');
  check('TIDECALLER: while it holds the tide in, it makes no other move', ups.length === 0 && hitsOn(e, p) === 0, `${ups.length} moves, ${hitsOn(e, p)} hits`);
}
{
  // The breaker: water churns along the walls, then a wall of water rolls in from them to its line round the
  // inner court. Outside the line nowhere is safe (not even an altar); inside it, nothing reaches you.
  const bk = tmv.breaker;
  const { sim, team: [edge, altar, inside] } = fight(3, false, 6, 'tidecaller');
  const b = sim.boss!;
  b.poolT = -99;
  force(sim, 'breaker');
  const e = run(sim, [edge, altar, inside], bk.warn + (22 - bk.stop) / bk.speed + 1, () => {
    hold(edge, 20, -3); hold(altar, 19, 19, 3.22); hold(inside, -5, 6); sim.boss!.poolT = -99;
  });
  check('TIDECALLER: the breaker rolls over whoever stays by the walls', hitsOn(e, edge) === 1);
  check('TIDECALLER: ...and over the altars too', hitsOn(e, altar) === 1);
  check('TIDECALLER: inside its line it does not reach you', hitsOn(e, inside) === 0);
  check('TIDECALLER: there is time to get inside its line from the walls', bk.warn + (22 - bk.stop - 1) / bk.speed > (22 - bk.stop + 1) / MOVE.runSpeed + 0.5);
}
{
  // The spit volley: globs in a line along your path. Walk steadily on and you walk into them; turn when
  // it is thrown and they come down where you would have been.
  const volley = (turn: boolean) => {
    const { sim, team: [p] } = fight(1, true, 4, 'tidecaller');
    const b = sim.boss!;
    b.poolT = -99;
    let x = -15, dir = 1;
    hold(p, x, -19);
    p.vel = v3(MOVE.runSpeed, 0, 0);
    force(sim, 'spit');
    return hitsOn(run(sim, [p], tmv.spit.flight + 1, () => {
      if (turn && sim.boss!.hazards.some((h) => h.kind === 'slab')) dir = -1;
      x += dir * MOVE.runSpeed * DT;
      hold(p, x, -19);
      p.vel = v3(dir * MOVE.runSpeed, 0, 0);
    }), p);
  };
  check('TIDECALLER: walk steadily along a wall and its volley comes down on you', volley(false) >= 1);
  check('TIDECALLER: turn back as it spits and the volley falls where you would have been', volley(true) === 0);
}
{
  // The lap: from a side pool in HIGH TIDE it races half way round the temple to the pool opposite, along a
  // ring marked first, running down whoever is on it; off the ring (inside it or out by the walls), it misses you.
  const sw = BOSSES.tidecaller.swim!;
  const { sim, team: [onRing, inner, outer] } = fight(3, false, 7, 'tidecaller');
  const b = sim.boss!;
  toStage(sim, 1);
  b.pool = 4; b.pos.x = sw.pools[4].x; b.pos.z = sw.pools[4].z; b.poolT = -99; // (the east pool)
  hold(onRing, 0, 14.2); hold(inner, 0, 8); hold(outer, 0, 20); // (on the south side: one way round passes them)
  b.attack = 'idle'; b.cooldown = 0;
  const moves = BOSSES.tidecaller.stageMoves[1], saved = { ...moves };
  for (const k of Object.keys(moves)) delete (moves as Record<string, number>)[k];
  moves.lap = 1;
  const e = run(sim, [onRing, inner, outer], tmv.lap.windup + (Math.PI * 14) / tmv.lap.speed + 0.5, () => {
    hold(onRing, 0, 14.2); hold(inner, 0, 8); hold(outer, 0, 20); sim.boss!.poolT = -99;
  }, true);
  for (const k of Object.keys(moves)) delete (moves as Record<string, number>)[k];
  Object.assign(moves, saved);
  const marked = e.some((x) => x.t === 'boss' && x.kind === 'windup' && (x as { move?: string }).move === 'lap');
  check('TIDECALLER: in HIGH TIDE it races half a lap round the temple, to the pool opposite', marked && b.pool === 3);
  check('TIDECALLER: whoever is on its ring is run down', hitsOn(e, onRing) === 1);
  check('TIDECALLER: off the ring, inside it or out by the walls, it misses you', hitsOn(e, inner) === 0 && hitsOn(e, outer) === 0);
}
{
  // Walking round by the walls is no way through it: in a minute of LOW TIDE, someone who never stops
  // circling the temple's edge is still caught (the breaker, the volleys along their path).
  const { sim, team: [p] } = fight(1, false, 12, 'tidecaller');
  let a = 0;
  const e = run(sim, [p], 60, () => {
    a += (MOVE.runSpeed / 19) * DT;
    // (round the square's edge, 19 m out: on the terraces at the corners)
    const x = Math.max(-19, Math.min(19, Math.cos(a) * 27)), z = Math.max(-19, Math.min(19, Math.sin(a) * 27));
    const corner = Math.abs(x) > 12 && Math.abs(z) > 12;
    hold(p, x, z, corner ? 1.62 : 0.02);
    p.vel = v3(-Math.sin(a) * MOVE.runSpeed, 0, Math.cos(a) * MOVE.runSpeed);
    p.health = 100;
  }, true);
  check('TIDECALLER: circling the edges, it still catches you', hitsOn(e, p) >= 4, `${hitsOn(e, p)} hits in a minute`);
}
{
  // Counterplay: its throat sac swells only while it winds up the jet. Shoot enough into it and the jet
  // never comes: it chokes, its head crashing to the floor in front of it for a while (hit it there).
  const { sim, team: [p] } = fight(1, true, 9, 'tidecaller');
  const b = sim.boss!;
  b.poolT = -99;
  check('TIDECALLER: no throat sac to shoot while it is not winding up a jet', !bossParts(b).some((q) => q.name === 'sac'));
  b.attack = 'jet'; b.attackT = 0; b.crack = 0; b.cooldown = 1e9;
  run(sim, [p], tmv.jet.windup * 0.5);
  const sac = bossBoxes(b).find((q) => q.name === 'sac');
  check('TIDECALLER: winding up its jet, its throat sac swells (a weak spot)', !!sac && sac.weak > 2);
  const hurt = (dmg: number) => (sim as unknown as { hurtBoss(d: number, by: number, at: Vec3, mult?: number): void })
    .hurtBoss(dmg, p.id, v3((sac!.min.x + sac!.max.x) / 2, (sac!.min.y + sac!.max.y) / 2, (sac!.min.z + sac!.max.z) / 2));
  hurt(tmv.jet.crack / 3);
  check('TIDECALLER: a scratch on the sac is not enough', b.attack === 'jet');
  const e = run(sim, [p], 0, () => {});
  hurt(tmv.jet.crack);
  const choked = sim.events.some((x) => x.t === 'boss' && x.kind === 'stun');
  check('TIDECALLER: enough into the sac and it chokes on its jet', (b.attack as string) === 'recover' && choked);
  void e;
  const head = () => bossBoxes(b).find((q) => q.name === 'head')!;
  check('TIDECALLER: choked, its head lies on the floor in front of it', head().min.y < 1.5);
  run(sim, [p], tmv.jet.stun - 0.3);
  check('TIDECALLER: ...for a while', (b.attack as string) === 'recover' && head().min.y < 1.5);
  run(sim, [p], 1);
  check('TIDECALLER: and the jet never came', !b.hazards.some((h) => h.kind === 'jet') && (b.attack as string) !== 'recover');
}
{
  // HIGH TIDE: the temple floods for good, and it no longer hides between pools: it swims through
  // the flood in plain sight (it can be hit all the way), running down whoever is in its way.
  const sw = BOSSES.tidecaller.swim!;
  check('TIDECALLER: the temple floods for good from HIGH TIDE on (and not before)', sw.flood[0] === 0 && sw.flood[1] > 0 && sw.flood[2] > 0 && sw.glideFrom === 1);
  const { sim, team } = fight(2, true, 7, 'tidecaller');
  const b = sim.boss!;
  toStage(sim, 1);
  b.pool = 1; b.pos.x = sw.pools[1].x; b.pos.z = sw.pools[1].z; b.poolT = sw.stay; // (in a side pool, about to move)
  let hidden = false, glided = false, path: { fx: number; fz: number; tx: number; tz: number; arc: boolean; dur: number; to: number; hit: number[] } | undefined;
  const [inWay] = team;
  run(sim, team, 0.1);
  path = b.glide;
  const halfway = path ? glideAt(path, 0.5) : { x: 0, z: 0 };
  const e = run(sim, team, 6, () => {
    if (b.hidden) hidden = true;
    if (b.attack === 'glide') glided = true;
    hold(inWay, halfway.x, halfway.z);
  });
  check('TIDECALLER: in HIGH TIDE it swims to the next pool in plain sight', glided && !hidden && !!path);
  check('TIDECALLER: ...round the temple, to a side pool next to the one it left', !!path && path.arc && path.to !== 0 && path.to !== 1 && b.pool === path.to);
  check('TIDECALLER: whoever is in its way is run down', hitsOn(e, inWay) === 1);
}
{
  // MAELSTROM: it takes the middle pool and stays there, and a whirlpool round it drags everyone in
  // for good (more gently than the whirl move did).
  const sw = BOSSES.tidecaller.swim!;
  const { sim, team: [p] } = fight(1, true, 7, 'tidecaller');
  const b = sim.boss!;
  b.pool = 3; b.pos.x = sw.pools[3].x; b.pos.z = sw.pools[3].z;
  toStage(sim, 2);
  p.pos = v3(8, 0.02, 8);
  run(sim, [p], 20, () => { p.pos.x = 8; p.pos.z = 8; });
  const whirl = b.hazards.find((h) => h.kind === 'whirl');
  check('TIDECALLER: in MAELSTROM it swims to the middle pool and stays there', b.pool === 0 && b.attack !== 'glide' && Math.hypot(b.pos.x, b.pos.z) < 0.1);
  check('TIDECALLER: a whirlpool round it for good, pulling you in', !!whirl && whirl.life > 1e5 && p.wind.x < 0 && p.wind.z < 0);
  check('TIDECALLER: ...more gently than its whirl move', sw.pull < tmv.whirl.pull && Math.abs(Math.hypot(p.wind.x, p.wind.z) - sw.pull) < 0.01);
}

// ------------------------------------------------- the REARVIEW vs bosses
// Held up facing the boss, the REARVIEW catches what it throws or shoots, takes no harm, and sends it
// back: guided at the boss, hurting it (BOSS.reflect times the damage it carried).
for (const [kind, move, at, stage] of [
  ['foundry', 'throw', [0, -10], 0], ['foundry', 'slag', [0, -11], 2], ['stormwing', 'feathers', [15, 0], 1], ['tidecaller', 'spit', [0, -9], 0],
] as [BossId, BossMove, [number, number], number][]) {
  const { sim, team: [p] } = fight(1, true, 3, kind);
  toStage(sim, stage);
  run(sim, [p], 4); // (the STORMWING settles on its perch)
  const b = sim.boss!;
  p.pos = v3(at[0], 0.02, at[1]);
  p.weapons = [{ type: 'rearview', ammo: 100 }, null];
  p.infiniteAmmo = true;
  const c = bossCentre(b);
  force(sim, move);
  const hp0 = b.hp;
  let caught = 0, hurt = 0;
  for (let t = 0; t < 7 * 60; t++) {
    p.pos.x = at[0]; p.pos.z = at[1];
    if (b.attack === 'idle') b.cooldown = 1e9;
    // The field up, facing whatever is coming nearest (else the boss); let go at the end, so what it holds goes back.
    const incoming = b.hazards.map((h) => bossShot(b, h)).filter((x) => !!x).sort((x, y) => vlen(vsub(x!.at, p.pos)) - vlen(vsub(y!.at, p.pos)))[0];
    const look = incoming && vlen(vsub(incoming.at, p.pos)) < 12 ? incoming.at : v3(c.x, c.y - 1.5, c.z);
    sim.setInput(p.id, cmd(aimAt(p, look.x, look.y, look.z), t < 4 * 60 ? BTN.FIRE : 0));
    sim.step();
    for (const e of evs(sim)) { if (e.t === 'mirror' && e.kind === 'catch') caught++; if (e.t === 'hit' && e.victim === p.id) hurt++; }
  }
  check(`REARVIEW vs ${kind}: it catches the ${move}, unhurt, and sends it back to hurt the boss`, caught > 0 && hurt === 0 && b.hp < hp0,
    `${caught} caught, hurt ${hurt} times, the boss lost ${hp0 - b.hp}`);
}

// ------------------------------------------------ knocked down, picked up

{
  // What would kill you knocks you down instead.
  const { sim, team } = fight(1, false);
  const p = team[0];
  p.pos = v3(0, 0.02, -9);
  p.health = 5;
  sim.boss!.cooldown = 0;
  let downed = false, killed = false;
  for (let t = 0; t < 4 * 60 && !downed; t++) {
    sim.step();
    for (const e of evs(sim)) { if (e.t === 'revive' && e.kind === 'down') downed = true; if (e.t === 'kill') killed = true; }
  }
  check('a hit that would kill you knocks you down instead', downed && !killed && p.alive && p.downT > 0);
}
{
  const { sim, team } = fight(2);
  const [a, b] = team;
  a.pos = v3(0, 0.02, -12); b.pos = v3(1, 0.02, -12);
  a.weapons = [{ type: 'rivet', ammo: 12 }, null];
  knockDown(sim, a);
  let fired = false;
  for (let t = 0; t < 60; t++) {
    sim.setInput(a.id, cmd({ yaw: 0, pitch: 0 }, t % 2 ? BTN.FIRE : 0));
    sim.step();
    if (evs(sim).some((e) => e.t === 'fire' && e.player === a.id)) fired = true;
  }
  check('downed, you cannot shoot', !fired);
  check('the boss leaves the downed alone', (() => { sim.step(); return sim.boss!.target === b.id; })());

  // Crawling: slower than walking crouched.
  const crawl = (down: boolean): number => {
    const { sim: s2, team: [q] } = fight(1);
    q.pos = v3(0, 0.02, -12);
    if (down) knockDown(s2, q);
    const z0 = q.pos.z;
    for (let t = 0; t < 60; t++) { s2.setInput(q.id, { ...cmd({ yaw: Math.PI / 2, pitch: 0 }, down ? 0 : BTN.DUCK), moveF: 1 }); s2.step(); }
    return Math.hypot(q.pos.x - 0, q.pos.z - z0);
  };
  const crawled = crawl(true), crept = crawl(false);
  check('downed, you crawl, slower than crouching', crawled > 0.3 && crawled < crept * 0.6, `crawl ${crawled.toFixed(2)} m, crouch ${crept.toFixed(2)} m in 1 s`);
}
{
  // Picked up: a teammate holds USE beside you; let go and it starts over.
  const { sim, team } = fight(2);
  const [a, b] = team;
  a.pos = v3(0, 0.02, -12); b.pos = v3(1, 0.02, -12);
  knockDown(sim, a);
  const hold = (secs: number, use: boolean) => { for (let t = 0; t < secs * 60; t++) { sim.setInput(b.id, cmd({ yaw: 0, pitch: 0 }, use ? BTN.USE : 0)); sim.step(); } };
  hold(REVIVE.time / 2, true);
  const half = a.reviveT;
  hold(0.1, false);
  check('letting go starts the pick-up over', half > 0 && a.reviveT === 0 && a.downT > 0);
  const before = a.downT;
  hold(REVIVE.time / 2, true);
  check('the bleed-out clock stops while you are being picked up', a.downT === before);
  hold(REVIVE.time / 2 + 0.1, true);
  check('a teammate holding USE picks you up', a.downT === 0 && a.alive && a.health === REVIVE.health);
}
{
  // Nobody comes: you bleed out, and stay out until the boss's next stage.
  const { sim, team } = fight(2);
  const [a, b] = team;
  a.pos = v3(0, 0.02, -12); b.pos = v3(12, 0.02, 0);
  knockDown(sim, a);
  let cause = '';
  for (let t = 0; t < (REVIVE.bleedOut + 1) * 60; t++) { sim.step(); for (const e of evs(sim)) if (e.t === 'kill') cause = e.cause; }
  check('nobody comes: you bleed out', !a.alive && cause === 'down');
  for (let t = 0; t < 10 * 60; t++) sim.step();
  check('bled out, you stay out', !a.alive);
  b.pos = v3(0, 0.02, -9);
  b.weapons = [{ type: 'needle', ammo: 99 }, null];
  b.infiniteAmmo = true;
  for (let t = 0; t < 30 * 60 && sim.boss!.stage === 0; t++) { sim.setInput(b.id, cmd(aimAt(b, 0, ARENA.boss.pos.y + 7.9, 0), t % 2 ? 0 : BTN.FIRE)); sim.step(); }
  check("the boss's next stage brings everyone back", sim.boss!.stage === 1 && a.alive && a.health === PLAYER.maxHealth);
}

// ------------------------------------------------------------ the lobby
{
  // BOSS rooms have no bot difficulty: bots there play at BOTS.bossLevel, whatever was picked before.
  const host = new HostSession(memoryPair().host, 'HOST', () => 0, () => 1);
  host.setBots(2, 'easy');
  host.setMode('boss', 'foundry');
  check('in a BOSS room bots play at the fixed boss level', host.roster.filter((p) => p.bot).every((p) => p.bot === BOTS.bossLevel));
  host.setBots(3, 'extermination');
  check('...even when another difficulty is asked for', host.roster.filter((p) => p.bot).length === 3 && host.roster.filter((p) => p.bot).every((p) => p.bot === BOTS.bossLevel));
  host.setMode('battle', 'all');
  check("back in a BATTLE room they play at the host's choice again", host.roster.filter((p) => p.bot).every((p) => p.bot === 'extermination'));
  host.dispose();
}

// ---------------------------------------------------- through the network
async function network(): Promise<void> {
  const link = memoryPair();
  let now = 0;
  const clock = () => now;
  const seeds = new Rng(5);
  const host = new HostSession(link.host, 'HOST', clock, () => seeds.int(1, 0x7fffffff));
  const joining = ClientSession.join(link.connect(), 'GUEST', clock);
  link.pump();
  const guest = await joining;
  check('a guest joins a boss room', !!guest);
  const idle = { sample: () => emptyCmd() };
  const step = (secs: number) => {
    for (let i = 0; i < secs * 60; i++) {
      now += 1000 / 60;
      host.update(DT, idle);
      link.pump();
      guest.update(DT, idle);
      link.pump();
    }
  };
  host.setMode('boss', 'all');
  host.start();
  link.pump();
  const m = host.match;
  check("a boss fight starts in the boss's arena", m.mode === 'boss' && m.mapId === arenaMapId('foundry') && host.map.name === 'SLAB FOUNDRY');
  check('everyone is on one side', host.sim.players.length === 2 && host.sim.players.every((p) => p.team === 0));
  check('the boss is made for two', host.sim.boss?.maxHp === bossHp(def, 2));
  step(MATCH.countdown + 1);
  check('the fight is on after the countdown', m.phase === 'playing');
  check('the guest builds the same arena', guest.map.name === 'SLAB FOUNDRY' && JSON.stringify(guest.map.pickups) === JSON.stringify(host.map.pickups));
  check('the guest sees the boss', !!guest.boss && guest.boss.maxHp === host.sim.boss!.maxHp && guest.boss.kind === 'foundry');
  force(host.sim, 'tiles');
  step(0.4);
  const hostTiles = host.sim.boss!.hazards.filter((h) => h.kind === 'tile');
  const guestTiles = guest.boss?.hazards.filter((h) => h.kind === 'tile') ?? [];
  check('the guest sees what the boss sets loose, where the host has it', hostTiles.length > 0 && guestTiles.length === hostTiles.length
    && guestTiles.every((g) => hostTiles.some((h) => Math.abs(h.x - g.x) < 0.01 && Math.abs(h.z - g.z) < 0.01)));
  // Knocked down: the guest sees it, of themselves and of the host.
  const hp = host.sim.getPlayer(1)!, gp = host.sim.getPlayer(guest.localId)!;
  knockDown(host.sim, gp);
  step(0.3);
  check('a downed guest knows it (and crawls on its own prediction)', guest.getPlayer(guest.localId)!.downT > 0);
  // Everyone down: the fight is lost, then starts again with a whole boss.
  knockDown(host.sim, hp);
  step(0.2);
  check('everyone down loses the fight', m.phase === 'roundEnd' && m.boss?.tries === 1);
  step(BOSS_RETRY_DELAY + 0.2);
  check('then it starts over, the boss whole again', m.phase === 'countdown' && host.sim.boss!.hp === host.sim.boss!.maxHp
    && host.sim.players.every((p) => p.alive && p.downT === 0));
  step(MATCH.countdown + 0.5);
  // Beat it.
  const b = host.sim.boss!;
  b.hp = 0; b.attack = 'down'; b.attackT = 0;
  step(BOSS_END_DELAY + 0.5);
  check('when the boss falls the fight is won', m.phase === 'matchEnd' && m.boss?.won === true);
  check('the guest hears it was won', guest.match.boss?.won === true);
  host.dispose();
}

/** The gauntlet: both bosses, one after the other, in their own arenas; and a gust is predicted by a client. */
async function gauntlet(): Promise<void> {
  const link = memoryPair();
  let now = 0;
  const clock = () => now;
  const seeds = new Rng(9);
  const host = new HostSession(link.host, 'HOST', clock, () => seeds.int(1, 0x7fffffff));
  const joining = ClientSession.join(link.connect(), 'GUEST', clock);
  link.pump();
  const guest = await joining;
  const idle = { sample: () => emptyCmd() };
  const step = (secs: number) => {
    for (let i = 0; i < secs * 60; i++) { now += 1000 / 60; host.update(DT, idle); link.pump(); guest.update(DT, idle); link.pump(); }
  };
  host.setMode('boss', 'stormwing');
  check('the lobby can pick STORMWING', host.course === 'stormwing');
  host.setMode('boss', 'gauntlet');
  host.start();
  link.pump();
  const m = host.match;
  check('the gauntlet starts with the FOUNDRY, every other boss to follow', m.boss?.id === 'foundry' && host.map.name === 'SLAB FOUNDRY' && m.boss.queue?.join() === BOSS_IDS.slice(1).join());
  step(MATCH.countdown + 0.5);
  const beat = () => { const b = host.sim.boss!; b.hp = 0; b.attack = 'down'; b.attackT = 0; step(BOSS_END_DELAY + 0.3); };
  beat();
  check('beat it, and a pause before the next', m.phase === 'mapEnd');
  step(MATCH.mapEndDelay + 0.3);
  check('then the STORMWING, in SKYREACH', m.boss?.id === 'stormwing' && host.map.name === 'SKYREACH' && m.phase === 'countdown' && host.sim.boss?.kind === 'stormwing');
  step(MATCH.countdown + 0.5);
  check('the guest is in SKYREACH too, and sees the STORMWING', guest.map.name === 'SKYREACH' && guest.boss?.kind === 'stormwing');
  // A gust, the guest standing on a platform: their own prediction agrees with the host.
  const gp = host.sim.getPlayer(guest.localId)!;
  force(host.sim, 'gust');
  step(smv.gust.warn + 1);
  const me = guest.getPlayer(guest.localId)!;
  check('a gust is predicted: the guest is blown where the host has them', Math.hypot(me.pos.x - gp.pos.x, me.pos.z - gp.pos.z) < 0.6 && gp.wind.x ** 2 + gp.wind.z ** 2 > 1,
    `${Math.hypot(me.pos.x - gp.pos.x, me.pos.z - gp.pos.z).toFixed(2)} m apart`);
  for (const id of BOSS_IDS.slice(2)) {
    beat();
    step(MATCH.mapEndDelay + 0.3);
    check(`then ${BOSSES[id].name}`, m.boss?.id === id && host.sim.boss?.kind === id && host.map.name === BOSS_ARENAS[id].build(1).name);
    step(MATCH.countdown + 0.5);
  }
  beat();
  check('beat them all and the gauntlet is won', m.phase === 'matchEnd' && m.boss?.won === true);
  host.dispose();
}

network().then(gauntlet).then(() => {
  console.log(failed ? `\n${failed} FAILED` : '\nall boss checks passed');
  if (failed) process.exit(1);
});
