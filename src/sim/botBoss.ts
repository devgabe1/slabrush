import { BOSSES, REVIVE, type CarillonMoves, type FoundryMoves, type StormMoves, type TideMoves } from '../config/boss';
import { PLAYER } from '../config/game';
import { v3, type Vec3 } from '../core/vec';
import { bossParts, cogAt, glideAt, inRingGap, ringOf, fromBossFrame, handAngles, spinAngle, squeezeRadius, toBossFrame, waveAt, type Boss, type Hazard } from './boss';
import { allies, type Player } from './types';
import type { World } from './world';

// Battle bots in a BOSS room (see sim/bot.ts, which asks these questions every
// tick). A bot on the team fights the boss as a person would: it aims at the weak
// spot it can see, keeps a sensible distance, gets out of whatever is marked on
// the floor (once it has had time to notice it, its skill's reaction), jumps what
// rolls or sweeps along the floor, and goes to pick up a teammate who is down.
// Knocked down itself, it crawls towards the nearest teammate.

/** Ray against a box (slab test): distance along it, or -1. */
function rayBox(o: Vec3, d: Vec3, min: Vec3, max: Vec3): number {
  let t0 = 0, t1 = Infinity;
  for (const k of ['x', 'y', 'z'] as const) {
    if (Math.abs(d[k]) < 1e-9) { if (o[k] < min[k] || o[k] > max[k]) return -1; continue; }
    let a = (min[k] - o[k]) / d[k], b = (max[k] - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return -1;
  }
  return t0;
}

/**
 * Where to aim at the boss from `eye`: the part that takes the most damage (its head, core,
 * vents, heart) that it can actually hit from there: no wall in the way, and not hidden behind
 * the rest of the boss's body (the FOUNDRY's plate over its core). Else the nearest part it can see.
 */
export function bossAim(world: World, boss: Boss, eye: Vec3): Vec3 | null {
  const parts = bossParts(boss);
  const o = toBossFrame(boss, eye);
  let best: { at: Vec3; weak: number; d: number } | null = null;
  for (const part of parts) {
    const lc = v3((part.min.x + part.max.x) / 2, (part.min.y + part.max.y) / 2, (part.min.z + part.max.z) / 2);
    const d = Math.hypot(lc.x - o.x, lc.y - o.y, lc.z - o.z);
    if (best && (part.weak < best.weak || (part.weak === best.weak && d >= best.d))) continue;
    // The first part of its body the line meets must be this one.
    const dir = v3((lc.x - o.x) / d, (lc.y - o.y) / d, (lc.z - o.z) / d);
    let first = part, ft = Infinity;
    for (const q of parts) {
      const t = rayBox(o, dir, q.min, q.max);
      if (t >= 0 && t < ft) { ft = t; first = q; }
    }
    if (first !== part) continue;
    const c = fromBossFrame(boss, lc.x, lc.y, lc.z);
    if (world.traceRay(eye, c).fraction < 0.999) continue; // behind a wall (or the floor)
    best = { at: c, weak: part.weak, d };
  }
  return best?.at ?? null;
}

/** Seconds of the hazard's warning a bot of this reaction time has noticed it for (negative: not noticed yet). */
const noticed = (h: Hazard, reaction: number) => h.t - reaction;

/**
 * Is (x, z), at height y, about to be hurt by something the boss has marked? `reaction`: a bot
 * only knows about a mark once it has been there that long. Things it should jump rather than
 * run from (shockwaves, lava waves, arms of lightning) are not counted here: see mustJump.
 */
export function inDanger(boss: Boss, x: number, y: number, z: number, reaction: number): boolean {
  const def = BOSSES[boss.kind], floor = def.arena.floor;
  for (const h of boss.hazards) {
    if (noticed(h, reaction) < 0) continue;
    switch (h.kind) {
      case 'tile':
        if (Math.abs(y - (h.ground ?? floor)) <= 0.5 && Math.abs(x - h.x) <= h.size / 2 + 0.6 && Math.abs(z - h.z) <= h.size / 2 + 0.6) return true;
        break;
      case 'slab': case 'drop': case 'bolt':
        if (y <= (h.ground ?? floor) + 2.5 && y >= (h.ground ?? floor) - 0.6 && Math.hypot(x - h.x, z - h.z) <= h.size + 0.8) return true;
        break;
      case 'charge':
        if (y <= floor + 0.5 && Math.abs(x - h.x) <= h.size + 0.4 && Math.abs(z - h.z) <= h.size + 0.4) return true;
        break;
      case 'squeeze': {
        // Where the ring of fire will be in a second and a half.
        const r = squeezeRadius(boss.kind, { t: h.t + 1.5, warn: h.warn });
        if (Math.hypot(x - h.x, z - h.z) > r - 1.5) return true;
        break;
      }
      case 'slag':
        if (Math.hypot(x - h.x, z - h.z) < 3.5) return true;
        break;
      case 'pendulum': {
        // Anywhere in the pendulum's lane, along the whole of its swing.
        const pd = (def.moves as CarillonMoves).pendulum;
        const across = h.axis === 0 ? z - h.z : x - h.x, along = h.axis === 0 ? x : z;
        if (Math.abs(across) <= h.size / 2 + 1 && Math.abs(along) <= pd.swing + pd.width) return true;
        break;
      }
      case 'cog': {
        // On a cog's line, ahead of it.
        const at = cogAt(boss.kind, h), dx = h.x - at.x, dz = h.z - at.z, len2 = dx * dx + dz * dz || 1;
        const k = Math.max(0, Math.min(1, ((x - at.x) * dx + (z - at.z) * dz) / len2));
        if (Math.hypot(x - (at.x + dx * k), z - (at.z + dz * k)) <= h.size + 1) return true;
        break;
      }
      case 'geyser':
        if (h.t < h.warn + 0.3 && Math.abs(y - (h.ground ?? floor)) < 1.2 && Math.hypot(x - h.x, z - h.z) <= h.size + 0.9) return true;
        break;
      case 'tide':
        // Low ground while the tide is coming in, or in.
        if (h.t < h.warn + (def.moves as TideMoves).tide.rise + (def.moves as TideMoves).tide.hold && y < h.size + 0.25) return true;
        break;
      case 'whirl':
        if (Math.hypot(x - h.x, z - h.z) < (def.moves as TideMoves).whirl.churn + 1.5) return true;
        break;
      case 'bubbles':
        if (Math.abs(x - h.x) <= h.size + 1 && Math.abs(z - h.z) <= h.size + 1) return true;
        break;
      case 'breaker': // (outside its line while a breaker is coming in: in towards the middle)
        if (h.t < h.warn + 3 && Math.max(Math.abs(x), Math.abs(z)) > (def.moves as TideMoves).breaker.stop - 1) return true;
        break;
      case 'lap': { // (on the ring it is about to race round)
        const r = Math.hypot(x - h.x, z - h.z);
        if (Math.abs(r - h.size) < (def.moves as TideMoves).lap.width / 2 + 1.5 && y < floor + 2.5) return true;
        break;
      }
      case 'tail': // (where its tail is about to come down)
        if (h.t < h.warn + 0.2 && Math.hypot(x - h.x, z - h.z) <= h.size + 1.2) return true;
        break;
      case 'jet': {
        // Where the jet comes down (high ground too), and a margin round it: it chases after its target.
        const jt = (def.moves as TideMoves).jet;
        if (Math.abs(y - h.y) < 2.6 && Math.hypot(x - (h.fx ?? h.x), z - (h.fz ?? h.z)) < jt.radius + 2) return true;
        break;
      }
      case 'lane': {
        // Within the dive's lane (a segment from (fx, fz) to (x, z)).
        const ax = h.fx ?? h.x, az = h.fz ?? h.z, dx = h.x - ax, dz = h.z - az, len2 = dx * dx + dz * dz || 1;
        const k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
        if (Math.hypot(x - (ax + dx * k), z - (az + dz * k)) <= h.size / 2 + 1) return true;
        break;
      }
    }
  }
  // Too close to the boss itself: the FOUNDRY's fists come down there, the STORMWING lands there.
  if (def.moves.slam && boss.attack === 'slam') {
    const at = fromBossFrame(boss, 0, 0, (def.moves as FoundryMoves).slam.reach);
    if (Math.hypot(x - at.x, z - at.z) < (def.moves as FoundryMoves).slam.fist + 1) return true;
  }
  return false;
}

/** Jump this long (s) before something along the floor reaches you: a jump is highest a third of a second in. */
const JUMP_EARLY: [number, number] = [0.08, 0.26];

/**
 * Should a bot standing at `p` jump now? Something that rolls or sweeps along the floor is
 * about to reach it: a shockwave, a lava wave, an arm of lightning. Timed by how fast it is
 * closing in (its own speed, and the bot's own run towards or away from it). A shockwave
 * needs no noticing: it comes out of a slam the bot has been watching wind up.
 */
export function mustJump(boss: Boss, p: Player, reaction: number): boolean {
  if (!p.grounded) return false;
  const def = BOSSES[boss.kind], floor = def.arena.floor;
  if (p.pos.y > floor + 1.2) return false; // up on a deck: none of it reaches
  /** Is something `ahead` m away, closing at `speed` m/s, due within the jump's window (its front edge, `half` m ahead of its middle)? */
  const due = (ahead: number, speed: number, half: number) => {
    if (ahead < -half) return false; // already past
    const t = (ahead - half - PLAYER.radius) / Math.max(1, speed);
    return t <= JUMP_EARLY[1] && t >= -0.1;
  };
  for (const h of boss.hazards) {
    if ((h.kind !== 'ring' && noticed(h, reaction) < 0) || h.t < h.warn - 0.4) continue;
    switch (h.kind) {
      case 'ring': {
        if (h.t < h.warn) break; // (the next in a train of them: not out yet)
        const rg = ringOf(boss.kind), dx = p.pos.x - h.x, dz = p.pos.z - h.z, d = Math.hypot(dx, dz) || 1;
        if (inRingGap(h, rg.opening, p.pos.x, p.pos.z)) break; // (in the bell's gap: it passes by)
        const towards = -(p.vel.x * dx + p.vel.z * dz) / d; // running in to meet it
        if (due(d - h.size, rg.speed + towards, rg.width / 2)) return true;
        break;
      }
      case 'wave': {
        const wv = (def.moves as FoundryMoves).wave, c = waveAt(boss.kind, h);
        const sx = h.axis === 1 ? -1 : 1, sz = h.axis === 3 ? -1 : 1, alongX = h.axis! < 2;
        const along = alongX ? p.pos.x * sx : p.pos.z * sz;
        const towards = -(alongX ? p.vel.x * sx : p.vel.z * sz);
        if (h.t >= h.warn && due(along - c, wv.speed + towards, wv.width / 2)) return true;
        break;
      }
      case 'hands': {
        // THE CARILLON's minute hand, sweeping low: over it.
        const hd = (def.moves as CarillonMoves).hands, r = Math.hypot(p.pos.x - h.x, p.pos.z - h.z);
        if (h.t < h.warn || r < hd.inner || r > hd.outer) break;
        const ahead = handAhead(boss, h, p, 'low');
        if (due(ahead * r, Math.abs(hd.low.speed) * (h.size || 1) * r + handClosing(h, p, hd.low.speed), hd.width / 2)) return true;
        break;
      }
      case 'spin': {
        const sp = (def.moves as StormMoves).spin, dx = p.pos.x - h.x, dz = p.pos.z - h.z, r = Math.hypot(dx, dz);
        if (r < sp.inner || r > sp.outer) break;
        const a0 = spinAngle(boss.kind, h), pa = Math.atan2(dz, dx);
        for (let k = 0; k < sp.arms; k++) {
          // How far round (radians) the arm still has to sweep to reach us.
          let ahead = pa - (a0 + (k * Math.PI * 2) / sp.arms);
          ahead = ((ahead % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          if (h.t >= h.warn && due(ahead * r, sp.speed * r, sp.width / 2)) return true;
        }
        break;
      }
    }
  }
  return false;
}

/**
 * Somewhere safe to stand near `p`: spots round it a few steps out, and the middle of
 * each of the arena's platforms (the STORMWING's), on safe ground (`ground`) and out of
 * every mark. The nearest wins. Null: nowhere better within reach.
 */
export function safeSpot(boss: Boss, p: Player, reaction: number, ground: (x: number, y: number, z: number) => boolean): Vec3 | null {
  const def = BOSSES[boss.kind], cands: Vec3[] = [];
  for (const r of [2.5, 5, 8, 12]) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + r;
      cands.push(v3(p.pos.x + Math.cos(a) * r, p.pos.y, p.pos.z + Math.sin(a) * r));
    }
  }
  // Inside a breaker's line (the middle of the temple), and high ground (the tide is coming).
  const bk = (def.moves as TideMoves).breaker;
  if (bk && boss.hazards.some((h) => h.kind === 'breaker')) {
    for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; cands.push(v3(Math.cos(a) * (bk.stop - 2.5), def.arena.floor, Math.sin(a) * (bk.stop - 2.5))); }
  }
  for (const [rx, ry, rz] of def.refuges ?? []) cands.push(v3(rx, ry, rz));
  // The STORMWING's platforms, and the bridges between them (halfway between two that are a bridge apart).
  const ps = def.arena.platforms ?? [];
  for (const q of ps) cands.push(v3(q.x, def.arena.floor, q.z));
  for (const a of ps) for (const c of ps) {
    if (a !== c && Math.hypot(a.x - c.x, a.z - c.z) < 15.5) cands.push(v3((a.x + c.x) / 2, def.arena.floor, (a.z + c.z) / 2));
  }
  let best: Vec3 | null = null, bd = Infinity;
  for (const c of cands) {
    const d = Math.hypot(c.x - p.pos.x, c.z - p.pos.z) + Math.abs(c.y - p.pos.y) * 3; // (climbing counts for more)
    if (d >= bd || inDanger(boss, c.x, c.y, c.z, reaction) || !ground(c.x, c.y, c.z)) continue;
    best = c; bd = d;
  }
  return best;
}

/** A teammate down within `range` m that this bot should go and pick up (the nearest), unless a teammate nearer to them is already on it. */
export function fallenAlly(players: Player[], p: Player, range = 30): Player | null {
  let best: Player | null = null, bd = range;
  for (const q of players) {
    if (q === p || !q.alive || q.downT <= 0 || !allies(p, q)) continue;
    if (q.reviveBy >= 0 && q.reviveBy !== p.id) continue; // someone is already picking them up
    const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
    // Another standing teammate closer to them goes instead.
    const closer = players.some((o) => o !== p && o !== q && o.alive && o.downT <= 0 && allies(o, q) && o.brain && Math.hypot(q.pos.x - o.pos.x, q.pos.z - o.pos.z) < d - 0.5);
    if (closer) continue;
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** Close enough to a downed teammate to hold USE and pick them up. */
export const canRevive = (p: Player, q: Player) => Math.hypot(q.pos.x - p.pos.x, q.pos.y - p.pos.y, q.pos.z - p.pos.z) < REVIVE.reach - 0.3;

/** Knocked down: crawl to the nearest teammate on their feet (they can pick it up sooner). */
export function crawlTo(players: Player[], p: Player): Vec3 | null {
  let best: Vec3 | null = null, bd = Infinity;
  for (const q of players) {
    if (q === p || !q.alive || q.downT > 0 || !allies(p, q)) continue;
    const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
    if (d < bd) { bd = d; best = q.pos; }
  }
  return best;
}

/**
 * Where to fight the boss from. With a gun: the FOUNDRY from a ring round its pit,
 * on the bot's own side of it (each bot a little apart); the STORMWING from the
 * middle platform. With melee, or fists: up to the boss while it is down
 * within reach (fists on the floor after a slam, the bird landed after a dive),
 * else as for a gun.
 */
export function standOff(boss: Boss, p: Player, melee: boolean): Vec3 {
  const def = BOSSES[boss.kind], floor = def.arena.floor;
  // The tide is in (or coming): fight from the nearest high ground above it.
  const td = (def.moves as TideMoves).tide;
  const tideUp = td && boss.hazards.find((h) => h.kind === 'tide' && h.t < h.warn + td.rise + td.hold);
  if (tideUp && def.refuges) {
    const dry = def.refuges.filter(([, ry]) => ry > tideUp.size + 0.25);
    const best = dry.sort((a, c) => Math.hypot(a[0] - p.pos.x, a[2] - p.pos.z) + Math.abs(a[1] - p.pos.y) * 3 - (Math.hypot(c[0] - p.pos.x, c[2] - p.pos.z) + Math.abs(c[1] - p.pos.y) * 3))[0];
    if (best) return v3(best[0] + ((p.id % 3) - 1) * 0.9, best[1], best[2] + (((p.id >> 1) % 3) - 1) * 0.9);
  }
  if (melee && boss.attack === 'recover') {
    if (def.moves.slam) {
      // The nearer fist, resting on the floor in front of it.
      const reach = (def.moves as FoundryMoves).slam.reach, l = fromBossFrame(boss, -3.7, 0, reach - 1.6), r = fromBossFrame(boss, 3.7, 0, reach - 1.6);
      const pick = Math.hypot(l.x - p.pos.x, l.z - p.pos.z) < Math.hypot(r.x - p.pos.x, r.z - p.pos.z) ? l : r;
      return v3(pick.x, floor, pick.z);
    }
    return v3(boss.pos.x, floor, boss.pos.z);
  }
  const ps = def.arena.platforms;
  if (ps) {
    // The middle platform: never charged, inside the reach of the arms of lightning and the tornado's
    // eye, and as near the bird circling overhead as anywhere. Each bot at its own corner of it, round the spire.
    const m = ps[0], k = m.half - 1.4, a = (p.id % 4) * (Math.PI / 2) + Math.PI / 4;
    return v3(m.x + Math.cos(a) * k * Math.SQRT2 * 0.85, floor, m.z + Math.sin(a) * k * Math.SQRT2 * 0.85);
  }
  // A ring round the pit, out of the slam's reach, on its own side (spread a little by id).
  const a = Math.atan2(p.pos.z - boss.pos.z, p.pos.x - boss.pos.x) + ((p.id % 5) - 2) * 0.12;
  const r = (def.arena.pit ?? 6) + 7.5; // (outside where the slam's fists come down)
  return v3(boss.pos.x + Math.cos(a) * r, floor, boss.pos.z + Math.sin(a) * r);
}

/**
 * Dodging what is aimed at this bot in particular: a lightning mark following it (run
 * one steady way while it follows; once it locks, straight away from it) and feathers
 * flying at it (a sidestep across their line), a jet of water after it (across it, the same way
 * round), and the TIDECALLER swimming at it through the flood (off its path). Null: nothing to dodge.
 */
export function dodge(boss: Boss, p: Player, reaction: number, ground: (x: number, y: number, z: number) => boolean): Vec3 | null {
  const def = BOSSES[boss.kind];
  const lt = (def.moves as StormMoves).lightning;
  const tryWay = (a: number, dist: number): Vec3 | null => {
    // That way, or the nearest way either side of it that is safe ground.
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI]) {
      const x = p.pos.x + Math.cos(a + off) * dist, z = p.pos.z + Math.sin(a + off) * dist;
      if (ground(x, p.pos.y, z) && ground(p.pos.x + Math.cos(a + off) * dist * 0.5, p.pos.y, p.pos.z + Math.sin(a + off) * dist * 0.5)) return v3(x, p.pos.y, z);
    }
    return null;
  };
  for (const h of boss.hazards) {
    if (h.kind !== 'bolt' || h.target !== p.id || noticed(h, reaction) < 0) continue;
    if (lt && h.t < h.warn - lt.lock) {
      // Still following: keep moving, always the same way round (so it has to chase).
      return tryWay(((p.id * 2.399) % (Math.PI * 2)) + h.id * 0.7, 6);
    }
    // Locked: away from the mark.
    return tryWay(Math.atan2(p.pos.z - h.z, p.pos.x - h.x), h.size + 2.5);
  }
  for (const h of boss.hazards) {
    // A jet of water chasing it: keep running, away from where it comes down (it is slower than a run).
    if (h.kind !== 'jet' || h.target !== p.id || noticed(h, reaction) < 0) continue;
    const lx = h.fx ?? h.x, lz = h.fz ?? h.z, d = Math.hypot(p.pos.x - lx, p.pos.z - lz);
    if (d > 6) continue;
    const side = p.id % 2 ? 0.5 : -0.5; // (a little to one side, so it does not run into a wall straight away)
    return tryWay(Math.atan2(p.pos.z - lz, p.pos.x - lx) + side, 6);
  }
  // The serpent swimming at it through the flood: off its path, to the side.
  if (boss.attack === 'glide' && boss.glide) {
    const g = boss.glide, k = Math.min(1, boss.attackT / g.dur);
    for (const ahead of [0.1, 0.25, 0.4]) {
      const at = glideAt(g, Math.min(1, k + ahead));
      if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) > 4.5) continue;
      return tryWay(Math.atan2(p.pos.z - at.z, p.pos.x - at.x), 5);
    }
  }
  for (const h of boss.hazards) {
    if (h.kind !== 'feather' || noticed(h, reaction) < 0) continue;
    const vx = h.vx ?? 0, vz = h.vz ?? 0, sp = Math.hypot(vx, vz) || 1;
    const dx = p.pos.x - h.x, dz = p.pos.z - h.z;
    const along = (dx * vx + dz * vz) / sp; // how far ahead of it we are
    const across = (dx * -vz + dz * vx) / sp; // and how far off its line
    if (along < 0 || along > 14 || Math.abs(across) > 1.3) continue;
    // Step off its line, on the side we are already on.
    const side = across >= 0 ? 1 : -1;
    return tryWay(Math.atan2(vx * side, -vz * side), 3);
  }
  return null;
}

/**
 * Is a shockwave or lava wave about to reach this bot (within `near` m)? Then it stands its
 * ground and jumps it: running on ahead of it only keeps it alongside, for longer than any jump.
 */
export function waveComing(boss: Boss, p: Player, near = 4): boolean {
  const def = BOSSES[boss.kind], floor = def.arena.floor;
  if (p.pos.y > floor + 1.2) return false;
  for (const h of boss.hazards) {
    if (h.kind === 'ring' && h.t >= h.warn) {
      const rg = ringOf(boss.kind), ahead = Math.hypot(p.pos.x - h.x, p.pos.z - h.z) - h.size;
      if (ahead > -rg.width && ahead < near && !inRingGap(h, rg.opening, p.pos.x, p.pos.z)) return true;
    } else if (h.kind === 'hands' && h.t >= h.warn) {
      // A clock hand about to pass: stand and jump it, or crouch under it.
      const r = Math.hypot(p.pos.x - h.x, p.pos.z - h.z), hd = (def.moves as CarillonMoves).hands;
      if (r < hd.inner) continue;
      if ((r <= hd.outer && handAhead(boss, h, p, 'low') * r < near) || (r <= hd.hourOuter && handAhead(boss, h, p, 'high') * r < near)) return true;
    } else if (h.kind === 'wave' && h.t >= h.warn) {
      const wv = (def.moves as FoundryMoves).wave, c = waveAt(boss.kind, h);
      const sx = h.axis === 1 ? -1 : 1, sz = h.axis === 3 ? -1 : 1;
      const ahead = (h.axis! < 2 ? p.pos.x * sx : p.pos.z * sz) - c;
      if (ahead > -wv.width && ahead < near) return true;
    }
  }
  return false;
}

/**
 * THE CARILLON's clock hands: how far round (radians) one still has to sweep to reach this
 * player (each turns its own way), or a little past them while it is passing (negative).
 */
function handAhead(boss: Boss, h: Hazard, p: Player, which: 'low' | 'high'): number {
  const hd = (BOSSES[boss.kind].moves as CarillonMoves).hands, ang = handAngles(boss.kind, h);
  const a = which === 'low' ? ang.low : ang.high, dir = Math.sign((which === 'low' ? hd.low : hd.high).speed) || 1;
  const pa = Math.atan2(p.pos.z - h.z, p.pos.x - h.x);
  let ahead = ((dir * (pa - a)) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  if (ahead > Math.PI * 1.9) ahead -= Math.PI * 2; // (just past: still going over)
  return ahead;
}

/** How fast (m/s) a player is moving round the tower towards a clock hand turning at `speed` (negative: away from it). */
function handClosing(h: Hazard, p: Player, speed: number): number {
  const pa = Math.atan2(p.pos.z - h.z, p.pos.x - h.x), dir = Math.sign(speed) || 1;
  // The hand moves round by +dir: towards it is round the other way.
  return -dir * (-Math.sin(pa) * p.vel.x + Math.cos(pa) * p.vel.z);
}

/** Should a bot crouch now? THE CARILLON's hour hand, sweeping at head height, is about to pass (or passing) over it. */
export function mustDuck(boss: Boss, p: Player, reaction: number): boolean {
  const hd = (BOSSES[boss.kind].moves as CarillonMoves).hands;
  if (!hd) return false;
  for (const h of boss.hazards) {
    if (h.kind !== 'hands' || h.t < h.warn || h.t - reaction < 0) continue;
    const r = Math.hypot(p.pos.x - h.x, p.pos.z - h.z);
    if (r < hd.inner || r > hd.hourOuter) continue;
    const ahead = handAhead(boss, h, p, 'high') * r, speed = Math.abs(hd.high.speed) * (h.size || 1) * r + Math.max(0, handClosing(h, p, hd.high.speed));
    if (ahead < speed * 0.45 + hd.width / 2 + 0.5 && ahead > -(hd.width / 2 + 0.6)) return true;
  }
  return false;
}
