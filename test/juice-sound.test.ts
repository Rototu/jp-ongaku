import { describe, expect, test } from 'bun:test';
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
  const gains: { value: number; ramps: number[] }[] = [];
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
        const param = { value: 0, ramps: [] as number[] };
        const set = (value: number) => {
          param.ramps.push(value);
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
  return { audio: audio as unknown as AudioContext, started, gains, resumed: () => resumed };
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

  test('a milestone is bigger than the answer before it', () => {
    const before = fakeAudio();
    const milestone = fakeAudio();
    band(before.audio).correct(9);
    band(milestone.audio).correct(10);
    expect(milestone.started.length).toBeGreaterThan(before.started.length);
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

  test('every right card is heard on time, and a miss leaves a hole in the tune', () => {
    const cut = planCut(notes);
    const fake = fakeAudio();
    band(fake.audio).playCut(cut, 0.1);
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
    const times = fake.started.map((s) => s.at);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(10.1);
    expect(Math.max(...times)).toBeLessThan(10.1 + cut.seconds);
  });

  test('stopping fades the cut to silence', () => {
    const fake = fakeAudio();
    const sound = band(fake.audio);
    sound.playCut(planCut(notes), 0.1);
    const faded = () => fake.gains.some((gain) => gain.ramps.at(-1) === 0);
    expect(faded()).toBe(false);
    sound.stopCut();
    expect(faded()).toBe(true);
  });
});
