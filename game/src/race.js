// The race itself: eight karts, arcade physics with drifting, lap and
// position tracking from centerline progress, item effects, collisions,
// particles and the title -> countdown -> racing -> results flow. This
// module knows nothing about the DOM; the browser shell and the screenshot
// harness both drive it the same way.

import { buildTrack, nearestSample, clampToWorld, ROAD_HALF } from './track.js';
import { makeRng, clamp, angleDelta } from './rng.js';
import { makeDriver, driveAi, rubberBand } from './ai.js';
import {
  collectItemBox, useItem, updateItemBoxes, updateHazards, updateOrbs,
  rollItem, burst,
} from './items.js';

export const TOTAL_LAPS = 3;
export const PLAYER_SLOT = 5; // start sixth, fight to the front

export const RACERS = [
  { name: 'PIP', color: '#12b5a5', accent: '#ffd34d', helmet: '#ff5d5d' },
  { name: 'BRAMBLE', color: '#8b5cf6', accent: '#2dd4bf', helmet: '#f5f0ff' },
  { name: 'CLOVER', color: '#3fae4a', accent: '#fff3b0', helmet: '#14532d' },
  { name: 'MARIGOLD', color: '#f59e0b', accent: '#7c2d12', helmet: '#fff7ed' },
  { name: 'SORREL', color: '#e63b3b', accent: '#ffffff', helmet: '#1f2937' },
  { name: 'JUNIPER', color: '#2f6fed', accent: '#bae6fd', helmet: '#facc15' },
  { name: 'TANSY', color: '#ec6bb0', accent: '#fdf2f8', helmet: '#831843' },
  { name: 'ROWAN', color: '#a16207', accent: '#fef9c3', helmet: '#365314' },
];

const BASE_TOP_SPEED = 478;
const BOOST_TOP_SPEED = 668;
const OFFROAD_TOP_SPEED = 252;

export function createRace(seed = 1) {
  const rng = makeRng(seed * 2654435761);
  const track = buildTrack(seed);
  const race = {
    seed,
    rng,
    track,
    phase: 'title',
    phaseTime: 0,
    raceTime: 0,
    countdownStep: 4,
    karts: [],
    hazards: [],
    orbs: [],
    particles: [],
    skidmarks: [],
    events: [],
    banner: null,
    winner: null,
    camera: { x: 900, y: 1150, zoom: 0.92 },
    shake: 0,
    time: 0,
  };
  resetToGrid(race);
  return race;
}

export function resetToGrid(race) {
  const track = race.track;
  race.karts = [];
  race.hazards = [];
  race.orbs = [];
  race.particles = [];
  race.skidmarks = [];
  race.raceTime = 0;
  race.winner = null;
  race.banner = null;
  for (const row of track.itemRows) for (const box of row) box.taken = 0;
  const order = RACERS.map((_, i) => i);
  // Player takes PLAYER_SLOT; rivals fill the rest in listed order.
  const slots = new Array(8);
  slots[PLAYER_SLOT] = 0;
  let next = 1;
  for (let s = 0; s < 8; s++) if (slots[s] === undefined) slots[s] = order[next++];
  for (let slot = 0; slot < 8; slot++) {
    const racer = RACERS[slots[slot]];
    const grid = track.gridSlots[slot];
    const kart = {
      id: slots[slot],
      slot,
      name: racer.name,
      color: racer.color,
      accent: racer.accent,
      helmet: racer.helmet,
      isPlayer: slots[slot] === 0,
      x: grid.x,
      y: grid.y,
      angle: grid.angle,
      vx: 0,
      vy: 0,
      steerVisual: 0,
      wheelSpin: 0,
      sampleIndex: 0,
      lateral: 0,
      progress: 0,
      lap: 1,
      position: slot + 1,
      item: null,
      itemCharges: 0,
      roulette: 0,
      rouletteFace: 'turbo',
      boostTime: 0,
      boostPower: 1,
      shieldTime: 0,
      spinTime: 0,
      spinDir: 1,
      drifting: false,
      driftCharge: 0,
      offRoad: false,
      airTime: 0,
      finished: false,
      finishTime: 0,
      lapStart: 0,
      lastLap: 0,
      bestLap: 0,
      driver: null,
      revHeat: 0,
    };
    const near = nearestSample(track, kart.x, kart.y);
    kart.sampleIndex = near.index;
    kart.lateral = near.lateral;
    kart.progress = near.index > track.count / 2 ? near.index - track.count : near.index;
    if (!kart.isPlayer) {
      const skill = 0.882 + (7 - slot) * 0.011 + race.rng() * 0.015;
      kart.driver = makeDriver(race.rng, skill);
    }
    race.karts.push(kart);
  }
  race.karts.sort((a, b) => a.id - b.id);
  updatePositions(race);
  snapCamera(race);
}

export function startCountdown(race) {
  resetToGrid(race);
  race.phase = 'countdown';
  race.phaseTime = 0;
  race.countdownStep = 4;
}

function setBanner(race, text, sub, dur = 2.4) {
  race.banner = { text, sub: sub || '', age: 0, dur };
}

export function playerKart(race) {
  return race.karts[0];
}

function snapCamera(race) {
  const p = playerKart(race);
  race.camera.x = p.x + Math.cos(p.angle) * 60;
  race.camera.y = p.y + Math.sin(p.angle) * 60;
  race.camera.zoom = 0.95;
}

export function stepRace(race, dt, playerControls) {
  race.time += dt;
  race.phaseTime += dt;
  if (race.banner) {
    race.banner.age += dt;
    if (race.banner.age > race.banner.dur) race.banner = null;
  }
  updateItemBoxes(race, dt);
  updateParticles(race, dt);
  for (const mark of race.skidmarks) mark.age += dt;
  race.skidmarks = race.skidmarks.filter((m) => m.age < 14);

  if (race.phase === 'title') {
    // Slow pan along the start straight behind the waiting grid.
    const t = race.time * 0.07;
    const grid = race.track.gridSlots[3];
    race.camera.x = grid.x + 240 + Math.sin(t) * 330;
    race.camera.y = grid.y - 130 + Math.cos(t * 0.8) * 90;
    race.camera.zoom = 0.84 + Math.sin(t * 0.6) * 0.05;
    if (race.rng() < dt * 2.2) {
      burst(race, race.camera.x + (race.rng() - 0.5) * 900, race.camera.y - 260, pickConfetti(race), 10, 130);
    }
    return;
  }

  if (race.phase === 'countdown') {
    const step = race.phaseTime < 0.9 ? 3 : race.phaseTime < 1.8 ? 2 : race.phaseTime < 2.7 ? 1 : 0;
    if (step !== race.countdownStep) {
      race.countdownStep = step;
      race.events.push({ type: step === 0 ? 'go' : 'beep', step });
      if (step === 0) {
        race.phase = 'racing';
        race.phaseTime = 0;
        race.raceTime = 0;
        for (const kart of race.karts) kart.lapStart = 0;
        // A clean launch: throttle pressed only near the green light.
        const p = playerKart(race);
        if (p.revHeat > 0.55) {
          p.spinTime = 0.8;
          p.spinDir = 1;
          setBanner(race, 'OVERHEATED!', 'Ease off the throttle on the grid', 2);
        } else if (playerControls.throttle > 0) {
          p.boostTime = 0.85;
          p.boostPower = 1.3;
          setBanner(race, 'GO!', 'Clean launch boost', 1.6);
        } else {
          setBanner(race, 'GO!', '', 1.2);
        }
      }
    }
    const p = playerKart(race);
    if (playerControls.throttle > 0) p.revHeat = Math.min(1.4, p.revHeat + dt * 0.55);
    else p.revHeat = Math.max(0, p.revHeat - dt * 1.6);
    for (const kart of race.karts) {
      kart.steerVisual *= Math.pow(0.001, dt);
      if (race.rng() < dt * 6) exhaustPuff(race, kart, true);
    }
    updateCamera(race, dt);
    return;
  }

  // racing or finished: the world keeps moving either way.
  if (race.phase === 'racing') race.raceTime += dt;
  for (const kart of race.karts) {
    const controls = kart.isPlayer
      ? (race.phase === 'racing' ? playerControls : { throttle: 0.6, brake: 0, steer: 0, drift: false, useItem: false })
      : driveAi(race, kart, dt);
    if (controls.useItem) useItem(race, kart);
    stepKart(race, kart, controls, dt);
    collectItemBox(race, kart);
    if (kart.roulette > 0) {
      kart.roulette -= dt;
      if (race.rng() < dt * 14) {
        const ids = ['turbo', 'shield', 'oil', 'orb', 'triple'];
        kart.rouletteFace = ids[Math.floor(race.rng() * ids.length)];
      }
      if (kart.roulette <= 0) {
        kart.item = rollItem(race.rng, kart.position, race.karts.length);
        kart.itemCharges = kart.item === 'triple' ? 3 : 1;
        race.events.push({ type: 'item', kart });
      }
    }
  }
  collideKarts(race);
  updateHazards(race, dt);
  updateOrbs(race, dt);
  updatePositions(race);
  updateCamera(race, dt);
  if (race.phase === 'finished' && race.rng() < dt * 5) {
    const p = playerKart(race);
    burst(race, p.x + (race.rng() - 0.5) * 700, p.y - 200, pickConfetti(race), 12, 160);
  }
}

function pickConfetti(race) {
  const colors = ['#ffd34d', '#ff5d5d', '#57c8ff', '#7ee787', '#ec6bb0'];
  return colors[Math.floor(race.rng() * colors.length)];
}

function stepKart(race, kart, controls, dt) {
  const track = race.track;
  const headingX = Math.cos(kart.angle);
  const headingY = Math.sin(kart.angle);
  let forward = kart.vx * headingX + kart.vy * headingY;
  let sideways = -kart.vx * headingY + kart.vy * headingX;
  const speed = Math.hypot(kart.vx, kart.vy);

  kart.boostTime = Math.max(0, kart.boostTime - dt);
  kart.shieldTime = Math.max(0, kart.shieldTime - dt);
  kart.airTime = Math.max(0, kart.airTime - dt);

  if (kart.spinTime > 0) {
    kart.spinTime -= dt;
    kart.angle += kart.spinDir * 10 * Math.min(1, kart.spinTime) * dt;
    const damp = Math.pow(0.02, dt);
    kart.vx *= damp;
    kart.vy *= damp;
    kart.drifting = false;
    kart.driftCharge = 0;
  } else {
    // Steering bites harder with speed, and harder still in a drift.
    const steer = clamp(controls.steer, -1, 1);
    kart.steerVisual += (steer - kart.steerVisual) * Math.min(1, dt * 12);
    const wantDrift = controls.drift && Math.abs(steer) > 0.25 && forward > 265;
    if (wantDrift && !kart.drifting) kart.driftCharge = 0;
    if (kart.drifting && !wantDrift) {
      if (kart.driftCharge > 0.85) {
        kart.boostTime = Math.max(kart.boostTime, kart.driftCharge > 1.7 ? 1.15 : 0.65);
        kart.boostPower = kart.driftCharge > 1.7 ? 1.4 : 1.28;
        race.events.push({ type: 'driftBoost', kart });
      }
      kart.driftCharge = 0;
    }
    kart.drifting = wantDrift;
    if (kart.drifting) {
      kart.driftCharge += dt * (0.7 + Math.abs(steer) * 0.6);
      driftSparks(race, kart);
    }
    const turnBase = kart.drifting ? 3.35 : 2.35;
    const turnRate = turnBase * clamp(Math.abs(forward) / 300, 0, 1) * (forward < 0 ? -1 : 1);
    kart.angle += steer * turnRate * dt;

    // Grip: sideways velocity bleeds off fast on asphalt, slowly in a
    // drift, which is what makes the kart slide wide and feel alive.
    const grip = kart.drifting ? 2.1 : kart.offRoad ? 4.6 : 8.5;
    sideways *= Math.exp(-grip * dt);

    // Engine, brakes, reverse and drag.
    let top = BASE_TOP_SPEED * (kart.isPlayer ? 1 : kart.driver.skill) * rubberBand(race, kart);
    if (kart.boostTime > 0) top = BOOST_TOP_SPEED * kart.boostPower / 1.42 + 90;
    if (kart.offRoad && kart.boostTime <= 0) top = Math.min(top, OFFROAD_TOP_SPEED);
    if (controls.throttle > 0) {
      const pull = 430 * (1 - clamp(forward / top, -0.4, 1.12));
      forward += pull * controls.throttle * dt;
      if (kart.boostTime > 0) forward += 300 * dt;
    }
    if (controls.brake > 0) {
      if (forward > 24) forward -= 560 * controls.brake * dt;
      else forward = Math.max(-138, forward - 260 * controls.brake * dt);
    }
    forward -= forward * (kart.offRoad ? 0.55 : 0.16) * dt;
    forward -= Math.sign(forward) * Math.min(Math.abs(forward), 14 * dt);
    if (controls.throttle <= 0 && controls.brake <= 0) forward -= forward * 0.35 * dt;

    const hx = Math.cos(kart.angle);
    const hy = Math.sin(kart.angle);
    kart.vx = hx * forward - hy * sideways;
    kart.vy = hy * forward + hx * sideways;
  }

  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  clampToWorld(track, kart);
  kart.wheelSpin += forward * dt * 0.09;

  // Where are we on the circuit, and did a lap just complete?
  const near = nearestSample(track, kart.x, kart.y, kart.sampleIndex);
  let delta = near.index - kart.sampleIndex;
  if (delta > track.count / 2) delta -= track.count;
  if (delta < -track.count / 2) delta += track.count;
  const before = kart.progress;
  kart.progress += delta;
  kart.sampleIndex = near.index;
  kart.lateral = near.lateral;
  kart.offRoad = Math.abs(near.lateral) > ROAD_HALF + 6;

  const lapBefore = Math.floor(before / track.count);
  const lapAfter = Math.floor(kart.progress / track.count);
  if (lapAfter > lapBefore && race.phase === 'racing' && !kart.finished) {
    const lapTime = race.raceTime - kart.lapStart;
    kart.lapStart = race.raceTime;
    if (lapAfter >= 1 && lapTime > 12) {
      kart.lastLap = lapTime;
      if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
    }
    kart.lap = Math.min(TOTAL_LAPS, lapAfter + 1);
    if (kart.isPlayer) {
      if (lapAfter === TOTAL_LAPS - 1) {
        setBanner(race, 'FINAL LAP!', 'Bring it home', 2.4);
        race.events.push({ type: 'finalLap', kart });
      } else if (lapAfter >= 1 && lapAfter < TOTAL_LAPS) {
        setBanner(race, `LAP ${lapAfter + 1}`, `Last lap ${formatTime(lapTime)}`, 2);
      }
    }
    if (kart.progress >= TOTAL_LAPS * track.count) finishKart(race, kart);
  }
  kart.lap = clamp(Math.floor(Math.max(0, kart.progress) / track.count) + 1, 1, TOTAL_LAPS);

  // Ground effects: dust off-road, skid marks in a drift, exhaust puffs.
  if (kart.offRoad && speed > 120 && race.rng() < dt * 26) {
    race.particles.push({
      x: kart.x - headingX * 18, y: kart.y - headingY * 18,
      vx: -kart.vx * 0.25 + (race.rng() - 0.5) * 60,
      vy: -kart.vy * 0.25 + (race.rng() - 0.5) * 60,
      life: 0.7, age: 0, size: 6 + race.rng() * 8, color: '#b7a06a', kind: 'dust',
    });
  }
  if (kart.drifting && speed > 240) {
    for (const side of [-13, 13]) {
      const wx = kart.x - headingX * 15 - headingY * side;
      const wy = kart.y - headingY * 15 + headingX * side;
      race.skidmarks.push({ x: wx, y: wy, angle: kart.angle, age: 0 });
    }
    if (race.skidmarks.length > 900) race.skidmarks.splice(0, race.skidmarks.length - 900);
  }
  if (kart.boostTime > 0) boostFlames(race, kart);
  else if (controls.throttle > 0 && race.rng() < dt * 9) exhaustPuff(race, kart, false);
}

function finishKart(race, kart) {
  kart.finished = true;
  kart.finishTime = race.raceTime;
  if (!race.winner) race.winner = kart;
  race.events.push({ type: 'finish', kart });
  if (kart.isPlayer) {
    race.phase = 'finished';
    race.phaseTime = 0;
    const place = race.karts.filter((k) => k.finished && k.finishTime <= kart.finishTime).length;
    setBanner(race, place === 1 ? 'YOU WIN!' : `FINISHED ${ordinal(place)}`, `Total ${formatTime(kart.finishTime)}`, 3.4);
    for (let i = 0; i < 5; i++) {
      burst(race, kart.x + (race.rng() - 0.5) * 420, kart.y - 120, pickConfetti(race), 22, 240);
    }
  } else if (!playerKart(race).finished) {
    setBanner(race, `${kart.name} WINS`, 'Finish your race for your place', 2.6);
  }
}

function collideKarts(race) {
  const karts = race.karts;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i];
      const b = karts[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      const min = 40;
      if (d2 > min * min || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      const push = (min - d) / 2;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        const impulse = -rel * 0.72;
        a.vx -= nx * impulse;
        a.vy -= ny * impulse;
        b.vx += nx * impulse;
        b.vy += ny * impulse;
        if (rel < -150) {
          race.events.push({ type: 'bump', kart: a });
          burst(race, (a.x + b.x) / 2, (a.y + b.y) / 2, '#ffffff', 8, 150);
          if (a.isPlayer || b.isPlayer) race.shake = Math.min(7, race.shake + 3);
        }
      }
    }
  }
}

export function updatePositions(race) {
  const sorted = [...race.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((kart, i) => { kart.position = i + 1; });
  race.standings = sorted;
  return sorted;
}

function updateCamera(race, dt) {
  const p = playerKart(race);
  const speed = Math.hypot(p.vx, p.vy);
  let lookX = p.x + p.vx * 0.34;
  let lookY = p.y + p.vy * 0.34;
  if (race.phase === 'countdown') {
    // Frame the whole grid, gantry and grandstand before the start.
    const front = race.track.gridSlots[0];
    lookX = (front.x + p.x) / 2 + 90;
    lookY = (front.y + p.y) / 2 - 10;
  }
  const ease = 1 - Math.exp(-dt * 4.2);
  race.camera.x += (lookX - race.camera.x) * ease;
  race.camera.y += (lookY - race.camera.y) * ease;
  const targetZoom = race.phase === 'countdown' ? 0.8 : clamp(1.06 - speed / 2600, 0.8, 1.06);
  race.camera.zoom += (targetZoom - race.camera.zoom) * (1 - Math.exp(-dt * 2.2));
  race.shake = Math.max(0, race.shake - dt * 16);
}

function updateParticles(race, dt) {
  const alive = [];
  for (const p of race.particles) {
    p.age += dt;
    if (p.age >= p.life) continue;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.kind === 'dust' || p.kind === 'smoke') {
      p.vx *= Math.pow(0.2, dt);
      p.vy *= Math.pow(0.2, dt);
      p.size += dt * 14;
    } else if (p.kind === 'flame') {
      p.size *= Math.pow(0.001, dt);
    } else {
      p.vy += 300 * dt;
    }
    alive.push(p);
  }
  race.particles = alive.slice(-700);
}

function exhaustPuff(race, kart, revving) {
  const bx = kart.x - Math.cos(kart.angle) * 24;
  const by = kart.y - Math.sin(kart.angle) * 24;
  race.particles.push({
    x: bx, y: by,
    vx: -Math.cos(kart.angle) * (revving ? 60 : 40) + (race.rng() - 0.5) * 24,
    vy: -Math.sin(kart.angle) * (revving ? 60 : 40) + (race.rng() - 0.5) * 24,
    life: 0.55, age: 0, size: revving ? 5 : 4, color: '#cfd8e3', kind: 'smoke',
  });
}

function boostFlames(race, kart) {
  for (const side of [-8, 8]) {
    const bx = kart.x - Math.cos(kart.angle) * 26 - Math.sin(kart.angle) * side;
    const by = kart.y - Math.sin(kart.angle) * 26 + Math.cos(kart.angle) * side;
    race.particles.push({
      x: bx, y: by,
      vx: -Math.cos(kart.angle) * 260 + (race.rng() - 0.5) * 70,
      vy: -Math.sin(kart.angle) * 260 + (race.rng() - 0.5) * 70,
      life: 0.3, age: 0, size: 11 + race.rng() * 7,
      color: race.rng() < 0.5 ? '#ff7847' : '#ffd34d', kind: 'flame',
    });
  }
}

function driftSparks(race, kart) {
  const color = kart.driftCharge > 1.7 ? '#ff9f43' : kart.driftCharge > 0.85 ? '#57c8ff' : '#e8f6ff';
  for (const side of [-14, 14]) {
    if (race.rng() < 0.45) continue;
    const wx = kart.x - Math.cos(kart.angle) * 16 - Math.sin(kart.angle) * side;
    const wy = kart.y - Math.sin(kart.angle) * 16 + Math.cos(kart.angle) * side;
    race.particles.push({
      x: wx, y: wy,
      vx: -kart.vx * 0.35 + (race.rng() - 0.5) * 160,
      vy: -kart.vy * 0.35 + (race.rng() - 0.5) * 160,
      life: 0.32, age: 0, size: 3.4, color, kind: 'spark',
    });
  }
}

export function formatTime(seconds) {
  if (!seconds || seconds < 0) return '--:--.-';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  const whole = Math.floor(s);
  const tenth = Math.floor((s - whole) * 10);
  return `${m}:${String(whole).padStart(2, '0')}.${tenth}`;
}

export function ordinal(n) {
  if (n === 1) return '1ST';
  if (n === 2) return '2ND';
  if (n === 3) return '3RD';
  return `${n}TH`;
}

// How far behind the leader a kart is, in seconds at current pace.
export function gapSeconds(race, kart) {
  const leader = race.standings ? race.standings[0] : kart;
  const samplesBehind = leader.progress - kart.progress;
  const unitsPerSample = race.track.length / race.track.count;
  return (samplesBehind * unitsPerSample) / 430;
}

export { angleDelta };
