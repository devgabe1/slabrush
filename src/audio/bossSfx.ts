import type { BossId } from '../config/boss';
import type { SoundId } from './sfx';

/**
 * Each boss's own sounds, so no two bosses sound alike. The voice, slam and hits are played with the boss's
 * stage (0, 1 or 2) as play()'s `param`: each later stage adds what has changed about it (the FOUNDRY's vents
 * open, the STORMWING's thunder rolls in, THE CARILLON slows then races, the TIDECALLER's water rises).
 * Its moves' own sounds are chosen by the move in app.ts (handleEvents), as each move belongs to one boss.
 */
export interface BossSounds {
  /** A move winding up: its voice (stage as param). */
  voice: SoundId;
  /** Something of its body hitting the floor: fists, a landing, a bite (stage as param). Absent: it never slams. */
  slam?: SoundId;
  /** A shot into its body, and into a weak spot (stage as param). */
  hit: SoundId;
  weak: SoundId;
  /** Starting its second stage, and its third. */
  stage: [SoundId, SoundId];
  /** Beaten. */
  down: SoundId;
}

export const BOSS_SFX: Record<BossId, BossSounds> = {
  foundry: { voice: 'bossgrowl', slam: 'bossslam', hit: 'foundryhit', weak: 'foundryweak', stage: ['foundrymeltdown', 'foundrycore'], down: 'foundryfall' },
  stormwing: { voice: 'stormcry', slam: 'stormland', hit: 'stormhit', weak: 'stormweak', stage: ['stormthunderhead', 'stormeye'], down: 'stormfall' },
  carillon: { voice: 'clockwork', hit: 'carillonhit', weak: 'carillonweak', stage: ['carillontock', 'carillonmidnight'], down: 'carillonfall' },
  tidecaller: { voice: 'serpentroar', slam: 'jawsnap', hit: 'tidehit', weak: 'tideweak', stage: ['tidehigh', 'tidemaelstrom'], down: 'tidefall' },
};

/** The sound a stage change plays: `stage` is the stage starting (1 or 2). */
export const stageSound = (kind: BossId, stage: number): SoundId => BOSS_SFX[kind].stage[Math.max(1, Math.min(2, stage)) - 1];

/** Fewest milliseconds between two of a boss's hit sounds: a team on automatics would otherwise be a wall of noise. */
export const BOSS_HIT_GAP = 70;
