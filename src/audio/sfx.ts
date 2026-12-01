import type { WeaponId } from '../config/weapons';
import type { Vec3 } from '../core/vec';

// Every sound is synthesized with the Web Audio API: oscillator sweeps for
// tone, filtered noise bursts for body. No audio files.
//
// Voicing rules. The first version was shrill, the second muffled; this is the
// middle, leaning warm:
//   - everything goes through a master low-pass at 6.5 kHz: presence stays, sizzle goes
//   - noise is lightly pre-softened and shaped with LOW-pass filters: thump, not hiss
//   - guns are a low noise body + a sub thump + a short knock, plus a small,
//     quiet snap around 2-3 kHz so they cut through instead of sounding boxed in
//   - harsh waveforms (square, sawtooth) get their own low-pass per note
//   - feedback blips (hit, pickup, UI) sit between 400 and 1200 Hz, on soft waves

/** Every weapon id is also a sound id: its firing sound. */
export type SoundId =
  | WeaponId | 'explosion'
  | 'hit' | 'headshot' | 'kill' | 'killmark' | 'hurt' | 'death'
  | 'jump' | 'land' | 'step' | 'walljump' | 'slide'
  | 'pickup' | 'throw' | 'empty' | 'thud' | 'respawn' | 'runstart' | 'checkpoint' | 'finish' | 'newbest' | 'ui' | 'pad' | 'tele' | 'snap' | 'hiss'
  | 'splash' | 'cut' | 'splat' | 'uppercut' | 'bell' | 'party' | 'confetti'
  | 'grab' | 'drop' | 'fling'
  | 'boom' | 'smash'
  | 'catch' | 'reflect'
  | 'block' | 'lunge' | 'homerun' | 'slam'
  | 'wallrun'
  | 'kicharge' | 'kiblastoff' | 'kiroar' | 'kifizzle'
  | 'sixboom'
  | 'broomoff' | 'broomwind'
  | 'bikeoff' | 'bikeengine' | 'wheelie' | 'wheeliedown' | 'bikecrash'
  | 'bossgrowl' | 'bossslam' | 'bossthrow' | 'bossimpact' | 'bosswave' | 'bossburn' | 'bossslag'
  | 'foundryhit' | 'foundryweak' | 'foundrymeltdown' | 'foundrycore' | 'foundryfall'
  | 'stormcry' | 'stormdive' | 'stormfeathers' | 'thunder' | 'stormcharge' | 'stormgust'
  | 'stormland' | 'stormhit' | 'stormweak' | 'stormthunderhead' | 'stormeye' | 'stormfall'
  | 'clockwork' | 'cogroll' | 'pendulumswing'
  | 'carillonhit' | 'carillonweak' | 'carillontock' | 'carillonmidnight' | 'carillonfall'
  | 'serpentroar' | 'geyser' | 'tiderise' | 'whirlpool' | 'bigsplash'
  | 'jawsnap' | 'tidehit' | 'tideweak' | 'tidehigh' | 'tidemaelstrom' | 'tidefall';

type Synth = (s: Sfx, out: AudioNode, t: number) => void;

// Three knobs for the overall character. Raise them for a sharper mix, lower for a duller one.
const MASTER_CUTOFF = 6500; // Hz, final low-pass (was 3800 when it sounded muffled)
const BRIGHT = 1.4; // multiplier on every gun's blast brightness
const SNAP = 0.22; // loudness of the gunshot snap relative to the shot (0 = none)
const SNAP_HZ = 2600;
// How far positional sounds (other players' shots, steps, explosions) carry.
/**
 * Per-sound volume (1 = as synthesized). The NEEDLE and the VERDICT are driven
 * into hard saturation, so their character does not change with level: this
 * only sets how loud they are. They were at 1.6 and that was too much.
 */
// HECKLER pulses come ten times a second, so they sit below the rest.
export const SOUND_VOLUME: Partial<Record<SoundId, number>> = { needle: 0.8, verdict: 0.8, heckler: 0.6 };
const HEAR_NEAR = 12; // metres at full volume
const HEAR_FALLOFF = 1; // higher = fades faster with distance

/**
 * A gunshot. `cut` = how bright the blast is (Hz), `dur` = how long it rings,
 * `low` = pitch of the thump (lower = bigger gun).
 */
function gun(s: Sfx, o: AudioNode, t: number, cut: number, dur: number, vol: number, low: number): void {
  s.noise(o, t, 'lowpass', cut * BRIGHT, Math.max(90, cut * 0.12), dur, vol);
  s.tone(o, t, 'sine', low * 1.9, low * 0.5, Math.min(dur, 0.36), vol * 0.9);
  s.tone(o, t, 'triangle', low * 3.2, low, 0.05, vol * 0.4);
  s.noise(o, t, 'bandpass', SNAP_HZ, SNAP_HZ * 0.7, 0.035, vol * SNAP, 1.2); // the snap
}
/** Something swung or thrown through the air. */
function whoosh(s: Sfx, o: AudioNode, t: number, f0: number, f1: number, dur: number, vol: number): void {
  s.noise(o, t, 'bandpass', f0, f1, dur, vol, 0.9);
}

/** Sparks: `n` tiny sharp clicks at random moments within `dur`, each a few milliseconds of bright noise. */
function crackle(s: Sfx, o: AudioNode, t: number, dur: number, n: number, vol: number): void {
  for (let k = 0; k < n; k++) {
    s.noise(o, t + Math.random() * dur, 'bandpass', 2600 + Math.random() * 2000, 1800, 0.012, vol * (0.5 + Math.random() * 0.5), 1.2); // audio only
  }
}

/** A bell's stroke at `f` Hz (THE CARILLON): an inharmonic FM ring with a hum an octave under it. */
function bellStroke(s: Sfx, o: AudioNode, t: number, f: number, dur: number, vol: number): void {
  s.fm(o, t, f, f, 1.4, 3, 0.4, dur, vol);
  s.tone(o, t, 'sine', f * 0.5, f * 0.5, dur * 1.3, vol * 0.8);
}

const SOUNDS: Record<SoundId, Synth> = {
  fists: (s, o, t) => whoosh(s, o, t, 420, 190, 0.12, 0.6),

  // ------------------------------------------------------------- pistols
  rivet: (s, o, t) => gun(s, o, t, 1900, 0.13, 0.7, 95),
  pepper: (s, o, t) => gun(s, o, t, 2100, 0.07, 0.5, 118),
  magnate: (s, o, t) => gun(s, o, t, 1500, 0.36, 1.0, 62),
  gambler: (s, o, t) => {
    gun(s, o, t, 1700, 0.17, 0.75, 88);
    s.tone(o, t + 0.05, 'triangle', 620, 620, 0.05, 0.14); // a coin, somewhere
    s.tone(o, t + 0.1, 'triangle', 830, 830, 0.08, 0.14);
  },

  // ---------------------------------------------------------- automatics
  chatter: (s, o, t) => gun(s, o, t, 1700, 0.08, 0.55, 104),
  hornet: (s, o, t) => gun(s, o, t, 2000, 0.045, 0.38, 132),
  ledger: (s, o, t) => gun(s, o, t, 1600, 0.15, 0.75, 84),
  kingpin: (s, o, t) => gun(s, o, t, 1500, 0.055, 0.5, 78),

  // ------------------------------------------------------------ shotguns
  slab: (s, o, t) => {
    gun(s, o, t, 1300, 0.42, 1.0, 58);
    s.tone(o, t + 0.32, 'triangle', 150, 110, 0.05, 0.16); // pump
    s.tone(o, t + 0.42, 'triangle', 200, 140, 0.05, 0.16);
  },
  twins: (s, o, t) => gun(s, o, t, 1100, 0.62, 1.3, 45),

  // ----------------------------------------------------------- precision
  needle: (s, o, t) => { // a heavy-magnum bolt-action sniper, in the classic tactical-shooter style
    // Everything but the bolt goes through hard saturation: that is what makes
    // it bark instead of pop, and sound far louder than its peak.
    const hot = s.drive(o, 4.5);
    // The crack: the supersonic round, a vicious bright snap.
    s.noise(hot, t, 'bandpass', 3800, 2200, 0.05, 1.6, 0.9);
    s.noise(hot, t, 'highpass', 2600, 1600, 0.03, 1.0);
    // The bark: a big mid-range punch, then the boom under it.
    s.tone(hot, t, 'sawtooth', 420, 90, 0.12, 1.2);
    s.noise(hot, t, 'lowpass', 3000, 110, 0.9, 1.9);
    s.tone(hot, t, 'sine', 110, 30, 0.8, 1.8); // the sub you feel
    s.tone(o, t, 'sine', 62, 28, 0.6, 0.9); // clean low end under the grit
    // The tail: the shot slamming off walls and rolling away across the map.
    for (const [d, v] of [[0.09, 0.7], [0.2, 0.5], [0.34, 0.34], [0.52, 0.2], [0.75, 0.1]] as const) {
      s.noise(hot, t + d, 'lowpass', 1100, 140, 0.35, v);
    }
    // The bolt, cycled once the rifle comes down: back... and forward.
    for (const [d, f] of [[0.68, 1300], [0.86, 1050]] as const) {
      s.noise(o, t + d, 'bandpass', f * 2, f, 0.05, 0.4, 4);
      s.tone(o, t + d, 'triangle', f, f * 0.6, 0.045, 0.22);
    }
    s.tone(o, t + 0.88, 'sine', 180, 120, 0.07, 0.25); // the bolt seating home
  },
  bouncer: (s, o, t) => {
    s.tone(o, t, 'sine', 180, 540, 0.12, 0.5);
    s.tone(o, t + 0.06, 'triangle', 540, 250, 0.17, 0.32);
    s.noise(o, t, 'lowpass', 1200, 300, 0.06, 0.3);
  },
  verdict: (s, o, t) => { // the railgun: the NEEDLE's punch made of synth, a flat wall of sound, then cut dead
    const CUT = 0.3, HIT = 0.04; // the impact dives for 40 ms; after that NOTHING changes until the cut
    const len = CUT + 0.05; // every held layer outlasts the gate
    const cut = s.gate(o, t, CUT);
    const hot = s.drive(cut, 6); // hard drive pins the level flat
    // Impact (first 40 ms only): the crack and a pitch dive, like the sniper's report.
    s.noise(hot, t, 'bandpass', 4600, 2400, 0.05, 1.4, 0.9);
    s.tone(hot, t, 'sawtooth', 900, 220, HIT, 1.0);
    s.fm(hot, t, 1500, 330, 1.41, 8, 4, HIT, 0.8);
    // The wall: constant pitch, constant brightness, constant level, all held until the gate.
    // (A falling pitch sounds like falling volume, so nothing here moves.)
    const at = t + HIT * 0.6; // slides in under the end of the impact
    s.tone(hot, at, 'sawtooth', 220, 220, len, 0.85, true); // the bark, sustained
    s.noise(hot, at, 'lowpass', 2600, 2600, len, 1.2, 0.7, true); // the roar
    s.tone(hot, at, 'sine', 55, 55, len, 1.4, true); // the sub, driven
    s.tone(cut, at, 'sine', 55, 55, len, 0.7, true); // and clean underneath
    s.fm(hot, at, 330, 330, 1.41, 4, 4, len, 0.85, true); // metallic synth body
    s.fm(hot, at, 660, 660, 2.0, 3, 3, len, 0.45, true);
    s.tone(hot, at, 'square', 1320, 1320, len, 0.3, true); // the laser edge
    s.fm(cut, at, 1760, 1760, 3.5, 2.5, 2.5, len, 0.2, true); // a high synthetic ring
  },
  stapler: (s, o, t) => {
    s.tone(o, t, 'triangle', 300, 105, 0.08, 0.65);
    s.noise(o, t, 'lowpass', 1400, 280, 0.07, 0.5);
  },

  // ---------------------------------------------------------- explosives
  postman: (s, o, t) => {
    whoosh(s, o, t, 200, 1100, 0.46, 0.7);
    s.tone(o, t, 'sine', 68, 150, 0.32, 0.65);
  },
  bigone: (s, o, t) => {
    whoosh(s, o, t, 140, 650, 0.8, 0.9);
    s.tone(o, t, 'sine', 44, 105, 0.6, 0.9);
  },
  lobber: (s, o, t) => {
    s.tone(o, t, 'sine', 200, 60, 0.16, 0.85);
    s.noise(o, t, 'lowpass', 650, 180, 0.11, 0.5);
  },
  pinata: (s, o, t) => {
    s.tone(o, t, 'sine', 220, 70, 0.15, 0.8);
    s.noise(o, t, 'lowpass', 700, 200, 0.1, 0.45);
    [330, 415, 494].forEach((f, i) => s.tone(o, t + 0.04 + i * 0.045, 'triangle', f, f, 0.06, 0.13));
  },
  pineapple: (s, o, t) => {
    s.tone(o, t, 'triangle', 900, 760, 0.07, 0.18); // the pin
    whoosh(s, o, t + 0.03, 350, 900, 0.2, 0.42);
  },
  clinger: (s, o, t) => {
    whoosh(s, o, t, 350, 850, 0.15, 0.38);
    s.tone(o, t + 0.1, 'triangle', 600, 600, 0.05, 0.18);
    s.tone(o, t + 0.2, 'triangle', 760, 760, 0.05, 0.18);
  },
  potato: (s, o, t) => {
    whoosh(s, o, t, 300, 800, 0.2, 0.45);
    s.tone(o, t, 'sine', 170, 110, 0.1, 0.3);
  },

  // --------------------------------------------------------------- melee
  shiv: (s, o, t) => whoosh(s, o, t, 1800, 3400, 0.07, 0.34),
  slugger: (s, o, t) => {
    whoosh(s, o, t, 220, 700, 0.2, 0.7);
    s.tone(o, t, 'sine', 105, 55, 0.12, 0.35);
  },
  banhammer: (s, o, t) => {
    whoosh(s, o, t, 130, 480, 0.4, 1.0);
    s.tone(o, t, 'sine', 72, 36, 0.36, 0.8);
  },
  fish: (s, o, t) => { // a wet slap
    s.noise(o, t, 'lowpass', 1500, 280, 0.09, 0.7);
    s.tone(o, t, 'sine', 300, 135, 0.1, 0.45);
    s.tone(o, t + 0.03, 'triangle', 170, 260, 0.09, 0.25);
  },

  // --------------------------------------------------------------- weird
  zapper: (s, o, t) => {
    s.tone(o, t, 'sawtooth', 96, 84, 0.06, 0.34);
    s.tone(o, t, 'triangle', 700, 440, 0.05, 0.07);
  },
  toaster: (s, o, t) => {
    whoosh(s, o, t, 480, 880, 0.1, 0.42);
    s.tone(o, t, 'sine', 74, 66, 0.09, 0.3);
  },
  icebox: (s, o, t) => {
    s.tone(o, t, 'sine', 520, 290, 0.11, 0.3);
    s.noise(o, t, 'bandpass', 900, 600, 0.06, 0.2, 2);
  },
  reeler: (s, o, t) => {
    s.tone(o, t, 'triangle', 240, 115, 0.13, 0.55);
    s.noise(o, t, 'lowpass', 900, 190, 0.16, 0.45);
  },
  gust: (s, o, t) => {
    whoosh(s, o, t, 150, 1500, 0.58, 1.1);
    s.tone(o, t, 'sine', 50, 122, 0.34, 0.6);
  },
  swapper: (s, o, t) => {
    s.tone(o, t, 'sine', 300, 820, 0.16, 0.4);
    s.tone(o, t + 0.08, 'triangle', 820, 240, 0.22, 0.32);
  },

  // --------------------------------------------------------------- traps
  snapper: (s, o, t) => whoosh(s, o, t, 320, 800, 0.16, 0.4),
  popper: (s, o, t) => whoosh(s, o, t, 320, 800, 0.16, 0.4),
  stinker: (s, o, t) => whoosh(s, o, t, 320, 800, 0.16, 0.4),
  sentry: (s, o, t) => gun(s, o, t, 1800, 0.07, 0.5, 110), // also the sound of it firing
  snap: (s, o, t) => { // jaws closing
    s.tone(o, t, 'triangle', 900, 300, 0.05, 0.6);
    s.noise(o, t, 'bandpass', 2400, 900, 0.07, 0.6, 1.5);
    s.tone(o, t + 0.02, 'sine', 160, 70, 0.12, 0.6);
  },
  hiss: (s, o, t) => s.noise(o, t, 'bandpass', 2600, 1500, 1.2, 0.45, 0.8),

  // ------------------------------------------------------- melee powers
  splash: (s, o, t) => { // FISH hit: a big splash of water
    // The slap: a fat wet impact, broad and soft.
    s.noise(o, t, 'lowpass', 5200, 900, 0.12, 1.1);
    s.tone(o, t, 'sine', 140, 70, 0.1, 0.6);
    // The water itself flying out: a hissy "shhhh" that closes down as it falls.
    s.noise(o, t + 0.015, 'bandpass', 3200, 700, 0.45, 0.85, 0.6);
    s.noise(o, t + 0.03, 'highpass', 4000, 2200, 0.3, 0.3);
    // A low slosh as the bulk of it lands.
    s.noise(o, t + 0.12, 'lowpass', 700, 180, 0.3, 0.55);
    s.tone(o, t + 0.1, 'sine', 170, 320, 0.12, 0.3); // the "glug"
    // Droplets raining back down: little rising plinks (that is how drops sound).
    for (let k = 0; k < 14; k++) {
      const at = t + 0.12 + Math.random() * 0.55, f = 900 + Math.random() * 1900; // audio only, not gameplay
      s.tone(o, at, 'sine', f, f * 1.7, 0.03 + Math.random() * 0.03, 0.06 + Math.random() * 0.08);
    }
  },
  party: (s, o, t) => { // PINATA bursting: a party popper, a horn, a fanfare and maracas
    // The popper: a bright crack and a puff of air.
    s.noise(o, t, 'bandpass', 3000, 1500, 0.05, 1.0, 1.2);
    s.tone(o, t, 'triangle', 700, 300, 0.06, 0.5);
    // A party horn: a wobbly, buzzy "bweeeee" that rises, then droops at the end.
    s.tone(o, t + 0.05, 'sawtooth', 520, 700, 0.42, 0.42);
    s.tone(o, t + 0.05, 'square', 523, 703, 0.42, 0.18);
    s.tone(o, t + 0.47, 'sawtooth', 700, 420, 0.16, 0.3);
    // A little major-key fanfare on top: da-da-da-DAAA.
    [[523, 0.06], [659, 0.15], [784, 0.24], [1047, 0.33]].forEach(([f, d], i) => {
      s.tone(o, t + d, 'triangle', f, f, i === 3 ? 0.5 : 0.11, 0.32);
      s.tone(o, t + d, 'sine', f * 2, f * 2, i === 3 ? 0.35 : 0.08, 0.1); // a bit of sparkle
    });
    // Maracas: shaka-shaka-shaka.
    for (let k = 0; k < 6; k++) s.noise(o, t + 0.1 + k * 0.09, 'highpass', 6000, 4500, 0.05, 0.28, 0.8);
    // And a few kazoo-ish "toots" to finish it off.
    [[0.62, 784], [0.72, 988]].forEach(([d, f]) => s.tone(o, t + d, 'square', f, f, 0.08, 0.14));
  },
  confetti: (s, o, t) => { // a PINATA bomblet: a little festive pop, each on its own note
    // Notes of one happy chord (C major, over two octaves), picked at random, so
    // six bomblets going off together sound like a celebration, not six bangs.
    const notes = [523, 659, 784, 1047, 1319, 1568];
    const f = notes[Math.floor(Math.random() * notes.length)]; // audio only, not gameplay
    s.noise(o, t, 'bandpass', 3400, 1600, 0.04, 0.8, 1.3); // popper crack
    s.tone(o, t, 'triangle', f, f, 0.16, 0.34); // its note
    s.tone(o, t + 0.04, 'triangle', f * 1.5, f * 1.5, 0.12, 0.2); // and the fifth above it: ta-DA
    s.tone(o, t, 'sine', f * 2, f * 2, 0.09, 0.1); // sparkle
    s.tone(o, t + 0.02, 'square', f / 2, f * 0.62, 0.12, 0.12); // a short squeak of party blower
    s.noise(o, t + 0.05, 'highpass', 6000, 4500, 0.06, 0.2, 0.8); // a shake of the maracas
  },
  cut: (s, o, t) => { // SHIV: a thin slice that opens a wound
    s.noise(o, t, 'bandpass', 3200, 2000, 0.06, 0.45, 2);
    s.tone(o, t + 0.03, 'triangle', 300, 140, 0.1, 0.2);
  },
  splat: (s, o, t) => { // SLUGGER: someone meets a wall at speed
    s.tone(o, t, 'sine', 140, 40, 0.3, 1.1);
    s.noise(o, t, 'lowpass', 1400, 120, 0.25, 1.0);
    s.tone(o, t + 0.04, 'triangle', 420, 120, 0.12, 0.35);
  },
  bell: (s, o, t) => { // BANHAMMER hit: a great church bell, tolling for whoever was hit
    // A bell's overtones are not harmonic: hum, strike note, minor-third "tierce",
    // fifth, nominal (the octave) and a few high partials, the low ones ringing
    // longest. Each partial has a slightly detuned twin, so the toll beats and
    // shimmers as it dies away, like a big cast bell.
    const f = 98; // strike note (G2): a large tower bell
    const partials: [ratio: number, vol: number, dur: number][] = [
      [0.5, 0.42, 13], // hum, the last thing you hear
      [1, 0.4, 11], // prime / strike note
      [1.19, 0.3, 8.5], // tierce: the minor third that makes it sound like a bell
      [1.5, 0.16, 6], // quint
      [2, 0.34, 7.5], // nominal
      [2.51, 0.13, 3.2],
      [2.66, 0.12, 2.8],
      [3.01, 0.13, 2.4],
      [4.07, 0.09, 1.6],
      [5.15, 0.06, 1.1],
      [6.27, 0.04, 0.8],
    ];
    for (const [ratio, vol, dur] of partials) {
      s.tone(o, t, 'sine', f * ratio, f * ratio * 0.9995, dur, vol);
      s.tone(o, t, 'sine', f * ratio + 0.35 + ratio * 0.3, f * ratio + 0.35 + ratio * 0.3, dur * 0.9, vol * 0.6); // the beat
    }
    // The clapper striking bronze: a bright metallic clang that dies at once.
    s.noise(o, t, 'bandpass', 3400, 1800, 0.09, 0.55, 3);
    s.tone(o, t, 'triangle', 1960, 1940, 0.25, 0.14);
    s.tone(o, t, 'sine', 70, 49, 0.35, 0.5); // and the weight of it
  },
  uppercut: (s, o, t) => { // FISTS: the third hit of a combo
    s.noise(o, t, 'lowpass', 1600, 300, 0.12, 0.9);
    s.tone(o, t, 'sine', 110, 260, 0.18, 0.8);
    s.tone(o, t + 0.06, 'triangle', 660, 990, 0.12, 0.22);
  },

  // --------------------------------------------------------------- world
  explosion: (s, o, t) => {
    s.noise(o, t, 'lowpass', 2200, 45, 1.15, 1.4);
    s.noise(o, t, 'bandpass', 1800, 700, 0.12, 0.3); // the crack at the front of the blast
    s.tone(o, t, 'sine', 62, 20, 0.95, 1.3);
    s.tone(o, t, 'triangle', 130, 40, 0.25, 0.5);
  },
  hit: (s, o, t) => s.tone(o, t, 'triangle', 620, 440, 0.05, 0.32),
  // A headshot: a crunch, then a hard metallic ping (an inharmonic FM ratio, so it rings like a
  // struck plate, not a note) over a short knock. Unlike any other hit blip, and still under 1.3 kHz.
  headshot: (s, o, t) => {
    s.noise(o, t, 'bandpass', 1500, 700, 0.045, 0.5, 2.5); // the crunch
    s.tone(o, t, 'sine', 210, 90, 0.08, 0.5); // the knock
    s.fm(o, t + 0.008, 1240, 1180, 2.76, 2.2, 0.15, 0.32, 0.3); // the ping
    s.tone(o, t + 0.008, 'sine', 620, 610, 0.22, 0.14); // its body, an octave down
  },
  kill: (s, o, t) => {
    s.tone(o, t, 'triangle', 440, 440, 0.07, 0.28);
    s.tone(o, t + 0.07, 'triangle', 660, 660, 0.13, 0.28);
  },
  // The kill mark: a heavy stamp, then a rising run of bell notes, one per kill this round
  // (s.param = the count, 1 to KILLMARK.max), each kill's last note higher. The fifth adds a
  // sub drop, a high octave and sparks: the big one.
  killmark: (s, o, t) => {
    const n = Math.max(1, Math.min(5, Math.round(s.param) || 1));
    s.noise(o, t, 'lowpass', 1100, 140, 0.1, 0.6); // the stamp
    s.tone(o, t, 'sine', 170, 48, 0.24, 0.75);
    const steps = [0, 3, 7, 10, 12]; // a minor-seventh climb, in semitones over the root
    const root = 294; // Hz (D4)
    for (let k = 0; k < n; k++) {
      const f = root * 2 ** (steps[k] / 12);
      const at = t + 0.03 + k * 0.055;
      const last = k === n - 1;
      s.fm(o, at, f, f, 3.5, 1.4, 0.2, last ? 0.55 : 0.18, last ? 0.26 : 0.16); // bell
      s.tone(o, at, 'triangle', f / 2, f / 2, last ? 0.4 : 0.12, last ? 0.2 : 0.1); // its weight
    }
    if (n >= 5) {
      const end = t + 0.03 + 4 * 0.055;
      s.tone(o, t, 'sine', 90, 34, 0.7, 0.7); // the drop
      s.fm(o, end + 0.06, root * 2, root * 2, 2, 1, 0.1, 0.8, 0.14); // the octave, held
      crackle(s, o, end, 0.35, 10, 0.18);
    }
  },
  hurt: (s, o, t) => {
    s.tone(o, t, 'sawtooth', 150, 65, 0.17, 0.5);
    s.noise(o, t, 'lowpass', 600, 160, 0.1, 0.4);
  },
  death: (s, o, t) => s.tone(o, t, 'sawtooth', 220, 35, 0.6, 0.55),
  jump: (s, o, t) => {
    s.tone(o, t, 'sine', 150, 235, 0.09, 0.2);
    s.noise(o, t, 'lowpass', 500, 250, 0.06, 0.1);
  },
  walljump: (s, o, t) => {
    s.tone(o, t, 'triangle', 210, 360, 0.1, 0.32);
    s.noise(o, t, 'lowpass', 700, 300, 0.08, 0.22);
  },
  // ----------------------------------------------------------- legendary
  // MONOLOGUE: the beam throbs (one pulse every quarter second while it is on),
  // seizes with a rising wobble, lets go with a falling one.
  tirade: (s, o, t) => gun(s, o, t, 2300, 0.035, 0.4, 150), // one round of ~55 a second: together, a buzzsaw roar
  heckler: (s, o, t) => { // one megaphone pulse: a crackly feedback squeal over a distorted buzz
    const hot = s.drive(o, 3);
    s.tone(hot, t, 'square', 330, 300, 0.11, 0.3);
    s.tone(hot, t, 'sawtooth', 660, 640, 0.09, 0.18);
    s.fm(o, t, 2900, 3150, 1.01, 0.4, 0.4, 0.1, 0.08); // the feedback whine
    s.noise(hot, t, 'bandpass', 1800, 1400, 0.1, 0.25, 1.5); // crackle
  },
  // JETHAMMER: the rocket roars in overlapping pulses; the sound barrier is a
  // deep double crack; running someone down is a sickening low clang.
  jethammer: (s, o, t) => {
    s.noise(o, t, 'lowpass', 520, 300, 0.16, 0.55);
    s.tone(o, t, 'sawtooth', 58, 52, 0.15, 0.22);
  },
  boom: (s, o, t) => {
    s.noise(o, t, 'lowpass', 1400, 70, 0.7, 1.1);
    s.tone(o, t, 'sine', 70, 28, 0.7, 0.9);
    s.noise(o, t + 0.09, 'lowpass', 900, 60, 0.5, 0.7);
  },
  smash: (s, o, t) => {
    s.tone(o, t, 'sine', 140, 38, 0.4, 0.95);
    s.tone(o, t, 'triangle', 330, 180, 0.25, 0.3);
    s.noise(o, t, 'lowpass', 1600, 120, 0.3, 0.8);
  },
  // KI BLAST, modelled on a reference clip's three parts. Gathering: a whining band of rushing
  // energy that climbs (about 1.1 to 2 kHz) over a low hum, swelling as it fills. Each charge event
  // plays a short overlapping stretch of it (play()'s `param` = how full), so it is one continuous,
  // rising sound, not pulses. Released: a deep thump. The beam: a broad, roaring rush with a
  // resonance wandering through the mids and air on top, again in overlapping stretches.
  kiblast: (s, o, t) => s.tone(o, t, 'sine', 70, 70, 0.05, 0.01), // (unused: the weapon has no ordinary shot)
  kicharge: (s, o, t) => {
    const p = s.param, p2 = Math.min(1, p + 0.1), D = 0.3;
    const g = s.swell(o, t, D, 0.08);
    const f0 = 1100 + p * 900, f1 = 1100 + p2 * 900;
    const loud = 0.45 + p * 0.55;
    s.noise(g, t, 'bandpass', f0, f1, D, 2.2 * loud, 9, true); // the whine: a narrow band of rushing noise
    s.noise(g, t, 'bandpass', f0 * 1.5, f1 * 1.5, D, 0.7 * loud, 10, true); // a shimmer above it
    s.tone(g, t, 'sine', f0, f1, D, 0.035 * loud, true); // two close partials beating in it
    s.tone(g, t, 'sine', f0 * 1.013, f1 * 1.013, D, 0.03 * loud, true);
    s.tone(g, t, 'sawtooth', 140 + p * 100, 140 + p2 * 100, D, 0.08 + p * 0.08, true); // the hum under it
    s.noise(g, t, 'bandpass', 3000, 3000, D, 0.25 * loud, 1.5, true); // air
  },
  kiblastoff: (s, o, t) => {
    s.tone(o, t, 'sine', 170, 55, 0.55, 0.4); // the thump
    s.tone(o, t, 'sine', 100, 40, 0.8, 0.28);
    s.noise(o, t, 'lowpass', 900, 120, 0.5, 0.45);
    s.fm(o, t, 520, 90, 3.3, 7, 2, 0.4, 0.3); // an electric zap, falling as it tears out
    crackle(s, o, t, 0.3, 8, 0.35);
  },
  // The beam: electric, not a hiss. A heavy buzzing hum (FM: harsh, metallic harmonics), a
  // sizzle above it, sparks crackling at random, a low body; in overlapping stretches.
  kiroar: (s, o, t) => {
    const D = 0.32;
    const g = s.swell(o, t, D, 0.09);
    const wob = 1 + (Math.random() - 0.5) * 0.06; // audio only, not gameplay
    s.fm(g, t, 98 * wob, 102 * wob, 2.01, 5, 6, D, 0.32, true); // the buzz
    s.fm(g, t, 196 * wob, 190 * wob, 3.51, 3, 4, D, 0.12, true); // the sizzle
    s.tone(g, t, 'sine', 50, 50, D, 0.3, true); // the mains-hum body
    crackle(s, g, t, D, 6, 0.22); // sparks
  },
  // SIX SEVEN: a fireball flung from the palm, a low fwoomp of flame with a rush of air;
  // where it lands, a soft burst of fire, deep and short (not a bang).
  sixseven: (s, o, t) => {
    s.noise(o, t, 'bandpass', 300, 1100, 0.22, 0.55, 1.2);
    s.tone(o, t, 'sine', 140, 70, 0.18, 0.35);
    s.fm(o, t, 90, 60, 1.5, 3, 1, 0.16, 0.12);
  },
  // SKYSWEEPER: climbing on is a rising whoosh as it lifts; getting off (or knocked off,
  // or running out) a falling one with a soft thump; flying, the wind rushes past,
  // louder the faster you go (play()'s `param`), in overlapping stretches.
  skysweeper: (s, o, t) => {
    whoosh(s, o, t, 250, 1400, 0.4, 0.6);
    s.tone(o, t, 'sine', 160, 320, 0.35, 0.18);
  },
  broomoff: (s, o, t) => {
    whoosh(s, o, t, 1200, 250, 0.3, 0.45);
    s.tone(o, t, 'sine', 140, 60, 0.25, 0.3);
  },
  broomwind: (s, o, t) => {
    // A soft breeze: smooth, low-passed air, a touch brighter and fuller the faster you go.
    // Long, gently overlapping stretches, so it is one steady sound, not a flutter.
    const D = 0.4, k = s.param;
    const g = s.swell(o, t, D, 0.16);
    s.noise(g, t, 'lowpass', 500 + k * 500, 500 + k * 500, D, 0.25 + k * 0.3, 0.5, true);
  },
  // SLABRIDER: getting on, the starter turns and the engine catches with a low blat;
  // getting off it dies away. Riding, a deep four-cylinder burble that climbs with
  // speed (play()'s `param` 0..1, over 1 on the back wheel), in overlapping stretches;
  // popping a wheelie, a hard rev.
  slabrider: (s, o, t) => {
    s.fm(o, t, 30, 34, 0.5, 2, 2, 0.25, 0.18); // the starter
    s.fm(o, t + 0.22, 45, 75, 0.5, 6, 3, 0.45, 0.4); // it catches and blips
    s.noise(o, t + 0.22, 'lowpass', 500, 220, 0.45, 0.3, 0.8);
  },
  bikeoff: (s, o, t) => {
    s.fm(o, t, 60, 26, 0.5, 4, 1, 0.5, 0.32);
    s.noise(o, t, 'lowpass', 400, 120, 0.4, 0.25, 0.8);
    s.tone(o, t + 0.05, 'sine', 120, 60, 0.15, 0.25); // a clunk
  },
  bikeengine: (s, o, t) => {
    const D = 0.32, k = Math.min(1.6, s.param);
    const g = s.swell(o, t, D, 0.1);
    const f = 34 + k * 40;
    s.fm(g, t, f, f, 0.5, 5 - k * 1.5, 5 - k * 1.5, D, 0.3, true); // the burble
    s.tone(g, t, 'sine', f * 0.5, f * 0.5, D, 0.25, true); // the body under it
    s.noise(g, t, 'lowpass', 260 + k * 260, 260 + k * 260, D, 0.18 + k * 0.1, 1.2, true); // intake and exhaust roar
  },
  wheelie: (s, o, t) => {
    s.tone(o, t, 'sine', 95, 40, 0.18, 0.45); // the clutch dumped: a kick
    s.noise(o, t, 'lowpass', 900, 200, 0.12, 0.35, 0.8); // the tyre biting
    s.fm(o, t, 50, 115, 0.5, 7, 3, 0.7, 0.45); // a hard rev, climbing
    s.noise(o, t, 'lowpass', 300, 800, 0.6, 0.3, 0.9);
  },
  // Running someone over, hitting a wall, being thrown off: a low crunch of bodywork and a clang.
  // ------------------------------------------------------------ BOSS rooms
  // Every boss has its own voice, hits, slam, stage changes and fall (BOSS_SFX in bossSfx.ts says which
  // are whose). Its voice, hits and slam are played with its stage as `param` (0, 1 or 2), and each later
  // stage adds a layer for what has changed about it: you hear the fight move on without looking.
  //
  // SLAB FOUNDRY: deep and heavy, a giant of molten metal; nothing above a few hundred Hz carries the weight.
  // HAMMERHAND is iron; MELTDOWN opens its vents (steam); CORE bares the core (a throbbing furnace).
  bossgrowl: (s, o, t) => { // a move's warning: a low, rising growl from its chest, lower and grittier each stage
    const st = s.param, f = 42 - st * 4;
    s.tone(s.drive(o, 3 + st * 1.5), t, 'sawtooth', f, f * 1.38, 0.9, 0.5);
    s.tone(o, t, 'sine', 55, 70, 0.9, 0.4);
    s.noise(o, t, 'lowpass', 300, 500, 0.8, 0.25, 1.2);
    if (st >= 1) s.noise(o, t + 0.15, 'bandpass', 1300, 600, 0.9, 0.3, 1.1); // MELTDOWN: steam hissing out of its vents
    if (st >= 2) for (let i = 0; i < 4; i++) s.tone(o, t + i * 0.24, 'sine', 50, 38, 0.22, 0.5); // CORE: the core throbbing
  },
  bossslam: (s, o, t) => { // both fists into the floor: a huge thud and a ringing crack of metal
    const st = s.param;
    s.tone(o, t, 'sine', 58, 18, 1.4, 1.4);
    s.noise(o, t, 'lowpass', 1400, 40, 1.2, 1.3);
    s.fm(o, t + 0.01, 92, 80, 1.41, 6, 0, 0.9, 0.22);
    s.noise(o, t + 0.12, 'lowpass', 400, 60, 1.6 + st * 0.4, 0.6); // the rumble rolling away (longer with every stage's extra shockwaves)
    if (st >= 1) s.noise(o, t + 0.05, 'bandpass', 1000, 400, 0.8, 0.3, 1); // MELTDOWN: the vents gasping with it
    if (st >= 2) { // CORE: molten metal slopping out of its chest
      s.noise(o, t + 0.1, 'lowpass', 700, 200, 1.2, 0.5, 2);
      s.tone(o, t + 0.1, 'sine', 80, 140, 0.5, 0.3);
    }
  },
  bossthrow: (s, o, t) => whoosh(s, o, t, 260, 70, 0.7, 0.7), // a slab hurled through the air
  bossimpact: (s, o, t) => { // a slab or a drop landing: a heavy clank and a hiss of hot metal
    s.tone(o, t, 'sine', 80, 30, 0.5, 0.9);
    s.fm(o, t, 140, 120, 1.41, 4, 0, 0.35, 0.2);
    s.noise(o, t + 0.04, 'bandpass', 900, 500, 0.6, 0.25, 0.8);
  },
  bosswave: (s, o, t) => { // a wall of lava sweeping the floor: a long, low roar with bubbling in it
    s.noise(o, t, 'lowpass', 220, 360, 2.6, 0.9, 1.5);
    s.tone(o, t, 'sine', 38, 46, 2.6, 0.5);
    for (let i = 0; i < 10; i++) s.tone(o, t + 0.2 + i * 0.22, 'sine', 90 + (i % 3) * 25, 55, 0.12, 0.12);
  },
  bossburn: (s, o, t) => s.noise(o, t, 'bandpass', 700, 400, 1.8, 0.5, 0.9), // floor catching fire: a low crackling hiss
  bossslag: (s, o, t) => { // slag pulled out of the core: a gurgling swell
    s.tone(o, t, 'sine', 70, 140, 0.6, 0.5);
    s.noise(o, t, 'lowpass', 500, 260, 0.6, 0.35, 2);
  },
  foundryhit: (s, o, t) => { // a shot off its body: a clank of iron plate, duller and hissing as it heats up
    const st = s.param;
    s.fm(o, t, 170 - st * 25, 150 - st * 25, 1.41, 4, 0, 0.14, 0.18);
    s.tone(o, t, 'sine', 95, 60, 0.1, 0.25);
    if (st >= 1) s.noise(o, t + 0.02, 'bandpass', 1200, 700, 0.15, 0.1, 1.2);
  },
  foundryweak: (s, o, t) => { // into its head, vents or core: a molten splat and a sizzle, longer each stage
    const st = s.param;
    s.tone(o, t, 'sine', 120 - st * 15, 55, 0.18, 0.4);
    s.noise(o, t, 'lowpass', 900, 250, 0.14, 0.3, 1.5);
    s.noise(o, t + 0.03, 'bandpass', 1500, 800, 0.25 + st * 0.1, 0.16, 1);
  },
  foundrymeltdown: (s, o, t) => { // into MELTDOWN: a distorted roar, its armour cracking and clanging to the floor, then both vents blowing open
    const d = s.drive(o, 5);
    s.tone(d, t, 'sawtooth', 70, 38, 1.8, 0.5);
    s.tone(d, t, 'sawtooth', 73, 40, 1.8, 0.35);
    s.tone(o, t, 'sine', 45, 28, 1.8, 0.6);
    for (const [dt, f] of [[0.25, 160], [0.55, 130], [0.8, 115], [1.0, 100]] as const) { // plates hitting the floor
      s.fm(o, t + dt, f, f * 0.85, 1.41, 5, 0, 0.5, 0.2);
      s.tone(o, t + dt, 'sine', 70, 30, 0.3, 0.45);
    }
    s.noise(o, t + 1.2, 'bandpass', 1600, 500, 1.6, 0.7, 0.9); // the vents bursting open: two jets of steam
    s.noise(o, t + 1.25, 'bandpass', 1300, 450, 1.5, 0.5, 0.9);
    s.noise(o, t + 1.2, 'lowpass', 500, 120, 1.4, 0.5);
  },
  foundrycore: (s, o, t) => { // into CORE: the plate torn off its chest, then the core flaring up like a furnace, and a roar out of the fire
    const d = s.drive(o, 4);
    s.fm(d, t, 240, 110, 1.41, 7, 2, 0.9, 0.3); // metal tearing
    s.noise(o, t, 'bandpass', 900, 300, 0.9, 0.4, 2);
    s.tone(o, t + 0.85, 'sine', 70, 25, 0.6, 0.9); // the plate hitting the floor
    s.noise(o, t + 0.85, 'lowpass', 900, 80, 0.6, 0.6);
    const fire = s.swell(o, t + 1.1, 1.5, 0.7); // the core igniting, swelling
    s.tone(fire, t + 1.1, 'sine', 28, 85, 1.5, 0.6, true);
    s.noise(fire, t + 1.1, 'lowpass', 150, 900, 1.5, 0.5, 1.2, true);
    s.tone(d, t + 2.4, 'sawtooth', 55, 30, 1.2, 0.45);
    s.noise(o, t + 2.4, 'lowpass', 700, 100, 1.4, 0.7);
  },
  foundryfall: (s, o, t) => { // beaten: a great groan, then it crashes into the lava
    s.tone(s.drive(o, 4), t, 'sawtooth', 60, 25, 2.4, 0.5);
    s.tone(o, t + 1.1, 'sine', 50, 15, 2.2, 1.4);
    s.noise(o, t + 1.1, 'lowpass', 1100, 40, 2.5, 1.2);
    s.noise(o, t + 1.3, 'bandpass', 600, 300, 2, 0.4, 0.7); // the lava hissing over it
  },
  // The STORMWING: a great bird of the storm. Its cry is hoarse and low, not a shriek.
  // SQUALL is wind and feathers; THUNDERHEAD brings the thunder in; EYE OF THE STORM bares its heart, crackling with current.
  stormcry: (s, o, t) => {
    const st = s.param, d = s.drive(o, 3 + st);
    s.tone(d, t, 'sawtooth', 190, 120, 0.7, 0.35);
    s.tone(d, t + 0.02, 'sawtooth', 197, 118, 0.7, 0.25);
    s.noise(o, t, 'bandpass', 700, 380, 0.7, 0.3, 1.5);
    if (st >= 1) { // THUNDERHEAD: thunder rolling under its cry
      s.noise(o, t + 0.1, 'lowpass', 260, 60, 1.6, 0.6, 1.2);
      s.tone(o, t + 0.1, 'sine', 48, 30, 1.4, 0.4);
    }
    if (st >= 2) { // EYE OF THE STORM: its heart crackling
      crackle(s, o, t, 0.7, 10, 0.25);
      s.tone(o, t, 'square', 116, 110, 0.8, 0.08);
    }
  },
  stormdive: (s, o, t) => { // folding its wings and dropping: wind tearing past, rising then falling
    whoosh(s, o, t, 180, 520, 0.5, 0.6);
    whoosh(s, o, t + 0.45, 520, 120, 0.8, 0.7);
    s.tone(o, t, 'sine', 70, 40, 1.2, 0.3);
  },
  stormfeathers: (s, o, t) => { for (let i = 0; i < 5; i++) whoosh(s, o, t + i * 0.04, 900, 300, 0.25, 0.25); }, // a fan of feathers loosed
  thunder: (s, o, t) => { // a strike: a crack, then thunder rolling away low
    s.noise(o, t, 'highpass', 1800, 900, 0.08, 0.6);
    s.noise(o, t + 0.02, 'lowpass', 1600, 60, 1.6, 1.3);
    s.tone(o, t, 'sine', 55, 22, 1.8, 1.1);
    s.noise(o, t + 0.35, 'lowpass', 300, 50, 2.2, 0.6, 1.2);
  },
  stormcharge: (s, o, t) => { // platforms crackling with current: a low electric hum and snaps
    s.tone(o, t, 'sawtooth', 58, 60, 1.6, 0.25);
    s.tone(o, t, 'square', 116, 118, 1.6, 0.1);
    for (let i = 0; i < 8; i++) s.noise(o, t + i * 0.17, 'bandpass', 1400, 900, 0.04, 0.3, 2);
  },
  stormgust: (s, o, t) => s.noise(o, t, 'bandpass', 380, 260, 3, 0.7, 0.6, false), // a howl of wind across the arena
  stormland: (s, o, t) => { // landing at the end of a dive, wings spread: a great whump of air and talons on stone
    const st = s.param;
    s.noise(o, t, 'lowpass', 600, 60, 0.9, 1.1);
    s.tone(o, t, 'sine', 65, 24, 1, 1.1);
    s.noise(o, t + 0.03, 'bandpass', 1500, 700, 0.3, 0.3, 2); // talons scraping
    whoosh(s, o, t + 0.25, 300, 140, 0.6, 0.45); // the wings folding back
    if (st >= 1) s.noise(o, t + 0.2, 'lowpass', 300, 50, 1.8, 0.5, 1.2); // THUNDERHEAD: thunder answering
    if (st >= 2) crackle(s, o, t, 0.5, 8, 0.25); // EYE OF THE STORM: sparks off the platform
  },
  stormhit: (s, o, t) => { // a shot into feathers: a soft, thick thump
    s.noise(o, t, 'lowpass', 700, 150, 0.1, 0.35);
    s.tone(o, t, 'sine', 120, 70, 0.1, 0.25);
    if (s.param >= 2) s.noise(o, t, 'bandpass', 2000, 1400, 0.03, 0.08, 2); // charged feathers: a tiny static snap
  },
  stormweak: (s, o, t) => { // its head, or its bare heart: an electric zap, more of a crackle each stage
    const st = s.param;
    s.tone(o, t, 'square', 150 + st * 20, 90, 0.12, 0.2);
    s.tone(o, t, 'sine', 100, 60, 0.12, 0.3);
    crackle(s, o, t, 0.1 + st * 0.05, 3 + st * 2, 0.25);
  },
  stormthunderhead: (s, o, t) => { // into THUNDERHEAD: the sky splits in a huge thunderclap, then it cries out
    s.noise(o, t, 'highpass', 1600, 800, 0.1, 0.7);
    s.noise(o, t + 0.02, 'lowpass', 1800, 50, 2.4, 1.5);
    s.tone(o, t, 'sine', 50, 20, 2.4, 1.3);
    s.noise(o, t + 0.5, 'lowpass', 300, 40, 2.6, 0.7, 1.2);
    const d = s.drive(o, 4);
    s.tone(d, t + 0.9, 'sawtooth', 170, 95, 1.1, 0.4);
    s.tone(d, t + 0.92, 'sawtooth', 176, 92, 1.1, 0.3);
    s.noise(o, t + 0.9, 'bandpass', 700, 350, 1.1, 0.3, 1.5);
  },
  stormeye: (s, o, t) => { // into EYE OF THE STORM: the wind winding up into a tornado's howl, a crack, and its bare heart humming with current
    const g = s.swell(o, t, 2.2, 1.4);
    s.noise(g, t, 'bandpass', 250, 700, 2.2, 0.8, 1.6, true);
    s.noise(g, t, 'bandpass', 500, 1100, 2.2, 0.4, 3, true);
    s.tone(o, t + 1.9, 'sine', 45, 22, 1.6, 1);
    s.noise(o, t + 1.9, 'lowpass', 1500, 60, 1.4, 0.9);
    s.fm(o, t + 2, 72, 70, 2, 3, 1, 2.2, 0.35); // the heart's hum
    crackle(s, o, t + 2, 1.5, 14, 0.3);
  },
  stormfall: (s, o, t) => { // beaten: a long falling cry with the wind dying under it, then it hits the ground and its feathers settle
    const d = s.drive(o, 3);
    s.tone(d, t, 'sawtooth', 200, 70, 1.8, 0.4);
    s.tone(d, t + 0.03, 'sawtooth', 206, 68, 1.8, 0.3);
    s.noise(o, t, 'bandpass', 600, 150, 2.2, 0.5, 0.8);
    s.tone(o, t + 1.7, 'sine', 55, 18, 2, 1.4);
    s.noise(o, t + 1.7, 'lowpass', 1000, 40, 2.2, 1.1);
    whoosh(s, o, t + 1.75, 400, 80, 1.2, 0.5);
  },
  // THE CARILLON: wood and iron and brass. Its bell is the BANHAMMER's tower bell (`bell`), rung lower.
  // TICK is brisk; TOCK is slower and heavier; at MIDNIGHT it races, and its own bell (bellStroke) is in everything.
  clockwork: (s, o, t) => { // a move winding up: the tower's works ratcheting, tick... tock... tick
    const st = s.param, n = st === 2 ? 9 : 6, gap = st === 1 ? 0.19 : st === 2 ? 0.095 : 0.14, low = st === 1 ? 0.75 : 1;
    for (let i = 0; i < n; i++) {
      s.noise(o, t + i * gap, 'bandpass', (i % 2 ? 900 : 650) * low, 400 * low, 0.05, 0.5, 3);
      s.tone(o, t + i * gap, 'triangle', (i % 2 ? 120 : 95) * low, 70 * low, 0.08, st === 1 ? 0.5 : 0.35);
    }
    s.tone(o, t, 'sine', 48, 60, 0.9, 0.35); // the strain of its weights
    if (st >= 2) s.fm(o, t, 98, 98, 1.4, 2, 0.5, 1.2, 0.18); // MIDNIGHT: the bell stirring
  },
  cogroll: (s, o, t) => { // a cog wheel set rolling: a grinding rumble and the clatter of its teeth
    s.noise(o, t, 'lowpass', 300, 160, 1.4, 0.7, 1.4);
    for (let i = 0; i < 12; i++) s.noise(o, t + i * 0.1, 'bandpass', 700, 500, 0.03, 0.25, 4);
  },
  pendulumswing: (s, o, t) => { whoosh(s, o, t, 140, 320, 0.6, 0.6); whoosh(s, o, t + 0.6, 320, 120, 0.7, 0.55); }, // a great blade cutting the air
  carillonhit: (s, o, t) => { // a shot into its case: a hollow knock of old wood
    s.tone(o, t, 'triangle', 210 - s.param * 20, 160, 0.07, 0.3);
    s.noise(o, t, 'bandpass', 750, 500, 0.06, 0.3, 3);
  },
  carillonweak: (s, o, t) => { // its hub, or at MIDNIGHT its bell too: brass ringing, deeper and longer at MIDNIGHT
    const bell = s.param >= 2;
    bellStroke(s, o, t, bell ? 131 : 196, bell ? 1.1 : 0.45, 0.22);
    s.tone(o, t, 'triangle', 160, 120, 0.05, 0.2);
  },
  carillontock: (s, o, t) => { // into TOCK: its works grinding into a slower gear, then one great TOCK with its bell under it
    for (let i = 0, at = t; i < 5; i++, at += 0.12 + i * 0.04) { // the ratchet catching, slower each time
      s.noise(o, at, 'bandpass', 600, 300, 0.06, 0.5, 3);
      s.tone(o, at, 'triangle', 110 - i * 8, 60, 0.1, 0.4);
    }
    s.noise(o, t, 'lowpass', 320, 140, 1.3, 0.5, 1.4); // gears grinding
    s.tone(o, t + 1.2, 'sine', 70, 30, 0.9, 1.2);
    s.noise(o, t + 1.2, 'lowpass', 900, 80, 0.5, 0.7);
    bellStroke(s, o, t + 1.2, 110, 2.2, 0.3);
  },
  carillonmidnight: (s, o, t) => { // into MIDNIGHT: its bell strikes twelve, fast and deep, over the whole tower groaning
    s.noise(o, t, 'lowpass', 250, 120, 2.8, 0.5, 1.3);
    s.tone(s.drive(o, 3), t, 'sawtooth', 40, 34, 2.8, 0.3);
    for (let i = 0; i < 12; i++) bellStroke(s, o, t + i * 0.2, 98, i === 11 ? 2.4 : 0.5, i === 11 ? 0.4 : 0.22);
  },
  carillonfall: (s, o, t) => { // beaten: its works running down, ticks slowing and sagging, one cracked last stroke, then the tower comes down
    let at = t;
    for (let i = 0; i < 8; i++) {
      s.noise(o, at, 'bandpass', 700 - i * 50, 300, 0.05, 0.45, 3);
      s.tone(o, at, 'triangle', 115 - i * 9, 55, 0.09, 0.35);
      at += 0.14 + i * 0.05;
    }
    s.fm(o, at, 92, 86, 1.53, 5, 1, 2.5, 0.35); // the bell, cracked: two strokes out of tune with each other
    s.fm(o, at, 97, 90, 1.4, 3, 0.4, 2.5, 0.25);
    s.tone(o, at + 0.6, 'sine', 50, 16, 2.4, 1.3);
    s.noise(o, at + 0.6, 'lowpass', 1100, 40, 2.4, 1.1);
    for (let i = 0; i < 6; i++) s.tone(o, at + 0.8 + i * 0.18, 'triangle', 150 - i * 12, 80, 0.1, 0.25); // timbers and cogs tumbling
  },
  // The TIDECALLER: water and a throat full of it.
  // LOW TIDE is its wet roar; HIGH TIDE brings a surge of water; in the MAELSTROM it is deeper and the water churns round.
  serpentroar: (s, o, t) => { // a move coming: a deep, wet, rattling roar
    const st = s.param, f = 62 - st * 5, d = s.drive(o, 4 + st);
    s.tone(d, t, 'sawtooth', f, f * 0.71, 1.2, 0.45);
    s.tone(d, t, 'sawtooth', f + 3, (f + 3) * 0.71, 1.2, 0.35);
    s.noise(o, t, 'bandpass', 380, 220, 1.2, 0.5, 1.5);
    for (let i = 0; i < 8; i++) s.noise(o, t + 0.1 + i * 0.12, 'lowpass', 500, 200, 0.06, 0.2); // the rattle in it
    if (st >= 1) s.noise(o, t, 'lowpass', 200, 700, 1.3, 0.5, 1.1); // HIGH TIDE: a surge of water
    if (st >= 2) for (let i = 0; i < 4; i++) s.noise(o, t + i * 0.3, 'bandpass', i % 2 ? 300 : 700, i % 2 ? 700 : 300, 0.35, 0.3, 2.5); // MAELSTROM: churning
  },
  geyser: (s, o, t) => { // a geyser bursting: a thump and a roar of water going up
    s.tone(o, t, 'sine', 70, 35, 0.4, 0.8);
    s.noise(o, t, 'bandpass', 1200, 2400, 0.9, 0.7, 0.8);
    s.noise(o, t + 0.05, 'lowpass', 900, 300, 1.1, 0.5);
  },
  tiderise: (s, o, t) => { s.noise(o, t, 'lowpass', 160, 320, 3.5, 0.9, 1.2); s.tone(o, t, 'sine', 36, 48, 3.5, 0.5); }, // the tide coming in: a long, swelling rumble
  whirlpool: (s, o, t) => { s.noise(o, t, 'bandpass', 420, 260, 3, 0.6, 2.2); s.tone(o, t, 'sine', 55, 40, 3, 0.3); }, // water churning round
  bigsplash: (s, o, t) => { // diving in or bursting out of a pool
    s.noise(o, t, 'lowpass', 3000, 500, 0.5, 1.1);
    s.tone(o, t, 'sine', 90, 40, 0.4, 0.8);
    s.noise(o, t + 0.08, 'bandpass', 1500, 600, 0.9, 0.5, 0.6);
  },
  jawsnap: (s, o, t) => { // a bite: its jaws slamming shut, and the water it drags with it
    const st = s.param;
    s.noise(o, t, 'bandpass', 900, 500, 0.05, 0.9, 1.5); // the snap
    s.tone(o, t, 'triangle', 170, 60, 0.12, 0.5);
    s.tone(o, t, 'sine', 80 - st * 8, 30, 0.6, 1);
    s.noise(o, t + 0.04, 'lowpass', 1800, 300, 0.6, 0.6); // water thrown up
    if (st >= 1) s.noise(o, t + 0.1, 'lowpass', 400, 120, 1, 0.45, 1.2); // HIGH TIDE on: a wave rolling off it
  },
  tidehit: (s, o, t) => { // a shot off its scales: a wet slap
    s.noise(o, t, 'lowpass', 1500, 300, 0.08, 0.35);
    s.tone(o, t, 'sine', 140, 85, 0.08, 0.25);
    if (s.param >= 1) s.noise(o, t + 0.03, 'bandpass', 1100, 600, 0.12, 0.1, 1); // spray
  },
  tideweak: (s, o, t) => { // its head, or in the MAELSTROM its glowing lure: bubbles rising, and the lure ringing like glass
    s.tone(o, t, 'sine', 260, 420, 0.1, 0.3);
    s.tone(o, t + 0.06, 'sine', 320, 520, 0.08, 0.2);
    s.tone(o, t, 'sine', 90, 55, 0.15, 0.3);
    if (s.param >= 2) s.fm(o, t, 330, 330, 3.5, 1.5, 0.2, 0.35, 0.12);
  },
  tidehigh: (s, o, t) => { // into HIGH TIDE: the sea rising round it in a long swell that breaks in a crash, then its roar
    const g = s.swell(o, t, 2.2, 1.2);
    s.noise(g, t, 'lowpass', 150, 900, 2.2, 0.9, 1.2, true);
    s.tone(g, t, 'sine', 32, 52, 2.2, 0.5, true);
    s.noise(o, t + 1.9, 'lowpass', 3000, 300, 1.2, 1.2); // the wave breaking
    s.tone(o, t + 1.9, 'sine', 70, 25, 1.2, 1);
    const d = s.drive(o, 4);
    s.tone(d, t + 2.2, 'sawtooth', 58, 38, 1.3, 0.4);
    s.tone(d, t + 2.2, 'sawtooth', 61, 40, 1.3, 0.3);
  },
  tidemaelstrom: (s, o, t) => { // into MAELSTROM: the water whirling round it, each turn quicker, deep under, and the lure lighting up
    let at = t;
    for (let i = 0; i < 9; i++) {
      const len = 0.42 - i * 0.035;
      s.noise(o, at, 'bandpass', i % 2 ? 260 : 800, i % 2 ? 800 : 260, len * 1.3, 0.35 + i * 0.04, 2.2);
      at += len;
    }
    s.noise(o, t, 'lowpass', 200, 120, at - t + 0.6, 0.6, 1.3);
    s.tone(s.drive(o, 3), t, 'sawtooth', 36, 30, at - t + 0.6, 0.35);
    s.fm(o, at, 300, 300, 3.5, 2, 0.3, 1.2, 0.15); // the lure lighting
    s.tone(o, at, 'sine', 60, 22, 1.4, 0.9);
  },
  tidefall: (s, o, t) => { // beaten: a gurgling last roar, then it sinks in a great splash and its bubbles come up
    s.tone(s.drive(o, 4), t, 'sawtooth', 60, 28, 1.8, 0.45);
    s.noise(o, t, 'lowpass', 500, 150, 1.8, 0.5, 2);
    for (let i = 0; i < 10; i++) s.noise(o, t + 0.1 + i * 0.15, 'lowpass', 600, 200, 0.07, 0.25); // gurgling
    s.noise(o, t + 1.6, 'lowpass', 3000, 200, 1.6, 1.3);
    s.tone(o, t + 1.6, 'sine', 60, 18, 2, 1.3);
    for (let i = 0; i < 8; i++) s.tone(o, t + 2.3 + i * 0.17 + Math.random() * 0.05, 'sine', 150 + i * 18, 260 + i * 25, 0.08, 0.15); // audio only
  },
  bikecrash: (s, o, t) => {
    s.noise(o, t, 'lowpass', 1200, 200, 0.35, 0.6, 0.8);
    s.tone(o, t, 'sine', 85, 35, 0.3, 0.6);
    s.fm(o, t, 180, 150, 1.41, 5, 0, 0.25, 0.15); // a clang of metal
  },
  wheeliedown: (s, o, t) => {
    s.tone(o, t, 'sine', 110, 45, 0.2, 0.5); // the front wheel slams down
    s.noise(o, t, 'lowpass', 700, 150, 0.15, 0.35, 0.8);
    s.tone(o, t + 0.03, 'triangle', 240, 180, 0.05, 0.1); // the fork bottoming out
  },
  sixboom: (s, o, t) => {
    s.noise(o, t, 'lowpass', 1400, 180, 0.35, 0.6);
    s.tone(o, t, 'sine', 110, 45, 0.3, 0.45);
    crackle(s, o, t, 0.2, 4, 0.18);
  },
  kifizzle: (s, o, t) => {
    s.noise(o, t, 'lowpass', 900, 150, 0.25, 0.25);
    s.tone(o, t, 'sine', 140, 60, 0.2, 0.15);
  },
  // Melee specials: a hit soaked up by the guard, the knife's dash, the bat's
  // full swing, the hammer coming down.
  block: (s, o, t) => {
    s.tone(o, t, 'triangle', 180, 120, 0.08, 0.4);
    s.noise(o, t, 'lowpass', 900, 200, 0.06, 0.3);
  },
  lunge: (s, o, t) => {
    whoosh(s, o, t, 250, 1200, 0.2, 0.55);
    s.tone(o, t, 'sine', 90, 60, 0.12, 0.2);
  },
  homerun: (s, o, t) => {
    s.noise(o, t, 'lowpass', 2200, 300, 0.12, 0.8);
    s.tone(o, t, 'triangle', 260, 140, 0.18, 0.5);
    s.tone(o, t, 'sine', 80, 45, 0.3, 0.6);
  },
  slam: (s, o, t) => {
    s.tone(o, t, 'sine', 70, 26, 0.6, 1.0);
    s.noise(o, t, 'lowpass', 1200, 60, 0.55, 0.9);
    s.noise(o, t + 0.05, 'lowpass', 500, 80, 0.4, 0.5);
  },
  // REARVIEW: the field shimmers (a soft glassy hum), catches with a dull
  // glassy knock, and sends it all back with a rising swoop.
  rearview: (s, o, t) => {
    s.fm(o, t, 220, 226, 2.01, 0.6, 0.4, 0.34, 0.08);
    s.tone(o, t, 'sine', 110, 112, 0.3, 0.06);
  },
  catch: (s, o, t) => {
    s.fm(o, t, 300, 260, 3.5, 2, 0.5, 0.22, 0.28);
    s.tone(o, t, 'sine', 90, 70, 0.12, 0.3);
  },
  reflect: (s, o, t) => {
    s.fm(o, t, 90, 260, 2, 3, 1, 0.38, 0.4);
    whoosh(s, o, t, 250, 1100, 0.35, 0.5);
  },
  // AFTERBURN: a deeper, wider roar than the TOASTER's.
  afterburn: (s, o, t) => {
    whoosh(s, o, t, 300, 620, 0.12, 0.5);
    s.tone(o, t, 'sine', 56, 50, 0.1, 0.32);
  },
  monologue: (s, o, t) => {
    s.fm(o, t, 62, 58, 2, 3.5, 2, 0.32, 0.32);
    s.tone(o, t, 'sine', 124, 118, 0.26, 0.12);
  },
  grab: (s, o, t) => {
    s.fm(o, t, 70, 150, 1.5, 4, 1.5, 0.4, 0.42);
    s.noise(o, t, 'lowpass', 500, 1400, 0.25, 0.22);
  },
  drop: (s, o, t) => s.fm(o, t, 150, 55, 1.5, 2, 4, 0.35, 0.36),
  fling: (s, o, t) => {
    s.fm(o, t, 160, 50, 2, 2, 5, 0.3, 0.4);
    whoosh(s, o, t, 300, 1200, 0.32, 0.5);
  },
  land: (s, o, t) => {
    s.noise(o, t, 'lowpass', 600, 110, 0.1, 0.55);
    s.tone(o, t, 'sine', 82, 40, 0.1, 0.42);
  },
  step: (s, o, t) => s.noise(o, t, 'lowpass', 650, 180, 0.05, 0.26),
  slide: (s, o, t) => whoosh(s, o, t, 700, 240, 0.5, 0.3),
  wallrun: (s, o, t) => { // feet on a wall: a low scrape of shoes on concrete
    s.noise(o, t, 'bandpass', 520, 260, 0.45, 0.32, 1.4);
    s.noise(o, t, 'lowpass', 400, 120, 0.12, 0.25);
  },
  pickup: (s, o, t) => {
    s.tone(o, t, 'triangle', 392, 392, 0.05, 0.22);
    s.tone(o, t + 0.05, 'triangle', 587, 587, 0.09, 0.22);
  },
  throw: (s, o, t) => whoosh(s, o, t, 350, 900, 0.17, 0.42),
  empty: (s, o, t) => s.tone(o, t, 'triangle', 700, 500, 0.03, 0.2),
  thud: (s, o, t) => {
    s.tone(o, t, 'sine', 120, 55, 0.07, 0.42);
    s.noise(o, t, 'lowpass', 600, 220, 0.04, 0.22);
  },
  respawn: (s, o, t) => s.tone(o, t, 'triangle', 196, 440, 0.25, 0.26),
  // PARKOUR: the clock starting, a checkpoint, the finish (and a better finish for a new best).
  runstart: (s, o, t) => s.tone(o, t, 'square', 880, 880, 0.08, 0.16),
  checkpoint: (s, o, t) => {
    s.tone(o, t, 'triangle', 659, 659, 0.09, 0.26);
    s.tone(o, t + 0.08, 'triangle', 988, 988, 0.22, 0.26);
  },
  finish: (s, o, t) => {
    [523, 659, 784, 1047].forEach((f, i) => s.tone(o, t + i * 0.09, 'triangle', f, f, i === 3 ? 0.5 : 0.12, 0.28));
  },
  newbest: (s, o, t) => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => s.tone(o, t + i * 0.08, 'square', f, f, i === 4 ? 0.7 : 0.1, 0.16));
    s.noise(o, t + 0.35, 'highpass', 5000, 9000, 0.5, 0.12);
  },
  ui: (s, o, t) => s.tone(o, t, 'triangle', 520, 520, 0.04, 0.18),
  pad: (s, o, t) => {
    s.tone(o, t, 'sine', 110, 520, 0.28, 0.42);
    whoosh(s, o, t, 300, 1400, 0.3, 0.3);
  },
  tele: (s, o, t) => {
    s.tone(o, t, 'sine', 700, 220, 0.3, 0.35);
    s.tone(o, t + 0.04, 'triangle', 350, 900, 0.22, 0.2);
  },
};

/**
 * A volume slider's 0..1 as a gain. Squared, because hearing is logarithmic: a
 * straight line put nearly all the change in the slider's bottom fifth.
 */
export const loudness = (v: number): number => Math.max(0, v) * Math.max(0, v);

export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private voiceMaster!: GainNode;
  /** The volume itself, after each limiter (see unlock). */
  private level!: GainNode;
  private voiceLevel!: GainNode;
  private noiseBuf!: AudioBuffer;
  private volume = 0.7;

  /** Must be called from a user gesture (browser autoplay rules). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    // The volume is applied after the limiters, not before: a browser's
    // compressor adds its own make-up gain, so turning the sound down in front
    // of one was mostly undone and the volume slider barely did anything.
    this.master = ctx.createGain();
    this.level = ctx.createGain();
    this.level.gain.value = loudness(this.volume);
    // Master tone: roll off the top, lift the bottom, then limit.
    const top = ctx.createBiquadFilter();
    top.type = 'lowpass';
    top.frequency.value = MASTER_CUTOFF;
    top.Q.value = 0.5;
    const bottom = ctx.createBiquadFilter();
    bottom.type = 'lowshelf';
    bottom.frequency.value = 180;
    bottom.gain.value = 3;
    const comp = ctx.createDynamicsCompressor(); // keeps shotgun + explosion from clipping
    this.master.connect(top).connect(bottom).connect(comp).connect(this.level).connect(ctx.destination);
    // Voices skip the game's tone shaping (its bass lift and top cut would make a
    // thin voice sound dull and low); they only share the volume, plus a limiter.
    this.voiceMaster = ctx.createGain();
    this.voiceLevel = ctx.createGain();
    this.voiceLevel.gain.value = loudness(this.volume);
    const vcomp = ctx.createDynamicsCompressor();
    this.voiceMaster.connect(vcomp).connect(this.voiceLevel).connect(ctx.destination);

    // Soft noise: white noise run through a one-pole low-pass while it is
    // generated, so even an unfiltered burst has no hiss in it.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last += ((Math.random() * 2 - 1) - last) * 0.45; // audio only, not gameplay
      data[i] = last * 1.7;
    }
  }

  /** Voice chat plugs into the same context, on its own clean output. Null until unlock(). */
  get context(): AudioContext | null { return this.ctx; }
  get output(): AudioNode { return this.voiceMaster; }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.level.gain.value = this.voiceLevel.gain.value = loudness(v);
  }

  setListener(pos: Vec3, yaw: number, pitch: number): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const cp = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(pos.x, pos.y, pos.z); // older Firefox
      l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  /** pos = null plays it "in your head" (own actions, UI); otherwise positional. */
  /** A value the sound being played may use: the KI BLAST hum's 0..1 pitch, the kill mark's kill count. Set by play(). */
  param = 0;
  /** Set by the app: a positional sound from here is not heard (inside a match dark zone, from outside it). */
  hidden: ((p: Vec3) => boolean) | null = null;

  play(id: SoundId, pos: Vec3 | null = null, gain = 1, param = 0): void {
    const ctx = this.ctx;
    this.param = param;
    if (!ctx || ctx.state !== 'running') return;
    if (pos && this.hidden?.(pos)) return;
    let dest: AudioNode = this.master;
    if (pos) {
      const pn = ctx.createPanner();
      pn.panningModel = 'equalpower';
      pn.distanceModel = 'inverse';
      // Full volume within HEAR_NEAR metres, then fading gently: across a whole
      // map (about 50 m) a shot is still at a quarter of its volume.
      pn.refDistance = HEAR_NEAR;
      pn.rolloffFactor = HEAR_FALLOFF;
      pn.positionX.value = pos.x; pn.positionY.value = pos.y; pn.positionZ.value = pos.z;
      pn.connect(this.master);
      dest = pn;
    }
    const g = ctx.createGain();
    g.gain.value = gain * (SOUND_VOLUME[id] ?? 1);
    g.connect(dest);
    SOUNDS[id](this, g, ctx.currentTime);
  }

  /**
   * Render a sound into an offline buffer (development: listen to a sound
   * without playing a match). Uses the same synthesis as play().
   */
  static async render(id: SoundId, seconds: number, sampleRate = 44100, param = 0): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate);
    const s = Object.create(Sfx.prototype) as Sfx;
    const self = s as unknown as { ctx: BaseAudioContext; noiseBuf: AudioBuffer };
    self.ctx = ctx;
    self.noiseBuf = ctx.createBuffer(1, sampleRate, sampleRate);
    const data = self.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) { last += ((Math.random() * 2 - 1) - last) * 0.45; data[i] = last * 1.7; }
    s.param = param;
    const g = ctx.createGain();
    g.connect(ctx.destination);
    SOUNDS[id](s, g, 0);
    return ctx.startRendering();
  }

  /**
   * Volume envelope: a 4 ms fade-in (no click), then an exponential decay.
   * `held`: no decay at all, full volume for the whole `dur` (for sounds that end on a gate).
   */
  private envelope(g: GainNode, t: number, dur: number, vol: number, held = false): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    if (!held) g.gain.exponentialRampToValueAtTime(0.001, t + Math.max(dur, 0.012));
  }

  /** Oscillator with a pitch sweep f0 -> f1 and a decaying envelope. */
  tone(out: AudioNode, t: number, type: OscillatorType, f0: number, f1: number, dur: number, vol: number, held = false): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    this.envelope(g, t, dur, vol, held);
    if (type === 'square' || type === 'sawtooth') {
      // Buzzy waveforms keep only their first few harmonics.
      const soft = ctx.createBiquadFilter();
      soft.type = 'lowpass';
      soft.frequency.value = Math.min(3200, Math.max(400, Math.max(f0, f1) * 4));
      osc.connect(soft).connect(g).connect(out);
    } else {
      osc.connect(g).connect(out);
    }
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  /**
   * Saturation: whatever is connected to the returned node gets driven into a
   * soft clipper (tanh) on its way to `out`. More drive = grittier, more
   * aggressive, and louder-sounding at the same peak level.
   */
  drive(out: AudioNode, amount: number): AudioNode {
    const ctx = this.ctx!;
    const shaper = ctx.createWaveShaper();
    const n = 1024, curve = new Float32Array(n), norm = Math.tanh(amount);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(amount * x) / norm; }
    shaper.curve = curve;
    shaper.oversample = '2x';
    shaper.connect(out);
    return shaper;
  }

  /**
   * A hard gate: everything connected to the returned node plays at full
   * volume until `hold` seconds after `t`, then is cut to silence in 1 ms.
   * For sounds that should stop dead instead of fading.
   */
  gate(out: AudioNode, t: number, hold: number): AudioNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(1, t);
    g.gain.setValueAtTime(1, t + hold);
    g.gain.linearRampToValueAtTime(0, t + hold + 0.001); // 1 ms: a cut, not a fade
    g.connect(out);
    return g;
  }

  /**
   * FM tone: a carrier whose frequency is wobbled by a modulator at `ratio`
   * times the carrier; `index` (start -> end) is how hard. Rich, metallic,
   * moving timbres from two oscillators: the sound of synths and sci-fi.
   */
  fm(out: AudioNode, t: number, f0: number, f1: number, ratio: number, index0: number, index1: number, dur: number, vol: number, held = false): void {
    const ctx = this.ctx!;
    const car = ctx.createOscillator(), mod = ctx.createOscillator(), depth = ctx.createGain(), g = ctx.createGain();
    car.frequency.setValueAtTime(f0, t);
    car.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    mod.frequency.setValueAtTime(f0 * ratio, t);
    mod.frequency.exponentialRampToValueAtTime(Math.max(1, f1 * ratio), t + dur);
    depth.gain.setValueAtTime(f0 * index0, t);
    depth.gain.exponentialRampToValueAtTime(Math.max(1, f1 * index1), t + dur);
    mod.connect(depth).connect(car.frequency);
    this.envelope(g, t, dur, vol, held);
    car.connect(g).connect(out);
    car.start(t); mod.start(t);
    car.stop(t + dur + 0.03); mod.stop(t + dur + 0.03);
  }

  /**
   * A smooth window: everything connected to the returned node fades in over
   * `fade` s, holds, and fades out to silence by `t + dur`. Stretches played
   * back to back, overlapping by about `fade`, join into one continuous sound.
   */
  swell(out: AudioNode, t: number, dur: number, fade: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + fade);
    g.gain.setValueAtTime(1, t + dur - fade);
    g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(out);
    return g;
  }

  /** Filtered soft noise with a filter sweep f0 -> f1 and a decaying envelope. */
  noise(out: AudioNode, t: number, type: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, q = 0.7, held = false): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(f0, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain();
    this.envelope(g, t, dur, vol, held);
    src.connect(flt).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.03);
  }
}
