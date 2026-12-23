import { isMuted } from './mute';
import { isMilestone, stageFor, type JuiceStage } from './stage';

/** Yo pentatonic scale used by the prototype's climbing combo pitch. */
export const YO: readonly number[] = [
  293.66, 329.63, 392, 440, 493.88, 587.33, 659.25, 783.99, 880, 987.77, 1174.66, 1318.5,
];

const MASTER_GAIN = 0.78;
const MAX_FREQ = 1600;
const MIN_FREQ = 220;
const YO_STEPS: readonly number[] = [0, 2, 5, 7, 9];

type ActiveStage = 1 | 2 | 3 | 4;
type Phrase = readonly number[];

/** Tonic of each stage's Yo pentatonic key: D -> E -> G -> A -> B. */
const STAGE_TONICS: Record<ActiveStage, number> = {
  1: 329.63,
  2: 392,
  3: 440,
  4: 493.88,
};

/** Original pentatonic phrases, one note per ordinary right answer. */
const PHRASES: Record<ActiveStage, readonly Phrase[]> = {
  1: [
    [0, 2, 3, 5],
    [2, 1, 3, 4],
    [0, 1, 3, 2, 5],
    [3, 2, 4, 6],
  ],
  2: [
    [0, 3, 2, 5],
    [1, 2, 4, 3, 6],
    [2, 4, 3, 5],
    [0, 2, 1, 4, 5],
  ],
  3: [
    [2, 3, 5, 7],
    [0, 2, 4, 3, 6],
    [3, 5, 4, 7],
    [1, 3, 2, 5, 6],
  ],
  4: [
    [0, 2, 3, 5, 7],
    [2, 4, 6, 8],
    [3, 2, 5, 4, 7],
    [1, 3, 6, 5],
    [0, 3, 4, 6, 8],
  ],
};

/** Fold an octave into the phone-safe band without changing its pitch class. */
export function foldFrequency(hz: number, max = MAX_FREQ, min = MIN_FREQ): number {
  if (!Number.isFinite(hz) || hz <= 0) return min;
  let f = hz;
  let guard = 0;
  while (f > max && guard++ < 32) f /= 2;
  while (f < min && guard++ < 32) f *= 2;
  return f;
}

function degreeFrequency(stage: ActiveStage, degree: number): number {
  const octave = Math.floor(degree / 5);
  const step = YO_STEPS[((degree % 5) + 5) % 5] + octave * 12;
  return foldFrequency(STAGE_TONICS[stage] * Math.pow(2, step / 12));
}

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

export interface JuiceCompressorNode extends JuiceAudioNode {
  threshold: JuiceAudioParam;
  knee: JuiceAudioParam;
  ratio: JuiceAudioParam;
  attack: JuiceAudioParam;
  release: JuiceAudioParam;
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
  createDynamicsCompressor?: () => JuiceCompressorNode;
  resume?: () => Promise<void> | void;
}

export interface JuiceSoundOptions {
  createContext?: () => JuiceAudio | null;
  isMuted?: () => boolean;
  /** Injectable randomness for detune, velocity and timbre variation. */
  rand?: () => number;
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
  private readonly rand: () => number;
  private audio: JuiceAudio | null = null;
  private contextAttempted = false;
  private masterNode: JuiceGainNode | null = null;
  private currentStage: ActiveStage = 1;
  private phraseIndex = -1;
  private noteIndex = 0;
  private lastPhraseIndex = -1;
  private lastMainHz = 0;

  constructor(options: JuiceSoundOptions = {}) {
    this.createContext = options.createContext ?? defaultAudioFactory;
    this.muted = options.isMuted ?? isMuted;
    this.rand = options.rand ?? Math.random;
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

  /** One master gain (and a compressor when available) before the destination. */
  private output(audio: JuiceAudio): JuiceGainNode {
    if (this.masterNode) return this.masterNode;
    const master = audio.createGain();
    master.gain.value = MASTER_GAIN;
    try {
      if (typeof audio.createDynamicsCompressor === 'function') {
        const compressor = audio.createDynamicsCompressor();
        compressor.threshold.value = -10;
        compressor.knee.value = 12;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.14;
        master.connect(compressor);
        compressor.connect(audio.destination);
        this.masterNode = master;
        return master;
      }
    } catch {
      // A context without a usable compressor still gets the master gain.
    }
    master.connect(audio.destination);
    this.masterNode = master;
    return master;
  }

  private random(): number {
    try {
      const value = this.rand();
      if (!Number.isFinite(value)) return 0.5;
      return Math.max(0, Math.min(1, value));
    } catch {
      return 0.5;
    }
  }

  /** A few cents of detune and ±10% velocity, neutral at rand() === 0.5. */
  private variation(cents = 6, velocity = 0.1): { ratio: number; velocity: number } {
    const detune = (this.random() * 2 - 1) * cents;
    const level = 1 + (this.random() * 2 - 1) * velocity;
    return { ratio: Math.pow(2, detune / 1200), velocity: level };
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
      const master = this.output(audio);
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      const start = audio.currentTime + delay;
      shape(oscillator, gain, start);
      oscillator.connect(gain).connect(master);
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

  private envelope(
    gain: JuiceGainNode,
    start: number,
    volume: number,
    attack: number,
    duration: number,
  ): void {
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
  }

  private tone(
    frequency: number,
    delay = 0,
    duration = 0.35,
    type = 'triangle',
    volume = 0.22,
    attack = 0.006,
  ): void {
    this.voice(
      type,
      (start) => start + duration + 0.02,
      (osc, gain, start) => {
        osc.frequency.value = frequency;
        this.envelope(gain, start, volume, attack, duration);
      },
      delay,
    );
  }

  /** Today's legacy taiko, kept for jackpot/fever compatibility. */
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

  /** Phone-audible taiko: a warm body plus a bachi-skin attack above 200 Hz. */
  private taikoHit(delay = 0, level = 1): void {
    this.voice(
      'sine',
      (start) => start + 0.24,
      (osc, gain, start) => {
        osc.frequency.value = 250;
        osc.frequency.setValueAtTime(250, start);
        osc.frequency.exponentialRampToValueAtTime(88, start + 0.14);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.22 * level, start + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      },
      delay,
    );
    this.voice(
      'triangle',
      (start) => start + 0.06,
      (osc, gain, start) => {
        osc.frequency.value = 520;
        osc.frequency.setValueAtTime(520, start);
        osc.frequency.exponentialRampToValueAtTime(215, start + 0.032);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.16 * level, start + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.046);
      },
      delay,
    );
  }

  private nextPhrase(stage: ActiveStage): Phrase {
    const phrases = PHRASES[stage];
    const raw = Math.floor(this.random() * phrases.length);
    const picked = Math.max(0, Math.min(phrases.length - 1, raw));
    let index = picked;
    for (let tries = 0; tries < phrases.length; tries++) {
      const firstHz = degreeFrequency(stage, phrases[index][0]);
      const repeatsLastPhrase = index === this.lastPhraseIndex;
      const repeatsLastNote = phrases.length > 1 && firstHz === this.lastMainHz;
      if (!repeatsLastPhrase && !repeatsLastNote) break;
      index = (index + 1) % phrases.length;
    }
    this.lastPhraseIndex = index;
    return phrases[index];
  }

  private resetPhrases(): void {
    this.currentStage = 1;
    this.phraseIndex = -1;
    this.noteIndex = 0;
    this.lastPhraseIndex = -1;
    this.lastMainHz = 0;
  }

  private stageZero(combo: number): void {
    this.resetPhrases();
    const index = Math.max(0, Math.min(Math.trunc(combo), YO.length - 1));
    const note = YO[index];
    const mainVar = this.variation();
    const overVar = this.variation();
    const type = this.random() < 0.25 ? 'sine' : 'triangle';
    this.tone(foldFrequency(note * mainVar.ratio), 0, 0.4, type, 0.21 * mainVar.velocity);
    this.tone(
      foldFrequency(note * 2 * overVar.ratio),
      0.06,
      0.25,
      'sine',
      0.08 * overVar.velocity,
    );
  }

  private ordinary(stage: ActiveStage, combo: number): void {
    if (this.currentStage !== stage) {
      this.resetPhrases();
      this.currentStage = stage;
    }
    const phrases = PHRASES[stage];
    if (this.phraseIndex < 0 || this.noteIndex >= phrases[this.phraseIndex].length) {
      const phrase = this.nextPhrase(stage);
      this.phraseIndex = phrases.indexOf(phrase);
      this.noteIndex = 0;
    }
    const phrase = phrases[this.phraseIndex];
    const degree = phrase[this.noteIndex++];
    const mainHz = degreeFrequency(stage, degree);
    this.lastMainHz = mainHz;

    const slot = Math.abs(Math.trunc(combo)) % 2;
    const mainVar = this.variation();
    const mainType = this.random() < 0.25 ? 'sine' : 'triangle';
    const mainDur = stage === 1 ? 0.36 : stage === 2 ? 0.35 : 0.34;
    const mainGain = stage === 1 ? 0.18 : stage === 2 ? 0.165 : stage === 3 ? 0.15 : 0.14;
    this.tone(
      foldFrequency(mainHz * mainVar.ratio),
      0,
      mainDur,
      mainType,
      mainGain * mainVar.velocity,
    );

    if (stage === 1) {
      const overVar = this.variation();
      this.tone(
        foldFrequency(mainHz * 2 * overVar.ratio),
        0.05,
        0.22,
        'sine',
        0.055 * overVar.velocity,
        0.008,
      );
    }

    const taikoLevel = stage === 1 ? 0.72 : stage === 2 ? 0.62 : stage === 3 ? 0.56 : 0.52;
    this.taikoHit(0, taikoLevel);

    if (stage >= 2) {
      const harmonic = degreeFrequency(stage, degree - (slot === 0 ? 2 : 3));
      const twangVar = this.variation();
      const twangType = this.random() < 0.35 ? 'square' : 'sawtooth';
      const twangGain = (stage === 2 ? 0.05 : stage === 3 ? 0.042 : 0.038) * twangVar.velocity;
      const twangHz = foldFrequency(harmonic * twangVar.ratio);
      this.voice(
        twangType,
        (start) => start + 0.15 + 0.02,
        (osc, gain, start) => {
          osc.frequency.value = twangHz;
          osc.frequency.setValueAtTime(twangHz * 1.018, start);
          osc.frequency.exponentialRampToValueAtTime(twangHz, start + 0.026);
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(twangGain, start + 0.003);
          gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.15);
        },
        0.025,
      );
      const bodyVar = this.variation();
      this.tone(
        foldFrequency(harmonic * bodyVar.ratio),
        0.025,
        0.25,
        'triangle',
        (stage === 2 ? 0.095 : stage === 3 ? 0.082 : 0.072) * bodyVar.velocity,
        0.004,
      );
    }

    if (stage >= 3) {
      const degrees = slot === 0 ? [degree + 1, degree + 2] : [degree - 2, degree - 1];
      const graceOne = degreeFrequency(stage, degrees[0]);
      const graceTwo = degreeFrequency(stage, degrees[1]);
      const graceOneVar = this.variation();
      const graceTwoVar = this.variation();
      this.tone(
        foldFrequency(graceOne * graceOneVar.ratio),
        0.048,
        0.11,
        'triangle',
        (stage === 3 ? 0.075 : 0.062) * graceOneVar.velocity,
        0.004,
      );
      this.tone(
        foldFrequency(graceTwo * graceTwoVar.ratio),
        0.092,
        0.13,
        'triangle',
        (stage === 3 ? 0.068 : 0.056) * graceTwoVar.velocity,
        0.004,
      );
    }

    if (stage === 4) {
      const bellBase = foldFrequency(
        degreeFrequency(stage, degree + (slot === 0 ? 3 : 5)),
        MAX_FREQ,
        660,
      );
      const bellOneVar = this.variation();
      const bellTwoVar = this.variation();
      this.tone(
        foldFrequency(bellBase * bellOneVar.ratio),
        0.065,
        0.46,
        'sine',
        0.052 * bellOneVar.velocity,
        0.01,
      );
      this.tone(
        foldFrequency(bellBase * 1.0045 * bellTwoVar.ratio),
        0.09,
        0.44,
        'sine',
        0.04 * bellTwoVar.velocity,
        0.012,
      );
    }
  }

  private fanfare(stage: JuiceStage, combo: number): void {
    try {
      if (this.muted()) return;
      if (stage === 1) {
        this.taikoHit(0, 1);
        this.taikoHit(0.18, 1);
        this.taikoHit(0.36, 1.05);
        for (let j = 0; j < 5; j++) {
          const note = YO[4 + j];
          const v = this.variation();
          const hz = foldFrequency(note * v.ratio);
          this.tone(hz, 0.5 + j * 0.07, 0.4, 'sawtooth', 0.055 * v.velocity, 0.006);
          this.tone(hz, 0.5 + j * 0.07, 0.36, 'triangle', 0.075 * v.velocity, 0.006);
        }
        return;
      }
      if (stage === 2) {
        [1, 0.8, 0.65, 1.05, 1].forEach((level, i) => {
          this.taikoHit([0, 0.16, 0.28, 0.38, 0.81][i], level);
        });
        [0, 2, 3, 5, 6, 7].forEach((deg, j) => {
          const hz = degreeFrequency(2, deg);
          const v = this.variation();
          const delay = 0.42 + j * 0.055;
          const f = foldFrequency(hz * v.ratio);
          this.pluck(f, delay, 0.14, 0.048 * v.velocity);
          this.tone(f, delay, 0.28, 'triangle', 0.1 * v.velocity, 0.004);
        });
        this.tone(783.99, 0.81, 0.55, 'triangle', 0.11, 0.008);
        this.tone(587.33, 0.81, 0.55, 'triangle', 0.09, 0.008);
        return;
      }
      if (stage === 3) {
        [0, 0.12, 0.22, 0.3, 0.38, 0.86].forEach((delay, i) => {
          this.taikoHit(delay, [0.9, 0.8, 0.85, 0.9, 1.05, 1.1][i]);
        });
        [0, 2, 3].forEach((deg, j) => {
          const v = this.variation();
          this.tone(
            foldFrequency(degreeFrequency(3, deg) * v.ratio),
            0.42 + j * 0.14,
            0.24,
            'triangle',
            0.1 * v.velocity,
            0.005,
          );
        });
        [2, 3, 4, 5, 6, 7, 8, 9].forEach((deg, j) => {
          const hz = degreeFrequency(3, deg);
          const v = this.variation();
          const delay = 0.42 + j * 0.055;
          const f = foldFrequency(hz * v.ratio);
          this.tone(f, delay, 0.22, 'triangle', 0.09 * v.velocity, 0.004);
          this.tone(f, delay, 0.2, 'sawtooth', 0.035 * v.velocity, 0.004);
        });
        this.tone(880, 0.86, 0.62, 'triangle', 0.11, 0.008);
        this.tone(1318.51, 0.86, 0.62, 'triangle', 0.085, 0.008);
        return;
      }
      // Stage 4: the 20+ fanfare, with two contours alternating every 10.
      [0, 0.16, 0.24, 0.36, 0.92].forEach((delay, i) => {
        this.taikoHit(delay, [1, 0.75, 0.65, 1.05, 1.1][i]);
      });
      const oddMilestone = Math.floor(Math.abs(combo) / 10) % 2 === 1;
      const contour = oddMilestone ? [2, 3, 5, 6, 5, 7, 6, 8] : [0, 2, 3, 5, 4, 6, 7, 8];
      contour.forEach((deg, j) => {
        const hz = degreeFrequency(4, deg);
        const v = this.variation();
        const delay = 0.4 + j * 0.065;
        const f = foldFrequency(hz * v.ratio);
        this.tone(f, delay, 0.26, 'triangle', 0.095 * v.velocity, 0.004);
        this.tone(f, delay, 0.24, 'sawtooth', 0.038 * v.velocity, 0.004);
      });
      const stagger = oddMilestone ? 0.03 : 0;
      this.tone(493.88, 0.92, 0.65, 'triangle', 0.08, 0.008);
      this.tone(659.25, 0.92, 0.65, 'triangle', 0.07, 0.008);
      this.tone(739.99, 0.92, 0.65, 'triangle', 0.075, 0.008);
      this.tone(987.77, 0.92, 0.72, 'sine', 0.055, 0.012);
      this.tone(992.2, 0.92, 0.72, 'sine', 0.055, 0.012);
      this.tone(1479.98, 0.92 + stagger, 0.72, 'sine', 0.045, 0.012);
      this.tone(1486.6, 0.92 + stagger, 0.72, 'sine', 0.045, 0.012);
    } catch {
      // Audio is decoration: a failure here must never reach a click handler.
    }
  }

  private pluck(frequency: number, delay: number, duration: number, volume: number): void {
    this.voice(
      'sawtooth',
      (start) => start + duration + 0.02,
      (osc, gain, start) => {
        osc.frequency.value = frequency;
        osc.frequency.setValueAtTime(frequency * 1.018, start);
        osc.frequency.exponentialRampToValueAtTime(frequency, start + 0.026);
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(volume, start + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      },
      delay,
    );
  }

  /**
   * Plays the reward for this combo. Stage 0 keeps the climbing yo notes;
   * stage 1+ plays original pentatonic phrases plus the stage's layers, and
   * milestones play a stage fanfare instead of the ordinary hit.
   */
  correct(combo: number, _fever: boolean): void {
    try {
      const stage = stageFor(combo);
      if (isMilestone(combo)) {
        this.fanfare(stage, combo);
        return;
      }
      if (stage === 0) {
        this.stageZero(combo);
        return;
      }
      this.ordinary(stage, combo);
    } catch {
      // Audio is decoration: a failure here must never reach a click handler.
    }
  }

  /** A plain miss for stage 0; a short warm fall when a streak loses a stage. */
  miss(stage: JuiceStage = 0): void {
    try {
      if (stage >= 1) {
        this.resetPhrases();
        this.tone(392, 0, 0.18, 'triangle', 0.15);
        this.tone(329.63, 0.075, 0.2, 'triangle', 0.14);
        this.voice(
          'sine',
          (start) => start + 0.3 + 0.02,
          (osc, gain, start) => {
            osc.frequency.value = 261.6;
            osc.frequency.setValueAtTime(261.6, start);
            osc.frequency.exponentialRampToValueAtTime(220, start + 0.28);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(0.16, start + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.3);
          },
          0.15,
        );
        this.voice(
          'triangle',
          (start) => start + 0.3 + 0.02,
          (osc, gain, start) => {
            osc.frequency.value = 261.6;
            osc.frequency.setValueAtTime(261.6, start);
            osc.frequency.exponentialRampToValueAtTime(220, start + 0.28);
            this.envelope(gain, start, 0.045, 0.008, 0.3);
          },
          0.15,
        );
        if (stage >= 2) {
          this.voice(
            'sine',
            (start) => start + 0.12,
            (osc, gain, start) => {
              osc.frequency.value = 200;
              osc.frequency.setValueAtTime(200, start);
              osc.frequency.exponentialRampToValueAtTime(110, start + 0.1);
              gain.gain.setValueAtTime(0, start);
              gain.gain.linearRampToValueAtTime(0.09, start + 0.002);
              gain.gain.exponentialRampToValueAtTime(0.001, start + 0.1);
            },
            0,
          );
        }
        return;
      }
      this.tone(196, 0, 0.25, 'sine', 0.25);
      this.tone(146.8, 0.08, 0.35, 'sine', 0.2);
    } catch {
      // Audio is decoration: a failure here must never reach a click handler.
    }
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

  /**
   * The stage's own milestone fanfare for the end screen. GOD MODE adds an
   * extra taiko-and-bell tail so it is always the biggest entry yet.
   */
  stageFanfare(stage: JuiceStage, combo = 0): void {
    try {
      if (stage < 1 || this.muted()) return;
      const safeCombo = stage === 4 ? Math.max(20, Math.abs(Math.trunc(combo))) : combo;
      this.fanfare(stage, safeCombo);
      if (stage === 4) {
        this.taikoHit(1.08, 1.15);
        this.taikoHit(1.22, 0.9);
        [0, 2, 4, 6, 8].forEach((degree, index) => {
          const v = this.variation();
          const hz = foldFrequency(degreeFrequency(4, degree) * v.ratio);
          this.tone(hz, 1.08 + index * 0.06, 0.3, 'triangle', 0.1 * v.velocity, 0.004);
        });
        this.tone(1479.98, 1.08, 0.8, 'sine', 0.055, 0.012);
      }
    } catch {
      // Audio is decoration: a failure here must never reach a render.
    }
  }

  /** A bright extra flourish layered on top of the stage fanfare for a record. */
  record(): void {
    try {
      if (this.muted()) return;
      this.taikoHit(0, 1);
      this.taikoHit(0.14, 0.9);
      [0, 2, 4, 5, 7, 9].forEach((degree, index) => {
        const v = this.variation();
        const hz = foldFrequency(degreeFrequency(4, degree) * v.ratio);
        this.tone(hz, index * 0.06, 0.26, 'triangle', 0.12 * v.velocity, 0.004);
        this.tone(hz, index * 0.06, 0.24, 'square', 0.035 * v.velocity, 0.004);
      });
    } catch {
      // Audio is decoration: a failure here must never reach a render.
    }
  }

  /**
   * One short completion phrase for the end screen. Passing `leveledUp` adds a
   * richer taiko-and-chord flourish for the moment a session crosses a level.
   */
  complete(leveledUp = false): void {
    try {
      if (this.muted()) return;
      const phrase = [0, 2, 3, 5];
      phrase.forEach((degree, index) => {
        const v = this.variation();
        const hz = foldFrequency(degreeFrequency(1, degree) * v.ratio);
        const delay = index * 0.095;
        this.tone(hz, delay, 0.36, 'triangle', 0.15 * v.velocity, 0.006);
        if (index === phrase.length - 1) {
          this.tone(hz * 2, delay + 0.03, 0.42, 'sine', 0.06 * v.velocity, 0.008);
        }
      });
      if (!leveledUp) return;
      this.taikoHit(0, 0.8);
      this.taikoHit(0.16, 0.72);
      this.taikoHit(0.28, 1);
      [0, 1, 2, 3, 4, 5, 6, 7].forEach((degree, index) => {
        const v = this.variation();
        const delay = 0.42 + index * 0.055;
        this.tone(
          foldFrequency(degreeFrequency(2, degree) * v.ratio),
          delay,
          0.26,
          'triangle',
          0.11 * v.velocity,
          0.004,
        );
      });
      [493.88, 659.25, 783.99].forEach((hz, index) => {
        const v = this.variation();
        this.tone(
          foldFrequency(hz * v.ratio),
          0.86 + index * 0.012,
          0.68,
          'triangle',
          0.08 * v.velocity,
          0.008,
        );
      });
      this.tone(987.77, 0.86, 0.72, 'sine', 0.05, 0.012);
    } catch {
      // Audio is decoration: a failure here must never reach a click handler.
    }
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
