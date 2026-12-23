// Item boxes and the five things they can hand out. Boxes sit in rows across
// the road; driving through one starts a short roulette, then the item sits
// in the HUD slot until used. What you get depends on your race position:
// leaders get defence, tail-enders get speed.

import { rngPick } from './rng.js';

export const ITEMS = {
  turbo: { id: 'turbo', name: 'TURBO PEPPER', color: '#ff7847', blurb: 'A fiery burst of speed' },
  triple: { id: 'triple', name: 'TRIPLE PEPPER', color: '#ffb347', blurb: 'Three bursts of speed' },
  shield: { id: 'shield', name: 'BUBBLE SHIELD', color: '#57c8ff', blurb: 'Blocks one hit' },
  oil: { id: 'oil', name: 'OIL SLICK', color: '#3a4152', blurb: 'Drop it behind you' },
  orb: { id: 'orb', name: 'SEEKER ORB', color: '#c86bff', blurb: 'Homes in on the kart ahead' },
};

export function rollItem(rng, position, fieldSize) {
  const back = (position - 1) / Math.max(1, fieldSize - 1); // 0 leading, 1 last
  const table = [];
  const add = (id, weight) => { if (weight > 0) table.push([id, weight]); };
  add('turbo', 3 + back * 4);
  add('triple', back > 0.45 ? 1.6 : 0);
  add('shield', 3.4 - back * 1.8);
  add('oil', 3.2 - back * 2.2);
  add('orb', position > 1 ? 1 + back * 2.6 : 0);
  let total = 0;
  for (const [, w] of table) total += w;
  let roll = rng() * total;
  for (const [id, w] of table) {
    roll -= w;
    if (roll <= 0) return id;
  }
  return 'turbo';
}

export function updateItemBoxes(race, dt) {
  for (const row of race.track.itemRows) {
    for (const box of row) {
      if (box.taken > 0) box.taken = Math.max(0, box.taken - dt);
      box.spin += dt * 2.4;
    }
  }
}

// Returns true when a kart collects a box this tick.
export function collectItemBox(race, kart) {
  if (kart.item || kart.roulette > 0 || kart.finished) return false;
  for (const row of race.track.itemRows) {
    for (const box of row) {
      if (box.taken > 0) continue;
      const dx = kart.x - box.x;
      const dy = kart.y - box.y;
      if (dx * dx + dy * dy < 34 * 34) {
        box.taken = 6;
        kart.roulette = 0.85;
        kart.rouletteFace = rngPick(race.rng, Object.keys(ITEMS));
        race.events.push({ type: 'box', kart });
        return true;
      }
    }
  }
  return false;
}

// Fire whatever the kart is holding. Effects land in race.hazards /
// race.orbs, or straight onto the kart (boost, shield).
export function useItem(race, kart) {
  const id = kart.item;
  if (!id || kart.finished) return false;
  if (id === 'turbo' || id === 'triple') {
    kart.boostTime = Math.max(kart.boostTime, 1.35);
    kart.boostPower = 1.42;
    race.events.push({ type: 'boost', kart });
    if (id === 'triple' && kart.itemCharges > 1) {
      kart.itemCharges -= 1;
      return true;
    }
  } else if (id === 'shield') {
    kart.shieldTime = 9;
    race.events.push({ type: 'shield', kart });
  } else if (id === 'oil') {
    const bx = kart.x - Math.cos(kart.angle) * 40;
    const by = kart.y - Math.sin(kart.angle) * 40;
    race.hazards.push({ kind: 'oil', x: bx, y: by, age: 0, owner: kart.id, r: 26 });
    race.events.push({ type: 'oil', kart });
  } else if (id === 'orb') {
    const target = kartAhead(race, kart);
    race.orbs.push({
      x: kart.x + Math.cos(kart.angle) * 34,
      y: kart.y + Math.sin(kart.angle) * 34,
      angle: kart.angle,
      speed: 520,
      owner: kart.id,
      target: target ? target.id : -1,
      age: 0,
      trail: [],
    });
    race.events.push({ type: 'orb', kart });
  }
  kart.item = null;
  kart.itemCharges = 0;
  return true;
}

export function kartAhead(race, kart) {
  let best = null;
  let bestGap = Infinity;
  for (const other of race.karts) {
    if (other === kart || other.finished) continue;
    const gap = other.progress - kart.progress;
    if (gap > 4 && gap < bestGap) {
      bestGap = gap;
      best = other;
    }
  }
  return best;
}

// A hit spins the kart out unless a bubble shield eats it.
export function hitKart(race, kart, cause) {
  if (kart.spinTime > 0 || kart.finished) return false;
  if (kart.shieldTime > 0) {
    kart.shieldTime = 0;
    race.events.push({ type: 'shieldPop', kart, cause });
    burst(race, kart.x, kart.y, '#57c8ff', 16, 190);
    return false;
  }
  kart.spinTime = 1.15;
  kart.spinDir = race.rng() < 0.5 ? -1 : 1;
  race.events.push({ type: 'hit', kart, cause });
  burst(race, kart.x, kart.y, '#ffd34d', 18, 230);
  return true;
}

export function updateHazards(race, dt) {
  for (const hz of race.hazards) hz.age += dt;
  race.hazards = race.hazards.filter((hz) => hz.age < 26);
  for (const kart of race.karts) {
    if (kart.spinTime > 0 || kart.finished || kart.airTime > 0) continue;
    for (const hz of race.hazards) {
      if (hz.owner === kart.id && hz.age < 1.2) continue;
      const dx = kart.x - hz.x;
      const dy = kart.y - hz.y;
      if (dx * dx + dy * dy < hz.r * hz.r) {
        if (hitKart(race, kart, 'oil')) hz.age = 99;
        break;
      }
    }
  }
}

export function updateOrbs(race, dt) {
  const alive = [];
  for (const orb of race.orbs) {
    orb.age += dt;
    const target = race.karts.find((k) => k.id === orb.target);
    if (target && !target.finished) {
      const want = Math.atan2(target.y - orb.y, target.x - orb.x);
      let delta = want - orb.angle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const turn = 3.4 * dt;
      orb.angle += Math.max(-turn, Math.min(turn, delta));
    }
    orb.speed = Math.min(760, orb.speed + 420 * dt);
    orb.x += Math.cos(orb.angle) * orb.speed * dt;
    orb.y += Math.sin(orb.angle) * orb.speed * dt;
    orb.trail.push({ x: orb.x, y: orb.y });
    if (orb.trail.length > 14) orb.trail.shift();
    let dead = orb.age > 7;
    for (const kart of race.karts) {
      if (kart.id === orb.owner || kart.finished) continue;
      const dx = kart.x - orb.x;
      const dy = kart.y - orb.y;
      if (dx * dx + dy * dy < 30 * 30) {
        hitKart(race, kart, 'orb');
        dead = true;
        break;
      }
    }
    if (!dead) alive.push(orb);
  }
  race.orbs = alive;
}

export function burst(race, x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const a = race.rng() * Math.PI * 2;
    const v = speed * (0.3 + race.rng() * 0.9);
    race.particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      life: 0.45 + race.rng() * 0.5,
      age: 0,
      size: 3 + race.rng() * 5,
      color,
      kind: 'spark',
    });
  }
}
