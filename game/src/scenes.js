// Deterministic showcase scenes, reached in the browser with ?shot=title,
// ?shot=grid, ?shot=race or ?shot=finish (plus &seed=N), and rendered
// headlessly by the screenshot harness. Each scene is the real game stepped
// forward with an autopilot in the player's seat — no staged artwork.

import { createRace, startCountdown, stepRace, playerKart } from './race.js';
import { driveAi, makeDriver } from './ai.js';

const DT = 1 / 60;
const IDLE = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };

function autopilot(race) {
  const player = playerKart(race);
  if (!player.driver) player.driver = makeDriver(race.rng, 1.03);
  return driveAi(race, player, DT);
}

function runCountdown(race) {
  startCountdown(race);
  let guard = 0;
  while (race.phase === 'countdown' && guard++ < 400) {
    const controls = race.phaseTime > 2.42 ? { ...IDLE, throttle: 1 } : IDLE;
    stepRace(race, DT, controls);
    race.events.length = 0;
  }
}

function runUntil(race, predicate, maxSteps) {
  let steps = 0;
  while (!predicate(race) && steps++ < maxSteps) {
    stepRace(race, DT, autopilot(race));
    race.events.length = 0;
  }
  return steps;
}

export function buildScene(name, seed = 5) {
  const race = createRace(seed);
  if (name === 'title') {
    race.time = 14;
    for (let i = 0; i < 90; i++) stepRace(race, DT, IDLE);
    race.events.length = 0;
    return race;
  }
  if (name === 'grid') {
    startCountdown(race);
    let guard = 0;
    while (race.phaseTime < 1.32 && guard++ < 300) {
      const controls = race.phaseTime > 1.05 ? { ...IDLE, throttle: 1 } : IDLE;
      stepRace(race, DT, controls);
      race.events.length = 0;
    }
    return race;
  }
  if (name === 'race') {
    runCountdown(race);
    const player = playerKart(race);
    // Race until the final lap begins, then a little further so the pack,
    // the gantry and the item row share the frame with the banner.
    runUntil(race, () => player.lap >= 3 && race.raceTime > 30, 60 * 240);
    // Roll on past the line until the first item row is in frame ahead,
    // while the FINAL LAP banner is still up.
    runUntil(race, () => (player.sampleIndex > 52 && player.sampleIndex < 120)
      || (race.banner && race.banner.age > 1.9), 60 * 8);
    // Make sure the moment reads at a glance: an item in hand, boost flames
    // lit, and a rival's seeker orb closing in from behind.
    if (!player.item && player.roulette <= 0) {
      player.item = 'turbo';
      player.itemCharges = 1;
    }
    player.boostTime = Math.max(player.boostTime, 0.9);
    const chaser = race.standings.find((k) => !k.isPlayer && k.progress < player.progress)
      || race.standings[race.standings.length - 1];
    if (chaser && !race.orbs.length) {
      race.orbs.push({
        x: player.x - Math.cos(player.angle) * 190,
        y: player.y - Math.sin(player.angle) * 190,
        angle: player.angle,
        speed: 640,
        owner: chaser.id,
        target: player.id,
        age: 0.4,
        trail: [],
      });
      for (let i = 0; i < 12; i++) {
        race.orbs[0].trail.push({
          x: race.orbs[0].x - Math.cos(player.angle) * i * 13,
          y: race.orbs[0].y - Math.sin(player.angle) * i * 13,
        });
      }
    }
    for (let i = 0; i < 7; i++) stepRace(race, DT, autopilot(race));
    race.events.length = 0;
    return race;
  }
  if (name === 'finish') {
    runCountdown(race);
    runUntil(race, () => race.phase === 'finished', 60 * 300);
    for (let i = 0; i < 80; i++) stepRace(race, DT, IDLE);
    race.events.length = 0;
    return race;
  }
  return race;
}
