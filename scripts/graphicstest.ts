// The picture's lighting: `npm run test:graphics`. Baked ambient occlusion
// (what is covered, what is not, and that every map of ours fits its atlas)
// and the colour grade each map gets.
import * as THREE from 'three';
import { AO, GRADE } from '../src/config/graphics';
import { BOSS_ARENAS } from '../src/maps/bossArenas';
import { generateMap } from '../src/maps/generator';
import { COURSES } from '../src/maps/parkour';
import { TEAM_MAPS } from '../src/maps/teamMaps';
import { THEMES } from '../src/maps/themes';
import { AoBaker, distanceTo } from '../src/render/ao';
import { gradeFor } from '../src/render/grade';
import { buildMapMesh } from '../src/render/mapMesh';
import { box, ramp, type MapDef, type MatId, type Solid } from '../src/sim/map';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  (${info})` : ''}`);
  if (!ok) failed++;
}

const floor = box(0, -1, 0, 20, 0, 20, 'concrete');
const top = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 20 }, { x: 20, y: 0, z: 20 }, { x: 20, y: 0, z: 0 }];
const up = { x: 0, y: 1, z: 0 };

/** How open the floor is at (x, z), 0..1, read back from the atlas; 1 if the face got no patch. */
function openAt(solids: Solid[], x: number, z: number): number {
  const baker = new AoBaker(solids);
  const f = baker.face(top, up);
  if (!f) return 1;
  const { tex, uv } = baker.finish();
  const { data, width, height } = tex.image as unknown as { data: Uint8Array; width: number; height: number };
  const [a, , c] = f.at; // corners (0,0) and (20,20)
  const [u, v] = uv(f.patch, a[0] + ((c[0] - a[0]) * x) / 20, a[1] + ((c[1] - a[1]) * z) / 20);
  return data[Math.floor(v * height) * width + Math.floor(u * width)] / 255;
}

// ------------------------------------------------------------ occlusion
{
  check('an open floor needs no patch', new AoBaker([floor]).face(top, up) === null);
  check('a flush neighbour darkens nothing', new AoBaker([floor, box(20, -1, 0, 40, 0, 20, 'concrete')]).face(top, up) === null);
  const wall = [floor, box(10, 0, 0, 11, 4, 20, 'concrete')];
  const foot = openAt(wall, 9.8, 10), near = openAt(wall, 9, 10), far = openAt(wall, 5, 10);
  check('a floor darkens towards the foot of a wall', foot < near && near < far, `${foot.toFixed(2)} < ${near.toFixed(2)} < ${far.toFixed(2)}`);
  check('and is fully open away from it', far > 0.99);
  const slab = [floor, box(8, 0.5, 8, 12, 1, 12, 'concrete')];
  check('it is darker under something low', openAt(slab, 10, 10) < 0.6, openAt(slab, 10, 10).toFixed(2));

  const r = ramp(0, 0, 0, 4, 3, 2, '+x', 'concrete'); // a 3-4-5 triangle
  check('distance to a ramp: over its slope', Math.abs(distanceTo(r, 2 - 0.6, 1.5 + 0.8, 1) - 1) < 1e-6);
  check('distance to a ramp: inside, beside and behind it', distanceTo(r, 3, 0.5, 1) === 0
    && Math.abs(distanceTo(r, 3, 0.5, 5) - 3) < 1e-6 && Math.abs(distanceTo(r, 6, 1, 1) - 2) < 1e-6);
  check('distance to a ramp: its other ways round', Math.abs(distanceTo(ramp(0, 0, 0, 2, 3, 4, '-z', 'concrete'), 1, 1.5 + 0.8, 2 + 0.6) - 1) < 1e-6);
  check('the reaches\' weights add up to 1', Math.abs(AO.weight.reduce((a, b) => a + b, 0) - 1) < 1e-9);
}

// ------------------------------------------------------------ every map fits
{
  const finish = AoBaker.prototype.finish;
  let dropped = 0, rows = 0;
  AoBaker.prototype.finish = function () { const out = finish.call(this); dropped = this.dropped; rows = out.tex.image.height; return out; };
  const maps: MapDef[] = [
    ...[1, 2, 3, 4].map((s) => generateMap(s)), ...TEAM_MAPS.map((m) => m.build(1)),
    ...Object.values(BOSS_ARENAS).map((a) => a.build(1)), ...COURSES.map((c) => c.map),
  ];
  for (const map of maps) {
    const mats = {} as Record<MatId, THREE.Material>;
    for (const id of Object.keys(map.palette.mats) as MatId[]) mats[id] = new THREE.MeshLambertMaterial();
    const group = buildMapMesh(map, mats, true);
    let ok = true;
    for (const m of group.children as THREE.Mesh[]) {
      const uv = m.geometry.getAttribute('uv1');
      ok &&= uv.count === m.geometry.getAttribute('position').count;
      for (let i = 0; i < uv.count * 2; i++) ok &&= uv.array[i] >= 0 && uv.array[i] <= 1;
    }
    check(`${map.name}: every face has its place in the atlas`, ok && dropped === 0 && rows <= AO.atlasMaxHeight, `${rows} rows, ${dropped} left out`);
  }
  AoBaker.prototype.finish = finish;
}

// ------------------------------------------------------------ colour grade
{
  const luma = (v: THREE.Vector3, hex: number) => {
    const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
    return Math.abs(v.x * 0.299 + v.y * 0.587 + v.z * 0.114 - 1) < 1e-6 && l > 0;
  };
  const grades = THEMES.map(gradeFor);
  check('no theme\'s tints change the brightness of a grey', grades.every((g, i) => luma(g.shadow, THEMES[i].sky) && luma(g.light, THEMES[i].sun)));
  check('every theme has a grade of its own', new Set(grades.map((g) => g.shadow.toArray().join())).size === THEMES.length);
  check('contrast turns lower on darker maps, within bounds', grades.every((g) => g.pivot >= GRADE.pivot[0] && g.pivot <= GRADE.pivot[1])
    && gradeFor(THEMES[5]).pivot < gradeFor(THEMES[4]).pivot);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
if (failed) process.exit(1);
