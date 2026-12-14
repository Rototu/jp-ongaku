/**
 * Generation gate for an on-demand Anki export.
 *
 * A slow request must never write state for a song the user has already left,
 * block that new song's export, or update a component after unmount. `reset`
 * moves to a new generation and drops the active lock; `start` claims the
 * current generation unless one is already running.
 */
export interface AnkiExportGuard {
  reset(): void;
  start(): number | null;
  isCurrent(token: number): boolean;
  finish(token: number): void;
}

export function createAnkiExportGuard(): AnkiExportGuard {
  let generation = 0;
  let active = false;

  return {
    reset() {
      generation += 1;
      active = false;
    },
    start() {
      if (active) return null;
      active = true;
      return generation;
    },
    isCurrent(token) {
      return token === generation;
    },
    finish(token) {
      if (token !== generation) return;
      active = false;
    },
  };
}
