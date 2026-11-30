// Soundtrack tests: `npm run test:music`. The composer (src/audio/composer.ts)
// is read song by song, without sound: every song must end, keep its notes
// inside its bars and its instruments' ranges, be heavy on guitar in battle,
// and never turn into a loop (the whole point of composing it live).
import { bossSong } from '../src/audio/bossThemes';
import { Composer, SONG_LIST_MAX, SONG_MAX, cleanSongIds, parseSongId, pickSong, songId, type Bar, type Mood, type SongWriter } from '../src/audio/composer';
import { Rng } from '../src/core/rng';
import { BOSS_THEMES, MUSIC } from '../src/config/music';
import { BOSS_IDS } from '../src/config/boss';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
  if (!ok) failed++;
}

function song(seed: number, mood: Mood): { c: Composer; bars: Bar[] } {
  const c = new Composer(seed, mood);
  const bars: Bar[] = [];
  for (let b = c.nextBar(); b && bars.length < 2000; b = c.nextBar()) bars.push(b);
  return { c, bars };
}

const sig = (b: Bar) => JSON.stringify(b.notes.filter((n) => n.part !== 'hat' && n.part !== 'kick' && n.part !== 'snare' && n.part !== 'tom'));
const SEEDS = Array.from({ length: 40 }, (_, i) => (i * 2654435761) >>> 0);

for (const mood of ['match', 'menu'] as const) {
  const [lo, hi] = mood === 'match' ? MUSIC.matchLength : MUSIC.menuLength;
  let ended = 0, inBars = 0, inRange = 0, lengthOk = 0, noRuns = 0, varied = 0, total = 0;
  let worstRun = 0, worstVaried = 1;
  for (const seed of SEEDS) {
    const { c, bars } = song(seed, mood);
    total++;
    if (bars.length > 0 && bars.length < 2000 && c.nextBar() === null) ended++;
    const secs = bars.reduce((n, b) => n + b.steps * b.stepSec, 0);
    if (secs >= lo * 0.8 && secs <= hi * 1.5) lengthOk++;
    if (bars.every((b) => b.notes.every((n) => n.step >= 0 && n.step < b.steps && n.len > 0 && n.vel > 0 && n.vel <= 1))) inBars++;
    // Instruments stay in their ranges: nothing under the lowest string, the lead no higher than about A5.
    const ok = bars.every((b) => b.notes.every((n) =>
      n.part === 'rhythm' ? n.midi.every((m) => m >= c.root && m <= c.root + 24)
      : n.part === 'bass' ? n.midi[0] >= c.root - 12 && n.midi[0] < c.root
      : n.part === 'lead' ? n.midi[0] >= c.root + 24 && n.midi[0] <= 84
      : true));
    if (ok) inRange++;
    // Not a loop: the same bar never comes more than four times in a row, and most of the song is not repeats.
    let run = 1, longest = 1;
    for (let i = 1; i < bars.length; i++) { run = sig(bars[i]) === sig(bars[i - 1]) ? run + 1 : 1; longest = Math.max(longest, run); }
    worstRun = Math.max(worstRun, longest);
    if (longest <= 4) noRuns++;
    const distinct = new Set(bars.map(sig)).size / bars.length;
    worstVaried = Math.min(worstVaried, distinct);
    if (distinct >= 0.35) varied++;
  }
  check(`${mood}: every song ends`, ended === total, `${ended}/${total}`);
  check(`${mood}: songs last about as long as MUSIC says`, lengthOk === total, `${lengthOk}/${total}`);
  check(`${mood}: every note is inside its bar, with a loudness in 0..1`, inBars === total);
  check(`${mood}: instruments stay in their ranges`, inRange === total, `${inRange}/${total}`);
  check(`${mood}: no bar repeats more than four times in a row`, noRuns === total, `longest run ${worstRun}`);
  check(`${mood}: at least a third of each song's bars are unlike any other`, varied === total, `lowest ${(worstVaried * 100).toFixed(0)}%`);
}

// Battle songs are guitar music: chugs, ringing chords, a lead, and solos.
{
  let heavy = 0, withLead = 0, solos = 0, oddMeters = 0;
  for (const seed of SEEDS) {
    const { c, bars } = song(seed, 'match');
    const notes = bars.flatMap((b) => b.notes);
    if (notes.some((n) => n.part === 'rhythm' && n.mute) && notes.some((n) => n.part === 'rhythm' && !n.mute)) heavy++;
    if (notes.some((n) => n.part === 'lead')) withLead++;
    if (c.form.some((s) => s.kind === 'solo')) solos++;
    if (c.steps !== 16) oddMeters++;
  }
  check('match: every song has palm-muted chugs and open power chords', heavy === SEEDS.length, `${heavy}/${SEEDS.length}`);
  check('match: every song has a lead guitar', withLead === SEEDS.length);
  check('match: most songs have a solo', solos >= SEEDS.length * 0.6, `${solos}/${SEEDS.length}`);
  check('match: some songs are in odd meters (7/8, 3/4)', oddMeters > 0 && oddMeters < SEEDS.length, `${oddMeters}/${SEEDS.length}`);
}

// Menu songs are the calm ones: no chugging riffs.
{
  const chugs = SEEDS.filter((s) => song(s, 'menu').bars.some((b) => b.notes.some((n) => n.part === 'rhythm' && n.mute))).length;
  check('menu: no palm-muted riffs in the menu songs', chugs === 0, `${chugs} with chugs`);
}

// One song after another: each is new (key, tempo, meter or mode change), and a seed always gives the same song.
{
  let same = 0;
  for (let i = 1; i < SEEDS.length; i++) {
    const a = new Composer(SEEDS[i - 1], 'match'), b = new Composer(SEEDS[i], 'match');
    if (a.bpm === b.bpm && a.root === b.root && a.modeName === b.modeName && a.steps === b.steps) same++;
  }
  check('consecutive songs differ', same === 0, `${same} alike`);
  const x = song(1234, 'match').bars.map(sig).join('|'), y = song(1234, 'match').bars.map(sig).join('|');
  check('the same seed writes the same song', x === y);
  const keys = new Set(SEEDS.map((s) => { const c = new Composer(s, 'match'); return `${c.root}|${c.modeName}`; }));
  check('songs use many keys and modes', keys.size >= 10, `${keys.size} combinations`);
}

// The jukebox: song numbers, and choosing songs by the player's likes and blocks.
{
  const id = songId('match', 482913), menu = songId('menu', 7341);
  check('song numbers name the kind and the seed', id === 'B-482913' && menu === 'M-007341', `${id} ${menu}`);
  const back = parseSongId(id), loose = parseSongId(' m 7341 ');
  check('a song number reads back to its song', back?.mood === 'match' && back.seed === 482913 && loose?.mood === 'menu' && loose.seed === 7341);
  const bad = ['', 'X-123', 'B-0', `B-${SONG_MAX + 1}`, 'B-1234567', 'B--5', 42, null, 'B-12a'];
  check('anything else is not a song number', bad.every((x) => parseSongId(x) === null));
  const cleaned = cleanSongIds(['b-5', 'B-000005', 'junk', 7, 'M-9', 'B-0']);
  check('saved lists keep only real song numbers, once each', JSON.stringify(cleaned) === JSON.stringify(['B-000005', 'M-000009']), cleaned.join(','));
  check('saved lists are capped', cleanSongIds(Array.from({ length: 1000 }, (_, i) => `B-${i + 1}`)).length === SONG_LIST_MAX);
  check('a saved list that is not a list is empty', cleanSongIds('B-1').length === 0 && cleanSongIds(undefined).length === 0);

  const rng = new Rng(9);
  // A tiny random source that keeps landing on the same few seeds, so blocks really get in the way.
  const few = () => [0.1, 0.1, 0.5, 0.1, 0.9][Math.floor(rng.next() * 5)];
  const blocked = [songId('match', 1 + Math.floor(0.1 * SONG_MAX)), songId('match', 1 + Math.floor(0.5 * SONG_MAX))];
  let hitBlocked = 0;
  for (let i = 0; i < 200; i++) if (blocked.includes(songId('match', pickSong('match', { liked: [], blocked, favouritesOnly: false }, few)))) hitBlocked++;
  check('a blocked song is never chosen', hitBlocked === 0, `${hitBlocked} times`);

  const liked = ['B-000111', 'B-000222', 'M-000333', 'B-000444'];
  const taste = { liked, blocked: ['B-000444'], favouritesOnly: true };
  const picks = new Set(Array.from({ length: 200 }, () => songId('match', pickSong('match', taste, () => rng.next(), 'B-000111'))));
  check('favourites only plays liked songs of that kind, not blocked ones, not the one just heard',
    [...picks].every((p) => p === 'B-000222'), [...picks].join(','));
  const menuPick = pickSong('menu', taste, () => rng.next());
  check('favourites only with one liked song of a kind plays it', menuPick === 333, String(menuPick));
  const none = pickSong('menu', { liked: ['B-000111'], blocked: [], favouritesOnly: true }, () => rng.next());
  check('favourites only with no liked song of that kind plays a new one', none >= 1 && none <= SONG_MAX);
  const off = new Set(Array.from({ length: 50 }, () => pickSong('match', { ...taste, favouritesOnly: false }, () => rng.next())));
  check('with favourites only off, songs are new', off.size > 40, `${off.size} different`);
}

// Boss themes: each boss has its own song, written by its own writer
// (bossThemes.ts). Its identity is fixed (key, tempo, meter, riffs, the main
// melody), so it is recognised fight after fight; the arrangement changes every
// time. And the four are different songs, not one song with other settings:
// different grooves, riffs and instruments.
{
  const play = (c: SongWriter) => { const bars: Bar[] = []; for (let b = c.nextBar(); b && bars.length < 2000; b = c.nextBar()) bars.push(b); return bars; };
  const leadOf = (bars: Bar[]) => JSON.stringify(bars.filter((b) => b.section === 'chorus').slice(0, 8).map((b) => b.notes.filter((n) => n.part === 'lead')));
  const onsets = (bars: Bar[], part: string) => JSON.stringify(bars.filter((b) => b.section === 'verse').slice(1, 3).map((b) => [...new Set(b.notes.filter((n) => n.part === part).map((n) => n.step))]));
  const kicks = new Set<string>(), riffs = new Set<string>(), grooves = new Set<string>(), motifs = new Set<string>();
  const own = new Map<string, Set<string>>();
  for (const id of BOSS_IDS) {
    const th = BOSS_THEMES[id];
    check(`${id}: has a theme in a known tuning`, !!th && (MUSIC.tunings as readonly number[]).includes(th.root), th?.title);
    const first = play(bossSong(id, SEEDS[0]));
    const motif = leadOf(first);
    motifs.add(motif);
    kicks.add(onsets(first, 'kick'));
    riffs.add(onsets(first, 'rhythm'));
    grooves.add(`${th.bpm}|${th.steps}|${th.mode}|${th.root}`);
    own.set(id, new Set(first.flatMap((b) => b.notes.map((n) => n.part))));
    let ended = 0, lengthOk = 0, inBars = 0, inRange = 0, heavy = 0, varied = 0, sameTheme = 0;
    const forms = new Set<string>();
    for (const seed of SEEDS.slice(0, 20)) {
      const c = bossSong(id, seed);
      const bars = play(c);
      if (bars.length > 0 && bars.length < 2000 && c.nextBar() === null) ended++;
      const secs = bars.reduce((n, b) => n + b.steps * b.stepSec, 0);
      if (secs >= MUSIC.matchLength[0] * 0.8 && secs <= MUSIC.matchLength[1] * 1.5 && Math.abs(secs - c.length) < 0.01) lengthOk++;
      if (c.bpm === th.bpm && c.steps === th.steps && c.root === th.root && c.modeName === th.mode && leadOf(bars) === motif) sameTheme++;
      forms.add(JSON.stringify(c.form));
      const notes = bars.flatMap((b) => b.notes);
      if (bars.every((b) => b.notes.every((n) => n.step >= 0 && n.step < b.steps && n.len > 0 && n.vel > 0 && n.vel <= 1))) inBars++;
      if (notes.every((n) => n.part === 'rhythm' ? n.midi.every((m) => m >= c.root && m <= c.root + 24)
        : n.part === 'bass' ? n.midi[0] >= c.root - 12 && n.midi[0] < c.root
        : n.part === 'lead' ? n.midi[0] >= c.root + 24 && n.midi[0] <= 84 : true)) inRange++;
      if (notes.some((n) => n.part === 'rhythm' && n.mute) && notes.some((n) => n.part === 'rhythm' && !n.mute) && notes.some((n) => n.part === 'lead')) heavy++;
      let run = 1, longest = 1;
      for (let i = 1; i < bars.length; i++) { run = sig(bars[i]) === sig(bars[i - 1]) ? run + 1 : 1; longest = Math.max(longest, run); }
      if (longest <= 4 && new Set(bars.map(sig)).size / bars.length >= 0.35) varied++;
    }
    check(`${id}: every theme song ends`, ended === 20, `${ended}/20`);
    check(`${id}: lasts about as long as a battle song`, lengthOk === 20, `${lengthOk}/20`);
    check(`${id}: every note is inside its bar, with a loudness in 0..1`, inBars === 20, `${inBars}/20`);
    check(`${id}: the theme is the same every time (key, tempo, meter, its melody)`, sameTheme === 20, `${sameTheme}/20`);
    check(`${id}: the arrangement changes from one fight to the next`, forms.size >= 8, `${forms.size} forms in 20`);
    check(`${id}: chugs, power chords and a lead guitar`, heavy === 20, `${heavy}/20`);
    check(`${id}: instruments stay in their ranges`, inRange === 20, `${inRange}/20`);
    check(`${id}: not a loop`, varied === 20, `${varied}/20`);
  }
  const n = BOSS_IDS.length;
  check('the themes differ in tempo, meter, scale and tuning', grooves.size === n, [...grooves].join(' '));
  check('every theme has its own main melody', motifs.size === n);
  check('every theme has its own drum groove', kicks.size === n);
  check('every theme has its own riff rhythm', riffs.size === n);
  const signature: Record<string, string> = { foundry: 'anvil', stormwing: 'wind', carillon: 'bell', tidecaller: 'wave' };
  check('every theme has an instrument of its own', BOSS_IDS.every((id) => own.get(id)!.has(signature[id])
    && BOSS_IDS.every((o) => o === id || !own.get(o)!.has(signature[id]))), JSON.stringify(signature));
  const tolls = play(bossSong('carillon', SEEDS[3])).filter((b) => b.section === 'outro' && b.notes.some((x) => x.part === 'bell' && x.step === 0)).length;
  check('THE THIRTEENTH HOUR ends on thirteen tolls', tolls === 13, String(tolls));
  const race = play(bossSong('carillon', SEEDS[3])).filter((b) => b.section === 'break').slice(0, 8).map((b) => b.stepSec);
  check("THE THIRTEENTH HOUR's clock races in the break", race.length === 8 && race.every((x, i) => i === 0 || x < race[i - 1]));
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall music checks passed');
