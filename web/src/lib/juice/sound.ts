import { isMuted } from './mute';

/** Yo pentatonic scale used by the prototype's climbing combo pitch. */
export const YO: readonly number[] = [
  293.66, 329.63, 392, 440, 493.88, 587.33, 659.25, 783.99, 880, 987.77, 1174.66, 1318.5,
];

export interface JuiceAudioParam {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
}

export interface JuiceAudioNode {
  connect(destination: unknown): JuiceAudioNode;
  disconnect(): void;
}

export interface JuiceGainNode extends JuiceAudioNode {
  gain: JuiceAudioParam;
}

export interface JuiceOscillator extends JuiceAudioNode {
  type: string;
  frequency: JuiceAudioParam;
  onended: (() => void) | null;
  start(when: number): void;
  stop(when: number): void;
}

/** Minimal structural surface of an AudioContext, injectable for tests. */
export interface JuiceAudio {
  currentTime: number;
  destination: unknown;
  state?: string;
  createOscillator(): JuiceOscillator;
  createGain(): JuiceGainNode;
  resume?: () => Promise<void> | void;
}

export interface JuiceSoundOptions {
  createContext?: () => JuiceAudio | null;
  isMuted?: () => boolean;
}

function defaultAudioFactory(): JuiceAudio | null {
  try {
    type AudioCtor = new () => unknown;
    // SAFETY: only probe the two standard AudioContext constructor names on
    // globalThis; absent or blocked WebAudio falls through to null.
    const scope = globalThis as unknown as {
      AudioContext?: AudioCtor;
      webkitAudioContext?: AudioCtor;
    };
    const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
    if (!Ctor) return null;
    // SAFETY: the real AudioContext implements this structural subset; all
    // calls into it are wrapped so browser differences cannot escape.
    return new Ctor() as JuiceAudio;
  } catch {
    return null;
  }
}

/**
 * WebAudio synth for the juice layer. No asset files: every sound is built
 * from oscillators and gain envelopes, and every public method is a no-op when
 * WebAudio is missing or mute is on.
 */
export class JuiceSound {
  private readonly createContext: () => JuiceAudio | null;
  private readonly muted: () => boolean;
  private audio: JuiceAudio | null = null;
  private contextAttempted = false;

  constructor(options: JuiceSoundOptions = {}) {
    this.createContext = options.createContext ?? defaultAudioFactory;
    this.muted = options.isMuted ?? isMuted;
  }

  private context(): JuiceAudio | null {
    if (this.audio) return this.audio;
    if (this.contextAttempted) return null;
    this.contextAttempted = true;
    try {
      this.audio = this.createContext();
    } catch {
      this.audio = null;
    }
    return this.audio;
  }

  /** Create/resume the shared AudioContext from a user gesture. */
  unlock(): void {
    try {
      const audio = this.context();
      if (!audio) return;
      if (audio.state === 'suspended' && typeof audio.resume === 'function') {
        const result = audio.resume();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      }
    } catch {
      // Missing or blocked WebAudio is a no-op.
    }
  }

  /**
   * Builds one oscillator into a gain envelope and schedules it. `shape` sets
   * the pitch and gain curves; the nodes disconnect themselves when done.
   */
  private voice(
    type: string,
    stopAt: (start: number) => number,
    shape: (osc: JuiceOscillator, gain: JuiceGainNode, start: number) => void,
    delay: number,
  ): void {
    try {
      if (this.muted()) return;
      const audio = this.context();
      if (!audio) return;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      const start = audio.currentTime + delay;
      shape(oscillator, gain, start);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(stopAt(start));
    } catch {
      // Audio is decoration: a failure here must never reach a click handler.
    }
  }

  private tone(frequency: number, delay = 0, duration = 0.35, type = 'triangle', volume = 0.22): void {
    this.voice(
      type,
      (start) => start + duration + 0.02,
      (osc, gain, start) => {
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(volume, start + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      },
      delay,
    );
  }

  private taiko(delay = 0): void {
    this.voice(
      'sine',
      (start) => start + 0.5,
      (osc, gain, start) => {
        osc.frequency.setValueAtTime(150, start);
        osc.frequency.exponentialRampToValueAtTime(45, start + 0.3);
        gain.gain.setValueAtTime(0.7, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      },
      delay,
    );
  }

  /**
   * Plays the yo note for this combo. The prototype calls it after the combo
   * has been incremented, so the first correct answer sounds `YO[1]`.
   */
  correct(combo: number, fever: boolean): void {
    const note = YO[Math.max(0, Math.min(combo, YO.length - 1))];
    this.tone(note, 0, 0.4);
    this.tone(note * 2, 0.06, 0.25, 'sine', 0.08);
    if (fever) this.tone(note * 1.5, 0.1, 0.3, 'square', 0.04);
  }

  miss(): void {
    this.tone(196, 0, 0.25, 'sine', 0.25);
    this.tone(146.8, 0.08, 0.35, 'sine', 0.2);
  }

  jackpot(): void {
    for (let k = 0; k < 8; k++) {
      this.tone(YO[k] * (k > 4 ? 2 : 1), k * 0.06, 0.3, 'square', 0.06);
    }
    this.taiko(0.5);
  }

  fever(): void {
    this.taiko(0);
    this.taiko(0.18);
    this.taiko(0.36);
    [4, 5, 6, 7, 8].forEach((n, j) => this.tone(YO[n], 0.5 + j * 0.07, 0.4, 'sawtooth', 0.05));
  }

  tick(): void {
    this.tone(1400, 0, 0.03, 'square', 0.03);
  }

  peek(on: boolean): void {
    this.tone(on ? 880 : 660, 0, 0.06, 'sine', 0.06);
  }
}

/** App-wide synth instance; `unlock()` it from the first user gesture. */
export const sound = new JuiceSound();
