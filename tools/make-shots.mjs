// Render the four screenshots headlessly: build each deterministic scene
// with the game's own simulation, paint it with the game's own renderer
// onto the software canvas, and write PNGs into screenshots/.
//   node tools/make-shots.mjs [seed]

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildScene } from '../game/src/scenes.js';
import { renderGame } from '../game/src/render.js';
import { playerKart } from '../game/src/race.js';
import { RasterCanvas } from './raster.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'screenshots');
mkdirSync(outDir, { recursive: true });
const seed = Number.parseInt(process.argv[2] || '5', 10);

const shots = [
  ['1-race.png', 'race'],
  ['2-grid.png', 'grid'],
  ['3-title.png', 'title'],
  ['4-finish.png', 'finish'],
];

for (const [name, scene] of shots) {
  const started = Date.now();
  const race = buildScene(scene, seed);
  const canvas = new RasterCanvas(1280, 720, 2);
  renderGame(canvas.getContext(), race, 1280, 720);
  const png = canvas.toPNG();
  writeFileSync(join(outDir, name), png);
  const player = playerKart(race);
  console.log(
    `${name}: ${png.length} bytes, phase=${race.phase}, player P${player.position} lap ${player.lap}, ` +
    `raceTime=${race.raceTime.toFixed(1)}s, ${Date.now() - started}ms`,
  );
}
