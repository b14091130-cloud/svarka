import { clamp } from './utils';

/** Procedural Web Audio sound effects – no audio files needed. */
export class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private weldGain!: GainNode;
  private hissGain!: GainNode;
  private humGain!: GainNode;
  private popBus!: GainNode;
  private sawGain!: GainNode;
  private sawFilter!: BiquadFilterNode;
  private grMotor!: GainNode;
  private grOsc1!: OscillatorNode;
  private grOsc2!: OscillatorNode;
  private grContact!: GainNode;
  private burnGain!: GainNode;
  muted = false;

  init() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    const loop = (filterType: BiquadFilterType, freq: number, Q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = Q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start(0, Math.random() * 1.5);
      return { g, f };
    };

    this.weldGain = loop('bandpass', 2300, 0.55).g;
    this.hissGain = loop('highpass', 5200, 0.7).g;
    const saw = loop('bandpass', 1500, 1.3);
    this.sawGain = saw.g;
    this.sawFilter = saw.f;
    this.grContact = loop('bandpass', 3900, 0.8).g;
    this.burnGain = loop('lowpass', 900, 0.5).g;

    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 100;
    const humF = ctx.createBiquadFilter();
    humF.type = 'lowpass';
    humF.frequency.value = 420;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    hum.connect(humF).connect(this.humGain).connect(this.master);
    hum.start();

    this.popBus = ctx.createGain();
    this.popBus.gain.value = 0.5;
    const popF = ctx.createBiquadFilter();
    popF.type = 'highpass';
    popF.frequency.value = 900;
    this.popBus.connect(popF).connect(this.master);

    this.grOsc1 = ctx.createOscillator();
    this.grOsc1.type = 'sawtooth';
    this.grOsc1.frequency.value = 40;
    this.grOsc2 = ctx.createOscillator();
    this.grOsc2.type = 'square';
    this.grOsc2.frequency.value = 80;
    const grF = ctx.createBiquadFilter();
    grF.type = 'lowpass';
    grF.frequency.value = 2600;
    this.grMotor = ctx.createGain();
    this.grMotor.gain.value = 0;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    this.grOsc1.connect(grF);
    this.grOsc2.connect(g2).connect(grF);
    grF.connect(this.grMotor).connect(this.master);
    this.grOsc1.start();
    this.grOsc2.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  private set(g: GainNode | undefined, v: number, tc = 0.02) {
    if (!this.ctx || !g) return;
    g.gain.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  /** Called every frame */
  update(s: { weld: number; saw: number; sawDir: number; grinderOn: boolean; grinderContact: number; burn: number }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (s.weld > 0) {
      const r = Math.random();
      this.set(this.weldGain, 0.22 * s.weld * (0.35 + r * r * 1.5), 0.006);
      this.set(this.hissGain, 0.07 * s.weld * (0.7 + Math.random() * 0.6), 0.01);
      this.set(this.humGain, 0.035 * s.weld, 0.05);
      const pops = Math.random() < 0.85 ? 1 + Math.floor(Math.random() * 3) : 0;
      for (let k = 0; k < pops; k++) {
        const src = ctx.createBufferSource();
        src.buffer = this.noise;
        const g = ctx.createGain();
        const t0 = now + Math.random() * 0.016;
        const dur = 0.004 + Math.random() * 0.012;
        const amp = (0.2 + Math.random() * 0.8) * s.weld;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.001);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(g).connect(this.popBus);
        src.start(t0, Math.random() * 1.8, dur + 0.01);
      }
    } else {
      this.set(this.weldGain, 0, 0.03);
      this.set(this.hissGain, 0, 0.03);
      this.set(this.humGain, 0, 0.08);
    }
    const sawV = clamp(s.saw * 1.8, 0, 1);
    this.set(this.sawGain, sawV * 0.5, 0.03);
    if (this.sawFilter) this.sawFilter.frequency.setTargetAtTime(1100 + sawV * 900 + (s.sawDir > 0 ? 350 : 0), now, 0.03);

    this.set(this.grMotor, s.grinderOn ? 0.05 : 0, s.grinderOn ? 0.15 : 0.4);
    const f = s.grinderOn ? 190 - s.grinderContact * 25 : 30;
    this.grOsc1.frequency.setTargetAtTime(f, now, s.grinderOn ? 0.25 : 0.6);
    this.grOsc2.frequency.setTargetAtTime(f * 2.02, now, s.grinderOn ? 0.25 : 0.6);
    this.set(this.grContact, s.grinderContact > 0 ? 0.32 * (0.75 + Math.random() * 0.5) : 0, 0.015);
    this.set(this.burnGain, s.burn * 0.25 * (0.6 + Math.random() * 0.8), 0.02);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  private burst(dur: number, vol: number, type: BiquadFilterType, freq: number, Q = 0.7, delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = Q;
    const g = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0, Math.random() * 1.5, dur + 0.05);
  }

  clank(vol = 0.5, pitch = 1) {
    const v = clamp(vol, 0.05, 1) * 0.12;
    this.tone(720 * pitch, 0.45, v);
    this.tone(1163 * pitch, 0.3, v * 0.7);
    this.tone(1931 * pitch, 0.2, v * 0.5);
    this.tone(2870 * pitch, 0.12, v * 0.3);
    this.burst(0.03, v * 1.5, 'highpass', 2500);
  }

  thunk(vol = 0.5) {
    const v = clamp(vol, 0.05, 1);
    this.burst(0.07, v * 0.5, 'lowpass', 600);
    this.tone(150, 0.12, v * 0.25);
    this.tone(310, 0.06, v * 0.1);
  }

  crack() {
    this.burst(0.08, 0.6, 'bandpass', 1200, 0.9);
    this.burst(0.15, 0.35, 'lowpass', 500, 0.7, 0.03);
    this.tone(120, 0.18, 0.2);
  }

  metalSnap() {
    this.clank(0.9, 1.3);
    this.burst(0.12, 0.3, 'highpass', 3000);
  }

  chime() {
    this.tone(880, 0.5, 0.08);
    this.tone(1318, 0.6, 0.07, 'sine', 0.08);
    this.tone(1760, 0.7, 0.05, 'sine', 0.16);
  }

  click() {
    this.tone(1400, 0.05, 0.05, 'triangle');
  }

  screech() {
    this.burst(0.18, 0.25, 'bandpass', 4200, 6);
    this.tone(3100, 0.15, 0.03, 'sawtooth');
  }

  pickup() {
    this.tone(500, 0.06, 0.05, 'triangle');
  }
}
