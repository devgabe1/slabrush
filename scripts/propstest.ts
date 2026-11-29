// Decorations in the map lab: `npm run test:props`. What the catalogue holds,
// where they can be put (floors and walls), taking them away, and the map file
// check that every decoration a file brings goes through.
import { MapEditor, type Aim } from '../src/maps/editor';
import { cleanMapFile, LIMITS } from '../src/maps/mapFile';
import { PROPS, PROP_KINDS, propBlocks, variantFor, type PropKind } from '../src/maps/props';
import { playSolids, box, type MapDef } from '../src/sim/map';
import { World } from '../src/sim/world';
import { makePlayer } from '../src/sim/game';
import { pmove } from '../src/sim/pmove';
import { DT } from '../src/config/game';
import { BTN, emptyCmd, type InputCmd, type Player } from '../src/sim/types';
import * as THREE from 'three';
import { buildProps } from '../src/render/props';
import { setLang } from '../src/core/i18n';

// The checks read the English names of decorations; the game opens in Portuguese (see i18ntest.ts).
setLang('en');

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
  if (!ok) failed++;
}
const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };
const up = { x: 0, y: 1, z: 0 };

// ------------------------------------------------------------ the catalogue
{
  const count = (s: string) => PROP_KINDS.filter((k) => PROPS[k].size === s).length;
  check('decorations come in small, medium and large sizes, a good many of each', count('small') >= 8 && count('medium') >= 6 && count('large') >= 4,
    `${count('small')} small, ${count('medium')} medium, ${count('large')} large`);
  check('some hang on walls and some stand on floors', PROP_KINDS.some((k) => PROPS[k].mount === 'wall') && PROP_KINDS.some((k) => PROPS[k].mount === 'floor'));
  check('the large ones are tall (over 3 m), the small ones are not', PROP_KINDS.filter((k) => PROPS[k].size === 'large').every((k) => PROPS[k].height >= 3) && PROP_KINDS.filter((k) => PROPS[k].size === 'small').every((k) => PROPS[k].height <= 3));
  const picks = new Set<number>();
  for (let i = 0; i < 60; i++) picks.add(variantFor(i * 1.7, 0, i * 0.9));
  check('the pictures vary from place to place, and always one of the four', picks.size >= 3 && [...picks].every((v) => v >= 0 && v <= 3), `${picks.size} different`);
  check('the same place always gives the same picture', variantFor(3, 0, 5) === variantFor(3, 0, 5));
  const names = PROP_KINDS.map((k) => PROPS[k].name);
  check('no two decorations share a name, nor a name with a block shape (the inventory finds things by name)', new Set(names).size === names.length
    && !names.some((n) => ['PLATFORM', 'BIG PLATFORM', 'FLOOR', 'STEPPING STONE', 'CUBE', 'STEP', 'PILLAR', 'COLUMN', 'WALL', 'BEAM', 'RAMP', 'LONG RAMP'].includes(n)));
}

// ------------------------------------------------------------ putting them down
const kindOf = (ed: MapEditor, label: string) => {
  const e = ed.inventory().find((x) => x.label === label);
  if (!e) throw new Error(`no ${label} in the inventory`);
  e.apply();
};
{
  const ed = new MapEditor(MapEditor.blank('battle', 'T')); // a floor, top at y 0, x and z -12..12
  kindOf(ed, 'STATUE');
  check('a decoration is in the inventory, under its size, and can be taken in hand', ed.tool === 'prop' && ed.held.prop === 'statue');
  const floorAim: Aim = { point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw: 0.4 };
  check('a floor decoration can be placed on a floor', ed.preview(floorAim) !== null && ed.place(floorAim));
  const st = ed.map.props?.[0];
  check('it stands where you aimed, on the floor, facing the way you looked', !!st && st.kind === 'statue' && st.pos.y === 0 && st.pos.x === 2 && st.yaw === 0.4, JSON.stringify(st));
  check('and it is not one of the map\'s blocks (those stay as made; its collision comes from playSolids)', ed.map.solids.length === 1);
  kindOf(ed, 'PAINTING');
  const wallAim: Aim = { point: { x: 12, y: 1.8, z: 4 }, normal: { x: 1, y: 0, z: 0 }, solid: 0, yaw: 0 };
  check('a painting can be hung on the side of a block', ed.place(wallAim));
  const pa = ed.map.props![1];
  check('it hangs out from the wall, facing away from it', pa.kind === 'painting' && Math.abs(pa.pos.x - 12) < 0.05 && Math.abs(pa.yaw - -Math.PI / 2) < 1e-6, `yaw ${pa.yaw.toFixed(3)}`);
  kindOf(ed, 'STATUE');
  check('a floor decoration will not go on a wall', !ed.place({ ...wallAim, point: { x: 12, y: 0, z: 2 } }) && ed.map.props!.length === 2);
  kindOf(ed, 'PAINTING');
  check('a wall decoration will not go on a floor', !ed.place({ point: { x: 1, y: 0, z: 1 }, normal: up, solid: 0, yaw: 0 }) && ed.map.props!.length === 2);
  kindOf(ed, 'STATUE');
  check('nothing to put a decoration on (in the open) is refused', ed.preview({ point: { x: 0, y: 5, z: 0 }, normal: up, solid: -1, yaw: 0 }) === null);
  // taking them away: right click on one
  const before = ed.map.props!.length;
  const t = ed.target({ point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw: 0 });
  check('aiming at a decoration names it, rather than the block under it', t?.what === 'prop' && t.label === 'STATUE', t?.label);
  check('right click takes it away', ed.remove({ point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw: 0 }) && ed.map.props!.length === before - 1);
  check('undo brings it back', ed.undo() && ed.map.props!.length === before);
}

// ------------------------------------------------------------ the map file
{
  const ed = new MapEditor(MapEditor.blank('battle', 'T'));
  kindOf(ed, 'PALM TREE');
  ed.place({ point: { x: -3, y: 0, z: -3 }, normal: up, solid: 0, yaw: 0 });
  kindOf(ed, 'OBELISK');
  ed.place({ point: { x: 4, y: 0, z: -4 }, normal: up, solid: 0, yaw: 0 });
  const file = JSON.parse(JSON.stringify(ed.file));
  const back = cleanMapFile(file, false);
  check('decorations survive saving and loading a map file', back.map.props?.length === 2 && back.map.props[0].kind === 'palm' && back.map.props[1].kind === 'obelisk');
  const bad = (edit: (m: { props: unknown[] }) => void) => { const f = JSON.parse(JSON.stringify(ed.file)); f.map.props ??= []; edit(f.map); return throws(() => cleanMapFile(f, false)); };
  check('a decoration of a kind the editor does not make is refused', bad((m) => { (m.props[0] as { kind: string }).kind = 'dragon'; }));
  check('a decoration with a bad picture is refused', bad((m) => { (m.props[0] as { variant: number }).variant = 9; }));
  check('a decoration off the map (a coordinate out of range) is refused', bad((m) => { (m.props[0] as { pos: { x: number } }).pos.x = 1e9; }));
  check('a decoration with no turn is refused', bad((m) => { delete (m.props[0] as { yaw?: number }).yaw; }));
  check('too many decorations is refused', throws(() => {
    const f = JSON.parse(JSON.stringify(ed.file));
    const one = f.map.props[0];
    f.map.props = Array.from({ length: LIMITS.props + 1 }, () => ({ ...one }));
    cleanMapFile(f, false);
  }));
  check('a map with no decorations is still a map', cleanMapFile(JSON.parse(JSON.stringify(MapEditor.blank('battle', 'T'))), false).map.props === undefined);
}

// ------------------------------------------------------------ the shapes build, and are about the size they say
{
  const egypt: Record<string, number> = {};
  const egyptKinds = ['scarab', 'ankh', 'eyeOfHorus', 'stele', 'canopicJars', 'papyrusReeds', 'lotusBowl', 'ushabti', 'offeringTable',
    'pharaoh', 'anubis', 'papyrusColumn', 'lotusColumn', 'chariot', 'sarcophagus', 'sphinx', 'pylon', 'stepPyramid', 'solarBarque', 'colossus'];
  const bad: string[] = [];
  for (const k of PROP_KINDS) {
    if (k === 'painting' || k === 'mural') continue; // (their pictures are painted on a canvas: in the browser only)
    if (egyptKinds.includes(k)) egypt[PROPS[k].size] = (egypt[PROPS[k].size] ?? 0) + 1;
    const g = buildProps([{ kind: k, pos: { x: 0, y: 0, z: 0 }, yaw: 0, variant: 0 }]).group;
    const box = new THREE.Box3().setFromObject(g);
    const sz = box.getSize(new THREE.Vector3());
    const h = PROPS[k].height;
    const tall = sz.y >= h * 0.6 - 0.2 && sz.y <= h * 1.3 + 0.2;
    const sits = PROPS[k].mount === 'wall' || box.min.y > -0.25;
    if (!tall || !sits || !(sz.x > 0.05 || sz.z > 0.05)) bad.push(`${k} (${sz.y.toFixed(2)} tall, catalogue ${h}, bottom ${box.min.y.toFixed(2)})`);
  }
  check('every decoration builds, stands on the floor (or hangs on its wall), and is about the height it says', bad.length === 0, bad.join('; '));
  check('the Egyptian set: 9 small, 6 medium, 5 large', egypt.small === 9 && egypt.medium === 6 && egypt.large === 5, JSON.stringify(egypt));
}

// ------------------------------------------------------------ what blocks movement
{
  const ed = new MapEditor(MapEditor.blank('battle', 'T'));
  kindOf(ed, 'STATUE');
  ed.place({ point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw: 0 });
  const statue = ed.map.props![0];
  const solids = playSolids(ed.map);
  const extra = solids.slice(ed.map.solids.length);
  check('a floor decoration blocks movement: the simulation gets a box for it', solids.length === ed.map.solids.length + 1 && extra.length === 1 && extra[0].type === 'box',
    `${solids.length} solids`);
  const d = PROPS.statue;
  const r = Math.max(...(extra[0]?.plan ?? []).map((q) => Math.hypot(q.x - statue.pos.x, q.z - statue.pos.z)));
  check('the statue blocks a round footprint, as tall as it is, standing on the floor',
    !!extra[0]?.plan && extra[0].plan.length >= 12 && Math.abs(r - 0.6) < 1e-9
    && extra[0].min.y === statue.pos.y && extra[0].max.y === statue.pos.y + d.height, `radius ${r.toFixed(3)}`);
  const world = new World(solids, []);
  // Walking along x at 0.55 m off the statue's middle: a round statue (radius 0.6) is only
  // about 0.24 m wide there, so the walk stops near x 1.76 (fraction 0.44). A square
  // footprint would stop it at x 1.4 (fraction 0.35).
  const hit = world.traceRay({ x: 0, y: 1, z: 3.55 }, { x: 4, y: 1, z: 3.55 });
  check('a player walking past a round statue is stopped at its curve, not its square corner', hit.fraction > 0.42 && hit.fraction < 0.47, `fraction ${hit.fraction.toFixed(3)}`);
  const head = world.traceRay({ x: 0, y: 1, z: 3 }, { x: 4, y: 1, z: 3 });
  check('a player walking straight into the statue is stopped by it', head.fraction < 0.36, `fraction ${head.fraction.toFixed(3)}`);
  const open = new World(ed.map.solids, []).traceRay({ x: 0, y: 1, z: 3 }, { x: 4, y: 1, z: 3 });
  check('without playSolids the same walk is not stopped (the floor is open)', open.fraction === 1);
  // A bench is long along its own x: across the bench at yaw 0 it is 0.8 m wide; turned a
  // quarter it lies along z, so a walk at z 3.6 that clears it at yaw 0 runs into its end.
  const benchAt = (yaw: number) => {
    const e = new MapEditor(MapEditor.blank('battle', 'T'));
    kindOf(e, 'BENCH');
    e.place({ point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw });
    return new World(playSolids(e.map), []).traceRay({ x: 0, y: 1, z: 3.6 }, { x: 4, y: 1, z: 3.6 }).fraction;
  };
  check('a bench lets you walk past its side when it is turned along the way', benchAt(0) === 1, `fraction ${benchAt(0).toFixed(3)}`);
  check('the same bench turned a quarter turn is in the way, at its end', Math.abs(benchAt(Math.PI / 2) - 0.4) < 0.01, `fraction ${benchAt(Math.PI / 2).toFixed(3)}`);
  check('a decoration on a wall adds nothing: the wall it hangs on is already solid', (() => {
    const e = new MapEditor(MapEditor.blank('battle', 'T'));
    kindOf(e, 'PAINTING');
    e.place({ point: { x: 12, y: 1.8, z: 4 }, normal: { x: 1, y: 0, z: 0 }, solid: 0, yaw: 0 });
    return playSolids(e.map).length === e.map.solids.length;
  })());
  check('a rug, flat enough to walk over, adds nothing', (() => {
    const e = new MapEditor(MapEditor.blank('battle', 'T'));
    kindOf(e, 'RUG');
    e.place({ point: { x: 2, y: 0, z: 3 }, normal: up, solid: 0, yaw: 0 });
    return playSolids(e.map).length === e.map.solids.length;
  })());
  const blank = MapEditor.blank('battle', 'T').map;
  check('a map with no decorations gives back its own solids, unchanged', playSolids(blank) === blank.solids);
  check('every floor decoration in the catalogue is solid, the wall ones are not', PROP_KINDS.every((k) => propBlocks(k) === (PROPS[k].mount === 'floor' && k !== 'rug')));
}

// ------------------------------------------------------------ moving against decorations
// A player on the floor, walking. Yaw pi with moveF 1 walks +z; yaw -pi/2 with moveF 1 walks +x.
{
  const world = (props: { kind: PropKind; x: number; z: number }[], wall: boolean) => {
    const solids = [box(-20, -1, -20, 20, 0, 20, 'concrete')];
    if (wall) solids.push(box(1.0, 0, -20, 1.5, 5, 20, 'concrete'));
    return new World(playSolids({ solids, props: props.map((q) => ({ kind: q.kind, pos: { x: q.x, y: 0, z: q.z }, yaw: 0, variant: 0 })) } as MapDef), []);
  };
  const player = (x: number, z: number): Player => {
    const p = makePlayer(1, 'T', 0);
    p.pos = { x, y: 0.5, z };
    return p;
  };
  let tick = 0;
  const settle = (p: Player, w: World) => { for (let i = 0; i < 30; i++) pmove(p, emptyCmd(), w, DT, tick++); };
  const walk = (p: Player, w: World, frames: number, cmd: Partial<InputCmd>) => {
    for (let i = 0; i < frames; i++) pmove(p, { ...emptyCmd(), ...cmd }, w, DT, tick++);
  };

  // Jump with the player pressed against a statue or bench: the ground check must still find the floor.
  for (const kind of ['statue', 'bench'] as PropKind[]) {
    const w = world([{ kind, x: 0, z: 0 }], false);
    const p = player(-3, 0);
    settle(p, w);
    walk(p, w, 120, { moveF: 1, yaw: -Math.PI / 2 }); // walks into it and stops
    let peak = p.pos.y;
    for (let i = 0; i < 20; i++) {
      pmove(p, { ...emptyCmd(), moveF: 1, yaw: -Math.PI / 2, buttons: BTN.JUMP }, w, DT, tick++);
      peak = Math.max(peak, p.pos.y);
    }
    check(`jumping against a ${PROPS[kind].name.toLowerCase()} lifts the player`, peak > 0.8, `rose to ${peak.toFixed(2)} m, stopped at x ${p.pos.x.toFixed(2)}`);
  }

  // Sliding along a wall: straight along it, and into it at an angle, both get on.
  const wallOnly = world([], true);
  const flush = player(0.65, -2); // exactly touching the wall
  settle(flush, wallOnly);
  walk(flush, wallOnly, 150, { moveF: 1, yaw: Math.PI });
  check('a player flush against a wall can walk along it', flush.pos.z > 15, `reached z ${flush.pos.z.toFixed(2)}`);
  const slant = player(0.65, -2);
  settle(slant, wallOnly);
  walk(slant, wallOnly, 150, { moveF: 1, moveR: -0.3, yaw: Math.PI }); // forward, pressing into the wall
  check('a player walking into a wall at an angle slides along it', slant.pos.z > 15, `reached z ${slant.pos.z.toFixed(2)}`);

  // A statue with room beside it (a gap wider than the player) does not trap a slide along the wall.
  const clear = world([{ kind: 'statue', x: -0.5, z: 3 }], true);
  const past = player(0.65, -2);
  settle(past, clear);
  walk(past, clear, 200, { moveF: 1, yaw: Math.PI });
  check('a statue with room beside it, along a wall, is passed', past.pos.z > 8, `reached z ${past.pos.z.toFixed(2)}`);
}

console.log(failed ? `\n${failed} test(s) FAILED` : '\nall tests passed');
if (failed) throw new Error('decoration tests failed');
