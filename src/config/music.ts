import type { BossId } from './boss';

// Soundtrack tuning. The music is composed while it plays (src/audio/composer.ts)
// and synthesised like every other sound (src/audio/music.ts): no audio files.

export const MUSIC = {
  /** Default music volume, 0..1, on top of the master volume. */
  volume: 0.4,
  /** Tempo range of a battle song, in quarter notes per minute. */
  matchBpm: [104, 148] as const,
  /** Tempo range of a menu song: slower, mostly ambient. */
  menuBpm: [72, 96] as const,
  /** Seconds of near silence between two songs, so one never runs into the next like a loop. */
  gap: [6, 18] as const,
  /** A battle song stops adding sections once it is this long, in seconds. */
  matchLength: [150, 270] as const,
  /** A menu song's length, in seconds. */
  menuLength: [110, 200] as const,
  /** Seconds a song takes to fade out when the mood changes (menu to match and back). */
  fade: 1.4,
  /** Seconds a song takes to fade in. */
  fadeIn: 2.5,
  /** Seconds the music takes to go quiet when the game's tab is hidden, and to come back when it is shown again. */
  awayFade: 0.3,
  backFade: 1.2,
  /**
   * Lowest guitar string of each tuning a song may use, as a MIDI note: drop D,
   * drop C#, drop C and a seven-string B. Low on purpose (keep it low-pitched).
   */
  tunings: [38, 37, 36, 35] as const,
  /** How hard the rhythm guitars are driven into the distortion (pre-gain). */
  rhythmDrive: 22,
  /** The lead guitar's drive: less than the rhythm, so its melody stays readable. */
  leadDrive: 9,
  /** Seconds of reverb tail. */
  reverb: 2.6,
};

/**
 * A boss's theme song. Each boss's theme is written by its own writer
 * (src/audio/bossThemes.ts: its riffs, drums, form and sound); these are the
 * settings it is written in. `motif` seeds the parts that make the theme
 * recognisable (riffs, progressions, melody), the same every fight; the
 * arrangement comes from each song's own seed.
 */
export interface BossTheme {
  /** The song's name, shown in the jukebox (translated where shown). */
  title: string;
  /** Seed of the fixed part: riffs, progressions, melody. */
  motif: number;
  /** Lowest guitar string, as a MIDI note (one of `tunings`). */
  root: number;
  /** Scale: a key of the composer's MODES. */
  mode: 'aeolian' | 'phrygian' | 'dorian' | 'harmonic' | 'phrygianDominant';
  /** Quarter notes per minute. */
  bpm: number;
  /** Sixteenths per bar: 16 is 4/4, 14 is 7/8, 12 is 3/4. */
  steps: 16 | 14 | 12;
}

/** Every boss has its own theme, played through its fight (and in the gauntlet, through its round). */
export const BOSS_THEMES: Record<BossId, BossTheme> = {
  // Industrial, in a seven-string B and phrygian: hammer blows, an anvil, silence between the hits.
  foundry: { title: 'THE MOLTEN HAMMER', motif: 0x5ab0f0, root: 35, mode: 'phrygian', bpm: 100, steps: 16 },
  // Fast, in 7/8 and harmonic minor: tremolo picking over blast beats, and the wind.
  stormwing: { title: 'EYE OF THE GALE', motif: 0x57e4a1, root: 38, mode: 'harmonic', bpm: 150, steps: 14 },
  // A 3/4 dance of the dead in phrygian dominant: a ticking clock, ringing bells, thirteen tolls.
  carillon: { title: 'THE THIRTEENTH HOUR', motif: 0xca1170, root: 36, mode: 'phrygianDominant', bpm: 138, steps: 12 },
  // Doom: slow chords swelling like the sea, waves, a siren's call.
  tidecaller: { title: 'UNDERTOW', motif: 0x71dec0, root: 37, mode: 'aeolian', bpm: 70, steps: 16 },
};
