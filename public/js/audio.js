// Procedural Web Audio sound engine for weapons, jetpacks, explosions, and UI feedback

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._lastJetpackSound = 0;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this._noiseBuffer = this._createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
  }

  _createNoiseBuffer() {
    const length = this.ctx.sampleRate * 1.0;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  playShot(weaponId) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (weaponId === 'sniper') {
      this._tone(540, 110, 0.19, 'sawtooth', 0.16, now);
      this._noise(0.18, 1800, 0.14, now);
    } else if (weaponId === 'shotgun') {
      this._tone(160, 48, 0.22, 'triangle', 0.24, now);
      this._noise(0.24, 950, 0.22, now);
    } else if (weaponId === 'bazooka') {
      this._tone(130, 55, 0.3, 'sawtooth', 0.22, now);
      this._noise(0.28, 600, 0.18, now);
    } else if (weaponId === 'smg') {
      this._tone(340, 120, 0.06, 'square', 0.08, now);
      this._noise(0.06, 2200, 0.09, now);
    } else {
      // rifle
      this._tone(260, 90, 0.08, 'sawtooth', 0.1, now);
      this._noise(0.08, 1600, 0.11, now);
    }
  }

  playExplosion() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(110, 26, 0.45, 'sine', 0.35, now);
    this._noise(0.5, 520, 0.3, now);
  }

  playHit() {
    if (this.muted || !this.ctx) return;
    this._tone(920, 620, 0.05, 'sine', 0.08, this.ctx.currentTime);
  }

  playKill() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(523.25, 659.25, 0.08, 'triangle', 0.14, now);
    this._tone(659.25, 880, 0.14, 'triangle', 0.14, now + 0.07);
  }

  playPickup() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(440, 660, 0.09, 'sine', 0.12, now);
    this._tone(660, 880, 0.11, 'sine', 0.12, now + 0.07);
  }

  playMelee() {
    if (this.muted || !this.ctx) return;
    this._noise(0.09, 1200, 0.12, this.ctx.currentTime);
  }

  playWave() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(220, 440, 0.25, 'sawtooth', 0.12, now);
    this._tone(330, 660, 0.3, 'triangle', 0.12, now + 0.15);
  }

  playJumpPad() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(180, 620, 0.18, 'triangle', 0.15, now);
  }

  playCrateBreak() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._tone(140, 45, 0.16, 'square', 0.14, now);
    this._noise(0.18, 700, 0.16, now);
  }

  playJetpackTick() {
    if (this.muted || !this.ctx) return;
    const t = performance.now();
    if (t - this._lastJetpackSound < 75) return;
    this._lastJetpackSound = t;
    this._noise(0.08, 420, 0.035, this.ctx.currentTime);
  }

  _tone(startFreq, endFreq, duration, type, gainVal, startTime) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    gain.gain.setValueAtTime(gainVal, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  _noise(duration, filterFreq, gainVal, startTime) {
    if (!this._noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFreq, startTime);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(startTime);
    src.stop(startTime + duration);
  }
}
