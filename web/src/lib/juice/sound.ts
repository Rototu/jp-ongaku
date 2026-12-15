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

  private tone(
    frequency: number,
    delay = 0,
    duration = 0.35,
    type: string = 'triangle',
    volume = 0.22,
  ): void {
    try {
      if (this.muted()) return;
      const audio = this.context();
      if (!audio) return;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      const start = audio.currentTime + delay;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.onended = () => {
        try {
          oscillator.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
      };
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    } catch {
      // Never let audio failures escape into a click handler.
    }
  }

  private taiko(delay = 0): void {
    try {
      if (this.muted()) return;
      const audio = this.context();
      if (!audio) return;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      const start = audio.currentTime + delay;
      oscillator.frequency.setValueAtTime(150, start);
      oscillator.frequency.exponentialRampToValueAtTime(45, start + 0.3);
      gain.gain.setValueAtTime(0.7, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.onended = () => {
        try {
          oscillator.disconnect();
        } catch {
          // Already disconnected.
        }
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
      };
      oscillator.start(start);
      oscillator.stop(start + 0.5);
    } catch {
      // Never let audio failures escape into a click handler.
    }
  }

  /**
   * Play the next yo note. The prototype calls this after the combo has been
   * incremented, so the first correct answer sounds `YO[1]`.
   */
  correct(combo: number, fever: boolean): void {
    try {
      const index = Math.max(0, Math.min(combo, YO.length - 1));
      const note = YO[index];
      this.tone(note, 0, 0.4);
      this.tone(note * 2, 0.06, 0.25, 'sine', 0.08);
      if (fever) this.tone(note * 1.5, 0.1, 0.3, 'square', 0.04);
    } catch {
      // No-op on failure.
    }
  }

  miss(): void {
    try {
      this.tone(196, 0, 0.25, 'sine', 0.25);
      this.tone(146.8, 0.08, 0.35, 'sine', 0.2);
    } catch {
      // No-op on failure.
    }
  }

  jackpot(): void {
    try {
      for (let k = 0; k < 8; k++) {
        this.tone(YO[k % YO.length] * (k > 4 ? 2 : 1), k * 0.06, 0.3, 'square', 0.06);
      }
      this.taiko(0.5);
    } catch {
      // No-op on failure.
    }
  }

  fever(): void {
    try {
      this.taiko(0);
      this.taiko(0.18);
      this.taiko(0.36);
      const notes = [4, 5, 6, 7, 8];
      notes.forEach((noteIndex, j) => {
        this.tone(YO[noteIndex], 0.5 + j * 0.07, 0.4, 'sawtooth', 0.05);
      });
    } catch {
      // No-op on failure.
    }
  }

  tick(): void {
    try {
      this.tone(1400, 0, 0.03, 'square', 0.03);
    } catch {
      // No-op on failure.
    }
  }

  peek(on: boolean): void {
    try {
      this.tone(on ? 880 : 660, 0, 0.06, 'sine', 0.06);
    } catch {
      // No-op on failure.
    }
  }
}

/** App-wide synth instance; `unlock()` it from the first user gesture. */
export const sound = new JuiceSound();
