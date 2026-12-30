class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private unlockBound = false;

  constructor() {
    try {
      const saved = localStorage.getItem('ipl_auction_muted');
      if (saved === 'true') this.muted = true;
    } catch {
      // ignore storage errors
    }
    this.bindAutoUnlock();
  }

  private bindAutoUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const handleGesture = () => {
      if (!this.muted) {
        this.unlock();
      }
      if (this.ctx && this.ctx.state === 'running') {
        window.removeEventListener('pointerdown', handleGesture);
        window.removeEventListener('keydown', handleGesture);
        window.removeEventListener('touchstart', handleGesture);
      }
    };
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });
    window.addEventListener('touchstart', handleGesture, { passive: true });
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(val: boolean): void {
    this.muted = val;
    try {
      localStorage.setItem('ipl_auction_muted', String(val));
    } catch {
      // ignore
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private ensureContext(): { ctx: AudioContext; out: GainNode } | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return null;
        const ctx = new AudioCtor();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-16, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(4, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.18, ctx.currentTime);

        const master = ctx.createGain();
        master.gain.setValueAtTime(0.85, ctx.currentTime);
        master.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = master;
      }
      if (!this.masterGain) return null;
      return { ctx: this.ctx, out: this.masterGain };
    } catch {
      return null;
    }
  }

  public unlock(): void {
    const bundle = this.ensureContext();
    if (!bundle) return;
    if (bundle.ctx.state === 'suspended') {
      void bundle.ctx.resume().catch(() => {});
    }
  }

  private withActiveContext(fn: (ctx: AudioContext, out: GainNode) => void): void {
    if (this.muted) return;
    const bundle = this.ensureContext();
    if (!bundle) return;
    const { ctx, out } = bundle;
    if (ctx.state === 'running') {
      try {
        fn(ctx, out);
      } catch {
        // ignore synthesis errors
      }
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (!this.muted && ctx.state === 'running') {
            try {
              fn(ctx, out);
            } catch {
              // ignore synthesis errors
            }
          }
        })
        .catch(() => {});
    }
  }

  private playNoiseBurst(
    ctx: AudioContext,
    out: AudioNode,
    startTime: number,
    duration: number,
    filterFreq: number,
    q: number,
    volume: number,
  ): void {
    const frameCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, frameCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (frameCount * 0.28));
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    source.start(startTime);
    source.stop(startTime + duration + 0.01);
  }

  private playTone(
    ctx: AudioContext,
    out: AudioNode,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    startTime: number,
    duration: number,
    volume: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  private playWoodStrike(
    ctx: AudioContext,
    out: AudioNode,
    startTime: number,
    volume: number,
    pitchStart = 210,
  ): void {
    // Sharp wooden crack
    this.playNoiseBurst(ctx, out, startTime, 0.065, 1350, 2.2, volume * 0.9);
    // Secondary hardwood snap
    this.playNoiseBurst(ctx, out, startTime + 0.005, 0.04, 2400, 3.0, volume * 0.45);
    // Resonant sounding-block thump
    this.playTone(ctx, out, 'sine', pitchStart, 62, startTime, 0.2, volume * 0.95);
    this.playTone(ctx, out, 'triangle', pitchStart * 1.6, 110, startTime, 0.1, volume * 0.3);
  }

  /** Paddle raise click + crisp two-note broadcast raise chime */
  public playBid(): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      // Woody paddle click
      this.playNoiseBurst(ctx, out, now, 0.032, 1850, 2.6, 0.22);
      // Crisp two-note broadcast raise chime (D5 -> A5)
      this.playTone(ctx, out, 'triangle', 587.33, 587.33, now, 0.09, 0.22);
      this.playTone(ctx, out, 'sine', 880.0, 880.0, now + 0.055, 0.15, 0.18);
    });
  }

  /** Subtle muted downward opt-out tone */
  public playPass(): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      this.playTone(ctx, out, 'triangle', 310, 195, now, 0.16, 0.18);
    });
  }

  /** Crisp stadium clock tick (sharper higher pitch when urgent) */
  public playTick(urgent = false): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      this.playNoiseBurst(ctx, out, now, 0.02, urgent ? 3000 : 2100, 4.0, urgent ? 0.24 : 0.14);
      this.playTone(ctx, out, 'sine', urgent ? 1120 : 760, urgent ? 980 : 680, now, 0.075, urgent ? 0.22 : 0.14);
    });
  }

  /** Realistic double gavel slam + fanfare for SOLD, heavy single thud + descending cue for UNSOLD */
  public playGavel(isSold: boolean): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      if (isSold) {
        // Double wooden gavel slam
        this.playWoodStrike(ctx, out, now, 0.55, 210);
        this.playWoodStrike(ctx, out, now + 0.135, 0.65, 195);

        // Celebratory broadcast arpeggio chord (C5, E5, G5, C6)
        const chord = [523.25, 659.25, 783.99, 1046.5];
        chord.forEach((freq, idx) => {
          const t = now + 0.18 + idx * 0.06;
          this.playTone(ctx, out, 'triangle', freq, freq, t, 0.48, 0.18 - idx * 0.02);
          this.playTone(ctx, out, 'sine', freq * 2, freq * 2, t, 0.25, 0.05);
        });
      } else {
        // Heavy single wooden gavel thump
        this.playWoodStrike(ctx, out, now, 0.55, 150);
        // Descending two-tone unsold broadcast cue (E4 -> B3)
        this.playTone(ctx, out, 'triangle', 330, 315, now + 0.1, 0.2, 0.18);
        this.playTone(ctx, out, 'triangle', 247, 225, now + 0.26, 0.34, 0.18);
      }
    });
  }

  /** Dramatic rising 3-note Right-to-Match broadcast alert */
  public playRtm(): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      const notes = [440, 554.37, 659.25]; // A4 -> C#5 -> E5
      notes.forEach((freq, idx) => {
        const t = now + idx * 0.095;
        this.playTone(ctx, out, 'sawtooth', freq, freq, t, 0.22, 0.07);
        this.playTone(ctx, out, 'triangle', freq, freq, t, 0.28, 0.2);
      });
    });
  }

  /** Subtle entrance shimmer when a new player walks onto the podium */
  public playNewPlayer(): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      this.playTone(ctx, out, 'sine', 392, 523.25, now, 0.18, 0.12);
      this.playTone(ctx, out, 'triangle', 587.33, 783.99, now + 0.07, 0.22, 0.1);
    });
  }

  /** Short crisp confirmation chime when unmuting sound */
  public playConfirm(): void {
    this.withActiveContext((ctx, out) => {
      const now = ctx.currentTime;
      this.playTone(ctx, out, 'triangle', 523.25, 523.25, now, 0.09, 0.18);
      this.playTone(ctx, out, 'sine', 783.99, 783.99, now + 0.06, 0.16, 0.16);
    });
  }
}

export const sound = new SoundEngine();
