/**
 * What the user did, on its way to the server.
 *
 * Everything is written to storage before it is sent, and leaves only once the
 * server has it, so a dropped connection or a closed tab loses nothing. An item
 * may be sent more than once, because a reply can get lost too; its id lets the
 * server count it once.
 */
export interface Outgoing {
  id: string;
  /** When it happened, by this device's clock. */
  at: number;
  /** Items for one card arrive in the order they were made. */
  cardId: number;
  path: string;
  body: Record<string, unknown>;
}

/**
 * `sent` and `refused` are final. `failed` means the server is there but could
 * not take this one yet, `unreachable` that nothing would get through.
 */
export type Outcome = 'sent' | 'refused' | 'failed' | 'unreachable';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

const KEY = 'ongaku.outbox';
const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 30_000;

/** `crypto.randomUUID` is missing here: the phone loads the app over plain http. */
function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createOutbox(
  send: (item: Outgoing) => Promise<Outcome>,
  storage: () => Storage = () => globalThis.localStorage,
) {
  /** Stands in for storage when the browser refuses to write, until it accepts again. */
  let unsaved: Outgoing[] | null = null;
  let running: Promise<boolean> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  /** Items left behind by the last attempt. Zero while things are simply on their way. */
  let waiting = 0;
  const onWaiting = new Set<() => void>();
  const onSent = new Set<() => void>();

  // Always from storage, never a copy in memory: another tab may have changed it.
  function read(): Outgoing[] {
    if (unsaved) return unsaved;
    try {
      const items: unknown = JSON.parse(storage().getItem(KEY) ?? '[]');
      return Array.isArray(items) ? items : [];
    } catch {
      return [];
    }
  }

  function write(items: Outgoing[]) {
    try {
      storage().setItem(KEY, JSON.stringify(items));
      unsaved = null;
    } catch {
      unsaved = items;
    }
  }

  function setWaiting(next: number) {
    if (next === waiting) return;
    waiting = next;
    onWaiting.forEach((tell) => tell());
  }

  async function run(): Promise<boolean> {
    clearTimeout(timer);
    const tried = new Set<string>();
    const stuckCards = new Set<number>();
    let sent = false;
    let reachable = true;
    for (;;) {
      const item = read().find((i) => !tried.has(i.id) && !stuckCards.has(i.cardId));
      if (!item) break;
      tried.add(item.id);
      const outcome = await send(item);
      if (outcome === 'unreachable') {
        reachable = false;
        break;
      }
      if (outcome === 'failed') {
        stuckCards.add(item.cardId);
        continue;
      }
      write(read().filter((i) => i.id !== item.id));
      sent ||= outcome === 'sent';
    }
    const left = read().length;
    if (left > 0) {
      timer = setTimeout(() => void flush(), retryMs);
      retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
    } else {
      retryMs = FIRST_RETRY_MS;
    }
    // Cleared before anyone is told, so a listener that adds or flushes starts a new run.
    running = null;
    setWaiting(left);
    if (sent) onSent.forEach((tell) => tell());
    return reachable;
  }

  /** Sends what is waiting. Resolves to whether the server could be reached, as far as this showed. */
  function flush(): Promise<boolean> {
    if (!running && read().length === 0) {
      setWaiting(0);
      return Promise.resolve(true);
    }
    return (running ??= run());
  }

  function listen(to: Set<() => void>, tell: () => void) {
    to.add(tell);
    return () => void to.delete(tell);
  }

  return {
    add(cardId: number, path: string, body: Record<string, unknown>) {
      write([...read(), { id: newId(), at: Date.now(), cardId, path, body }]);
      if (waiting > 0) setWaiting(read().length);
      void flush();
    },
    flush,
    waiting: () => waiting,
    onWaiting: (tell: () => void) => listen(onWaiting, tell),
    onSent: (tell: () => void) => listen(onSent, tell),
    /** Sends what an earlier visit left behind, and tries again whenever the connection may be back. */
    start() {
      const retry = () => {
        retryMs = FIRST_RETRY_MS;
        void flush();
      };
      window.addEventListener('online', retry);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') retry();
      });
      retry();
    },
  };
}
