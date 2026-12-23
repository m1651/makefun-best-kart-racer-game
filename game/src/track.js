// Willowbend Circuit: a closed Catmull-Rom loop through hand-placed control
// points, sampled into a dense centerline. Everything that needs to know
// where the road is — physics, AI, lap counting, the minimap — reads these
// samples. Decoration (trees, flowers, grandstand, banners, tyre stacks) is
// placed once from a seed, kept clear of the asphalt.

import { makeRng, rngRange, clamp } from './rng.js';

export const TRACK_NAME = 'WILLOWBEND CIRCUIT';
export const ROAD_HALF = 78; // half the asphalt width, world units
export const SAMPLES = 900;

const CONTROL = [
  [806, 1729], [1456, 1768], [2106, 1703], [2574, 1534], [2847, 1196],
  [2704, 845], [2314, 702], [1976, 897], [1638, 793], [1378, 520],
  [988, 468], [611, 650], [468, 1053], [533, 1430],
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

export function buildTrack(seed = 7) {
  const pts = [];
  const n = CONTROL.length;
  const per = Math.floor(SAMPLES / n);
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n];
    const p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n];
    const p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < per; j++) pts.push(catmullRom(p0, p1, p2, p3, j / per));
  }
  while (pts.length > SAMPLES) pts.pop();
  // Rotate the sample ring so sample 0 (the start line) sits on the main
  // straight, with the whole grid behind it on the same straight.
  const rotated = pts.slice(55).concat(pts.slice(0, 55));
  pts.length = 0;
  pts.push(...rotated);
  const m = pts.length;
  const samples = pts.map(([x, y], i) => {
    const [nx, ny] = pts[(i + 1) % m];
    const [px, py] = pts[(i - 1 + m) % m];
    let tx = nx - px;
    let ty = ny - py;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    return { x, y, tx, ty, nx: -ty, ny: tx, curve: 0 };
  });
  // Curvature ahead of each sample, for AI braking and camera lean.
  for (let i = 0; i < m; i++) {
    const a = samples[i];
    const b = samples[(i + 26) % m];
    a.curve = Math.abs(Math.atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty));
  }
  let length = 0;
  for (let i = 0; i < m; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % m];
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }

  const track = {
    samples,
    count: m,
    length,
    startIndex: 0,
    bounds: { minX: 150, minY: 150, maxX: 3160, maxY: 2080 },
    decor: [],
    itemRows: [],
    gridSlots: [],
  };
  placeGrid(track);
  placeItemRows(track);
  placeDecor(track, seed);
  return track;
}

export function sampleAt(track, index) {
  const m = track.count;
  return track.samples[((Math.round(index) % m) + m) % m];
}

// Point on the road at a (fractional) sample index and lateral offset.
export function roadPoint(track, index, lateral) {
  const m = track.count;
  const i0 = ((Math.floor(index) % m) + m) % m;
  const i1 = (i0 + 1) % m;
  const f = index - Math.floor(index);
  const a = track.samples[i0];
  const b = track.samples[i1];
  const x = a.x + (b.x - a.x) * f;
  const y = a.y + (b.y - a.y) * f;
  const nx = a.nx + (b.nx - a.nx) * f;
  const ny = a.ny + (b.ny - a.ny) * f;
  return { x: x + nx * lateral, y: y + ny * lateral, angle: Math.atan2(a.ty, a.tx) };
}

// Nearest centerline sample to a world point. Searches a window around a
// hint first (karts move little per tick) and falls back to a full scan.
export function nearestSample(track, x, y, hint = -1) {
  const m = track.count;
  let best = 0;
  let bestD = Infinity;
  const scan = (from, to) => {
    for (let k = from; k <= to; k++) {
      const i = ((k % m) + m) % m;
      const s = track.samples[i];
      const dx = x - s.x;
      const dy = y - s.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  };
  if (hint >= 0) {
    scan(hint - 60, hint + 60);
    if (bestD < 260 * 260) return finish(track, x, y, best, bestD);
    bestD = Infinity;
  }
  scan(0, m - 1);
  return finish(track, x, y, best, bestD);
}

function finish(track, x, y, index, d2) {
  const s = track.samples[index];
  const lateral = (x - s.x) * s.nx + (y - s.y) * s.ny;
  return { index, lateral, dist: Math.sqrt(d2), onRoad: Math.abs(lateral) <= ROAD_HALF };
}

// Eight grid slots behind the start line, staggered two abreast. Pole sits
// on the inside of turn one; the player starts last and fights forward.
function placeGrid(track) {
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -34 : 34;
    const back = 46 + row * 62 + (slot % 2) * 26;
    const p = roadPoint(track, -back / (track.length / track.count), side);
    track.gridSlots.push({ x: p.x, y: p.y, angle: p.angle, slot });
  }
}

// Rows of item boxes across the road at four places around the lap.
function placeItemRows(track) {
  const spots = [0.1, 0.38, 0.62, 0.85];
  for (const frac of spots) {
    const index = Math.floor(frac * track.count);
    const row = [];
    for (const lateral of [-46, 0, 46]) {
      const p = roadPoint(track, index, lateral);
      row.push({ x: p.x, y: p.y, index, lateral, taken: 0, spin: frac * 9 + lateral });
    }
    track.itemRows.push(row);
  }
}

function clearOfRoad(track, x, y, margin) {
  const near = nearestSample(track, x, y);
  return near.dist > ROAD_HALF + margin;
}

function placeDecor(track, seed) {
  const rng = makeRng(seed * 7919 + 13);
  const decor = track.decor;
  // Trees and pines scattered over the infield and outfield.
  for (let i = 0; i < 340; i++) {
    const x = rngRange(rng, track.bounds.minX, track.bounds.maxX);
    const y = rngRange(rng, track.bounds.minY, track.bounds.maxY);
    if (!clearOfRoad(track, x, y, 46)) continue;
    decor.push({
      kind: rng() < 0.42 ? 'pine' : 'tree',
      x, y,
      size: rngRange(rng, 30, 58),
      tone: rng(),
      phase: rng() * Math.PI * 2,
    });
  }
  // Flower patches and grass tufts for ground texture.
  for (let i = 0; i < 420; i++) {
    const x = rngRange(rng, track.bounds.minX, track.bounds.maxX);
    const y = rngRange(rng, track.bounds.minY, track.bounds.maxY);
    if (!clearOfRoad(track, x, y, 16)) continue;
    decor.push({
      kind: rng() < 0.5 ? 'flowers' : 'tuft',
      x, y,
      size: rngRange(rng, 8, 20),
      tone: rng(),
      phase: rng() * Math.PI * 2,
    });
  }
  // Tyre stacks on the outside of the tighter corners.
  for (let i = 0; i < track.count; i += 6) {
    const s = track.samples[i];
    if (s.curve < 0.42) continue;
    const ahead = sampleAt(track, i + 26);
    const turn = Math.sign(s.tx * ahead.ty - s.ty * ahead.tx) || 1;
    const x = s.x - s.nx * turn * (ROAD_HALF + 34);
    const y = s.y - s.ny * turn * (ROAD_HALF + 34);
    if (decor.some((d) => d.kind === 'tyres' && Math.hypot(d.x - x, d.y - y) < 90)) continue;
    decor.push({ kind: 'tyres', x, y, size: 20, tone: rng(), phase: rng() * 3 });
  }
  // Grandstand and start gantry on the main straight.
  const stand = roadPoint(track, 6, ROAD_HALF + 150);
  decor.push({ kind: 'grandstand', x: stand.x, y: stand.y, size: 1, tone: 0.5, phase: stand.angle });
  const gantry = roadPoint(track, 0, 0);
  decor.push({ kind: 'gantry', x: gantry.x, y: gantry.y, size: 1, tone: 0, phase: gantry.angle });
  // Sponsor banners and chequered flags around the lap.
  const words = ['TURBO GROVE', 'PEPPER COLA', 'WILLOW TYRES', 'GROVE GP', 'PEPPER COLA', 'TURBO GROVE'];
  words.forEach((word, i) => {
    const index = Math.floor(((i + 0.55) / words.length) * track.count);
    const side = i % 2 === 0 ? 1 : -1;
    const p = roadPoint(track, index, side * (ROAD_HALF + 84));
    decor.push({ kind: 'banner', x: p.x, y: p.y, size: 1, tone: i / words.length, phase: p.angle, word });
  });
  for (let i = 0; i < 10; i++) {
    const index = Math.floor((i / 10) * track.count) + 30;
    const p = roadPoint(track, index, (i % 2 ? 1 : -1) * (ROAD_HALF + 30));
    decor.push({ kind: 'flag', x: p.x, y: p.y, size: rngRange(rng, 34, 44), tone: rng(), phase: rng() * 6 });
  }
  // A pond in the infield and a couple of hay bales by the hairpin.
  decor.push({ kind: 'pond', x: 1729, y: 1222, size: 175, tone: 0.3, phase: 0.4 });
  decor.push({ kind: 'pond', x: 910, y: 1066, size: 112, tone: 0.6, phase: 2.1 });
  for (const [x, y] of [[2964, 988], [3016, 1092], [390, 858], [351, 962]]) {
    decor.push({ kind: 'hay', x, y, size: 26, tone: rng(), phase: rng() * 3 });
  }
  decor.sort((a, b) => a.y - b.y);
}

export function clampToWorld(track, kart) {
  kart.x = clamp(kart.x, track.bounds.minX - 60, track.bounds.maxX + 60);
  kart.y = clamp(kart.y, track.bounds.minY - 60, track.bounds.maxY + 60);
}
