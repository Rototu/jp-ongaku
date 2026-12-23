import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { JuiceSound, YO, type JuiceAudio } from '../web/src/lib/juice/sound';
import { isMilestone } from '../web/src/lib/juice/stage';

class FakeParam {
  value = 0;
  calls: Array<[string, number, number]> = [];

  setValueAtTime(value: number, time: number): void {
    this.calls.push(['setValueAtTime', value, time]);
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.calls.push(['linearRampToValueAtTime', value, time]);
  }

  exponentialRampToValueAtTime(value: number, time: number): void {
    this.calls.push(['exponentialRampToValueAtTime', value, time]);
  }
}

class FakeNode {
  connected: unknown[] = [];
  disconnected = false;

  connect(destination: unknown): FakeNode {
    this.connected.push(destination);
    return destination instanceof FakeNode ? destination : this;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = '';
  frequency = new FakeParam();
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when: number): void {
    this.startedAt = when;
  }

  stop(when: number): void {
    this.stoppedAt = when;
  }
}

class FakeAudio {
  currentTime = 10;
  destination = { kind: 'destination' };
  state = 'running';
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  compressor: FakeCompressor | null = null;
  resumeCalls = 0;
  createDynamicsCompressor?: () => FakeCompressor;

  constructor(withCompressor = false) {
    if (withCompressor) {
      this.createDynamicsCompressor = () => {
        const compressor = new FakeCompressor();
        this.compressor = compressor;
        return compressor;
      };
    }
  }

  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    if (this.state === 'suspended') this.state = 'running';
    return Promise.resolve();
  }
}

function makeSound(
  audio: FakeAudio,
  muted = false,
  rand: () => number = () => 0.5,
): JuiceSound {
  return new JuiceSound({
    createContext: () => audio as unknown as JuiceAudio,
    isMuted: () => muted,
    rand,
  });
}

function valuesOf(oscillator: FakeOscillator): number[] {
  const values: number[] = [];
  if (oscillator.frequency.value > 0) values.push(oscillator.frequency.value);
  for (const [kind, value] of oscillator.frequency.calls) {
    if (kind === 'setValueAtTime' || kind === 'exponentialRampToValueAtTime') {
      if (value > 0) values.push(value);
    }
  }
  return values;
}

function frequencySet(oscillators: FakeOscillator[]): string {
  const values = new Set<string>();
  for (const oscillator of oscillators) {
    for (const value of valuesOf(oscillator)) {
      values.add((Math.round(value * 100) / 100).toFixed(2));
    }
  }
  return [...values].sort().join(',');
}

function rampVolume(gain: FakeGain): number {
  const call = gain.gain.calls.find((c) => c[0] === 'linearRampToValueAtTime');
  return call ? call[1] : 0;
}

let fake: FakeAudio;

beforeEach(() => {
  fake = new FakeAudio();
});

afterEach(() => {
  // Each test owns its own fake and sound instance.
});

describe('juice sound synth', () => {
  test('stage 0 keeps the climbing yo notes and octave shimmer', () => {
    const sound = makeSound(fake);
    for (let combo = 0; combo <= 4; combo++) {
      const from = fake.oscillators.length;
      sound.correct(combo, false);
      const pair = fake.oscillators.slice(from);
      expect(pair).toHaveLength(2);
      expect(pair[0].frequency.value).toBe(YO[combo]);
      expect(pair[0].type).toBe('triangle');
      expect(pair[0].startedAt).toBe(10);
      expect(pair[1].frequency.value).toBe(YO[combo] * 2);
      expect(pair[1].type).toBe('sine');
      expect(pair[1].startedAt).toBe(10.06);
    }
  });

  test('stage 1+ plays original phrases, never the same frequency set twice in a row', () => {
    const sound = makeSound(fake);
    let previous = '';
    for (let combo = 1; combo <= 30; combo++) {
      const from = fake.oscillators.length;
      sound.correct(combo, combo >= 5);
      const hit = fake.oscillators.slice(from);
      expect(hit.length).toBeGreaterThan(0);
      const set = frequencySet(hit);
      expect(set).not.toBe(previous);
      previous = set;
    }
  });

  test('every frequency stays below the shrill ceiling and caps durations', () => {
    const sound = makeSound(fake);
    let maxFrequency = 0;
    for (let combo = 1; combo <= 30; combo++) {
      const from = fake.oscillators.length;
      sound.correct(combo, combo >= 5);
      const hit = fake.oscillators.slice(from);
      for (const oscillator of hit) {
        for (const value of valuesOf(oscillator)) {
          maxFrequency = Math.max(maxFrequency, value);
        }
        const span = (oscillator.stoppedAt ?? 10) - fake.currentTime;
        if (isMilestone(combo)) expect(span).toBeLessThanOrEqual(1.8);
        else expect(span).toBeLessThanOrEqual(0.7);
      }
    }
    expect(maxFrequency).toBeLessThanOrEqual(1600);
  });

  test('each stage adds its layer and milestones differ from ordinary hits', () => {
    const counts = [1, 6, 11, 16, 21].map((combo) => {
      fake = new FakeAudio();
      const sound = makeSound(fake);
      sound.correct(combo, combo >= 5);
      return fake.oscillators.length;
    });
    expect(counts[0]).toBe(2);
    expect(counts[1]).toBeGreaterThan(counts[0]);
    expect(counts[2]).toBeGreaterThan(counts[1]);
    expect(counts[3]).toBeGreaterThan(counts[2]);
    expect(counts[4]).toBeGreaterThan(counts[3]);

    for (const milestone of [5, 10, 15, 20, 30]) {
      const milestoneAudio = new FakeAudio();
      makeSound(milestoneAudio).correct(milestone, true);
      const ordinaryAudio = new FakeAudio();
      makeSound(ordinaryAudio).correct(milestone + 1, true);
      expect(milestoneAudio.oscillators.length).toBeGreaterThan(
        ordinaryAudio.oscillators.length,
      );
      expect(frequencySet(milestoneAudio.oscillators)).not.toBe(
        frequencySet(ordinaryAudio.oscillators),
      );
    }
  });

  test('the x5 fanfare keeps the three taikos and five ascending sawtooth notes', () => {
    const sound = makeSound(fake);
    sound.correct(5, true);
    expect(fake.oscillators).toHaveLength(16);
    const taikos = fake.oscillators.slice(0, 6);
    expect(taikos.map((o) => o.type)).toEqual([
      'sine',
      'triangle',
      'sine',
      'triangle',
      'sine',
      'triangle',
    ]);
    expect(taikos.map((o) => o.startedAt)).toEqual([10, 10, 10.18, 10.18, 10.36, 10.36]);
    const notes = fake.oscillators.slice(6);
    for (let j = 0; j < 5; j++) {
      const saw = notes[j * 2];
      const triangle = notes[j * 2 + 1];
      expect(saw.type).toBe('sawtooth');
      expect(triangle.type).toBe('triangle');
      expect(saw.frequency.value).toBeCloseTo(YO[4 + j], 2);
      expect(saw.startedAt).toBeCloseTo(10.5 + j * 0.07, 5);
    }
  });

  test('injectable rand varies detune, velocity and timbre', () => {
    const low = new FakeAudio();
    const high = new FakeAudio();
    makeSound(low, false, () => 0).correct(6, true);
    makeSound(high, false, () => 1).correct(6, true);
    const mainLow = low.oscillators[0];
    const mainHigh = high.oscillators[0];
    expect(mainLow.type).toBe('sine');
    expect(mainHigh.type).toBe('triangle');
    expect(mainLow.frequency.value).toBeLessThan(mainHigh.frequency.value);
    expect(rampVolume(low.gains[1])).toBeCloseTo(0.18 * 0.9, 3);
    expect(rampVolume(high.gains[1])).toBeCloseTo(0.18 * 1.1, 3);
  });

  test('master gain and optional compressor sit before the destination', () => {
    const plain = new FakeAudio();
    makeSound(plain).tick();
    expect(plain.gains[0].gain.value).toBeCloseTo(0.78);
    expect(plain.gains[0].connected[0]).toBe(plain.destination);

    const compressed = new FakeAudio(true);
    makeSound(compressed).tick();
    const master = compressed.gains[0];
    const compressor = compressed.compressor;
    expect(compressor).not.toBeNull();
    expect(master.gain.value).toBeCloseTo(0.78);
    expect(master.connected[0]).toBe(compressor);
    expect(compressor?.connected[0]).toBe(compressed.destination);
    expect(compressor?.threshold.value).toBe(-10);
    expect(compressor?.ratio.value).toBe(6);
  });

  test('a broken stage gets a richer but still short fall', () => {
    const plain = new FakeAudio();
    makeSound(plain).miss(0);
    expect(plain.oscillators.map((o) => o.frequency.value)).toEqual([196, 146.8]);

    const stageOne = new FakeAudio();
    makeSound(stageOne).miss(1);
    expect(stageOne.oscillators).toHaveLength(4);
    expect(stageOne.oscillators[0].frequency.value).toBe(392);
    expect(stageOne.oscillators[1].frequency.value).toBe(329.63);
    expect(stageOne.oscillators[2].frequency.value).toBe(261.6);

    const stageTwo = new FakeAudio();
    makeSound(stageTwo).miss(2);
    expect(stageTwo.oscillators).toHaveLength(5);
    const thud = stageTwo.oscillators[4];
    expect(thud.type).toBe('sine');
    expect(thud.frequency.calls[0]).toEqual(['setValueAtTime', 200, 10]);
    for (const oscillator of [...stageOne.oscillators, ...stageTwo.oscillators]) {
      expect((oscillator.stoppedAt ?? 10) - 10).toBeLessThanOrEqual(0.7);
    }
  });

  test('miss plays two descending sines', () => {
    const sound = makeSound(fake);
    sound.miss();
    expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([196, 146.8]);
    expect(fake.oscillators.map((o) => o.type)).toEqual(['sine', 'sine']);
    expect(fake.oscillators[1].startedAt).toBeCloseTo(10.08);
  });

  test('jackpot plays eight notes plus a taiko', () => {
    const sound = makeSound(fake);
    sound.jackpot();
    expect(fake.oscillators).toHaveLength(9);
    const notes = fake.oscillators.slice(0, 8);
    expect(notes.map((o) => o.type)).toEqual(Array(8).fill('square'));
    expect(notes[0].frequency.value).toBe(YO[0]);
    expect(notes[5].frequency.value).toBe(YO[5] * 2);
    expect(notes[7].frequency.value).toBe(YO[7] * 2);
    const taiko = fake.oscillators[8];
    expect(taiko.type).toBe('sine');
    expect(taiko.frequency.calls[0]).toEqual(['setValueAtTime', 150, 10.5]);
    expect(taiko.startedAt).toBe(10.5);
  });

  test('fever plays three taikos and five sawtooth notes', () => {
    const sound = makeSound(fake);
    sound.fever();
    expect(fake.oscillators).toHaveLength(8);
    expect(fake.oscillators.slice(0, 3).every((o) => o.type === 'sine')).toBe(true);
    const notes = fake.oscillators.slice(3);
    expect(notes.map((o) => o.type)).toEqual(Array(5).fill('sawtooth'));
    expect(notes.map((o) => o.frequency.value)).toEqual([YO[4], YO[5], YO[6], YO[7], YO[8]]);
    expect(notes[0].startedAt).toBeCloseTo(10.5);
  });

  test('tick is a short high square tone', () => {
    const sound = makeSound(fake);
    sound.tick();
    expect(fake.oscillators).toHaveLength(1);
    expect(fake.oscillators[0].frequency.value).toBe(1400);
    expect(fake.oscillators[0].type).toBe('square');
    expect(fake.oscillators[0].stoppedAt).toBeCloseTo(10.05);
  });

  test('peek toggles between two sine frequencies', () => {
    const sound = makeSound(fake);
    sound.peek(true);
    sound.peek(false);
    expect(fake.oscillators.map((o) => o.frequency.value)).toEqual([880, 660]);
    expect(fake.oscillators.map((o) => o.type)).toEqual(['sine', 'sine']);
  });

  test('complete plays one short phrase and a richer flourish when a level went up', () => {
    const plain = new FakeAudio();
    makeSound(plain).complete(false);
    const leveled = new FakeAudio();
    makeSound(leveled).complete(true);
    expect(plain.oscillators.length).toBeGreaterThan(0);
    expect(leveled.oscillators.length).toBeGreaterThan(plain.oscillators.length);
    for (const oscillator of plain.oscillators) {
      const span = (oscillator.stoppedAt ?? 10) - 10;
      expect(span).toBeLessThanOrEqual(0.8);
      for (const value of valuesOf(oscillator)) expect(value).toBeLessThanOrEqual(1600);
    }
    for (const oscillator of leveled.oscillators) {
      const span = (oscillator.stoppedAt ?? 10) - 10;
      expect(span).toBeLessThanOrEqual(1.6);
      for (const value of valuesOf(oscillator)) expect(value).toBeLessThanOrEqual(1600);
    }
  });

  test('stage fanfares escalate to GOD MODE and record adds a flourish', () => {
    const counts = [1, 2, 3, 4].map((stage) => {
      const audio = new FakeAudio();
      makeSound(audio).stageFanfare(stage as 1 | 2 | 3 | 4, stage === 4 ? 20 : stage * 5);
      return audio.oscillators.length;
    });
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[3]).toBeGreaterThan(counts[0]);
    expect(counts[3]).toBeGreaterThan(counts[2]);

    const record = new FakeAudio();
    makeSound(record).record();
    expect(record.oscillators.length).toBeGreaterThan(0);

    const zero = new FakeAudio();
    makeSound(zero).stageFanfare(0);
    expect(zero.oscillators).toHaveLength(0);

    const muted = new FakeAudio();
    const sound = makeSound(muted, true);
    sound.stageFanfare(4, 20);
    sound.record();
    expect(muted.oscillators).toHaveLength(0);
  });

  test('muted complete creates no oscillators or context', () => {
    let factoryCalls = 0;
    const sound = new JuiceSound({
      createContext: () => {
        factoryCalls++;
        return fake as unknown as JuiceAudio;
      },
      isMuted: () => true,
      rand: () => 0.5,
    });
    sound.complete(false);
    sound.complete(true);
    expect(fake.oscillators).toHaveLength(0);
    expect(factoryCalls).toBe(0);
  });

  test('muted calls create no oscillators or context', () => {
    let factoryCalls = 0;
    const sound = new JuiceSound({
      createContext: () => {
        factoryCalls++;
        return fake as unknown as JuiceAudio;
      },
      isMuted: () => true,
      rand: () => 0.5,
    });
    sound.correct(3, false);
    sound.correct(6, true);
    sound.correct(5, true);
    sound.correct(21, true);
    sound.correct(30, true);
    sound.miss();
    sound.miss(2);
    sound.jackpot();
    sound.fever();
    sound.tick();
    sound.peek(true);
    expect(fake.oscillators).toHaveLength(0);
    expect(factoryCalls).toBe(0);
  });

  test('missing WebAudio is a no-op and the factory is tried once', () => {
    let factoryCalls = 0;
    const sound = new JuiceSound({
      createContext: () => {
        factoryCalls++;
        return null;
      },
      isMuted: () => false,
      rand: () => 0.5,
    });
    expect(() => {
      sound.unlock();
      for (let combo = 1; combo <= 30; combo++) sound.correct(combo, combo >= 5);
      sound.miss();
      sound.miss(1);
      sound.miss(2);
      sound.jackpot();
      sound.fever();
      sound.tick();
      sound.peek(false);
    }).not.toThrow();
    expect(factoryCalls).toBe(1);
  });

  test('a throwing factory or rand is a no-op', () => {
    const sound = new JuiceSound({
      createContext: () => {
        throw new Error('blocked');
      },
      isMuted: () => false,
      rand: () => {
        throw new Error('bad rand');
      },
    });
    expect(() => {
      sound.tick();
      sound.correct(5, true);
      sound.correct(6, true);
    }).not.toThrow();
  });

  test('lazily creates one AudioContext and unlock resumes it', () => {
    let factoryCalls = 0;
    fake.state = 'suspended';
    const sound = new JuiceSound({
      createContext: () => {
        factoryCalls++;
        return fake as unknown as JuiceAudio;
      },
      isMuted: () => false,
      rand: () => 0.5,
    });
    expect(factoryCalls).toBe(0);
    sound.unlock();
    expect(factoryCalls).toBe(1);
    expect(fake.resumeCalls).toBe(1);
    expect(fake.state).toBe('running');
    sound.unlock();
    expect(fake.resumeCalls).toBe(1);
    sound.tick();
    sound.miss();
    expect(factoryCalls).toBe(1);
  });

  test('nodes stop and disconnect after the envelope, master stays connected', () => {
    const sound = makeSound(fake);
    sound.tick();
    const oscillator = fake.oscillators[0];
    const master = fake.gains[0];
    const gain = fake.gains[1];
    expect(oscillator.connected[0]).toBe(gain);
    expect(gain.connected[0]).toBe(master);
    expect(master.connected[0]).toBe(fake.destination);
    expect(oscillator.stoppedAt).toBeCloseTo(10.05);
    expect(oscillator.onended).not.toBeNull();
    oscillator.onended?.();
    expect(oscillator.disconnected).toBe(true);
    expect(gain.disconnected).toBe(true);
    expect(master.disconnected).toBe(false);
  });
});
