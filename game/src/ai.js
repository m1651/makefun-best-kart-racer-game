// Computer drivers. Each one aims at a point on the centerline a little way
// ahead, offset sideways by a personal racing line that wanders over time,
// brakes for the curvature it can see coming, drifts the tight corners, and
// uses items with a human-ish delay. Rubber-banding is gentle: a kart far
// behind the player gains a few percent of top speed, a runaway leader
// loses a few, so races stay close without feeling rigged.

import { roadPoint, sampleAt } from './track.js';
import { angleDelta, clamp } from './rng.js';
import { kartAhead } from './items.js';

export function makeDriver(rng, skill) {
  return {
    skill, // 0.9 .. 1.02, multiplies top speed and cornering nerve
    linePhase: rng() * Math.PI * 2,
    lineRate: 0.12 + rng() * 0.2,
    aggression: 0.4 + rng() * 0.6,
    itemDelay: 0,
    mistake: 0,
    mistakeTimer: 4 + rng() * 9,
  };
}

export function driveAi(race, kart, dt) {
  const d = kart.driver;
  const track = race.track;
  const speed = Math.hypot(kart.vx, kart.vy);
  const controls = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };
  if (kart.finished) {
    // Victory lap: keep cruising the line at parade pace.
    controls.throttle = speed < 240 ? 0.7 : 0;
  }

  // Personal racing line: a slow sideways wander plus a dodge around the
  // kart directly ahead when close enough to matter.
  d.linePhase += dt * d.lineRate;
  let lateral = Math.sin(d.linePhase) * 34 * d.aggression;
  const ahead = kartAhead(race, kart);
  if (ahead) {
    const gap = ahead.progress - kart.progress;
    if (gap < 26) lateral += (ahead.lateral > kart.lateral ? -34 : 34);
  }
  // Steer clear of oil slicks just ahead.
  for (const hz of race.hazards) {
    const dx = hz.x - kart.x;
    const dy = hz.y - kart.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 150) {
      const rel = angleDelta(kart.angle, Math.atan2(dy, dx));
      if (Math.abs(rel) < 0.5) lateral += rel > 0 ? -46 : 46;
    }
  }
  lateral = clamp(lateral, -56, 56);

  const lookAhead = 14 + speed * 0.055;
  const target = roadPoint(track, kart.sampleIndex + lookAhead, lateral);
  const want = Math.atan2(target.y - kart.y, target.x - kart.x);
  const delta = angleDelta(kart.angle, want);
  controls.steer = clamp(delta * 2.4, -1, 1);

  // Corner speed from the sharpest curvature in the next stretch.
  let worstCurve = 0;
  for (let k = 6; k < 46; k += 5) {
    worstCurve = Math.max(worstCurve, sampleAt(track, kart.sampleIndex + k).curve);
  }
  const cornerSpeed = clamp(560 - worstCurve * 430, 215, 560) * d.skill;
  if (!kart.finished) {
    if (speed < cornerSpeed) controls.throttle = 1;
    else if (speed > cornerSpeed + 70) controls.brake = 0.8;
    else controls.throttle = 0.35;
    if (Math.abs(delta) > 1.15 && speed > 190) {
      controls.throttle = 0;
      controls.brake = 0.9;
    }
  }
  // Drift the tight ones when carrying speed, like a player would.
  controls.drift = worstCurve > 0.5 && speed > 330 && Math.abs(controls.steer) > 0.45;

  // Occasional small mistake: a wander off line for a second or so.
  d.mistakeTimer -= dt;
  if (d.mistakeTimer <= 0) {
    d.mistake = (race.rng() - 0.5) * 1.4;
    d.mistakeTimer = 6 + race.rng() * 11;
  }
  if (d.mistake !== 0) {
    controls.steer = clamp(controls.steer + d.mistake * 0.35, -1, 1);
    d.mistake *= Math.pow(0.25, dt);
    if (Math.abs(d.mistake) < 0.02) d.mistake = 0;
  }

  // Item use: hold briefly, then fire when it makes sense.
  if (kart.item) {
    d.itemDelay -= dt;
    if (d.itemDelay <= 0) {
      const id = kart.item;
      let fire = false;
      if (id === 'turbo' || id === 'triple') fire = worstCurve < 0.34 && kart.boostTime <= 0;
      else if (id === 'shield') fire = kart.shieldTime <= 0;
      else if (id === 'oil') fire = race.karts.some((k) => k !== kart && kart.progress - k.progress > 2 && kart.progress - k.progress < 60);
      else if (id === 'orb') fire = !!ahead && ahead.progress - kart.progress < 260;
      if (fire || d.itemDelay < -6) {
        controls.useItem = true;
        d.itemDelay = 1 + race.rng() * 2.5;
      }
    }
  } else {
    d.itemDelay = 0.8 + race.rng() * 2.2;
  }
  return controls;
}

// Top-speed multiplier from rubber-banding against the player's progress.
export function rubberBand(race, kart) {
  const player = race.karts[0];
  if (kart === player || race.phase !== 'racing') return 1;
  const gap = (player.progress - kart.progress) / race.track.count; // in laps
  return clamp(1 + gap * 0.22, 0.92, 1.06);
}
