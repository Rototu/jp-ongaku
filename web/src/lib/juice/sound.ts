import { TEMPO } from './beat';
import { noteTime, type Cut } from './cut';
import { isMuted } from './mute';
import { isMilestone, stageFor, type JuiceStage } from './stage';

/** Fmaj7, G6, Em7, Am7 as MIDI notes: the "royal road" of J-pop choruses. */
const CHORDS: readonly (readonly number[])[] = [
  [53, 60, 64, 69],
  [55, 59, 62, 67],
  [52, 59, 62, 67],
  [57, 60, 64, 67],
];
const MELODY: readonly number[] = [
  72, 76, 74, 79, 71, 74, 76, 79, 77, 76, 74, 72, 71, 72, 74, 76,
];
const SILENT = 0.0001;
/** Seconds of a cut handed to the audio engine at a time, and how often to top it up. */
const LOOKAHEAD = 1.5;
const REFILL_MS = 300;

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export interface JuiceSoundOptions {
  createContext?: () => AudioContext | null;
  isMuted?: () => boolean;
}

function defaultContext(): AudioContext | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

/** An audio context with its output, which a playing cut swaps for its own. */
interface Rig {
  audio: AudioContext;
  bus: AudioNode;
}

/**
 * The band. Right answers play the next chord and melody note of one song, and
 * each stage adds players to it. Everything is synthesised, so there are no
 * audio files, and every method is a no-op when muted or without WebAudio.
 */
export class JuiceSound {
  private readonly createContext: () => AudioContext | null;
  private readonly muted: () => boolean;
  private live: Rig | null = null;
  private attempted = false;
  private cutBus: GainNode | null = null;
  private cutTimer: ReturnType<typeof setTimeout> | undefined;
  private step = 0;

  constructor(options: JuiceSoundOptions = {}) {
    this.createContext = options.createContext ?? defaultContext;
    this.muted = options.isMuted ?? isMuted;
  }

  /** Create or resume the shared context. Browsers only allow it from a user gesture. */
  unlock(): void {
    const audio = this.rig()?.audio;
    if (audio?.state === 'suspended') audio.resume().catch(() => {});
  }

  /** Seconds between scheduling a sound and hearing it, which Bluetooth can stretch. */
  get latency(): number {
    return Math.min(0.25, this.live?.audio.outputLatency || 0);
  }

  correct(combo: number): void {
    const stage = stageFor(combo);
    if (combo <= 1) this.step = 0;
    this.play((rig) => this.hit(rig, stage));
    if (isMilestone(combo)) this.stageUp(stage);
  }

  /** The chord that was ringing sags: a hole in the song, never a buzzer. */
  miss(): void {
    this.play((rig) => {
      const t = rig.audio.currentTime;
      const ringing = CHORDS[Math.max(0, this.step - 1) % 4];
      for (const note of ringing) tone(rig, note, t, 0.5, 'triangle', 0.13, 0.55);
    });
  }

  stageUp(stage: JuiceStage): void {
    this.play((rig) => {
      const t = rig.audio.currentTime + 0.08;
      for (let i = 0; i < 4 + stage * 2; i++) {
        tone(rig, 60 + [0, 4, 7, 12][i % 4] + 12 * Math.floor(i / 4), t + i * 0.05, 0.3, 'square', 0.06);
      }
      noise(rig, t, 0.8, 0.2, 4000);
    });
  }

  jackpot(): void {
    this.play((rig) => {
      const t = rig.audio.currentTime;
      [72, 74, 76, 79, 76, 79, 81, 84].forEach((note, i) => {
        tone(rig, note, t + i * 0.15, 0.5, 'triangle', 0.22);
        tone(rig, note + 12, t + i * 0.15, 0.4, 'sine', 0.07);
      });
      CHORDS.forEach((chord, i) => {
        for (const note of chord) tone(rig, note, t + i * 0.3, 0.5, 'triangle', 0.08);
      });
    });
  }

  roundEnd(): void {
    this.play((rig) => {
      const t = rig.audio.currentTime;
      [48, 60, 64, 67, 72, 76].forEach((note, i) => tone(rig, note, t + i * 0.04, 1.8, 'triangle', 0.15));
      noise(rig, t, 1, 0.14, 5000);
    });
  }

  peek(on: boolean): void {
    this.play((rig) => tone(rig, on ? 81 : 76, rig.audio.currentTime, 0.06, 'sine', 0.06));
  }

  /**
   * Plays a whole round back, starting `delay` seconds from now. Every sound is
   * placed on the audio clock, so it cannot drift, but only shortly before it is
   * due. The engine works on everything it holds, and a long round has thousands
   * of sounds: all at once is too much for a phone, which then plays nothing.
   */
  playCut(cut: Cut, delay: number): void {
    this.stopCut();
    this.play(({ audio }) => {
      const start = audio.currentTime + delay;
      const drop = start + cut.dropBeat * cut.beat;
      const bus = audio.createGain();
      const volume = audio.createGain();
      const limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -7;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.09;
      volume.gain.setValueAtTime(0.3, start);
      volume.gain.linearRampToValueAtTime(0.46, drop);
      volume.gain.setValueAtTime(0.5, drop);
      bus.connect(volume).connect(limiter).connect(audio.destination);
      this.cutBus = bus;
      const score = scoreOf(cut);
      const rig: Rig = { audio, bus };
      let next = 0;
      const refill = () => {
        for (; next < score.length && start + score[next].at < audio.currentTime + LOOKAHEAD; next++) {
          const t = start + score[next].at;
          // The page was asleep: skip what it missed rather than play it all now.
          if (t >= audio.currentTime) score[next].play(rig, t);
        }
        if (next < score.length) this.cutTimer = setTimeout(() => this.play(refill), REFILL_MS);
      };
      refill();
    });
  }

  stopCut(): void {
    clearTimeout(this.cutTimer);
    const bus = this.cutBus;
    if (!bus) return;
    this.cutBus = null;
    const t = bus.context.currentTime;
    bus.gain.setValueAtTime(1, t);
    bus.gain.linearRampToValueAtTime(0, t + 0.06);
    setTimeout(() => bus.disconnect(), 200);
  }

  private hit(rig: Rig, stage: JuiceStage): void {
    const t = rig.audio.currentTime + 0.01;
    const beat = TEMPO[stage];
    const chord = CHORDS[this.step % 4];
    const note = MELODY[this.step % 16];
    this.step++;
    chord.forEach((n, i) => tone(rig, n, t + i * 0.028, 0.75, 'triangle', 0.13));
    tone(rig, note, t + 0.05, 0.55, 'triangle', 0.24);
    tone(rig, MELODY[this.step % 16], t + beat / 2, 0.6, 'triangle', 0.18);
    if (stage >= 1) {
      tone(rig, 36, t, 0.22, 'sine', 0.6, 0.45);
      tone(rig, chord[0] - 24, t, 0.5, 'sawtooth', 0.1);
      tone(rig, 36, t + beat / 2, 0.2, 'sine', 0.45, 0.45);
    }
    if (stage >= 2) {
      for (const at of [0, 0.25, 0.5, 0.75]) noise(rig, t + at * beat, 0.05, 0.16, 7000);
      noise(rig, t + beat / 2, 0.14, 0.26, 1500);
    }
    if (stage >= 3) {
      tone(rig, note + 12, t + 0.05, 0.5, 'square', 0.05);
      for (const n of chord) tone(rig, n + 12, t, 1, 'sawtooth', 0.022);
    }
    if (stage >= 4) {
      for (const n of chord) {
        tone(rig, n + 12.08, t, 1.4, 'sawtooth', 0.02);
        tone(rig, n + 23.94, t, 1.4, 'sine', 0.05);
      }
      noise(rig, t, 0.9, 0.13, 5000);
    }
  }

  private rig(): Rig | null {
    if (this.live || this.attempted) return this.live;
    this.attempted = true;
    try {
      const audio = this.createContext();
      if (!audio) return null;
      const bus = audio.createDynamicsCompressor();
      const master = audio.createGain();
      master.gain.value = 0.55;
      bus.connect(master).connect(audio.destination);
      this.live = { audio, bus };
    } catch {
      // A browser without WebAudio still gets a working review.
    }
    return this.live;
  }

  private play(score: (rig: Rig) => void): void {
    if (this.muted()) return;
    const rig = this.rig();
    if (!rig) return;
    try {
      score(rig);
    } catch {
      // Sound is decoration: a failure must never reach the answer that caused it.
    }
  }
}

/** One note through a plucked envelope. `bend` slides the pitch to that ratio. */
function tone(
  { audio, bus }: Rig,
  midi: number,
  t: number,
  seconds: number,
  type: OscillatorType,
  volume: number,
  bend?: number,
): void {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz(midi), t);
  if (bend) osc.frequency.exponentialRampToValueAtTime(hz(midi) * bend, t + seconds);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(SILENT, t + seconds);
  osc.connect(gain).connect(bus);
  osc.start(t);
  osc.stop(t + seconds + 0.05);
}

function whiteNoise(audio: AudioContext, seconds: number, fade: number): AudioBufferSourceNode {
  const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * seconds), audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** fade;
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  return source;
}

/** Cymbals, claps and stick clicks: a burst of noise above `above` Hz. */
function noise({ audio, bus }: Rig, t: number, seconds: number, volume: number, above: number): void {
  const filter = audio.createBiquadFilter();
  const gain = audio.createGain();
  filter.type = 'highpass';
  filter.frequency.value = above;
  gain.gain.value = volume;
  const source = whiteNoise(audio, seconds, 2);
  source.connect(filter).connect(gain).connect(bus);
  source.start(t);
}

function kick(rig: Rig, t: number, volume = 0.95): void {
  const { audio, bus } = rig;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.setValueAtTime(190, t);
  osc.frequency.exponentialRampToValueAtTime(46, t + 0.09);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(SILENT, t + 0.24);
  osc.connect(gain).connect(bus);
  osc.start(t);
  osc.stop(t + 0.26);
  noise(rig, t, 0.012, 0.25, 3000);
}

function clap(rig: Rig, t: number, volume = 0.34): void {
  noise(rig, t, 0.13, volume, 1400);
  noise(rig, t + 0.012, 0.1, volume * 0.6, 1800);
}

/** Detuned saws through a closing filter: the festival chord. */
function stab({ audio, bus }: Rig, notes: number[], t: number, seconds: number, volume: number, open = 5200): void {
  const filter = audio.createBiquadFilter();
  const gain = audio.createGain();
  filter.type = 'lowpass';
  filter.Q.value = 2;
  filter.frequency.setValueAtTime(open, t);
  filter.frequency.exponentialRampToValueAtTime(700, t + seconds);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.setValueAtTime(volume, t + seconds * 0.55);
  gain.gain.exponentialRampToValueAtTime(SILENT, t + seconds);
  filter.connect(gain).connect(bus);
  for (const note of notes) {
    for (const cents of [-9, 8]) {
      const osc = audio.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = hz(note);
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + seconds + 0.03);
    }
  }
}

/** The crowd shouting "hey": three voices, each through two vowel bands. */
function hey({ audio, bus }: Rig, t: number, volume: number): void {
  [196, 233, 294].forEach((pitch, i) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch * 1.12, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.86, t + 0.17);
    gain.gain.setValueAtTime(SILENT, t);
    gain.gain.linearRampToValueAtTime(volume / 3, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(SILENT, t + 0.19);
    for (const [band, q] of [[640, 5], [1900, 7]]) {
      const vowel = audio.createBiquadFilter();
      vowel.type = 'bandpass';
      vowel.frequency.value = band + i * 40;
      vowel.Q.value = q;
      osc.connect(vowel).connect(gain);
    }
    gain.connect(bus);
    osc.start(t);
    osc.stop(t + 0.22);
  });
}

/** Rising noise that runs out exactly on the drop. */
function riser({ audio, bus }: Rig, drop: number, seconds: number): void {
  const start = drop - seconds;
  const filter = audio.createBiquadFilter();
  const gain = audio.createGain();
  filter.type = 'bandpass';
  filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(500, start);
  filter.frequency.exponentialRampToValueAtTime(9000, drop);
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.exponentialRampToValueAtTime(0.2, drop);
  const source = whiteNoise(audio, seconds, 0);
  source.connect(filter).connect(gain).connect(bus);
  source.start(start);
}

/** God Mode goes up a tone halfway through, the way a last chorus does. */
const keyLift = (cut: Cut, beat: number): number => (cut.stage === 4 && beat >= cut.dropBeat / 2 ? 2 : 0);

/** Everything a cut plays, in order. `at` is seconds after it starts. */
function scoreOf(cut: Cut): { at: number; play: (rig: Rig, t: number) => void }[] {
  const drop = cut.dropBeat * cut.beat;
  const rise = Math.min(cut.dropBeat, 6) * cut.beat;
  const score = [
    ...Array.from({ length: cut.dropBeat }, (_, b) => ({
      at: b * cut.beat,
      play: (rig: Rig, t: number) => rhythm(rig, cut, b, t),
    })),
    ...cut.notes.map((_, i) => ({
      at: noteTime(cut, i),
      play: (rig: Rig, t: number) => lead(rig, cut, i, t),
    })),
    { at: drop, play: (rig: Rig, t: number) => finale(rig, cut, t) },
  ];
  if (cut.stage > 0) score.push({ at: drop - rise, play: (rig, t) => riser(rig, t + rise, rise) });
  return score.sort((a, b) => a.at - b.at);
}

/** One beat of drums, bass, chords and shouts. Each stage brings more of them. */
function rhythm(rig: Rig, cut: Cut, b: number, t: number): void {
  const { stage, beat, dropBeat } = cut;
  const sixteenth = beat / 4;
  const chord = CHORDS[(b >> 1) % 4].map((n) => n + keyLift(cut, b));
  const offbeat = b % 2 === 1;
  kick(rig, t);
  if (offbeat) clap(rig, t);
  if (stage === 0) return;
  if (dropBeat - b <= 2) {
    const rolled = dropBeat - b === 1 ? 3 : 0;
    for (let i = 1; i < 4; i++) {
      kick(rig, t + i * sixteenth, 0.35 + 0.1 * i);
      noise(rig, t + i * sixteenth, 0.07, 0.16 + 0.05 * (i + rolled), 1500);
    }
  }
  tone(rig, chord[0] - 24, t + 2 * sixteenth, sixteenth * 1.7, 'sawtooth', 0.3);
  tone(rig, chord[0] - 12, t + 3 * sixteenth, sixteenth * 0.9, 'sawtooth', 0.18);
  noise(rig, t + 2 * sixteenth, 0.09, 0.24, 6500);
  if (stage === 1) return;
  for (const i of [1, 3]) noise(rig, t + i * sixteenth, 0.03, 0.11, 8500);
  const at = offbeat ? t + 2 * sixteenth : t;
  stab(rig, chord.map((n) => n + 12), at, sixteenth * (offbeat ? 1.8 : 2.6), 0.05 + 0.008 * stage);
  if (offbeat || (stage === 4 && b >= dropBeat / 2)) hey(rig, t + 2 * sixteenth, 0.3 + 0.06 * stage);
}

/** One card. A miss is a scratch where the tune should be. */
function lead(rig: Rig, cut: Cut, i: number, t: number): void {
  const seconds = (cut.beat / cut.notesPerBeat) * 0.92;
  const combo = cut.notes[i];
  if (combo === 0) {
    noise(rig, t, 0.12, 0.3, 900);
    tone(rig, 50, t, 0.16, 'sawtooth', 0.16, 0.4);
    return;
  }
  const stage = stageFor(combo);
  const note = MELODY[i % 16] + keyLift(cut, Math.floor(i / cut.notesPerBeat)) + (stage >= 3 ? 12 : 0);
  tone(rig, note, t, seconds, 'square', 0.1);
  tone(rig, note + 0.07, t, seconds, 'sawtooth', 0.1);
  tone(rig, note + 12, t, seconds * 0.8, 'triangle', 0.12);
  if (stage >= 2) tone(rig, note - 5, t, seconds, 'square', 0.035);
}

/** The drop: three hits and a chord that hangs. The quietest stage gets one. */
function finale(rig: Rig, cut: Cut, drop: number): void {
  const { stage, beat } = cut;
  const chord = stage === 4 ? CHORDS[0].map((n) => n + 7) : CHORDS[3].map((n) => n + 3);
  const hits = stage === 0 ? [0] : [0, 0.75, 1.5];
  hits.forEach((at, i) => {
    const t = drop + at * beat;
    kick(rig, t);
    clap(rig, t, 0.4);
    stab(rig, chord.map((n) => n + 12), t, i === hits.length - 1 ? beat * 2 : beat * 0.6, 0.1, 7500);
    if (stage >= 2) hey(rig, t, 0.6);
  });
  noise(rig, drop, 1.3, 0.3, 4500);
  [0, 7, 12, 16, 19, 24].forEach((n, i) => tone(rig, chord[0] + 12 + n, drop + (i * beat) / 8, beat * 2.4, 'triangle', 0.12));
  tone(rig, chord[0] - 24, drop, beat * 2, 'sine', 0.5);
}

/** App-wide band; `unlock()` it from the first user gesture. */
export const sound = new JuiceSound();
