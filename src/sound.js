/**
 * sound.js — Lightweight synthesized Web Audio feedback (zero external assets).
 */

class SoundFX {
  constructor() {
    this.enabled = true;
    this._ctx = null;
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
  }

  _getContext() {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this._ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this._ctx = new AudioCtx();
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  _tone(freq, duration, type = 'sine', gainVal = 0.06, delay = 0) {
    const ctx = this._getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playSlide() {
    this._tone(190, 0.055, 'triangle', 0.04);
  }

  playMerge(maxMerged = 4) {
    const step = Math.min(12, Math.max(0, Math.log2(maxMerged) - 2));
    const freq = 280 * Math.pow(1.06, step);
    this._tone(freq, 0.09, 'sine', 0.065);
    this._tone(freq * 1.5, 0.08, 'triangle', 0.03, 0.02);
  }

  playWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this._tone(f, 0.22, 'triangle', 0.08, idx * 0.08);
    });
  }

  playGameOver() {
    this._tone(240, 0.18, 'sawtooth', 0.04, 0);
    this._tone(175, 0.26, 'sawtooth', 0.04, 0.14);
  }
}

export const soundFX = new SoundFX();
