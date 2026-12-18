/** Lightweight Web Audio synthesizer for combat & colony feedback. Zero external assets. */
export class Sound {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private lastShot = 0;
  private lastBoom = 0;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private bgmIntensity: 0 | 1 | 2 = 0;
  private bgmBiome = 0;
  muted = false;
  musicMuted = typeof localStorage !== 'undefined' && localStorage.getItem('hordefall_bgm_mute') === '1';

  setMusicState(active: boolean, intensity: 0 | 1 | 2, biome: number) {
    this.bgmIntensity = intensity;
    this.bgmBiome = biome;
    if (!active || this.muted || this.musicMuted) {
      if (this.bgmTimer !== null) {
        window.clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
      return;
    }
    if (this.bgmTimer === null) {
      this.bgmTimer = window.setInterval(() => this.tickMusic(), 240);
    }
  }

  toggleMusic(): boolean {
    this.musicMuted = !this.musicMuted;
    try {
      localStorage.setItem('hordefall_bgm_mute', this.musicMuted ? '1' : '0');
    } catch {}
    if (this.musicMuted && this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    return !this.musicMuted;
  }

  private tickMusic() {
    if (this.muted || this.musicMuted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const step = this.bgmStep++ % 16;
    // D-minor / Phrygian dark frontier scale
    const bassSeq = [73.42, 73.42, 73.42, 87.31, 65.41, 65.41, 82.41, 69.3];
    const arpSeq = [293.66, 349.23, 440.0, 329.63, 293.66, 311.13, 440.0, 523.25];
    const intensity = this.bgmIntensity;

    // 1. Atmospheric dark pad every 8 steps
    if (step === 0 || step === 8) {
      const root = step === 0 ? 146.83 : 130.81;
      for (const mul of [1, 1.5]) {
        const osc = ctx.createOscillator();
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(root * mul, now);
        f.type = 'lowpass';
        f.frequency.setValueAtTime(intensity > 0 ? 620 : 380, now);
        const vol = intensity > 0 ? 0.022 : 0.018;
        g.gain.setValueAtTime(0.0005, now);
        g.gain.linearRampToValueAtTime(vol, now + 0.5);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 1.9);
        osc.connect(f).connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 1.95);
      }
      // Subtle biome wind/rain/ember layer
      if (this.noise) {
        const n = ctx.createBufferSource();
        n.buffer = this.noise;
        const nf = ctx.createBiquadFilter();
        nf.type = this.bgmBiome === 1 ? 'bandpass' : this.bgmBiome === 4 ? 'highpass' : 'lowpass';
        nf.frequency.setValueAtTime(this.bgmBiome === 1 ? 1400 : this.bgmBiome === 4 ? 1900 : 360, now);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0005, now);
        ng.gain.linearRampToValueAtTime(this.bgmBiome === 1 ? 0.016 : 0.011, now + 0.35);
        ng.gain.exponentialRampToValueAtTime(0.0005, now + 0.39);
        n.connect(nf).connect(ng).connect(ctx.destination);
        n.start(now);
        n.stop(now + 0.4);
      }
    }

    // 2. Driving pulse & war-drums during active waves / Boss waves
    if (intensity >= 1) {
      // Bass pulse on even steps
      if (step % 2 === 0) {
        const osc = ctx.createOscillator();
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(bassSeq[(step >> 1) % bassSeq.length], now);
        f.type = 'lowpass';
        f.frequency.setValueAtTime(intensity === 2 ? 520 : 340, now);
        g.gain.setValueAtTime(intensity === 2 ? 0.036 : 0.025, now);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.2);
        osc.connect(f).connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.21);
      }
      // Deep war-drum kick on beats 0, 4, 8, 12 (+ offbeats on Boss waves)
      if (step % 4 === 0 || (intensity === 2 && step % 2 === 1)) {
        const kick = ctx.createOscillator();
        const kg = ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(intensity === 2 ? 120 : 95, now);
        kick.frequency.exponentialRampToValueAtTime(34, now + 0.14);
        kg.gain.setValueAtTime(intensity === 2 ? 0.055 : 0.04, now);
        kg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        kick.connect(kg).connect(ctx.destination);
        kick.start(now);
        kick.stop(now + 0.17);
      }
      // Tense arpeggio / brass lead on Boss waves
      if (intensity === 2 && step % 2 === 0) {
        const arp = ctx.createOscillator();
        const af = ctx.createBiquadFilter();
        const ag = ctx.createGain();
        arp.type = 'sawtooth';
        arp.frequency.setValueAtTime(arpSeq[(step >> 1) % arpSeq.length], now);
        af.type = 'lowpass';
        af.frequency.setValueAtTime(980, now);
        ag.gain.setValueAtTime(0.018, now);
        ag.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
        arp.connect(af).connect(ag).connect(ctx.destination);
        arp.start(now);
        arp.stop(now + 0.19);
      }
    }
  }

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      const len = this.ctx.sampleRate * 0.4;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  unlock() {
    this.ensure();
  }

  shot(kind: number) {
    const ctx = this.ensure();
    if (!ctx || !this.noise) return;
    const now = ctx.currentTime;
    if (kind === 2 || kind === 6 || kind === 9 || kind === 10) {
      if (now - this.lastBoom < 0.14) return;
      this.lastBoom = now;
      // Mortar, Bloater, Landmine, or Hero Shockwave deep blast
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = kind === 10 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(kind === 9 ? 160 : kind === 10 ? 190 : kind === 6 ? 150 : 115, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.34);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.37);

      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(kind === 6 || kind === 9 ? 650 : 420, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      n.connect(f).connect(ng).connect(ctx.destination);
      n.start(now);
      n.stop(now + 0.33);
    } else if (kind === 8) {
      // Flamethrower whoosh
      if (now - this.lastShot < 0.08) return;
      this.lastShot = now;
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(520, now);
      f.Q.value = 0.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      n.connect(f).connect(g).connect(ctx.destination);
      n.start(now);
      n.stop(now + 0.13);
    } else if (kind === 11) {
      // Hero Rally Cry brass fanfare
      for (const [dt, freq] of [[0, 330], [0.09, 440], [0.18, 660]] as const) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + dt);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 1100;
        g.gain.setValueAtTime(0.09, now + dt);
        g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.25);
        osc.connect(f).connect(g).connect(ctx.destination);
        osc.start(now + dt);
        osc.stop(now + dt + 0.27);
      }
    } else if (kind === 4) {
      // Tesla chain-lightning electric zap
      if (now - this.lastShot < 0.065) return;
      this.lastShot = now;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.09);
      g.gain.setValueAtTime(0.065, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (kind === 5) {
      // Spitter acid hiss
      if (now - this.lastShot < 0.09) return;
      this.lastShot = now;
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.setValueAtTime(2400, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.05, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      n.connect(f).connect(g).connect(ctx.destination);
      n.start(now);
      n.stop(now + 0.1);
    } else {
      if (now - this.lastShot < 0.055) return;
      this.lastShot = now;
      // Crisp rifle/turret/sniper snap
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(kind === 7 ? 950 : kind === 3 ? 2100 : 1450, now);
      f.Q.value = kind === 7 ? 1.0 : 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(kind === 7 ? 0.11 : kind === 3 ? 0.055 : 0.075, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (kind === 7 ? 0.1 : 0.06));
      n.connect(f).connect(g).connect(ctx.destination);
      n.start(now);
      n.stop(now + (kind === 7 ? 0.11 : 0.065));
    }
  }

  place() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  upgrade() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const [dt, freq] of [[0, 440], [0.07, 660]] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + dt);
      g.gain.setValueAtTime(0.1, now + dt);
      g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.16);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + dt);
      osc.stop(now + dt + 0.18);
    }
  }

  breach() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.setValueAtTime(240, now + 0.11);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(f).connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.29);
  }

  waveHorn() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const freq of [110, 164.8]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const f = ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.94, now + 0.9);
      f.type = 'lowpass';
      f.frequency.setValueAtTime(480, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.12);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      osc.connect(f).connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.0);
    }
  }

  loot() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.06;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  ambientGroan() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(68 + Math.random() * 24, now);
    osc.frequency.linearRampToValueAtTime(52, now + 0.9);
    f.type = 'lowpass';
    f.frequency.setValueAtTime(210, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    osc.connect(f).connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1.0);
  }

  trade() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.05;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  airdrop() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.3, 880, 1174.6].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }
}
