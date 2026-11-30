import { Rng } from '../core/rng';
import { MUSIC, BOSS_THEMES, type BossTheme } from '../config/music';
import type { BossId } from '../config/boss';
import { MODES, type Bar, type MusicNote, type Part, type Section, type SectionKind, type SongWriter } from './composer';

// The bosses' theme songs. Each boss has its own writer, not the battle
// composer with other settings: its own riffs, its own drum groove, its own
// song form and an instrument of its own.
//
//   SLAB FOUNDRY  "THE MOLTEN HAMMER"   industrial: staccato hammer riffs full of silence,
//                                      the kick locked to the guitar, an anvil on the backbeat
//   STORMWING     "EYE OF THE GALE"     7/8, tremolo-picked melodic riffs over blast beats,
//                                      gusts of wind, a half-time dive
//   THE CARILLON  "THE THIRTEENTH HOUR" a 3/4 dance of the dead: oom-pah-pah chords, a clock
//                                      ticking, bells ringing changes; the clock races in the
//                                      break, and the song ends on thirteen tolls
//   TIDECALLER    "UNDERTOW"            doom: slow ringing chords that rise and fall like
//                                      swells, a siren's call, waves, a double-time surge
//
// What makes a theme recognisable (its riffs, progressions, melody, bells) is
// written from the theme's `motif` and is the same every fight. The arrangement
// (how long each part runs, what comes back, solos, variations) comes from the
// song's seed, so no two fights hear it played the same way.

interface Riff { step: number; len: number; deg: number; kind: 'chug' | 'chord' | 'stab' }
interface Note { step: number; len: number; off: number; bend: number }

/** The plumbing every theme shares: walking the form, notes in the scale, ranges, solos. */
abstract class ThemeSong implements SongWriter {
  readonly mood = 'match' as const;
  readonly bpm: number;
  readonly steps: number;
  readonly root: number;
  readonly modeName: string;
  form: Section[] = [];
  protected scale: readonly number[];
  /** The arrangement's random numbers (the song's seed). */
  protected rng: Rng = new Rng(0);
  private si = 0;
  private bi = 0;
  private seen: Partial<Record<SectionKind, number>> = {};
  /** How many times the current section's kind was heard before (0 the first time). */
  protected again = 0;
  /** The solo's current note (a degree), so a solo moves on from where it was. */
  private soloDeg = 7;

  constructor(def: BossTheme) {
    this.bpm = def.bpm;
    this.steps = def.steps;
    this.root = def.root;
    this.modeName = def.mode;
    this.scale = MODES[def.mode];
  }

  /**
   * Write the theme and arrange it. (Not in the constructor: a subclass's own
   * fields are only set once the base constructor has returned.)
   */
  init(seed: number, def: BossTheme): this {
    this.compose(new Rng(def.motif));
    this.rng = new Rng(seed);
    this.form = this.arrange(this.rng, Math.round(this.rng.range(...MUSIC.matchLength) / this.barSec));
    return this;
  }

  get stepSec(): number { return 60 / this.bpm / 4; }
  get barSec(): number { return this.steps * this.stepSec; }
  get length(): number {
    let t = 0;
    this.form.forEach((sec) => { for (let i = 0; i < sec.bars; i++) t += this.steps * this.stepSecAt(sec, i); });
    return t;
  }

  nextBar(): Bar | null {
    const sec = this.form[this.si];
    if (!sec) return null;
    if (this.bi === 0) {
      this.again = (this.seen[sec.kind] = (this.seen[sec.kind] ?? 0) + 1) - 1;
      if (sec.kind === 'solo') this.soloDeg = 7;
      this.enter(sec);
    }
    const notes: MusicNote[] = [];
    const last = this.bi === sec.bars - 1;
    const nextKind = last ? this.form[this.si + 1]?.kind ?? null : sec.kind;
    this.write(sec, this.bi, last, nextKind, notes);
    for (const n of notes) n.vel = Math.max(0.01, Math.min(1, n.vel));
    const bar: Bar = { steps: this.steps, stepSec: this.stepSecAt(sec, this.bi), section: sec.kind, intensity: sec.intensity, notes };
    if (++this.bi >= sec.bars) { this.bi = 0; this.si++; }
    return bar;
  }

  /** Write the fixed part of the theme (riffs, progressions, melody) from the motif. */
  protected abstract compose(motif: Rng): void;
  /** The form: a list of sections, about `target` bars long. */
  protected abstract arrange(r: Rng, target: number): Section[];
  /** One bar of a section. `next`: the kind of the section after it (null at the end of the song). */
  protected abstract write(sec: Section, bar: number, last: boolean, next: SectionKind | null, out: MusicNote[]): void;
  /** A section starts (this.again says how often its kind was heard before). */
  protected enter(_sec: Section): void { /* (most themes vary in write) */ }
  /** Seconds per sixteenth in a bar: a theme may bend the tempo (the CARILLON's racing clock). */
  protected stepSecAt(_sec: Section, _bar: number): number { return this.stepSec; }

  // ------------------------------------------------------------ helpers

  protected note(deg: number, base: number): number {
    const o = Math.floor(deg / 7);
    return base + o * 12 + this.scale[((deg % 7) + 7) % 7];
  }

  /** A degree on the low strings, folded into the octave above the lowest one. */
  protected low(deg: number): number {
    let n = this.note(deg, this.root);
    while (n > this.root + 11) n -= 12;
    while (n < this.root) n += 12;
    return n;
  }

  /** A degree in the lead guitar's register: two octaves above the lowest string, up to A5 at most. */
  protected lead(deg: number): number {
    const lo = this.root + 24, hi = Math.min(84, this.root + 43);
    let n = this.note(deg, lo);
    while (n > hi) n -= 12;
    while (n < lo) n += 12;
    return n;
  }

  protected hit(out: MusicNote[], part: Part, step: number, vel: number, len = 1, midi: number[] = [], extra: Partial<MusicNote> = {}): void {
    if (step < 0 || step >= this.steps) return;
    out.push({ part, step, len: Math.max(1, len), midi, vel, ...extra });
  }

  /** A ringing power chord on the low strings, with the bass under it. */
  protected power(out: MusicNote[], step: number, len: number, n: number, vel: number): void {
    this.hit(out, 'rhythm', step, vel, len, [n, n + 7, n + 12]);
    this.hit(out, 'bass', step, vel * 0.85, len, [n - 12]);
  }

  /** A palm-muted chug, with the bass. */
  protected chug(out: MusicNote[], step: number, n: number, vel: number): void {
    this.hit(out, 'rhythm', step, vel, 1, [n, n + 7], { mute: true });
    this.hit(out, 'bass', step, vel * 0.8, 1, [n - 12]);
  }

  /** Two bars of melody, the bar `bar` of them, over the chord `chord`. */
  protected melody(out: MusicNote[], mel: Note[], bar: number, chord: number, vel: number, part: Part = 'lead'): void {
    const off = (bar % 2) * this.steps;
    for (const m of mel) {
      if (m.step < off || m.step >= off + this.steps) continue;
      this.hit(out, part, m.step - off, vel, m.len, [this.lead(chord + m.off)], m.bend ? { bend: m.bend } : {});
    }
  }

  /** A melody as it comes back: some notes move to another chord tone; it still ends where it ended. */
  protected vary(mel: Note[]): Note[] {
    if (this.again === 0) return mel;
    return mel.map((m, i) => (i < mel.length - 1 && this.rng.next() < 0.35
      ? { ...m, off: chordTone(m.off + this.rng.pick([-2, 2, 7])) } : m));
  }

  /** A bar of improvised solo: chord tones on the accents, steps and runs between, climbing as it goes. */
  protected solo(out: MusicNote[], sec: Section, bar: number, chord: number, lens: number[], runs: number, accents: number[]): void {
    const r = this.rng, S = this.steps;
    const climb = Math.floor(4 * bar / sec.bars);
    const clamp = () => {
      const lo = 2 + climb, hi = 11 + climb;
      if (this.soloDeg < lo) this.soloDeg = lo + 1;
      if (this.soloDeg > hi) this.soloDeg = hi - 1;
      return this.soloDeg;
    };
    let s = 0;
    while (s < S) {
      if (r.next() < runs) {
        const dir = r.next() < 0.5 ? 1 : -1;
        for (let k = r.int(4, 6); k > 0 && s < S; k--, s++) { this.soloDeg += dir; this.hit(out, 'lead', s, 0.75, 1, [this.lead(clamp())]); }
        continue;
      }
      const len = Math.min(S - s, r.pick(lens));
      if (accents.includes(s)) this.soloDeg = chord + chordTone(this.soloDeg - chord + r.int(-1, 1));
      else this.soloDeg += r.pick([-2, -1, -1, 1, 1, 2]);
      this.hit(out, 'lead', s, 0.85, len, [this.lead(clamp())], len >= 4 && r.next() < 0.4 ? { bend: 2 } : {});
      s += len;
      if (r.next() < 0.1) s += r.pick([1, 2]);
    }
  }

  /** Tom fill over the last `n` sixteenths of the bar, walking down. */
  protected fill(out: MusicNote[], n: number, every = 1): void {
    for (let s = this.steps - n, k = 0; s < this.steps; s++, k++) {
      if (k % every === 0) this.hit(out, 'tom', s, 0.6 + 0.1 * (k % 2), 1, [this.root + 9 - k]);
    }
  }
}

/** The chord tone (root, third, fifth in any octave) nearest to a degree offset from the chord's root. */
function chordTone(off: number): number {
  const m = ((off % 7) + 7) % 7;
  if (m === 6) return off + 1;
  return off - (m === 0 || m === 2 || m === 4 ? 0 : m === 1 || m === 3 || m === 5 ? 1 : 2);
}

/** Fill a form: `head` first, then sections from `body` until about `target` bars, then `tail`. */
function fillForm(r: Rng, target: number, head: Section[], body: (r: Rng, i: number) => Section[], tail: Section[]): Section[] {
  const form = head.slice();
  const bars = () => form.reduce((n, s) => n + s.bars, 0) + tail.reduce((n, s) => n + s.bars, 0);
  for (let i = 0; bars() < target && i < 20; i++) form.push(...body(r, i));
  return form.concat(tail);
}

const S = (kind: SectionKind, bars: number, intensity: number): Section => ({ kind, bars, intensity });

// =================================================== SLAB FOUNDRY

/**
 * THE MOLTEN HAMMER. Industrial: the riff is a few hard hits (chug bursts and
 * stabs on the flat second) with silence between them, the kick doubles every
 * hit, the snare comes once a bar, an anvil rings on the backbeat. The chorus is
 * one huge chord a bar under a slow, falling march; the breakdown pounds in
 * threes.
 */
class FoundryTheme extends ThemeSong {
  private riff: Riff[] = [];
  private riffNow: Riff[] = [];
  private prog: number[] = [];
  private march: Note[] = [];
  private marchNow: Note[] = [];
  /** Per two bars of a verse, the degree the hammer riff stands on: it moves, it does not loop. */
  private roots: number[] = [];

  protected compose(m: Rng): void {
    this.roots = m.pick([[0, 0, 1, 0, 0, 5, 1, 4], [0, 1, 0, 5, 0, 1, 3, 1], [0, 0, 5, 1, 0, 3, 1, 0]]);
    // The hammer riff: two bars of events, each followed by a gap.
    let s = 0;
    while (s < 30) {
      const first = s === 0;
      const r = m.next();
      if (first || r < 0.45) {
        const n = first ? 3 : m.pick([1, 2, 3]);
        for (let k = 0; k < n && s < 32; k++, s++) this.riff.push({ step: s, len: 1, deg: 0, kind: 'chug' });
      } else {
        const len = m.pick([2, 3]);
        this.riff.push({ step: s, len, deg: m.pick([1, 1, 5, 3, 6]), kind: 'stab' });
        s += len;
      }
      s += m.pick([1, 2, 2, 3, 4]);
    }
    this.prog = m.pick([[0, 1, 0, 5], [0, 5, 1, 0], [0, 3, 1, 1], [0, 1, 5, 4]]);
    // The march: long notes on beats one and three, falling, with a pickup now and then.
    let off = m.pick([7, 9]);
    for (let st = 0; st < 32;) {
      const len = st % 8 === 0 && m.next() < 0.3 ? 6 : 8;
      this.march.push({ step: st, len, off: chordTone(off), bend: len === 8 && m.next() < 0.4 ? 1 : 0 });
      if (len === 6) this.march.push({ step: st + 6, len: 2, off: chordTone(off) + 1, bend: 0 });
      off -= m.pick([1, 2, 2]);
      st += 8;
    }
    this.march[this.march.length - 1].off = 0;
  }

  protected arrange(r: Rng, target: number): Section[] {
    return fillForm(r, target, [S('intro', 4, 1), S('verse', r.pick([8, 12]), 2), S('chorus', 8, 3)], (r, i) => {
      const out = [S('verse', 8, 2)];
      if (r.next() < 0.6) out.push(S('break', r.pick([4, 8]), 2));
      if (i > 0 && r.next() < 0.5) out.push(S('solo', 8, 3));
      out.push(S('chorus', 8, 3));
      return out;
    }, [S('outro', 4, 0)]);
  }

  protected enter(sec: Section): void {
    if (sec.kind === 'chorus') this.marchNow = this.vary(this.march);
    // A returning verse drops a hit or two and moves a stab: the hammer never falls the same twice.
    this.riffNow = this.riff.map((e) => ({ ...e }));
    if (this.again === 0) return;
    for (const e of this.riffNow) {
      if (e.kind === 'stab' && this.rng.next() < 0.4) e.deg = this.rng.pick([1, 3, 5, 6]);
    }
    const drop = this.riffNow.filter((e) => e.kind === 'chug' && e.step > 0);
    if (drop.length > 2) this.riffNow.splice(this.riffNow.indexOf(this.rng.pick(drop)), 1);
  }

  protected write(sec: Section, bar: number, last: boolean, next: SectionKind | null, out: MusicNote[]): void {
    const root = this.root;
    const anvil = (s: number, v: number) => this.hit(out, 'anvil', s, v, 4, [root + 21]);
    const half = (bar % 2) * 16;
    const hammer = (vel: number, kick: boolean) => {
      const on = this.roots[(Math.floor(bar / 2) + 4 * this.again) % this.roots.length];
      const turn = bar % 8 === 7 && sec.kind === 'verse'; // every eighth bar ends on falling stabs
      for (const e of this.riffNow) {
        if (e.step < half || e.step >= half + 16) continue;
        const s = e.step - half;
        if (turn && s >= 12) continue;
        if (e.kind === 'chug') this.chug(out, s, this.low(on), vel);
        else this.power(out, s, e.len, this.low(on + e.deg), vel);
        if (kick) this.hit(out, 'kick', s, s === 0 ? 0.95 : 0.8);
      }
      if (turn) for (const [s, d] of [[12, 3], [13, 2], [14, 1], [15, 1]]) { this.power(out, s, 1, this.low(d), vel); if (kick) this.hit(out, 'kick', s, 0.85); }
    };
    switch (sec.kind) {
      case 'intro':
        // The forge starting up: the anvil on every beat, then the riff, muted, under it.
        for (let s = 0; s < 16; s += 4) anvil(s, s === 0 ? 0.7 : 0.45);
        this.hit(out, 'kick', 0, 0.8);
        if (bar >= 2) hammer(0.55, false);
        if (last) for (let s = 8; s < 16; s++) this.hit(out, 'snare', s, 0.3 + 0.07 * (s - 8));
        break;
      case 'verse':
      case 'solo':
        if (bar === 0) this.hit(out, 'crash', 0, 0.8, 16);
        hammer(1, true);
        this.hit(out, 'snare', 8, 0.9);
        anvil(4, 0.5); anvil(12, 0.5);
        if (sec.kind === 'solo') this.solo(out, sec, bar, this.prog[Math.floor(bar / 2) % 4], [2, 2, 3, 4, 6], 0.15, [0, 8]);
        if (last && next) this.fill(out, 4);
        break;
      case 'chorus': {
        const chord = this.prog[bar % 4];
        this.power(out, 0, 16, this.low(chord), 1);
        if (bar % 2 === 0) this.hit(out, 'crash', 0, 0.75, 16);
        for (const s of [0, 3, 6, 10]) this.hit(out, 'kick', s, s ? 0.75 : 0.95);
        this.hit(out, 'snare', 4, 0.85); this.hit(out, 'snare', 12, 0.85);
        anvil(12, 0.4);
        for (let s = 0; s < 16; s += 2) this.hit(out, 'hat', s, 0.22);
        this.melody(out, this.marchNow, bar, chord, 0.85);
        this.hit(out, 'pad', 0, 0.35, 16, [chord, chord + 2, chord + 4].map((d) => this.note(d, root + 12)));
        if (last && next) this.fill(out, 4);
        break;
      }
      case 'break': {
        // The breakdown: pounding in threes, 3+3+3+3+4, everything on the same hits.
        const lastBar = bar === sec.bars - 1;
        for (const s of [0, 3, 6, 9, 12]) {
          const deg = s === 12 && bar % 2 === 1 ? 1 : 0;
          if (s === 0 || s === 12) this.power(out, s, 3, this.low(deg), 1);
          else this.chug(out, s, root, 0.95);
          this.hit(out, 'kick', s, 0.9);
        }
        anvil(0, 0.65);
        this.hit(out, 'crash', 0, 0.55, 8);
        this.hit(out, 'snare', 8, 0.95);
        if (lastBar && next) for (let s = 12; s < 16; s++) this.hit(out, 'snare', s, 0.6 + 0.1 * (s - 12));
        break;
      }
      case 'outro':
        if (bar === 0) { this.power(out, 0, 32, this.low(0), 1); this.hit(out, 'crash', 0, 0.9, 16); this.hit(out, 'kick', 0, 1); }
        for (let s = 0; s < 16; s += 4) anvil(s, 0.55 * (1 - bar / sec.bars) + 0.05);
        break;
      default:
        break;
    }
  }
}

// =================================================== STORMWING

/**
 * EYE OF THE GALE. In 7/8 (2+2+3): the rhythm guitars tremolo-pick a melodic
 * line, a new note every group, over blast beats. The chorus soars with
 * double-kick under it; the break is the dive, half time, the guitars held and a
 * galloping chug, with the wind howling over it.
 */
class StormwingTheme extends ThemeSong {
  /** Groups of a 7/8 bar, in sixteenths. */
  private readonly groups = [4, 4, 6];
  /** The tremolo line: a degree per group, four bars. */
  private line: number[] = [];
  private lineNow: number[] = [];
  private prog: number[] = [];
  private soar: Note[] = [];
  private soarNow: Note[] = [];

  protected compose(m: Rng): void {
    // The line climbs and falls through the scale, leaning on the raised seventh (degree 6) to come home.
    let d = 0;
    for (let i = 0; i < 12; i++) {
      if (i % 3 === 0) d = m.pick([0, 0, 2, 4, 5]);
      else d += m.pick([-2, -1, 1, 1, 2, 3]);
      d = Math.max(-1, Math.min(9, d));
      this.line.push(d);
    }
    this.line[10] = 6; this.line[11] = 7;
    this.prog = m.pick([[0, 5, 3, 4], [0, 3, 5, 4], [0, 5, 2, 4], [0, 6, 5, 4]]);
    // The soaring melody: a long note per group, sometimes split, leaping by thirds.
    let off = m.pick([4, 7]);
    for (let bar = 0, s = 0; bar < 2; bar++) {
      for (const g of this.groups) {
        if (g === 6 && m.next() < 0.5) {
          this.soar.push({ step: s, len: 4, off, bend: 0 }, { step: s + 4, len: 2, off: off + 1, bend: 0 });
        } else this.soar.push({ step: s, len: g, off, bend: g === 6 && m.next() < 0.5 ? 2 : 0 });
        off = chordTone(off + m.pick([-2, 2, 2, 4, -1]));
        off = Math.max(0, Math.min(9, off));
        s += g;
      }
    }
    this.soar[this.soar.length - 1].off = 6; // ends on the raised seventh: the chorus never quite lands
  }

  protected arrange(r: Rng, target: number): Section[] {
    return fillForm(r, target, [S('intro', 4, 1), S('verse', 8, 3), S('chorus', 8, 3)], (r, i) => {
      const out = [S('verse', r.pick([4, 8]), 3)];
      out.push(S('break', r.pick([4, 8]), 2));
      if (i < 2) out.push(S('solo', r.pick([8, 12]), 3));
      out.push(S('chorus', 8, 3));
      return out;
    }, [S('outro', 4, 0)]);
  }

  protected enter(sec: Section): void {
    if (sec.kind === 'chorus') this.soarNow = this.vary(this.soar);
    // A returning verse bends a few of the line's notes.
    this.lineNow = this.line.map((d, i) => (this.again && i % 3 && this.rng.next() < 0.3 ? d + this.rng.pick([-1, 1]) : d));
  }

  /** The tremolo note of a degree: low enough that its fifth stays on the rhythm guitars. */
  private trem(deg: number): number {
    let n = this.note(deg, this.root);
    while (n > this.root + 17) n -= 12;
    while (n < this.root) n += 12;
    return n;
  }

  protected write(sec: Section, bar: number, last: boolean, next: SectionKind | null, out: MusicNote[]): void {
    const S14 = this.steps;
    const tremolo = (vel: number, chord: number | null) => {
      let s = 0;
      this.groups.forEach((g, gi) => {
        // The line's second statement, four bars on, is a third higher.
        const deg = chord ?? this.lineNow[(bar % 4) * 3 + gi] + (bar % 8 >= 4 ? 2 : 0);
        const n = chord === null ? this.trem(deg) : this.low(deg);
        for (let k = 0; k < g; k++) this.hit(out, 'rhythm', s + k, vel * (k % 2 ? 0.75 : 1), 1, chord === null ? [n, n + 7] : [n, n + 7, n + 12]);
        this.hit(out, 'bass', s, 0.8, g, [this.low(deg) - 12]);
        s += g;
      });
    };
    const blast = () => {
      for (let s = 0; s < S14; s++) {
        if (s % 2 === 0) { this.hit(out, 'kick', s, 0.8); this.hit(out, 'hat', s, 0.25); } else this.hit(out, 'snare', s, 0.5);
      }
    };
    const gust = (vel: number, len: number) => this.hit(out, 'wind', 0, vel, len, [this.root + 36]);
    switch (sec.kind) {
      case 'intro':
        // The wind, then the line alone, quiet, no drums.
        if (bar % 2 === 0) gust(0.8, S14 * 2);
        if (bar >= 1) tremolo(0.45, null);
        if (last) for (let s = 7; s < S14; s++) this.hit(out, 'snare', s, 0.3 + 0.08 * (s - 7));
        break;
      case 'verse':
        if (bar === 0) this.hit(out, 'crash', 0, 0.85, S14);
        tremolo(0.75, null);
        blast();
        if (last && next) this.fill(out, 6);
        break;
      case 'chorus':
      case 'solo': {
        const chord = this.prog[Math.floor(bar / 2) % 4];
        tremolo(0.8, chord);
        if (bar % 2 === 0) this.hit(out, 'crash', 0, 0.7, S14);
        for (let s = 0; s < S14; s++) this.hit(out, 'kick', s, s % 2 ? 0.5 : 0.7); // double kick, every sixteenth
        this.hit(out, 'snare', 4, 0.85); this.hit(out, 'snare', 8, 0.85);
        this.hit(out, 'snare', 11, 0.55);
        if (sec.kind === 'chorus') {
          this.melody(out, this.soarNow, bar, chord, 0.85);
          if (bar % 4 === 3) gust(0.45, S14);
        } else this.solo(out, sec, bar, chord, [1, 2, 2, 3], 0.35, [0, 4, 8]);
        if (last && next) this.fill(out, 6);
        break;
      }
      case 'break': {
        // The dive: half time, a held chord and a galloping chug, the wind over it.
        const deg = [0, 5, 4, 6, 0, 3, 5, 4][(bar + 4 * this.again) % 8];
        const n = this.low(deg);
        if (bar % 2 === 0) { this.power(out, 0, S14 * 2, n, 0.9); gust(0.7, S14 * 2); this.hit(out, 'crash', 0, 0.6, S14); }
        else for (const s of [0, 2, 3, 4, 6, 7, 8, 10, 11]) this.chug(out, s, this.root, s % 4 === 0 ? 0.95 : 0.75);
        this.hit(out, 'kick', 0, 0.9); this.hit(out, 'kick', 10, 0.7);
        this.hit(out, 'snare', 7, 0.9);
        for (let s = 0; s < S14; s += 2) this.hit(out, 'hat', s, 0.2);
        if (bar % 4 === 1) this.hit(out, 'lead', 0, 0.6, S14 * 2, [this.lead(7)], { bend: 5 }); // the cry of the bird
        if (last && next) this.fill(out, 4);
        break;
      }
      case 'outro':
        if (bar === 0) { this.power(out, 0, S14 * 3, this.low(0), 1); this.hit(out, 'crash', 0, 0.9, S14); this.hit(out, 'kick', 0, 1); }
        if (bar % 2 === 0) gust(0.6 * (1 - bar / sec.bars) + 0.1, S14 * 2);
        break;
      default:
        break;
    }
  }
}

// =================================================== THE CARILLON

/**
 * THE THIRTEENTH HOUR. A dance of the dead in 3/4: a low chord on one, muted
 * chords on two and three, the chords swinging like a pendulum between the tonic
 * and the flat second. A clock ticks through all of it; bells ring changes on a
 * four-note chime. In the break the clock races ahead (the bars get faster), and
 * the song ends on thirteen tolls of the bell.
 */
class CarillonTheme extends ThemeSong {
  private chime: number[] = [];
  private swing: number[] = [];
  private prog: number[] = [];
  private dance: Note[] = [];
  private danceNow: Note[] = [];
  /** The oom-pah-pah's shape: per beat, a chug, a double chug or a rest. */
  private oom: ('one' | 'two' | 'rest')[] = [];

  protected compose(m: Rng): void {
    // Four bells, all different, from the chord tones and the flat second.
    const pool = [0, 1, 2, 4, 5, 7];
    while (this.chime.length < 4) {
      const d = m.pick(pool);
      if (!this.chime.includes(d)) this.chime.push(d);
    }
    this.swing = m.pick([[0, 1, 0, 1, 0, 1, 5, 4], [0, 1, 0, 5, 0, 1, 3, 4], [0, 1, 3, 1, 0, 1, 5, 1]]);
    this.prog = m.pick([[0, 5, 3, 1], [0, 3, 5, 1], [0, 5, 1, 4]]);
    this.oom = [m.pick(['one', 'one', 'two'] as const), m.pick(['one', 'two', 'rest'] as const)];
    // The dance: dotted waltz rhythms, three beats a bar.
    let off = m.pick([4, 7]);
    for (let st = 0; st < 24;) {
      const shape = m.pick([[6, 2, 4], [4, 4, 4], [8, 4], [4, 8]]);
      for (const len of shape) {
        this.dance.push({ step: st, len, off, bend: len >= 8 && m.next() < 0.5 ? 1 : 0 });
        off = chordTone(off + m.pick([-1, -1, 1, 2, -2]));
        off = Math.max(-1, Math.min(9, off));
        st += len;
      }
    }
    this.dance[this.dance.length - 1].off = 0;
  }

  protected arrange(r: Rng, target: number): Section[] {
    return fillForm(r, target, [S('intro', 4, 0), S('verse', r.pick([8, 12]), 2), S('chorus', 8, 3)], (r, i) => {
      const out = [S('verse', 8, 2)];
      if (i % 2 === 0) out.push(S('break', 8, 1));
      if (r.next() < 0.5) out.push(S('solo', 8, 3));
      out.push(S('chorus', 8, 3));
      return out;
    }, [S('outro', 13, 0)]);
  }

  protected enter(sec: Section): void {
    if (sec.kind === 'chorus') this.danceNow = this.vary(this.dance);
  }

  /** The break's clock races: each bar a little faster than the last. */
  protected stepSecAt(sec: Section, bar: number): number {
    return sec.kind === 'break' ? this.stepSec * Math.max(0.7, 1 - 0.045 * bar) : this.stepSec;
  }

  private bells(out: MusicNote[], order: number, vel: number): void {
    // Ringing changes: the four bells in a new order each bar, as a carillon's player would.
    const c = this.chime;
    const orders = [[0, 1, 2, 3], [1, 0, 3, 2], [1, 3, 0, 2], [3, 1, 2, 0]];
    const o = orders[order % orders.length];
    for (let k = 0; k < 3; k++) this.hit(out, 'bell', k * 4, vel, 4, [this.lead(c[o[k]])]);
  }

  protected write(sec: Section, bar: number, last: boolean, next: SectionKind | null, out: MusicNote[]): void {
    const root = this.root;
    const ticks = (vel: number) => { for (const s of [0, 4, 8]) this.hit(out, 'tick', s, vel * (s ? 0.75 : 1), 1, [s % 8 ? 76 : 81]); };
    const waltz = (deg: number, vel: number) => {
      const n = this.low(deg);
      this.power(out, 0, 4, n, vel);
      this.oom.forEach((kind, i) => {
        const s = 4 + 4 * i;
        if (kind === 'rest') return;
        this.chug(out, s, n, vel * 0.85);
        if (kind === 'two') this.chug(out, s + 2, n, vel * 0.7);
      });
    };
    switch (sec.kind) {
      case 'intro':
        ticks(0.6);
        this.bells(out, bar, 0.75);
        if (bar >= 2) this.hit(out, 'pad', 0, 0.5, 12, [0, 2, 4].map((d) => this.note(d, root + 12)));
        break;
      case 'verse':
      case 'solo': {
        // A returning verse swings from further along the pendulum.
        const deg = this.swing[(bar + 3 * this.again) % 8];
        if (bar === 0) this.hit(out, 'crash', 0, 0.8, 12);
        waltz(deg, 1);
        ticks(0.45);
        this.hit(out, 'kick', 0, 0.95);
        if (this.again > 0 || bar % 2) this.hit(out, 'kick', 10, 0.6);
        this.hit(out, 'snare', 4, 0.45); this.hit(out, 'snare', 8, 0.85);
        if (sec.kind === 'solo') this.solo(out, sec, bar, deg, [2, 2, 4, 4, 6], 0.2, [0, 4, 8]);
        else if (bar % 4 === 3) this.bells(out, bar >> 2, 0.45);
        if (last && next) this.fill(out, 4);
        break;
      }
      case 'chorus': {
        const chord = this.prog[Math.floor(bar / 2) % 4];
        this.power(out, 0, 12, this.low(chord), 1);
        if (bar % 2 === 0) this.hit(out, 'crash', 0, 0.75, 12);
        for (const s of [0, 2, 6]) this.hit(out, 'kick', s, s ? 0.7 : 0.95);
        this.hit(out, 'snare', 4, 0.8); this.hit(out, 'snare', 8, 0.8);
        for (let s = 0; s < 12; s += 2) this.hit(out, 'hat', s, 0.22);
        this.melody(out, this.danceNow, bar, chord, 0.8);
        this.melody(out, this.danceNow, bar, chord, 0.45, 'bell'); // the bells double the tune
        if (last && next) this.fill(out, 4);
        break;
      }
      case 'break':
        // The clock runs away: ticks, the bass on the pendulum, the bells, kicks coming in on the beat.
        ticks(0.8);
        this.hit(out, 'bass', 0, 0.7, 12, [this.low(this.swing[bar % 8]) - 12]);
        this.bells(out, bar, 0.6);
        if (bar >= sec.bars / 2) for (const s of [0, 4, 8]) this.hit(out, 'kick', s, 0.7);
        if (last && next) for (let s = 6; s < 12; s++) this.hit(out, 'snare', s, 0.35 + 0.1 * (s - 6));
        break;
      case 'outro':
        // Thirteen tolls. The band strikes the first; the clock stops halfway.
        if (bar === 0) { this.power(out, 0, 24, this.low(0), 1); this.hit(out, 'crash', 0, 0.9, 12); this.hit(out, 'kick', 0, 1); }
        this.hit(out, 'bell', 0, 0.85 - 0.03 * bar, 12, [root + 24]);
        if (bar < 6) ticks(0.4);
        break;
      default:
        break;
    }
  }
}

// =================================================== TIDECALLER

/**
 * UNDERTOW. Doom, slow: one chord a bar struck and left to ring, the chords
 * rising and falling like a swell, a dragging chug pulling into the next one.
 * Waves wash through the quiet parts, the lead wails long bent notes and calls
 * like a siren, and the chorus is the surge: the drums go to double time under
 * the same slow chords. Under water (the ambient part) only the drone, a clean
 * guitar and the waves.
 */
class TidecallerTheme extends ThemeSong {
  private swell: number[] = [];
  /** Per bar of the swell: what pulls into the next chord. */
  private pull: ('drag' | 'neighbour' | 'none')[] = [];
  private prog: number[] = [];
  private wail: Note[] = [];
  private wailNow: Note[] = [];
  private arp: number[] = [];

  protected compose(m: Rng): void {
    this.swell = m.pick([[0, 2, 3, 2], [0, 3, 5, 4], [0, 5, 3, 6], [0, 2, 5, 4]]);
    this.pull = this.swell.map(() => m.pick(['drag', 'drag', 'neighbour', 'none'] as const));
    this.prog = m.pick([[0, 5, 6, 4], [0, 3, 5, 6], [0, 6, 5, 3]]);
    // The wail: three or four long notes over two bars, bent up into.
    let off = m.pick([4, 7]);
    for (let st = 0; st < 32;) {
      const len = Math.min(32 - st, m.pick([8, 12, 16]));
      this.wail.push({ step: st, len, off, bend: m.next() < 0.6 ? 2 : 0 });
      off = chordTone(off + m.pick([-2, -1, 2, 3]));
      off = Math.max(0, Math.min(9, off));
      st += len;
    }
    this.wail[this.wail.length - 1].off = 0;
    this.arp = [0, 4, 7, m.pick([9, 11, 2]), 7, 4];
  }

  protected arrange(r: Rng, target: number): Section[] {
    return fillForm(r, target, [S('intro', 4, 0), S('verse', 8, 2), S('build', 4, 2), S('chorus', 8, 3)], (r, i) => {
      const out = [S('ambient', 4, 0), S('verse', r.pick([4, 8]), 2)];
      if (i === 0 || r.next() < 0.4) out.push(S('solo', 8, 3));
      out.push(S('build', 2, 2), S('chorus', 8, 3));
      return out;
    }, [S('outro', 4, 0)]);
  }

  protected enter(sec: Section): void {
    if (sec.kind === 'chorus') this.wailNow = this.vary(this.wail);
  }

  private waves(out: MusicNote[], bar: number, vel: number): void {
    if (bar % 2 === 0) this.hit(out, 'wave', 0, vel, 32, [this.root]);
  }

  /** The siren: a long note gliding up a fifth, the boss calling the tide. */
  private siren(out: MusicNote[], vel: number): void {
    this.hit(out, 'lead', 0, vel, 28, [this.lead(4)], { bend: 7 });
  }

  protected write(sec: Section, bar: number, last: boolean, next: SectionKind | null, out: MusicNote[]): void {
    const root = this.root;
    const drone = (vel: number) => this.hit(out, 'pad', 0, vel, 16, [root + 12, root + 19]);
    const doom = (deg: number, vel: number, pull: 'drag' | 'neighbour' | 'none') => {
      const n = this.low(deg);
      this.power(out, 0, pull === 'none' ? 16 : 11, n, vel);
      if (pull === 'drag') for (const s of [12, 13, 14]) this.chug(out, s, root, vel * (0.6 + 0.1 * (s - 12)));
      if (pull === 'neighbour') this.power(out, 11, 5, this.low(deg + 1), vel * 0.85);
    };
    switch (sec.kind) {
      case 'intro':
      case 'ambient':
        this.waves(out, bar, 0.75);
        drone(0.55);
        for (let s = 0, k = 0; s < 16; s += 2, k++) {
          this.hit(out, 'clean', s, k === 0 ? 0.6 : 0.42, 4, [this.note(this.swell[bar % 4] + this.arp[k % this.arp.length], root + 12)]);
        }
        if (sec.kind === 'intro' && bar === 1) this.siren(out, 0.55);
        if (sec.kind === 'ambient' && bar === 2) this.melody(out, this.wail, 0, this.swell[2], 0.5, 'clean');
        break;
      case 'verse':
      case 'solo': {
        const i = bar % 4;
        if (bar === 0) this.hit(out, 'crash', 0, 0.85, 16);
        doom(this.swell[i], 1, this.pull[i]);
        this.hit(out, 'kick', 0, 0.95); this.hit(out, 'kick', 6, 0.8);
        if (this.again > 0) this.hit(out, 'kick', 10, 0.6);
        this.hit(out, 'snare', 8, 0.95);
        for (let s = 0; s < 16; s += 4) this.hit(out, 'hat', s, 0.3);
        if (sec.kind === 'solo') this.solo(out, sec, bar, this.swell[i], [4, 4, 6, 8], 0.05, [0, 8]);
        else if (bar % 8 === 5) this.siren(out, 0.45);
        if (last && next) this.fill(out, 8, 2);
        break;
      }
      case 'build':
        // The tide rising: the chord struck harder each bar, kicks on the beat, a roll to the surge.
        this.power(out, 0, 16, this.low(0), 0.6 + 0.2 * bar);
        for (let s = 0; s < 16; s += 4) this.hit(out, 'kick', s, 0.6 + 0.1 * bar);
        this.waves(out, 0, 0.5);
        if (last) for (let s = 8; s < 16; s++) this.hit(out, 'snare', s, 0.35 + 0.08 * (s - 8));
        break;
      case 'chorus': {
        // The surge: the same slow chords, the drums at double time under them.
        const chord = this.prog[Math.floor(bar / 2) % 4];
        this.power(out, 0, 8, this.low(chord), 1);
        this.power(out, 8, 8, this.low(chord), 0.9);
        if (bar % 2 === 0) this.hit(out, 'crash', 0, 0.8, 16);
        for (let s = 0; s < 16; s += 2) this.hit(out, 'kick', s, s % 4 ? 0.6 : 0.85);
        this.hit(out, 'snare', 4, 0.9); this.hit(out, 'snare', 12, 0.9);
        for (let s = 0; s < 16; s += 2) this.hit(out, 'hat', s, 0.26);
        this.melody(out, this.wailNow, bar, chord, 0.85);
        if (last && next) this.fill(out, 4);
        break;
      }
      case 'outro':
        if (bar === 0) { this.power(out, 0, 32, this.low(0), 1); this.hit(out, 'crash', 0, 0.9, 16); this.hit(out, 'kick', 0, 1); }
        this.waves(out, bar, 0.7 * (1 - bar / sec.bars) + 0.1);
        drone(0.4 * (1 - bar / sec.bars) + 0.05);
        break;
      default:
        break;
    }
  }
}

const WRITERS: Record<BossId, new (def: BossTheme) => ThemeSong> = {
  foundry: FoundryTheme,
  stormwing: StormwingTheme,
  carillon: CarillonTheme,
  tidecaller: TidecallerTheme,
};

/** A boss's theme song, arranged by `seed`. */
export function bossSong(boss: BossId, seed: number): SongWriter {
  const def = BOSS_THEMES[boss];
  return new WRITERS[boss](def).init(seed, def);
}
