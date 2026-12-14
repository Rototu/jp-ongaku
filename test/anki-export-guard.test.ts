import { describe, expect, test } from 'bun:test';
import { createAnkiExportGuard } from '../web/src/lib/ankiExportGuard';

describe('Anki export generation guard', () => {
  test('blocks a second export until the first finishes', () => {
    const guard = createAnkiExportGuard();
    const first = guard.start();
    expect(first).not.toBeNull();
    expect(guard.start()).toBeNull();
    expect(guard.isCurrent(first!)).toBe(true);

    guard.finish(first!);
    const second = guard.start();
    expect(second).not.toBeNull();
    guard.finish(second!);
  });

  test('a song change invalidates old work and lets the new song export', () => {
    const guard = createAnkiExportGuard();
    const oldSong = guard.start();
    expect(oldSong).not.toBeNull();

    guard.reset();
    expect(guard.isCurrent(oldSong!)).toBe(false);

    const newSong = guard.start();
    expect(newSong).not.toBeNull();
    expect(newSong).not.toBe(oldSong);
    expect(guard.isCurrent(newSong!)).toBe(true);
  });

  test('an old export finishing cannot release or update the new generation', () => {
    const guard = createAnkiExportGuard();
    const oldSong = guard.start();
    guard.reset();
    const newSong = guard.start();
    expect(newSong).not.toBeNull();

    guard.finish(oldSong!);
    expect(guard.isCurrent(oldSong!)).toBe(false);
    expect(guard.start()).toBeNull();

    guard.finish(newSong!);
    expect(guard.start()).not.toBeNull();
  });
});
