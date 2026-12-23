// Synthesised sound: an engine hum that tracks speed, countdown beeps,
// item jingles, boost whooshes and a finish fanfare. Everything is made
// with oscillators and filtered noise — no audio files, nothing fetched.
// The context only starts after a user gesture, as browsers require.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.engineOsc = null;
    this.engineGain = null;
    this.muted = false;
  }

  unlock() {
    if (this.ctx || typeof window === 'undefined' || !window.AudioContext) return;
    const ctx = new window.AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);
    // Engine: two detuned saws through a lowpass, pitch follows speed.
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'square';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    this.engineFilter = filter;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(filter);
    this.engineOsc2.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();
  }

  setEngine(speedFrac, boosting, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const freq = 62 + speedFrac * 210 + (boosting ? 46 : 0);
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(freq * 0.5 + 3, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(620 + speedFrac * 1500, t, 0.08);
    this.engineGain.gain.setTargetAtTime(active && !this.muted ? 0.055 : 0, t, 0.09);
  }

  tone(freq, dur, type = 'sine', gain = 0.16, when = 0, slideTo = null) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur, gain = 0.12, freq = 1200, when = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
  }

  play(event, race) {
    if (!this.ctx) return;
    const mine = event.kart && event.kart.isPlayer;
    switch (event.type) {
      case 'beep':
        this.tone(440, 0.22, 'square', 0.12);
        break;
      case 'go':
        this.tone(880, 0.55, 'square', 0.16);
        this.noise(0.4, 0.05, 2400);
        break;
      case 'box':
        if (mine) { this.tone(660, 0.1, 'triangle', 0.14); this.tone(990, 0.14, 'triangle', 0.14, 0.08); }
        break;
      case 'item':
        if (mine) [523, 659, 784].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.15, i * 0.07));
        break;
      case 'boost':
      case 'driftBoost':
        if (mine) { this.noise(0.55, 0.16, 900); this.tone(220, 0.5, 'sawtooth', 0.07, 0, 660); }
        break;
      case 'shield':
        if (mine) this.tone(520, 0.35, 'sine', 0.14, 0, 1040);
        break;
      case 'shieldPop':
        this.tone(1200, 0.2, 'sine', 0.14, 0, 300);
        break;
      case 'oil':
        if (mine) this.tone(300, 0.25, 'sine', 0.1, 0, 140);
        break;
      case 'orb':
        this.tone(740, 0.4, 'sine', 0.1, 0, 1480);
        break;
      case 'hit':
        this.noise(0.3, 0.18, 500);
        this.tone(160, 0.35, 'square', 0.12, 0, 70);
        break;
      case 'bump':
        this.noise(0.12, 0.1, 700);
        break;
      case 'finalLap':
        [784, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'square', 0.11, i * 0.16));
        break;
      case 'finish':
        if (mine) {
          [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, 0.34, 'triangle', 0.16, i * 0.17));
        }
        break;
      default:
        break;
    }
    void race;
  }
}
