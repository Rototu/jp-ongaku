import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { noteTime, planCut } from '../web/src/lib/juice/cut';
import { JuiceSound } from '../web/src/lib/juice/sound';

interface Started {
  node: string;
  type?: string;
  at: number;
}

/** Records what the band schedules, on a clock that starts at 10 seconds. */
function fakeAudio(state = 'running') {
  const started: Started[] = [];
  const gains: { value: number; ramps: { value: number; at: number }[] }[] = [];
  const pitches: number[] = [];
  let resumed = 0;
  const node = (name: string) => {
    const target: Record<string, unknown> = {
      connect: (next: unknown) => next,
      disconnect: () => {},
      context: undefined,
    };
    const proxy: Record<string, unknown> = new Proxy(target, {
      get(self, key: string) {
        if (key in self) return self[key];
        if (key === 'start') return (at: number) => started.push({ node: name, type: self.type as string, at });
        if (key === 'stop') return () => {};
        const param = { value: 0, ramps: [] as { value: number; at: number }[] };
        const set = (value: number, at: number) => {
          param.ramps.push({ value, at });
          if (name === 'osc' && key === 'frequency') pitches.push(value);
        };
        self[key] = Object.assign(param, {
          setValueAtTime: set,
          linearRampToValueAtTime: set,
          exponentialRampToValueAtTime: set,
        });
        if (name === 'gain' && key === 'gain') gains.push(param);
        return self[key];
      },
    });
    target.context = audio;
    return proxy;
  };
  const audio = {
    currentTime: 10,
    state,
    sampleRate: 100,
    outputLatency: 0,
    destination: {},
    resume: () => {
      resumed++;
      return Promise.resolve();
    },
    createOscillator: () => node('osc'),
    createGain: () => node('gain'),
    createBiquadFilter: () => node('filter'),
    createDynamicsCompressor: () => node('compressor'),
    createBufferSource: () => node('noise'),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  /** Lets time pass, for the page and the audio clock together. */
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      audio.currentTime += 0.1;
      jest.advanceTimersByTime(100);
    }
  };
  return { audio: audio as unknown as AudioContext, wait, started, gains, pitches, resumed: () => resumed };
}

const band = (audio: AudioContext | null, muted = false) =>
  new JuiceSound({ createContext: () => audio, isMuted: () => muted });

describe('the band', () => {
  test('adds players at every stage', () => {
    const voices = [1, 6, 11, 16, 21].map((combo) => {
      const fake = fakeAudio();
      band(fake.audio).correct(combo);
      return fake.started.length;
    });
    for (let i = 1; i < voices.length; i++) expect(voices[i]).toBeGreaterThan(voices[i - 1]);
  });

  test('a milestone is bigger than the next answer at the same stage', () => {
    const milestone = fakeAudio();
    const after = fakeAudio();
    band(milestone.audio).correct(10);
    band(after.audio).correct(11);
    expect(milestone.started.length).toBeGreaterThan(after.started.length);
  });

  test('a streak plays on through the song, and a new one starts it over', () => {
    const fake = fakeAudio();
    const sound = band(fake.audio);
    const answer = (combo: number) => {
      const from = fake.pitches.length;
      sound.correct(combo);
      return fake.pitches.slice(from);
    };
    const first = answer(1);
    expect(answer(2)).not.toEqual(first);
    expect(answer(1)).toEqual(first);
  });

  test('a miss bends the chord that was ringing', () => {
    const fake = fakeAudio();
    const sound = band(fake.audio);
    sound.correct(1);
    const chord = fake.pitches.slice(0, 4);
    const from = fake.pitches.length;
    sound.miss();
    const sag = fake.pitches.slice(from);
    for (const note of chord) expect(sag).toContain(note);
    expect(Math.min(...sag)).toBeLessThan(Math.min(...chord));
  });

  test('muted, it never even opens an audio context', () => {
    let opened = 0;
    const sound = new JuiceSound({
      createContext: () => {
        opened++;
        return fakeAudio().audio;
      },
      isMuted: () => true,
    });
    sound.correct(20);
    sound.miss();
    sound.jackpot();
    sound.roundEnd();
    sound.playCut(planCut([1, 2, 3]), 0);
    expect(opened).toBe(0);
  });

  test('a browser with no audio, or a broken one, still answers cards', () => {
    let tries = 0;
    const broken = new JuiceSound({
      createContext: () => {
        tries++;
        throw new Error('blocked');
      },
      isMuted: () => false,
    });
    for (const sound of [band(null), broken]) {
      sound.unlock();
      sound.correct(20);
      sound.playCut(planCut([1, 0, 1]), 0);
      sound.stopCut();
    }
    expect(tries).toBe(1);
  });

  test('unlock resumes a suspended context', () => {
    const fake = fakeAudio('suspended');
    band(fake.audio).unlock();
    expect(fake.resumed()).toBe(1);
  });
});

describe('playing a round back', () => {
  const notes = [...Array.from({ length: 27 }, (_, i) => i + 1), 0, 1];
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test('every right card is heard on time, and a miss leaves a hole in the tune', () => {
    const cut = planCut(notes);
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
    fake.wait(cut.seconds);
    notes.forEach((combo, i) => {
      const at = 10.1 + noteTime(cut, i);
      const tune = fake.started.some((s) => s.type === 'square' && Math.abs(s.at - at) < 1e-9);
      expect(tune).toBe(combo > 0);
    });
  });

  test('nothing starts before the cut or after it ends', () => {
    const cut = planCut(notes);
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
    fake.wait(cut.seconds);
    const times = fake.started.map((s) => s.at);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(10.1);
    expect(Math.max(...times)).toBeLessThan(10.1 + cut.seconds);
  });

  test('the drop is the biggest moment, straight after the last card', () => {
    const cut = planCut(notes);
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
    fake.wait(cut.seconds);
    const startsAt = (t: number) => fake.started.filter((s) => Math.abs(s.at - t) < 1e-9).length;
    const beats = Array.from({ length: cut.dropBeat }, (_, b) => startsAt(10.1 + b * cut.beat));
    expect(startsAt(10.1 + cut.dropBeat * cut.beat)).toBeGreaterThan(Math.max(...beats));
  });

  test('a long round is handed over a little at a time, or a phone cannot keep up', () => {
    const cut = planCut(Array.from({ length: 113 }, (_, i) => i + 1));
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
    const upFront = fake.started.length;
    fake.wait(cut.seconds);
    expect(upFront).toBeGreaterThan(0);
    expect(upFront).toBeLessThan(fake.started.length / 8);
  });

  test('a page that slept skips what it missed', () => {
    const cut = planCut(notes);
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
    const before = fake.started.length;
    (fake.audio as { currentTime: number }).currentTime += 3;
    jest.advanceTimersByTime(400);
    const late = fake.started.slice(before);
    expect(late.length).toBeGreaterThan(0);
    expect(Math.min(...late.map((s) => s.at))).toBeGreaterThanOrEqual(13);
  });

  test('stopping fades the cut to silence at once', () => {
    const fake = fakeAudio();
    const sound = band(fake.audio);
    sound.playCut(planCut(notes), 0.1);
    const faded = () => fake.gains.filter((gain) => gain.ramps.at(-1)?.value === 0);
    expect(faded()).toHaveLength(0);
    sound.stopCut();
    expect(faded()).toHaveLength(1);
    expect(faded()[0].ramps.at(-1)?.at).toBeLessThan(10.2);
    const heard = fake.started.length;
    fake.wait(3);
    expect(fake.started).toHaveLength(heard);
  });

  test('playing again stops the cut that was running', () => {
    const fake = fakeAudio();
    const sound = band(fake.audio);
    sound.playCut(planCut(notes), 0.1);
    sound.playCut(planCut(notes), 0.1);
    expect(fake.gains.filter((gain) => gain.ramps.at(-1)?.value === 0)).toHaveLength(1);
  });
});
