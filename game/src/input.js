// Keyboard and mouse controls. WASD/arrows drive, Shift drifts, Space or E
// fires the item, M mutes, R restarts, P pauses. Holding the mouse button
// steers the kart toward the pointer and accelerates; a quick click fires
// the item. Enter or a click starts and restarts races from the menus.

import { angleDelta, clamp } from './rng.js';

export class Input {
  constructor(canvas) {
    this.keys = new Set();
    this.pointer = { x: 0, y: 0, down: false, downAt: 0, clicked: false };
    this.startPressed = false;
    this.pausePressed = false;
    this.restartPressed = false;
    this.mutePressed = false;
    this.itemPressed = false;
    this.anyGesture = false;
    canvas.addEventListener('keydown', () => {});
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(code);
      this.anyGesture = true;
      if (code === 'Enter' || code === 'Space') this.startPressed = true;
      if (code === 'Space' || code === 'KeyE') this.itemPressed = true;
      if (code === 'KeyP' || code === 'Escape') this.pausePressed = true;
      if (code === 'KeyR') this.restartPressed = true;
      if (code === 'KeyM') this.mutePressed = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * canvas.width;
      this.pointer.y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.pointer.down = true;
      this.pointer.downAt = performance.now();
      this.anyGesture = true;
      this.startPressed = true;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', () => {
      this.pointer.down = false;
      if (performance.now() - this.pointer.downAt < 220) {
        this.pointer.clicked = true;
        this.itemPressed = true;
      }
    });
  }

  // Player controls for this tick. view maps screen to world for mouse steer.
  controls(race, view) {
    const k = this.keys;
    const c = { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };
    if (k.has('KeyW') || k.has('ArrowUp')) c.throttle = 1;
    if (k.has('KeyS') || k.has('ArrowDown')) c.brake = 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) c.steer -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) c.steer += 1;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) c.drift = true;
    if (this.itemPressed) {
      c.useItem = true;
      this.itemPressed = false;
    }
    if (this.pointer.down && race.phase === 'racing') {
      const player = race.karts[0];
      const wx = race.camera.x + (this.pointer.x - view.w / 2) / race.camera.zoom;
      const wy = race.camera.y + (this.pointer.y - view.h / 2) / race.camera.zoom;
      const want = Math.atan2(wy - player.y, wx - player.x);
      c.steer = clamp(angleDelta(player.angle, want) * 2.2, -1, 1);
      c.throttle = 1;
      if (k.has('ShiftLeft') || k.has('ShiftRight')) c.drift = true;
    }
    return c;
  }

  consumeStart() {
    const v = this.startPressed;
    this.startPressed = false;
    this.pointer.clicked = false;
    return v;
  }
}
