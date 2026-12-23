// Browser shell: owns the canvas, the fixed-timestep loop, screen flow
// (title, countdown, race, results), pause/restart/mute, and sound. All
// gameplay lives in race.js; all drawing lives in render.js.

import { createRace, startCountdown, stepRace, playerKart } from './race.js';
import { renderGame } from './render.js';
import { buildScene } from './scenes.js';
import { Input } from './input.js';
import { GameAudio } from './audio.js';
import { drawText } from './font.js';

const VIEW_W = 1280;
const VIEW_H = 720;
const STEP = 1 / 60;

const canvas = document.getElementById('game');
canvas.width = VIEW_W;
canvas.height = VIEW_H;
const ctx = canvas.getContext('2d');

function fitCanvas() {
  const scale = Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
  canvas.style.width = `${Math.floor(VIEW_W * scale)}px`;
  canvas.style.height = `${Math.floor(VIEW_H * scale)}px`;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') || '', 10);
let seed = Number.isFinite(seedParam) ? seedParam : 5;
const shot = params.get('shot');

const input = new Input(canvas);
const audio = new GameAudio();
let race = shot ? buildScene(shot, seed) : createRace(seed);
let paused = false;
let accumulator = 0;
let lastStamp = performance.now();

function beginRace() {
  seed += 1;
  race = createRace(seed);
  startCountdown(race);
  paused = false;
}

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.1, (now - lastStamp) / 1000);
  lastStamp = now;
  if (shot) {
    renderGame(ctx, race, VIEW_W, VIEW_H);
    return;
  }
  if (input.anyGesture) audio.unlock();
  if (input.mutePressed) {
    audio.muted = !audio.muted;
    input.mutePressed = false;
  }
  if (input.pausePressed) {
    if (race.phase === 'racing' || race.phase === 'countdown') paused = !paused;
    input.pausePressed = false;
  }
  if (input.restartPressed) {
    input.restartPressed = false;
    if (race.phase !== 'title') beginRace();
  }
  const start = input.consumeStart();
  if (start && race.phase === 'title') beginRace();
  else if (start && race.phase === 'finished' && race.phaseTime > 1.1) beginRace();

  if (!paused) {
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) {
      const controls = input.controls(race, { w: VIEW_W, h: VIEW_H });
      stepRace(race, STEP, controls);
      accumulator -= STEP;
      steps += 1;
    }
    if (steps === 5) accumulator = 0;
  }
  for (const event of race.events) audio.play(event, race);
  race.events.length = 0;
  const player = playerKart(race);
  const speed = Math.hypot(player.vx, player.vy);
  audio.setEngine(
    Math.min(1, speed / 640),
    player.boostTime > 0,
    race.phase === 'racing' || race.phase === 'countdown',
  );
  renderGame(ctx, race, VIEW_W, VIEW_H);
  if (paused) drawPaused();
}

function drawPaused() {
  ctx.fillStyle = 'rgba(12,20,16,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  drawText(ctx, 'PAUSED', VIEW_W / 2, VIEW_H / 2 - 62, 64, {
    align: 'center', color: '#ffd34d', weight: 0.2, outline: 0.07, outlineColor: '#1c2430', italic: true,
  });
  drawText(ctx, 'P TO RESUME - R TO RESTART - M TO MUTE', VIEW_W / 2, VIEW_H / 2 + 22, 22, {
    align: 'center', color: '#fff8e7', weight: 0.16,
  });
}

window.__turboGrove = { get race() { return race; } };
requestAnimationFrame(frame);
