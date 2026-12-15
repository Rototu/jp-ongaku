import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { isMuted, setMuted } from '../web/src/lib/juice/mute';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

function installStorage(value: unknown): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value,
  });
}

beforeEach(() => {
  setMuted(false);
  installStorage(memoryStorage());
});

afterEach(() => {
  if (originalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalStorage);
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

describe('juice mute preference', () => {
  test('defaults to unmuted', () => {
    installStorage(memoryStorage());
    expect(isMuted()).toBe(false);
  });

  test('setMuted writes juice.muted and isMuted reads it back', () => {
    const storage = memoryStorage();
    installStorage(storage);
    setMuted(true);
    expect(storage.data.get('juice.muted')).toBe('1');
    expect(isMuted()).toBe(true);
    setMuted(false);
    expect(storage.data.get('juice.muted')).toBe('0');
    expect(isMuted()).toBe(false);
  });

  test('reads a persisted preference', () => {
    installStorage(memoryStorage({ 'juice.muted': '1' }));
    expect(isMuted()).toBe(true);
    installStorage(memoryStorage({ 'juice.muted': '0' }));
    expect(isMuted()).toBe(false);
  });

  test('missing localStorage does not throw and keeps an in-memory choice', () => {
    installStorage(undefined);
    expect(() => setMuted(false)).not.toThrow();
    expect(isMuted()).toBe(false);
    expect(() => setMuted(true)).not.toThrow();
    expect(isMuted()).toBe(true);
  });

  test('a throwing localStorage getter does not throw', () => {
    expect(() => setMuted(false)).not.toThrow();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    expect(isMuted()).toBe(false);
    expect(() => setMuted(true)).not.toThrow();
    expect(isMuted()).toBe(true);
  });

  test('throwing getItem and setItem do not throw', () => {
    expect(() => setMuted(false)).not.toThrow();
    installStorage({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(isMuted()).toBe(false);
    expect(() => setMuted(true)).not.toThrow();
    expect(isMuted()).toBe(true);
  });
});
