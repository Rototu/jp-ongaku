import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { JuiceSound, YO, type JuiceAudio } from '../web/src/lib/juice/sound';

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
  resumeCalls = 0;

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

function makeSound(audio: FakeAudio, muted = false): JuiceSound {
  return new JuiceSound({
    createContext: () => audio as unknown as JuiceAudio,
    isMuted: () => muted,
  });
}

let fake: FakeAudio;

beforeEach(() => {
  fake = new FakeAudio();
});

afterEach(() => {
  // Each test owns its own fake and sound instance.
});

describe('juice sound synth', () => {
  test('correct(combo) plays the yo note and octave shimmer', () => {
    const sound = makeSound(fake);
    sound.correct(0, false);
    expect(fake.oscillators).toHaveLength(2);
    expect(fake.oscillators[0].frequency.value).toBe(YO[0]);
    expect(fake.oscillators[0].type).toBe('triangle');
    expect(fake.oscillators[0].startedAt).toBe(10);
    expect(fake.oscillators[1].frequency.value).toBe(YO[0] * 2);
    expect(fake.oscillators[1].type).toBe('sine');
    expect(fake.oscillators[1].startedAt).toBe(10.06);
  });

  test('correct picks the table index and clamps past the end', () => {
    const mid = makeSound(fake);
    mid.correct(5, false);
    expect(fake.oscillators[0].frequency.value).toBe(YO[5]);
    expect(YO[5]).toBe(587.33);

    fake = new FakeAudio();
    const high = makeSound(fake);
    high.correct(YO.length - 1, false);
    expect(fake.oscillators[0].frequency.value).toBe(YO[YO.length - 1]);

    fake = new FakeAudio();
    const clamped = makeSound(fake);
    clamped.correct(99, false);
    expect(fake.oscillators[0].frequency.value).toBe(YO[YO.length - 1]);
    expect(YO[YO.length - 1]).toBe(1318.5);
  });

  test('fever adds the fifth as a short square tone', () => {
    const sound = makeSound(fake);
    sound.correct(2, true);
    expect(fake.oscillators).toHaveLength(3);
    expect(fake.oscillators[2].frequency.value).toBeCloseTo(YO[2] * 1.5);
    expect(fake.oscillators[2].type).toBe('square');
    expect(fake.oscillators[2].startedAt).toBeCloseTo(10.1);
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

  test('muted calls create no oscillators', () => {
    let factoryCalls = 0;
    const sound = new JuiceSound({
      createContext: () => {
        factoryCalls++;
        return fake as unknown as JuiceAudio;
      },
      isMuted: () => true,
    });
    sound.correct(3, true);
    sound.miss();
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
    });
    expect(() => {
      sound.unlock();
      sound.correct(1, false);
      sound.miss();
      sound.jackpot();
      sound.fever();
      sound.tick();
      sound.peek(false);
    }).not.toThrow();
    expect(factoryCalls).toBe(1);
  });

  test('a throwing factory is a no-op', () => {
    const sound = new JuiceSound({
      createContext: () => {
        throw new Error('blocked');
      },
      isMuted: () => false,
    });
    expect(() => sound.tick()).not.toThrow();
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

  test('nodes stop and disconnect after the envelope', () => {
    const sound = makeSound(fake);
    sound.tick();
    const oscillator = fake.oscillators[0];
    const gain = fake.gains[0];
    expect(oscillator.connected[0]).toBe(gain);
    expect(gain.connected[0]).toBe(fake.destination);
    expect(oscillator.stoppedAt).toBeCloseTo(10.05);
    expect(oscillator.onended).not.toBeNull();
    oscillator.onended?.();
    expect(oscillator.disconnected).toBe(true);
    expect(gain.disconnected).toBe(true);
  });
});
