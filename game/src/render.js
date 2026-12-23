// All drawing. The world is a top-down garden circuit: mown grass, a kerbed
// asphalt loop, trees, a grandstand, banners and a start gantry, with eight
// detailed karts, item boxes, oil, seeker orbs and particles on top. The HUD
// carries position, lap, timer, item slot, speedometer, standings and a
// minimap. Only plain canvas paths are used — no images, no fonts, no
// gradients — so the same code renders identically in a browser and in the
// headless screenshot harness.

import { drawText, roundRectPath, circlePath, textWidth } from './font.js';
import { ROAD_HALF, sampleAt } from './track.js';
import { ITEMS } from './items.js';
import { TOTAL_LAPS, formatTime, ordinal, gapSeconds, playerKart } from './race.js';
import { clamp } from './rng.js';

const INK = '#1c2430';
const PAPER = '#fff8e7';

function ellipsePath(ctx, x, y, rx, ry, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, ry / rx);
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.closePath();
  ctx.restore();
}

function fillEllipse(ctx, x, y, rx, ry, color, rot = 0) {
  ellipsePath(ctx, x, y, rx, ry, rot);
  ctx.fillStyle = color;
  ctx.fill();
}

function poly(ctx, points, color) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

export function renderGame(ctx, race, w, h) {
  ctx.save();
  ctx.fillStyle = '#3d7a33';
  ctx.fillRect(0, 0, w, h);
  drawWorld(ctx, race, w, h);
  ctx.restore();
  if (race.phase === 'title') drawTitle(ctx, race, w, h);
  else if (race.phase === 'finished') {
    drawResults(ctx, race, w, h);
  } else {
    drawHud(ctx, race, w, h);
    if (race.phase === 'countdown') drawCountdown(ctx, race, w, h);
  }
}

function viewRect(race, w, h) {
  const z = race.camera.zoom;
  const hw = w / 2 / z + 220;
  const hh = h / 2 / z + 220;
  return { x0: race.camera.x - hw, y0: race.camera.y - hh, x1: race.camera.x + hw, y1: race.camera.y + hh };
}

function inView(v, x, y, pad = 90) {
  return x > v.x0 - pad && x < v.x1 + pad && y > v.y0 - pad && y < v.y1 + pad;
}

function drawWorld(ctx, race, w, h) {
  const cam = race.camera;
  const shakeX = race.shake ? Math.sin(race.time * 61) * race.shake : 0;
  const shakeY = race.shake ? Math.cos(race.time * 53) * race.shake : 0;
  ctx.translate(w / 2 + shakeX, h / 2 + shakeY);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);
  const view = viewRect(race, w, h);
  drawGrass(ctx, race, view);
  for (const d of race.track.decor) {
    if ((d.kind === 'pond' || d.kind === 'flowers' || d.kind === 'tuft') && inView(view, d.x, d.y, 200)) {
      drawGroundDecor(ctx, race, d);
    }
  }
  drawTrackSurface(ctx, race, view);
  drawSkidmarks(ctx, race, view);
  for (const hz of race.hazards) if (inView(view, hz.x, hz.y)) drawOil(ctx, race, hz);
  for (const row of race.track.itemRows) {
    for (const box of row) if (inView(view, box.x, box.y)) drawItemBox(ctx, race, box);
  }
  for (const d of race.track.decor) {
    if (d.kind === 'pond' || d.kind === 'flowers' || d.kind === 'tuft' || d.kind === 'gantry') continue;
    if (inView(view, d.x, d.y, 320)) drawDecor(ctx, race, d);
  }
  const karts = [...race.karts].sort((a, b) => a.y - b.y);
  for (const kart of karts) drawKart(ctx, race, kart);
  for (const orb of race.orbs) drawOrb(ctx, race, orb);
  drawParticles(ctx, race);
  for (const d of race.track.decor) {
    if (d.kind === 'gantry') drawGantry(ctx, race, d);
  }
  for (const kart of race.karts) {
    if (!kart.isPlayer && race.phase === 'racing') drawNameTag(ctx, kart);
  }
  const player = playerKart(race);
  if (race.phase === 'racing' || race.phase === 'countdown') drawPlayerMarker(ctx, race, player);
}

function drawGrass(ctx, race, view) {
  ctx.fillStyle = '#4e9a3f';
  ctx.fillRect(view.x0 - 100, view.y0 - 100, view.x1 - view.x0 + 200, view.y1 - view.y0 + 200);
  // Mown stripes, diagonal bands across the whole grounds.
  ctx.save();
  ctx.translate(race.camera.x, race.camera.y);
  ctx.rotate(-0.42);
  const span = 1900;
  for (let i = -8; i < 8; i++) {
    if (i % 2 === 0) continue;
    ctx.fillStyle = 'rgba(255,255,220,0.055)';
    ctx.fillRect(i * 190, -span, 190, span * 2);
  }
  ctx.restore();
  // Soft worn patches near the circuit.
  ctx.fillStyle = 'rgba(214,196,120,0.10)';
  for (let i = 0; i < race.track.count; i += 55) {
    const s = race.track.samples[i];
    if (!inView(view, s.x, s.y, 320)) continue;
    fillEllipse(ctx, s.x + s.nx * 150, s.y + s.ny * 150, 150, 90, 'rgba(214,196,120,0.10)', i);
    fillEllipse(ctx, s.x - s.nx * 150, s.y - s.ny * 150, 130, 80, 'rgba(30,90,40,0.10)', i * 2);
  }
}

function drawTrackSurface(ctx, race, view) {
  const track = race.track;
  const m = track.count;
  const step = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Kerbs: alternating red and white blocks just wider than the asphalt.
  for (let i = 0; i < m; i += step) {
    const a = track.samples[i];
    const b = track.samples[(i + step) % m];
    if (!inView(view, a.x, a.y, 240)) continue;
    ctx.strokeStyle = Math.floor(i / 15) % 2 === 0 ? '#d64541' : '#f4f1e6';
    ctx.lineWidth = ROAD_HALF * 2 + 30;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Asphalt with a darker worn racing line through the middle.
  for (const [width, color] of [[ROAD_HALF * 2, '#565d6b'], [ROAD_HALF * 2 - 44, '#4b515e'], [ROAD_HALF * 2 - 96, '#454b57']]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= m; i += step) {
      const s = track.samples[i % m];
      if (!inView(view, s.x, s.y, 300)) { started = false; continue; }
      if (!started) { ctx.moveTo(s.x, s.y); started = true; }
      else ctx.lineTo(s.x, s.y);
    }
    ctx.stroke();
  }
  // White edge lines.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= m; i += step) {
      const s = track.samples[i % m];
      const x = s.x + s.nx * side * (ROAD_HALF - 7);
      const y = s.y + s.ny * side * (ROAD_HALF - 7);
      if (!inView(view, x, y, 300)) { started = false; continue; }
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Centre dashes.
  ctx.strokeStyle = 'rgba(255,240,190,0.55)';
  ctx.lineWidth = 6;
  for (let i = 0; i < m; i += 24) {
    const a = track.samples[i];
    const b = track.samples[(i + 11) % m];
    if (!inView(view, a.x, a.y, 240)) continue;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  drawStartLine(ctx, race);
}

function drawStartLine(ctx, race) {
  const s = race.track.samples[0];
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  const cols = 10;
  const cellW = (ROAD_HALF * 2) / cols;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f8f8f8' : INK;
      ctx.fillRect(-13 + r * 13, -ROAD_HALF + c * cellW, 13, cellW);
    }
  }
  // Grid slot paint behind the line.
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 4;
  for (const slot of race.track.gridSlots) {
    ctx.save();
    ctx.translate(slot.x - s.x, slot.y - s.y);
    ctx.rotate(slot.angle - Math.atan2(s.ty, s.tx));
    ctx.beginPath();
    ctx.moveTo(-24, -19);
    ctx.lineTo(24, -19);
    ctx.lineTo(24, 19);
    ctx.moveTo(-24, 19);
    ctx.lineTo(24, 19);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawSkidmarks(ctx, race, view) {
  ctx.fillStyle = 'rgba(24,26,32,0.4)';
  for (const mark of race.skidmarks) {
    if (!inView(view, mark.x, mark.y, 40)) continue;
    ctx.save();
    ctx.globalAlpha = clamp(0.5 - mark.age * 0.03, 0, 0.5);
    ctx.translate(mark.x, mark.y);
    ctx.rotate(mark.angle);
    ctx.fillRect(-9, -3.4, 18, 6.8);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawOil(ctx, race, hz) {
  const grow = Math.min(1, hz.age * 3);
  ctx.save();
  ctx.translate(hz.x, hz.y);
  ctx.globalAlpha = 0.88;
  fillEllipse(ctx, 0, 0, hz.r * grow, hz.r * 0.72 * grow, '#232936', 0.5);
  fillEllipse(ctx, -7, -4, hz.r * 0.55 * grow, hz.r * 0.36 * grow, '#313a4d', 0.5);
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#8b5cf6';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(-4, -2, hz.r * 0.5 * grow, Math.PI * 1.05, Math.PI * 1.55);
  ctx.stroke();
  ctx.restore();
}

function drawItemBox(ctx, race, box) {
  const bob = Math.sin(race.time * 3 + box.spin) * 4;
  ctx.save();
  ctx.translate(box.x, box.y);
  fillEllipse(ctx, 0, 20, 20, 7, 'rgba(20,40,20,0.30)');
  if (box.taken > 0) {
    ctx.globalAlpha = 0.25;
    roundRectPath(ctx, -17, -17 + bob, 34, 34, 8);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    return;
  }
  const pulse = 1 + Math.sin(race.time * 5 + box.spin) * 0.06;
  ctx.translate(0, bob);
  ctx.rotate(Math.sin(box.spin) * 0.16);
  ctx.scale(pulse, pulse);
  circlePath(ctx, 0, 0, 30);
  ctx.fillStyle = 'rgba(255,190,70,0.28)';
  ctx.fill();
  roundRectPath(ctx, -19, -19, 38, 38, 9);
  ctx.fillStyle = '#ffb347';
  ctx.fill();
  ctx.strokeStyle = '#8a4b12';
  ctx.lineWidth = 3.4;
  ctx.stroke();
  roundRectPath(ctx, -13, -13, 26, 26, 6);
  ctx.fillStyle = '#ffcf7d';
  ctx.fill();
  drawText(ctx, '?', 0, -13, 27, { align: 'center', color: '#ffffff', weight: 0.2, outline: 0.1, outlineColor: '#8a4b12' });
  ctx.restore();
}

function drawGroundDecor(ctx, race, d) {
  if (d.kind === 'pond') {
    fillEllipse(ctx, d.x, d.y, d.size, d.size * 0.62, '#3f8fbf', d.phase);
    fillEllipse(ctx, d.x - d.size * 0.12, d.y - d.size * 0.1, d.size * 0.78, d.size * 0.46, '#57a8d8', d.phase);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const r = d.size * (0.3 + i * 0.18);
      const a0 = race.time * 0.4 + d.phase + i * 2.1;
      ctx.beginPath();
      ctx.arc(d.x, d.y, r, a0, a0 + 0.9);
      ctx.stroke();
    }
    // Lily pads.
    for (let i = 0; i < 5; i++) {
      const a = d.phase + i * 1.7;
      fillEllipse(ctx, d.x + Math.cos(a) * d.size * 0.5, d.y + Math.sin(a) * d.size * 0.3, 13, 9, '#3e9e57', a);
    }
  } else if (d.kind === 'flowers') {
    const colors = ['#ff8fab', '#ffd34d', '#ffffff', '#c86bff', '#ff7847'];
    for (let i = 0; i < 6; i++) {
      const a = d.phase + i * 2.4;
      const r = d.size * (0.3 + ((i * 37) % 10) / 14);
      circlePath(ctx, d.x + Math.cos(a) * r, d.y + Math.sin(a) * r * 0.7, 3.4);
      ctx.fillStyle = colors[(i + Math.floor(d.tone * 5)) % colors.length];
      ctx.fill();
    }
  } else if (d.kind === 'tuft') {
    ctx.strokeStyle = d.tone > 0.5 ? '#3f8a34' : '#5cab4a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      ctx.moveTo(d.x + i * 4, d.y);
      ctx.lineTo(d.x + i * 6, d.y - d.size * (0.7 + Math.abs(i) * -0.08));
    }
    ctx.stroke();
  }
}

function drawDecor(ctx, race, d) {
  if (d.kind === 'tree') {
    const sway = Math.sin(race.time * 1.1 + d.phase) * 1.6;
    fillEllipse(ctx, d.x + 10, d.y + d.size * 0.42, d.size * 0.95, d.size * 0.34, 'rgba(20,50,25,0.28)');
    circlePath(ctx, d.x, d.y + d.size * 0.2, 6);
    ctx.fillStyle = '#7a5230';
    ctx.fill();
    const greens = ['#2e7d32', '#388e3c', '#43a047', '#66bb4a'];
    const blobs = [[0, 0, 1], [-0.45, 0.22, 0.66], [0.45, 0.2, 0.7], [-0.2, -0.4, 0.62], [0.28, -0.36, 0.58]];
    blobs.forEach(([ox, oy, s], i) => {
      circlePath(ctx, d.x + ox * d.size + sway, d.y + oy * d.size, d.size * s * 0.62);
      ctx.fillStyle = greens[(i + Math.floor(d.tone * 4)) % greens.length];
      ctx.fill();
    });
    circlePath(ctx, d.x - d.size * 0.24 + sway, d.y - d.size * 0.34, d.size * 0.3);
    ctx.fillStyle = 'rgba(190,242,160,0.5)';
    ctx.fill();
    if (d.tone > 0.72) {
      for (let i = 0; i < 7; i++) {
        const a = d.phase + i * 2.7;
        circlePath(ctx, d.x + Math.cos(a) * d.size * 0.55 + sway, d.y + Math.sin(a) * d.size * 0.42, 4);
        ctx.fillStyle = '#ff5d5d';
        ctx.fill();
      }
    }
  } else if (d.kind === 'pine') {
    fillEllipse(ctx, d.x + 9, d.y + d.size * 0.4, d.size * 0.8, d.size * 0.3, 'rgba(20,50,25,0.28)');
    for (let layer = 0; layer < 3; layer++) {
      const r = d.size * (0.72 - layer * 0.18);
      const points = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + d.phase + layer * 0.2;
        const rr = i % 2 === 0 ? r : r * 0.72;
        points.push([d.x + Math.cos(a) * rr, d.y - layer * 5 + Math.sin(a) * rr]);
      }
      poly(ctx, points, ['#1e5c38', '#25734a', '#2e8a57'][layer]);
    }
    circlePath(ctx, d.x, d.y - 12, 5);
    ctx.fillStyle = '#7a5230';
    ctx.fill();
  } else if (d.kind === 'tyres') {
    fillEllipse(ctx, d.x + 4, d.y + 8, 24, 9, 'rgba(20,40,20,0.3)');
    const cols = ['#2b2f36', '#f4f1e6', '#d64541'];
    for (let i = 0; i < 3; i++) {
      circlePath(ctx, d.x, d.y - i * 7, 17 - i * 1.5);
      ctx.fillStyle = cols[(i + Math.floor(d.tone * 3)) % 3];
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,24,32,0.55)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      circlePath(ctx, d.x, d.y - i * 7, 7.5);
      ctx.fillStyle = '#454b57';
      ctx.fill();
    }
  } else if (d.kind === 'hay') {
    fillEllipse(ctx, d.x + 5, d.y + 10, 28, 10, 'rgba(20,40,20,0.3)');
    circlePath(ctx, d.x, d.y, d.size);
    ctx.fillStyle = '#e3c26a';
    ctx.fill();
    ctx.strokeStyle = '#b8933f';
    ctx.lineWidth = 3;
    for (const r of [0.72, 0.45, 0.2]) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * r, d.phase, d.phase + Math.PI * 1.7);
      ctx.stroke();
    }
  } else if (d.kind === 'banner') {
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.rotate(d.phase);
    const colors = ['#e63b3b', '#2f6fed', '#f59e0b', '#3fae4a', '#8b5cf6', '#ec6bb0'];
    const color = colors[Math.floor(d.tone * colors.length) % colors.length];
    ctx.fillStyle = '#5b4632';
    ctx.fillRect(-64, -4, 6, 30);
    ctx.fillRect(58, -4, 6, 30);
    roundRectPath(ctx, -66, -26, 132, 34, 6);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,24,32,0.4)';
    ctx.lineWidth = 3;
    ctx.stroke();
    const fit = Math.min(19, (118 / Math.max(1, textWidth(d.word, 19))) * 19);
    drawText(ctx, d.word, 0, -26 + (34 - fit) / 2, fit, { align: 'center', color: '#ffffff', weight: 0.17 });
    ctx.restore();
  } else if (d.kind === 'flag') {
    ctx.strokeStyle = '#e8e4d8';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(d.x, d.y);
    ctx.lineTo(d.x, d.y - d.size - 16);
    ctx.stroke();
    const wave = Math.sin(race.time * 6 + d.phase) * 3;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f8f8f8' : INK;
        ctx.fillRect(d.x + 2 + c * 8, d.y - d.size - 16 + r * 7 + Math.sin(race.time * 6 + d.phase + c) * 1.6 + wave * c * 0.12, 8, 7);
      }
    }
  } else if (d.kind === 'grandstand') {
    drawGrandstand(ctx, race, d);
  }
}

function drawGrandstand(ctx, race, d) {
  ctx.save();
  ctx.translate(d.x, d.y);
  ctx.rotate(d.phase);
  fillEllipse(ctx, 6, 66, 210, 30, 'rgba(20,40,20,0.25)');
  // Stepped seating with a crowd of coloured dots.
  const crowd = ['#ffd34d', '#ff5d5d', '#57c8ff', '#ffffff', '#ec6bb0', '#7ee787', '#ffb347'];
  for (let row = 0; row < 5; row++) {
    const y = -row * 17;
    roundRectPath(ctx, -190 + row * 7, y - 15, 380 - row * 14, 19, 5);
    ctx.fillStyle = ['#8d99ae', '#7d8aa0', '#8d99ae', '#7d8aa0', '#8d99ae'][row];
    ctx.fill();
    for (let i = 0; i < 34; i++) {
      const seed = Math.sin(i * 127.1 + row * 311.7) * 43758.5;
      const frac = seed - Math.floor(seed);
      if (frac < 0.22) continue;
      const x = -178 + row * 7 + i * 10.6;
      const bounce = Math.abs(Math.sin(race.time * 3.4 + i * 1.3 + row)) * 2.4;
      circlePath(ctx, x, y - 5 - bounce, 4.1);
      ctx.fillStyle = crowd[Math.floor(frac * crowd.length) % crowd.length];
      ctx.fill();
    }
  }
  // Roof and sign.
  poly(ctx, [[-205, -104], [205, -104], [178, -78], [-178, -78]], '#c0392b');
  poly(ctx, [[-205, -104], [205, -104], [196, -94], [-196, -94]], '#e0533d');
  roundRectPath(ctx, -150, -76, 300, 30, 6);
  ctx.fillStyle = PAPER;
  ctx.fill();
  drawText(ctx, 'TURBO GROVE GP', 0, -71, 21, { align: 'center', color: '#c0392b', weight: 0.18 });
  ctx.restore();
}

function drawGantry(ctx, race, d) {
  ctx.save();
  ctx.translate(d.x, d.y);
  ctx.rotate(d.phase);
  for (const side of [-1, 1]) {
    roundRectPath(ctx, -9, side * (ROAD_HALF + 16) - 9, 18, 18, 4);
    ctx.fillStyle = '#39424f';
    ctx.fill();
    ctx.fillStyle = '#ffd34d';
    ctx.fillRect(-9, side * (ROAD_HALF + 16) - 9, 18, 5);
  }
  roundRectPath(ctx, -15, -(ROAD_HALF + 26), 30, (ROAD_HALF + 26) * 2, 7);
  ctx.fillStyle = '#243447';
  ctx.fill();
  ctx.strokeStyle = '#ffd34d';
  ctx.lineWidth = 3;
  ctx.stroke();
  // Chequered trim along both edges of the beam.
  for (let i = 0; i < 13; i++) {
    const y = -(ROAD_HALF + 20) + i * 16;
    ctx.fillStyle = i % 2 === 0 ? '#f8f8f8' : INK;
    ctx.fillRect(-15, y, 6, 16);
    ctx.fillStyle = i % 2 === 0 ? INK : '#f8f8f8';
    ctx.fillRect(9, y, 6, 16);
  }
  ctx.save();
  ctx.rotate(Math.PI / 2);
  drawText(ctx, 'WILLOWBEND', 0, -10, 20, { align: 'center', color: '#ffd34d', weight: 0.18, spacing: 2 });
  ctx.restore();
  ctx.restore();
}

export function drawKart(ctx, race, kart, scale = 1) {
  ctx.save();
  ctx.translate(kart.x, kart.y);
  ctx.scale(scale, scale);
  fillEllipse(ctx, 5, 9, 30, 17, 'rgba(15,30,18,0.35)');
  if (kart.isPlayer && race.phase !== 'title') {
    const pulse = 1 + Math.sin(race.time * 5) * 0.07;
    ctx.strokeStyle = 'rgba(255,211,77,0.9)';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.arc(0, 0, 34 * pulse, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.rotate(kart.angle);
  // Wheels; the fronts turn with the steering.
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    roundRectPath(ctx, -9, -6, 18, 12, 5);
    ctx.fillStyle = '#22262e';
    ctx.fill();
    ctx.fillStyle = '#4b515e';
    ctx.fillRect(-9, -6, 18, 3.4);
    circlePath(ctx, 0, 0, 3.6);
    ctx.fillStyle = '#cfd8e3';
    ctx.fill();
    ctx.restore();
  };
  wheel(17, -19, kart.steerVisual * 0.42);
  wheel(17, 19, kart.steerVisual * 0.42);
  wheel(-17, -20, 0);
  wheel(-17, 20, 0);
  // Hull: rounded nose, wide rear, darker outline.
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(30, -13, 16, -15);
  ctx.lineTo(-8, -17);
  ctx.quadraticCurveTo(-24, -17, -25, -8);
  ctx.lineTo(-25, 8);
  ctx.quadraticCurveTo(-24, 17, -8, 17);
  ctx.lineTo(16, 15);
  ctx.quadraticCurveTo(30, 13, 30, 0);
  ctx.closePath();
  ctx.fillStyle = kart.color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(18,22,30,0.65)';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  // Nose stripe and side pods in the accent colour.
  poly(ctx, [[29, -4.5], [12, -6], [12, 6], [29, 4.5]], kart.accent);
  roundRectPath(ctx, -16, -19, 26, 8, 4);
  ctx.fillStyle = kart.accent;
  ctx.fill();
  roundRectPath(ctx, -16, 11, 26, 8, 4);
  ctx.fill();
  // Number roundel on the nose.
  circlePath(ctx, 20, 0, 7.6);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  drawText(ctx, String(kart.slot + 1), 20, -5, 10.5, { align: 'center', color: INK, weight: 0.2 });
  // Seat, driver torso, arms to the wheel, helmet with visor and stripe.
  roundRectPath(ctx, -19, -11, 20, 22, 6);
  ctx.fillStyle = '#2b3038';
  ctx.fill();
  circlePath(ctx, -6, 0, 9.5);
  ctx.fillStyle = kart.accent;
  ctx.fill();
  ctx.strokeStyle = kart.accent;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-3, -7);
  ctx.lineTo(7, -6);
  ctx.moveTo(-3, 7);
  ctx.lineTo(7, 6);
  ctx.stroke();
  circlePath(ctx, 8, 0, 6.4);
  ctx.strokeStyle = '#22262e';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  circlePath(ctx, -6, 0, 9.8);
  ctx.fillStyle = kart.helmet;
  ctx.fill();
  ctx.strokeStyle = 'rgba(18,22,30,0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  poly(ctx, [[-13, -3.4], [3, -3.4], [3, 3.4], [-13, 3.4]], kart.color);
  ctx.beginPath();
  ctx.arc(-3.4, 0, 6.8, -0.85, 0.85);
  ctx.strokeStyle = '#18202c';
  ctx.lineWidth = 4.6;
  ctx.stroke();
  circlePath(ctx, -10, -4.5, 2.6);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fill();
  // Rear spoiler on struts, twin exhausts.
  ctx.fillStyle = '#2b3038';
  ctx.fillRect(-27, -13, 5, 4);
  ctx.fillRect(-27, 9, 5, 4);
  roundRectPath(ctx, -31, -19, 8, 38, 3.5);
  ctx.fillStyle = kart.color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(18,22,30,0.55)';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = kart.accent;
  ctx.fillRect(-31, -19, 8, 5);
  ctx.fillRect(-31, 14, 8, 5);
  for (const side of [-8, 8]) {
    roundRectPath(ctx, -30, side - 3, 9, 6, 2.5);
    ctx.fillStyle = '#9aa5b1';
    ctx.fill();
    circlePath(ctx, -29, side, 2.2);
    ctx.fillStyle = '#39424f';
    ctx.fill();
  }
  ctx.restore();
  // Bubble shield and spin-out stars ride above the kart.
  if (kart.shieldTime > 0) {
    const wobble = 1 + Math.sin(race.time * 7 + kart.id) * 0.04;
    circlePath(ctx, kart.x, kart.y, 40 * wobble * scale);
    ctx.fillStyle = 'rgba(87,200,255,0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,220,255,0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(kart.x, kart.y, 33 * wobble * scale, Math.PI * 1.08, Math.PI * 1.5);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  if (kart.spinTime > 0) {
    for (let i = 0; i < 3; i++) {
      const a = race.time * 9 + (i / 3) * Math.PI * 2;
      drawStar(ctx, kart.x + Math.cos(a) * 24, kart.y - 26 + Math.sin(a) * 6, 7, '#ffd34d');
    }
  }
}

function drawStar(ctx, x, y, r, color) {
  const points = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    points.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
  }
  poly(ctx, points, color);
}

function drawOrb(ctx, race, orb) {
  orb.trail.forEach((p, i) => {
    const f = i / orb.trail.length;
    circlePath(ctx, p.x, p.y, 4 + f * 9);
    ctx.fillStyle = `rgba(200,107,255,${0.1 + f * 0.3})`;
    ctx.fill();
  });
  circlePath(ctx, orb.x, orb.y, 24);
  ctx.fillStyle = 'rgba(200,107,255,0.30)';
  ctx.fill();
  circlePath(ctx, orb.x, orb.y, 14.5);
  ctx.fillStyle = '#a855f7';
  ctx.fill();
  circlePath(ctx, orb.x - 4, orb.y - 5, 6);
  ctx.fillStyle = '#e9d5ff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, 19, race.time * 6, race.time * 6 + 2.2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, 19, race.time * 6 + Math.PI, race.time * 6 + Math.PI + 2.2);
  ctx.stroke();
}

function drawParticles(ctx, race) {
  for (const p of race.particles) {
    const f = 1 - p.age / p.life;
    ctx.globalAlpha = clamp(f, 0, 1) * (p.kind === 'smoke' || p.kind === 'dust' ? 0.4 : 0.95);
    circlePath(ctx, p.x, p.y, Math.max(0.6, p.size * (p.kind === 'flame' ? f : 1)));
    ctx.fillStyle = p.color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawNameTag(ctx, kart) {
  drawText(ctx, kart.name, kart.x, kart.y - 52, 14.5, {
    align: 'center', color: '#ffffff', weight: 0.17, outline: 0.14, outlineColor: 'rgba(20,28,20,0.85)',
  });
}

function drawPlayerMarker(ctx, race, player) {
  const bob = Math.sin(race.time * 6) * 4;
  poly(ctx, [
    [player.x - 11, player.y - 62 + bob],
    [player.x + 11, player.y - 62 + bob],
    [player.x, player.y - 46 + bob],
  ], '#ffd34d');
  ctx.strokeStyle = 'rgba(90,60,0,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(player.x - 11, player.y - 62 + bob);
  ctx.lineTo(player.x + 11, player.y - 62 + bob);
  ctx.lineTo(player.x, player.y - 46 + bob);
  ctx.closePath();
  ctx.stroke();
}

// ---------------------------------------------------------------- HUD ----

function panel(ctx, x, y, w, h, radius = 14) {
  roundRectPath(ctx, x + 3, y + 5, w, h, radius);
  ctx.fillStyle = 'rgba(12,20,16,0.35)';
  ctx.fill();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = 'rgba(20,32,38,0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,248,231,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawHud(ctx, race, w, h) {
  const player = playerKart(race);
  // Position and lap, top left.
  panel(ctx, 18, 16, 216, 118);
  const place = ordinal(player.position);
  drawText(ctx, place, 36, 28, 56, { color: '#ffd34d', weight: 0.19, outline: 0.05, outlineColor: INK, italic: true });
  drawText(ctx, `/ ${race.karts.length}`, 44 + textWidth(place, 56), 54, 26, { color: PAPER, weight: 0.16 });
  drawText(ctx, `LAP ${player.lap}/${TOTAL_LAPS}`, 36, 94, 27, { color: '#ffffff', weight: 0.18 });
  panel(ctx, 18, 144, 216, 74);
  drawText(ctx, race.phase === 'countdown' ? '0:00.0' : formatTime(race.raceTime), 36, 156, 30, { color: '#ffffff', weight: 0.17 });
  drawText(ctx, `BEST ${formatTime(player.bestLap)}`, 36, 192, 17, { color: '#9fd8c9', weight: 0.15 });

  drawMinimap(ctx, race, w - 262, 16, 244, 150);
  drawStandings(ctx, race, w - 262, 178, 244);
  drawItemSlot(ctx, race, 18, h - 138);
  drawSpeedometer(ctx, race, w - 118, h - 112);
  if (race.banner && race.phase === 'racing') drawBanner(ctx, race, w, h);
  drawWrongWay(ctx, race, w);
  if (race.phase === 'racing' && race.raceTime < 7) {
    drawText(ctx, 'WASD / ARROWS DRIVE - SPACE ITEM - SHIFT DRIFT', w / 2, h - 34, 17, {
      align: 'center', color: '#ffffff', weight: 0.15, outline: 0.12, outlineColor: 'rgba(20,28,20,0.8)',
    });
  }
}

function drawMinimap(ctx, race, x, y, w, h) {
  panel(ctx, x, y, w, h);
  const b = race.track.bounds;
  const sx = (w - 28) / (b.maxX - b.minX);
  const sy = (h - 28) / (b.maxY - b.minY);
  const s = Math.min(sx, sy);
  const ox = x + w / 2 - ((b.minX + b.maxX) / 2) * s;
  const oy = y + h / 2 - ((b.minY + b.maxY) / 2) * s;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [width, color] of [[13, '#f4f1e6'], [9, '#565d6b']]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    race.track.samples.forEach((p, i) => {
      if (i % 6 !== 0 && i !== race.track.count - 1) return;
      const px = ox + p.x * s;
      const py = oy + p.y * s;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
  }
  const start = race.track.samples[0];
  ctx.fillStyle = '#ffd34d';
  ctx.fillRect(ox + start.x * s - 2, oy + start.y * s - 7, 4, 14);
  for (const kart of race.karts) {
    circlePath(ctx, ox + kart.x * s, oy + kart.y * s, kart.isPlayer ? 6.4 : 5);
    ctx.fillStyle = kart.color;
    ctx.fill();
    ctx.strokeStyle = kart.isPlayer ? '#ffffff' : 'rgba(20,24,32,0.7)';
    ctx.lineWidth = kart.isPlayer ? 2.6 : 1.6;
    ctx.stroke();
  }
  drawText(ctx, 'WILLOWBEND', x + 14, y + 9, 13, { color: 'rgba(255,248,231,0.75)', weight: 0.15 });
}

function drawStandings(ctx, race, x, y, w) {
  const rowH = 25;
  panel(ctx, x, y, w, rowH * race.karts.length + 14);
  race.standings.forEach((kart, i) => {
    const ry = y + 8 + i * rowH;
    if (kart.isPlayer) {
      roundRectPath(ctx, x + 6, ry - 2, w - 12, rowH - 2, 7);
      ctx.fillStyle = 'rgba(255,211,77,0.22)';
      ctx.fill();
    }
    drawText(ctx, String(i + 1), x + 14, ry + 2, 16, { color: PAPER, weight: 0.16 });
    circlePath(ctx, x + 42, ry + 10, 7);
    ctx.fillStyle = kart.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawText(ctx, kart.name, x + 56, ry + 3, 15, { color: kart.isPlayer ? '#ffd34d' : '#ffffff', weight: 0.16 });
    const label = kart.finished ? formatTime(kart.finishTime) : i === 0 ? 'LEADER' : `+${gapSeconds(race, kart).toFixed(1)}`;
    drawText(ctx, label, x + w - 12, ry + 3, 14, { align: 'right', color: '#b9c9d6', weight: 0.15 });
  });
}

export function drawItemIcon(ctx, id, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 44;
  ctx.scale(s, s);
  if (id === 'turbo' || id === 'triple') {
    const peppers = id === 'triple' ? [[-13, 6, -0.5], [13, 6, 0.5], [0, -6, 0]] : [[0, 0, 0.25]];
    for (const [px, py, rot] of peppers) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-4, -16);
      ctx.quadraticCurveTo(13, -12, 12, 4);
      ctx.quadraticCurveTo(11, 17, -3, 20);
      ctx.quadraticCurveTo(-11, 10, -9, -4);
      ctx.quadraticCurveTo(-8, -13, -4, -16);
      ctx.closePath();
      ctx.fillStyle = '#e63b3b';
      ctx.fill();
      ctx.strokeStyle = 'rgba(90,10,10,0.6)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-2, -8);
      ctx.quadraticCurveTo(5, -4, 4, 8);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.stroke();
      poly(ctx, [[-7, -15], [5, -17], [2, -11], [-4, -10]], '#3fae4a');
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.quadraticCurveTo(3, -23, 9, -24);
      ctx.strokeStyle = '#2e7d32';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
    }
  } else if (id === 'shield') {
    circlePath(ctx, 0, 0, 19);
    ctx.fillStyle = 'rgba(87,200,255,0.35)';
    ctx.fill();
    ctx.strokeStyle = '#57c8ff';
    ctx.lineWidth = 3.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 13, Math.PI * 1.05, Math.PI * 1.55);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.4;
    ctx.lineCap = 'round';
    ctx.stroke();
    drawStar(ctx, 9, 9, 6, '#dff4ff');
  } else if (id === 'oil') {
    fillEllipse(ctx, 0, 8, 19, 12, '#232936');
    fillEllipse(ctx, -5, 4, 12, 8, '#313a4d');
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.quadraticCurveTo(10, -4, 8, 4);
    ctx.quadraticCurveTo(4, 12, -4, 10);
    ctx.quadraticCurveTo(-11, 4, -7, -6);
    ctx.quadraticCurveTo(-4, -14, 0, -20);
    ctx.closePath();
    ctx.fillStyle = '#39424f';
    ctx.fill();
    circlePath(ctx, -3, -2, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
  } else if (id === 'orb') {
    circlePath(ctx, 0, 0, 20);
    ctx.fillStyle = 'rgba(200,107,255,0.35)';
    ctx.fill();
    circlePath(ctx, 0, 0, 13.5);
    ctx.fillStyle = '#a855f7';
    ctx.fill();
    circlePath(ctx, -4, -5, 5.4);
    ctx.fillStyle = '#e9d5ff';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, 0, 17.5, 0.4, 2.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 17.5, 0.4 + Math.PI, 2.4 + Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}

function drawItemSlot(ctx, race, x, y) {
  const player = playerKart(race);
  panel(ctx, x, y, 196, 120);
  drawText(ctx, 'ITEM', x + 16, y + 12, 15, { color: 'rgba(255,248,231,0.75)', weight: 0.15 });
  roundRectPath(ctx, x + 52, y + 30, 92, 72, 12);
  ctx.fillStyle = 'rgba(255,248,231,0.10)';
  ctx.fill();
  ctx.strokeStyle = player.item || player.roulette > 0 ? '#ffd34d' : 'rgba(255,248,231,0.35)';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  if (player.roulette > 0) {
    drawItemIcon(ctx, player.rouletteFace, x + 98, y + 66, 56);
    drawText(ctx, '?', x + 98, y + 44, 30, { align: 'center', color: '#ffffff', weight: 0.2, outline: 0.1, outlineColor: INK });
  } else if (player.item) {
    drawItemIcon(ctx, player.item, x + 98, y + 60, 54);
    const label = ITEMS[player.item].name + (player.item === 'triple' ? ` X${player.itemCharges}` : '');
    drawText(ctx, label, x + 98, y + 96, 12.5, { align: 'center', color: '#ffd34d', weight: 0.16 });
  } else {
    drawText(ctx, 'EMPTY', x + 98, y + 56, 16, { align: 'center', color: 'rgba(255,248,231,0.5)', weight: 0.15 });
    drawText(ctx, 'GRAB A ? BOX', x + 98, y + 94, 13, { align: 'center', color: 'rgba(255,248,231,0.55)', weight: 0.14 });
  }
}

function drawSpeedometer(ctx, race, cx, cy) {
  const player = playerKart(race);
  const speed = Math.hypot(player.vx, player.vy);
  const kmh = Math.round(speed * 0.34);
  circlePath(ctx, cx, cy, 86);
  ctx.fillStyle = 'rgba(20,32,38,0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,248,231,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  const a0 = Math.PI * 0.78;
  const a1 = Math.PI * 2.22;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,248,231,0.25)';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.arc(cx, cy, 64, a0, a1);
  ctx.stroke();
  const frac = clamp(speed / 720, 0, 1);
  ctx.strokeStyle = player.boostTime > 0 ? '#ff7847' : '#ffd34d';
  ctx.beginPath();
  ctx.arc(cx, cy, 64, a0, a0 + (a1 - a0) * frac);
  ctx.stroke();
  for (let i = 0; i <= 6; i++) {
    const a = a0 + ((a1 - a0) * i) / 6;
    drawText(ctx, String(i * 40), cx + Math.cos(a) * 45, cy + Math.sin(a) * 45 - 6, 12, {
      align: 'center', color: 'rgba(255,248,231,0.8)', weight: 0.15,
    });
  }
  const needle = a0 + (a1 - a0) * frac;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needle) * 10, cy - Math.sin(needle) * 10);
  ctx.lineTo(cx + Math.cos(needle) * 52, cy + Math.sin(needle) * 52);
  ctx.stroke();
  circlePath(ctx, cx, cy, 8);
  ctx.fillStyle = '#ffd34d';
  ctx.fill();
  drawText(ctx, String(kmh), cx, cy + 24, 32, { align: 'center', color: '#ffffff', weight: 0.18 });
  drawText(ctx, 'KM/H', cx, cy + 60, 12, { align: 'center', color: 'rgba(255,248,231,0.7)', weight: 0.15 });
}

function drawBanner(ctx, race, w, h) {
  const b = race.banner;
  const pop = b.age < 0.22 ? 0.7 + (b.age / 0.22) * 0.3 : 1;
  const fade = b.age > b.dur - 0.4 ? clamp((b.dur - b.age) / 0.4, 0, 1) : 1;
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(w / 2, h * 0.24);
  ctx.scale(pop, pop);
  drawText(ctx, b.text, 0, -44, 74, {
    align: 'center', color: '#ffd34d', weight: 0.2, outline: 0.09, outlineColor: INK, italic: true,
  });
  if (b.sub) {
    drawText(ctx, b.sub, 0, 42, 24, {
      align: 'center', color: '#ffffff', weight: 0.16, outline: 0.1, outlineColor: 'rgba(20,28,20,0.85)',
    });
  }
  ctx.restore();
}

function drawWrongWay(ctx, race, w) {
  const player = playerKart(race);
  if (race.phase !== 'racing') return;
  const s = sampleAt(race.track, player.sampleIndex);
  const forwardDot = player.vx * s.tx + player.vy * s.ty;
  const speed = Math.hypot(player.vx, player.vy);
  if (forwardDot < -0.35 * speed && speed > 90 && Math.sin(race.time * 8) > -0.2) {
    drawText(ctx, '! WRONG WAY !', w / 2, 92, 34, {
      align: 'center', color: '#ff5d5d', weight: 0.19, outline: 0.1, outlineColor: INK,
    });
  }
}

function drawCountdown(ctx, race, w, h) {
  const step = race.countdownStep;
  // Start lights.
  const cx = w / 2;
  panel(ctx, cx - 118, 54, 236, 76, 16);
  for (let i = 0; i < 3; i++) {
    const lit = step > 0 && i < 4 - step;
    circlePath(ctx, cx - 66 + i * 66, 92, 25);
    ctx.fillStyle = step === 0 ? '#3fae4a' : lit ? '#e63b3b' : '#39424f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    if (lit || step === 0) {
      circlePath(ctx, cx - 74 + i * 66, 84, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fill();
    }
  }
  if (step > 0) {
    const frac = (race.phaseTime % 0.9) / 0.9;
    const scale = 1.25 - frac * 0.25;
    ctx.save();
    ctx.translate(cx, h * 0.33);
    ctx.scale(scale, scale);
    drawText(ctx, String(step), 0, -52, 112, {
      align: 'center', color: '#ffffff', weight: 0.21, outline: 0.07, outlineColor: INK, italic: true,
    });
    ctx.restore();
    drawText(ctx, 'HOLD W JUST BEFORE GREEN FOR A LAUNCH BOOST', cx, h - 128, 19, {
      align: 'center', color: '#ffffff', weight: 0.16, outline: 0.11, outlineColor: 'rgba(20,28,20,0.85)',
    });
    const player = playerKart(race);
    if (player.revHeat > 0.08) {
      panel(ctx, cx - 110, h - 96, 220, 30, 9);
      roundRectPath(ctx, cx - 100, h - 88, 200 * clamp(player.revHeat / 0.55, 0, 1), 14, 6);
      ctx.fillStyle = player.revHeat > 0.55 ? '#ff5d5d' : '#ffd34d';
      ctx.fill();
      drawText(ctx, 'ENGINE HEAT', cx, h - 60, 13, { align: 'center', color: PAPER, weight: 0.15 });
    }
  }
}

// ------------------------------------------------------------- screens ----

function chequerStrip(ctx, x, y, w, cell) {
  for (let i = 0; i * cell < w; i++) {
    for (let r = 0; r < 2; r++) {
      ctx.fillStyle = (i + r) % 2 === 0 ? '#f8f8f8' : INK;
      ctx.fillRect(x + i * cell, y + r * cell, cell, cell);
    }
  }
}

function drawTitle(ctx, race, w, h) {
  ctx.fillStyle = 'rgba(14,26,20,0.42)';
  ctx.fillRect(0, 0, w, h);
  chequerStrip(ctx, 0, 0, w, 22);
  chequerStrip(ctx, 0, h - 44, w, 22);
  drawText(ctx, 'TURBO GROVE', w / 2, 74, 104, {
    align: 'center', color: '#ffd34d', weight: 0.21, outline: 0.07, outlineColor: INK, italic: true, spacing: 2,
  });
  drawText(ctx, 'GRAND PRIX', w / 2, 188, 72, {
    align: 'center', color: '#ffffff', weight: 0.2, outline: 0.07, outlineColor: INK, italic: true, spacing: 14,
  });
  drawText(ctx, '8 RACERS - 3 LAPS - ITEMS - DRIFT BOOSTS - WILLOWBEND CIRCUIT', w / 2, 282, 21, {
    align: 'center', color: PAPER, weight: 0.16, outline: 0.11, outlineColor: 'rgba(20,28,20,0.85)',
  });
  // Racer lineup chips.
  const chipW = 138;
  const startX = w / 2 - (chipW * 8) / 2;
  race.karts.forEach((kart, i) => {
    const x = startX + i * chipW;
    panel(ctx, x + 4, 330, chipW - 8, 96, 12);
    const ghost = { ...kart, x: x + chipW / 2, y: 372, angle: -Math.PI / 2, steerVisual: 0, shieldTime: 0, spinTime: 0 };
    drawKart(ctx, race, ghost, 0.92);
    drawText(ctx, kart.isPlayer ? 'YOU' : kart.name, x + chipW / 2, 398, 15, {
      align: 'center', color: kart.isPlayer ? '#ffd34d' : '#ffffff', weight: 0.16,
    });
  });
  // Controls card.
  panel(ctx, w / 2 - 380, 452, 760, 128, 16);
  const lines = [
    ['W A S D / ARROWS', 'DRIVE AND STEER'],
    ['SHIFT IN CORNERS', 'DRIFT, RELEASE FOR A BOOST'],
    ['SPACE / E / CLICK', 'USE ITEM'],
    ['MOUSE HOLD', 'STEER TOWARD THE POINTER'],
  ];
  lines.forEach(([key, what], i) => {
    drawText(ctx, key, w / 2 - 24, 470 + i * 27, 18, { align: 'right', color: '#ffd34d', weight: 0.16 });
    drawText(ctx, what, w / 2 + 8, 470 + i * 27, 18, { color: '#ffffff', weight: 0.15 });
  });
  const pulse = 0.75 + Math.sin(race.time * 4.4) * 0.25;
  ctx.save();
  ctx.globalAlpha = pulse;
  drawText(ctx, 'CLICK OR PRESS ENTER TO RACE', w / 2, 612, 32, {
    align: 'center', color: '#ffffff', weight: 0.19, outline: 0.1, outlineColor: INK, italic: true,
  });
  ctx.restore();
}

function drawTrophy(ctx, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(-26, -34);
  ctx.lineTo(26, -34);
  ctx.quadraticCurveTo(24, 2, 8, 12);
  ctx.lineTo(-8, 12);
  ctx.quadraticCurveTo(-24, 2, -26, -34);
  ctx.closePath();
  ctx.fillStyle = '#ffd34d';
  ctx.fill();
  ctx.strokeStyle = '#a86e00';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-30, -20, 12, Math.PI * 0.5, Math.PI * 1.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(30, -20, 12, -Math.PI * 0.6, Math.PI * 0.5);
  ctx.stroke();
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(-5, 12, 10, 14);
  roundRectPath(ctx, -18, 26, 36, 9, 3);
  ctx.fillStyle = '#8a5a12';
  ctx.fill();
  drawStar(ctx, 0, -14, 11, '#fff3b0');
  ctx.restore();
}

function drawResults(ctx, race, w, h) {
  ctx.fillStyle = 'rgba(14,22,18,0.55)';
  ctx.fillRect(0, 0, w, h);
  const player = playerKart(race);
  const title = player.position === 1 ? 'YOU WIN THE GROVE GP!' : `${ordinal(player.position)} PLACE`;
  drawText(ctx, title, w / 2, 44, 54, {
    align: 'center', color: '#ffd34d', weight: 0.2, outline: 0.07, outlineColor: INK, italic: true,
  });
  // Podium for the top three, winner in the middle and highest.
  const podium = [
    { kart: race.standings[1], x: w / 2 - 250, top: 338, height: 84, label: '2' },
    { kart: race.standings[0], x: w / 2, top: 272, height: 150, label: '1' },
    { kart: race.standings[2], x: w / 2 + 250, top: 376, height: 46, label: '3' },
  ];
  for (const step of podium) {
    if (!step.kart) continue;
    roundRectPath(ctx, step.x - 92, step.top, 184, step.height, 8);
    ctx.fillStyle = step.label === '1' ? '#e8b93c' : step.label === '2' ? '#b9c4cf' : '#cd8a52';
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,24,32,0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();
    drawText(ctx, step.label, step.x, step.top + 16, 44, { align: 'center', color: 'rgba(28,36,48,0.8)', weight: 0.2 });
    const ghost = { ...step.kart, x: step.x, y: step.top - 44, angle: -Math.PI / 2, steerVisual: 0, shieldTime: 0, spinTime: 0 };
    drawKart(ctx, race, ghost, 1.25);
    drawText(ctx, step.kart.isPlayer ? 'YOU' : step.kart.name, step.x, step.top - 116, 21, {
      align: 'center', color: '#ffffff', weight: 0.17, outline: 0.12, outlineColor: 'rgba(20,28,20,0.9)',
    });
  }
  const titleHalf = textWidth(title, 54) / 2;
  drawTrophy(ctx, w / 2 - titleHalf - 58, 78, 1.0);
  drawTrophy(ctx, w / 2 + titleHalf + 58, 78, 1.0);
  // Full standings table.
  const tx = w / 2 - 340;
  const ty = 440;
  panel(ctx, tx, ty, 680, 206, 16);
  race.standings.forEach((kart, i) => {
    const col = i < 4 ? 0 : 1;
    const row = i % 4;
    const x = tx + 24 + col * 344;
    const y = ty + 18 + row * 44;
    if (kart.isPlayer) {
      roundRectPath(ctx, x - 8, y - 5, 324, 40, 8);
      ctx.fillStyle = 'rgba(255,211,77,0.22)';
      ctx.fill();
    }
    drawText(ctx, ordinal(i + 1), x, y, 21, { color: PAPER, weight: 0.17 });
    circlePath(ctx, x + 74, y + 11, 9);
    ctx.fillStyle = kart.color;
    ctx.fill();
    drawText(ctx, kart.isPlayer ? 'YOU (PIP)' : kart.name, x + 92, y + 1, 17, {
      color: kart.isPlayer ? '#ffd34d' : '#ffffff', weight: 0.16,
    });
    const label = kart.finished ? formatTime(kart.finishTime) : `+${gapSeconds(race, kart).toFixed(1)}S`;
    drawText(ctx, label, x + 318, y + 1, 16, { align: 'right', color: '#b9c9d6', weight: 0.15 });
  });
  drawText(ctx, `YOUR BEST LAP ${formatTime(player.bestLap)}`, w / 2, ty + 176, 18, {
    align: 'center', color: '#9fd8c9', weight: 0.16,
  });
  const pulse = 0.75 + Math.sin(race.time * 4.4) * 0.25;
  ctx.save();
  ctx.globalAlpha = pulse;
  drawText(ctx, 'PRESS ENTER OR CLICK TO RACE AGAIN', w / 2, h - 52, 26, {
    align: 'center', color: '#ffffff', weight: 0.18, outline: 0.1, outlineColor: INK, italic: true,
  });
  ctx.restore();
}

export { textWidth };
