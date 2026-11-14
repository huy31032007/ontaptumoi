/**
 * Procedural audio — no external files (nothing to 404).
 *  • Ambient focus player: Warm Piano / Soft Rain / Library Ambience (Web Audio API)
 *  • Gentle feedback SFX: wooden chime (correct), soft low "bloop" (wrong — never alarming), victory arpeggio
 *  • Pronunciation via Web Speech API (en-US / en-GB)
 */
import type { AmbientMode } from './types';

type Ctx = AudioContext;

const PENTA = [261.63, 293.66, 329.63, 392.0, 440.0]; // C D E G A
const CHORDS = [
  [130.81, 196.0, 246.94, 329.63], // Cmaj7 (C G B E)
  [110.0, 164.81, 196.0, 261.63], // Am7
  [87.31, 130.81, 164.81, 220.0], // Fmaj7
  [98.0, 146.83, 196.0, 246.94], // G
];

class AudioEngine {
  ctx: Ctx | null = null;
  master!: GainNode;
  ambientBus!: GainNode;
  sfxBus!: GainNode;
  reverb!: ConvolverNode;
  private ambientNodes: AudioNode[] = [];
  private timers: number[] = [];
  private mode: AmbientMode | null = null;
  private volume = 0.15;
  private noiseBuf: AudioBuffer | null = null;
  private brownBuf: AudioBuffer | null = null;
  private chordIdx = 0;
  private stopTimer: number | undefined;

  ensure(): Ctx | null {
    try {
      if (!this.ctx) {
        const AC: typeof AudioContext | undefined =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return null;
        const ctx = new AC();
        this.ctx = ctx;
        this.master = ctx.createGain();
        this.master.gain.value = 1;
        this.master.connect(ctx.destination);
        this.ambientBus = ctx.createGain();
        this.ambientBus.gain.value = 0;
        this.ambientBus.connect(this.master);
        this.sfxBus = ctx.createGain();
        this.sfxBus.gain.value = 0.55;
        this.sfxBus.connect(this.master);
        this.reverb = ctx.createConvolver();
        this.reverb.buffer = this.makeImpulse(2.8, 2.2);
        const wet = ctx.createGain();
        wet.gain.value = 0.55;
        this.reverb.connect(wet).connect(this.ambientBus);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private makeImpulse(seconds: number, decay: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  private noise(): AudioBuffer {
    if (this.noiseBuf) return this.noiseBuf;
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    // pink-ish noise (Paul Kellet's economy method)
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      d[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
    }
    this.noiseBuf = buf;
    return buf;
  }

  private brown(): AudioBuffer {
    if (this.brownBuf) return this.brownBuf;
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      d[i] = last * 3.2;
    }
    this.brownBuf = buf;
    return buf;
  }

  // ───────────── Ambient ─────────────

  setAmbient(on: boolean, mode: AmbientMode, volume: number) {
    this.volume = volume;
    if (!on) {
      this.stopAmbient();
      return;
    }
    const ctx = this.ensure();
    if (!ctx) return;
    window.clearTimeout(this.stopTimer);
    const target = Math.pow(volume, 1.6) * 0.9; // perceptual curve
    this.ambientBus.gain.cancelScheduledValues(ctx.currentTime);
    this.ambientBus.gain.setTargetAtTime(target, ctx.currentTime, 0.4);
    if (this.mode !== mode) {
      this.clearAmbientNodes();
      this.mode = mode;
      if (mode === 'piano') this.startPiano();
      if (mode === 'rain') this.startRain();
      if (mode === 'library') this.startLibrary();
    }
  }

  private stopAmbient() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    this.ambientBus.gain.cancelScheduledValues(ctx.currentTime);
    this.ambientBus.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
    window.clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      this.clearAmbientNodes();
      this.mode = null;
    }, 1500);
  }

  private clearAmbientNodes() {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
    this.ambientNodes.forEach((n) => {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        /* already stopped */
      }
      try {
        n.disconnect();
      } catch {
        /* noop */
      }
    });
    this.ambientNodes = [];
  }

  private later(fn: () => void, ms: number) {
    const t = window.setTimeout(fn, ms);
    this.timers.push(t);
    if (this.timers.length > 200) this.timers = this.timers.slice(-100);
  }

  private pianoNote(freq: number, when: number, vel: number, dur = 3.2) {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, when);
    out.gain.linearRampToValueAtTime(vel, when + 0.012);
    out.gain.exponentialRampToValueAtTime(vel * 0.35, when + 0.4);
    out.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    lp.Q.value = 0.3;
    out.connect(lp);
    lp.connect(this.ambientBus);
    lp.connect(this.reverb);
    const partials: [number, OscillatorType, number][] = [
      [1, 'sine', 1],
      [2, 'triangle', 0.18],
      [3, 'sine', 0.07],
      [4.01, 'sine', 0.03],
    ];
    for (const [mult, type, g] of partials) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq * mult;
      o.detune.value = (Math.random() - 0.5) * 6;
      const pg = ctx.createGain();
      pg.gain.value = g;
      o.connect(pg).connect(out);
      o.start(when);
      o.stop(when + dur + 0.1);
    }
  }

  private startPiano() {
    const loop = () => {
      if (this.mode !== 'piano' || !this.ctx) return;
      const ctx = this.ctx;
      const chord = CHORDS[this.chordIdx % CHORDS.length];
      this.chordIdx++;
      const t0 = ctx.currentTime + 0.05;
      // soft bass + gentle broken chord
      this.pianoNote(chord[0], t0, 0.16, 6);
      chord.slice(1).forEach((f, i) => this.pianoNote(f, t0 + 0.35 + i * 0.42 + Math.random() * 0.08, 0.07, 5));
      // sparse melody from pentatonic, an octave up
      const notes = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < notes; i++) {
        if (Math.random() < 0.75) {
          const f = PENTA[Math.floor(Math.random() * PENTA.length)] * (Math.random() < 0.3 ? 2 : 1);
          this.pianoNote(f, t0 + 1.6 + i * (0.9 + Math.random() * 0.7), 0.05 + Math.random() * 0.03, 3.5);
        }
      }
      this.later(loop, 6400 + Math.random() * 900);
    };
    loop();
  }

  private loopNoise(buf: AudioBuffer, filterType: BiquadFilterType, freq: number, q: number, gain: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.ambientBus);
    src.start();
    this.ambientNodes.push(src, f, g);
    return g;
  }

  private startRain() {
    const ctx = this.ctx!;
    const body = this.loopNoise(this.noise(), 'lowpass', 1400, 0.4, 0.9);
    this.loopNoise(this.noise(), 'highpass', 4500, 0.2, 0.12);
    // slow swell (LFO)
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.18;
    lfo.connect(lfoGain).connect(body.gain);
    lfo.start();
    this.ambientNodes.push(lfo, lfoGain);
    const drop = () => {
      if (this.mode !== 'rain' || !this.ctx) return;
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) this.dropSound(ctx.currentTime + Math.random() * 0.3);
      this.later(drop, 120 + Math.random() * 380);
    };
    drop();
    // occasional distant roll of thunder-ish low rumble (very soft)
    const rumble = () => {
      if (this.mode !== 'rain' || !this.ctx) return;
      this.burst(this.brown(), 'lowpass', 140, 0.25, ctx.currentTime, 3.5, 0.5);
      this.later(rumble, 25000 + Math.random() * 30000);
    };
    this.later(rumble, 12000);
  }

  private dropSound(when: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f = 1800 + Math.random() * 2600;
    o.frequency.setValueAtTime(f, when);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, when + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.012 + Math.random() * 0.014, when + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
    o.connect(g).connect(this.ambientBus);
    o.start(when);
    o.stop(when + 0.08);
  }

  /** One-shot filtered noise burst (page flip, rumble, wood click) */
  private burst(
    buf: AudioBuffer,
    type: BiquadFilterType,
    freq: number,
    gain: number,
    when: number,
    dur: number,
    attack = 0.01,
    sweepTo?: number,
    dest?: AudioNode,
  ) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, when);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, when + dur);
    f.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(gain, when + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f).connect(g).connect(dest || this.ambientBus);
    src.start(when, Math.random() * 2);
    src.stop(when + dur + 0.05);
  }

  private startLibrary() {
    const ctx = this.ctx!;
    this.loopNoise(this.brown(), 'lowpass', 380, 0.3, 0.5); // room tone / air conditioning
    this.loopNoise(this.noise(), 'bandpass', 900, 0.4, 0.05);
    const page = () => {
      if (this.mode !== 'library' || !this.ctx) return;
      const t = ctx.currentTime + 0.05;
      this.burst(this.noise(), 'bandpass', 900, 0.35, t, 0.32, 0.06, 3800);
      this.burst(this.noise(), 'highpass', 2500, 0.12, t + 0.18, 0.18, 0.02);
      this.later(page, 9000 + Math.random() * 14000);
    };
    this.later(page, 2500);
    // a faraway, very soft piano phrase now and then
    const far = () => {
      if (this.mode !== 'library' || !this.ctx) return;
      const t = ctx.currentTime + 0.1;
      const base = PENTA[Math.floor(Math.random() * PENTA.length)];
      [0, 0.55, 1.1].forEach((dt, i) => this.pianoNote(base * [1, 1.25, 1.5][i], t + dt, 0.025, 4));
      this.later(far, 20000 + Math.random() * 20000);
    };
    this.later(far, 8000);
  }

  // ───────────── SFX ─────────────

  private chime(freq: number, when: number, vel: number, dur = 0.9) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    g.connect(this.sfxBus);
    [
      [1, 1],
      [2.76, 0.25], // wooden marimba-ish partial
      [5.4, 0.06],
    ].forEach(([m, a]) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * m;
      const pg = ctx.createGain();
      pg.gain.value = a;
      o.connect(pg).connect(g);
      o.start(when);
      o.stop(when + dur + 0.05);
    });
  }

  correct(step = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const f = scale[Math.min(step, scale.length - 1)];
    this.chime(f, t, 0.32, 0.7);
    this.chime(f * 1.5, t + 0.07, 0.16, 0.8);
  }

  wrong() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(240, t);
    o.frequency.exponentialRampToValueAtTime(190, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.4);
  }

  tap() {
    const ctx = this.ensure();
    if (!ctx) return;
    this.burst(this.noise(), 'bandpass', 2200, 0.25, ctx.currentTime, 0.05, 0.002, undefined, this.sfxBus);
  }

  flip() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.burst(this.noise(), 'bandpass', 800, 0.5, t, 0.28, 0.05, 3600, this.sfxBus);
  }

  victory() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.05;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.chime(f, t + i * 0.13, 0.28, 1.2));
    [523.25, 659.25, 783.99].forEach((f) => this.chime(f, t + 0.7, 0.14, 2.4));
  }
}

export const audio = new AudioEngine();

// ───────────── Text-to-speech ─────────────

let voices: SpeechSynthesisVoice[] = [];
function loadVoices() {
  try {
    voices = window.speechSynthesis?.getVoices() || [];
  } catch {
    voices = [];
  }
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

export function ttsAvailable() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speak(text: string, lang: 'en-US' | 'en-GB' = 'en-US', rate = 0.9) {
  if (!ttsAvailable() || !text.trim()) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    if (!voices.length) loadVoices();
    const preferred =
      voices.find((v) => v.lang === lang && /natural|premium|enhanced|google|samantha|daniel|serena/i.test(v.name)) ||
      voices.find((v) => v.lang === lang) ||
      voices.find((v) => v.lang.startsWith('en'));
    if (preferred) u.voice = preferred;
    synth.speak(u);
  } catch {
    /* speech is best-effort */
  }
}
