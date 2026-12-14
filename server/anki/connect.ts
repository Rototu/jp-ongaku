import {
  ANKI_ID_FIELD,
  type AnkiExportResult,
  type AnkiModelSpec,
  type AnkiNoteSpec,
  type AnkiPack,
} from './types';

/**
 * AnkiConnect client (https://github.com/FooSoft/anki-connect).
 *
 * Anki desktop exposes a local HTTP endpoint that accepts JSON-RPC style
 * requests (`{ action, version: 6, params }`). Export updates notes in place:
 * the stable jp-ongaku id in a dedicated field finds an existing note, and
 * fields and tags are replaced without touching the deck or the scheduler.
 */

const DEFAULT_URL = 'http://127.0.0.1:8765';
const API_VERSION = 6;
const UNSUPPORTED_ACTION = /unsupported\b.*\baction\b/i;

/** Network or connection failure: Anki is not running, or AnkiConnect is missing. */
export class AnkiUnreachable extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'AnkiUnreachable';
  }
}

/** An AnkiConnect action returned an error. */
export class AnkiError extends Error {
  readonly action: string;

  constructor(action: string, message: string) {
    super(`AnkiConnect action "${action}" failed: ${message}`);
    this.name = 'AnkiError';
    this.action = action;
  }
}

/** The add-on is too old for an action this client needs. */
export class AnkiOutdated extends Error {
  readonly action: string;

  constructor(action: string, message: string) {
    super(
      `AnkiConnect "${action}" is unsupported by this add-on version (${message}). Update the AnkiConnect add-on.`,
    );
    this.name = 'AnkiOutdated';
    this.action = action;
  }
}

/** Minimal response shape, so tests can inject a transport without real HTTP. */
export interface AnkiResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type AnkiTransport = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<AnkiResponse>;

export interface AnkiClientOptions {
  /** Defaults to ANKICONNECT_URL, or http://127.0.0.1:8765. */
  url?: string;
  /** Defaults to globalThis.fetch. */
  transport?: AnkiTransport;
}

interface MultiAction {
  action: string;
  version: typeof API_VERSION;
  params?: Record<string, unknown>;
}

type Reply = { result: unknown; error: unknown };

function toAnkiError(action: string, message: string): Error {
  return UNSUPPORTED_ACTION.test(message)
    ? new AnkiOutdated(action, message)
    : new AnkiError(action, message);
}

function endpoint(opts: AnkiClientOptions): string {
  return opts.url || process.env.ANKICONNECT_URL || DEFAULT_URL;
}

async function invoke(
  action: string,
  params: Record<string, unknown>,
  opts: AnkiClientOptions,
): Promise<unknown> {
  const url = endpoint(opts);
  const transport: AnkiTransport =
    opts.transport ?? globalThis.fetch.bind(globalThis);
  let res: AnkiResponse;
  try {
    res = await transport(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, version: API_VERSION, params }),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new AnkiUnreachable(
      `Could not reach AnkiConnect at ${url}: ${reason}`,
      err,
    );
  }
  if (!res.ok) {
    throw new AnkiUnreachable(
      `AnkiConnect at ${url} responded with HTTP ${res.status}`,
    );
  }

  let reply: unknown;
  try {
    reply = await res.json();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new AnkiError(action, `invalid JSON response: ${reason}`);
  }
  if (
    !reply ||
    typeof reply !== 'object' ||
    Array.isArray(reply) ||
    !('result' in reply) ||
    !('error' in reply)
  ) {
    throw new AnkiUnreachable(
      `The response from ${url} is not from AnkiConnect`,
    );
  }
  const { result, error } = reply as Reply;
  if (error !== null && error !== undefined) {
    throw toAnkiError(action, String(error));
  }
  return result;
}

/**
 * Runs actions in one `multi` request. Every child carries version 6 so its
 * slot is a `{ result, error }` envelope; `multi` is not atomic, so each slot
 * is checked before the caller sees any results.
 */
async function invokeMulti(
  actions: MultiAction[],
  opts: AnkiClientOptions,
): Promise<unknown[]> {
  if (actions.length === 0) return [];
  const results = await invoke('multi', { actions }, opts);
  if (!Array.isArray(results)) {
    throw new AnkiError('multi', 'expected an array result');
  }
  if (results.length !== actions.length) {
    throw new AnkiError(
      'multi',
      `expected ${actions.length} results, got ${results.length}`,
    );
  }
  return actions.map((action, index) => {
    const slot = results[index];
    if (
      !slot ||
      typeof slot !== 'object' ||
      Array.isArray(slot) ||
      !('result' in slot) ||
      !('error' in slot)
    ) {
      throw new AnkiError(action.action, 'malformed multi result slot');
    }
    const { result, error } = slot as Reply;
    if (error !== null && error !== undefined) {
      throw toAnkiError(action.action, String(error));
    }
    return result;
  });
}

function multi(action: string, params: Record<string, unknown>): MultiAction {
  return { action, version: API_VERSION, params };
}

/**
 * Escapes Anki search syntax so an id is matched literally inside a quoted
 * field query. Backslashes, quotes, wildcards, underscores and colons all
 * carry meaning or need escaping in Anki's search parser.
 */
export function escapeSearchValue(value: string): string {
  return value.replace(/[\\"*_:]/g, (ch) => `\\${ch}`);
}

function modelPayload(spec: AnkiModelSpec, fields: string[]) {
  return {
    modelName: spec.name,
    inOrderFields: fields,
    css: spec.css,
    isCloze: false,
    cardTemplates: spec.templates.map((t) => ({
      Name: t.name,
      Front: t.front,
      Back: t.back,
    })),
  };
}

async function ensureModels(
  specs: AnkiModelSpec[],
  opts: AnkiClientOptions,
): Promise<void> {
  const names = await invoke('modelNames', {}, opts);
  const existing = new Set(Array.isArray(names) ? (names as string[]) : []);

  for (const spec of specs) {
    if (!existing.has(spec.name)) {
      await invoke('createModel', modelPayload(spec, spec.fields), opts);
      continue;
    }

    const current = await invoke(
      'modelFieldNames',
      { modelName: spec.name },
      opts,
    );
    const present = new Set(
      Array.isArray(current) ? (current as string[]) : [],
    );
    // Fields are only ever appended, never removed or renamed. Field adds must
    // land before the template update, since templates may reference them.
    for (const field of spec.fields) {
      if (present.has(field)) continue;
      await invoke(
        'modelFieldAdd',
        { modelName: spec.name, fieldName: field },
        opts,
      );
    }

    await invoke(
      'updateModelTemplates',
      {
        model: {
          name: spec.name,
          templates: Object.fromEntries(
            spec.templates.map((t) => [
              t.name,
              { Front: t.front, Back: t.back },
            ]),
          ),
        },
      },
      opts,
    );
    await invoke(
      'updateModelStyling',
      { model: { name: spec.name, css: spec.css } },
      opts,
    );
  }
}

async function ensureDecks(
  decks: string[],
  opts: AnkiClientOptions,
): Promise<void> {
  await invokeMulti(
    decks.map((deck) => multi('createDeck', { deck })),
    opts,
  );
}

async function findNoteIds(
  notes: AnkiNoteSpec[],
  opts: AnkiClientOptions,
): Promise<number[][]> {
  const results = await invokeMulti(
    notes.map((note) =>
      multi('findNotes', {
        query: `${ANKI_ID_FIELD}:"${escapeSearchValue(note.id)}"`,
      }),
    ),
    opts,
  );
  return results.map((result) => {
    if (!Array.isArray(result)) {
      throw new AnkiError('findNotes', 'expected an array of note ids');
    }
    return result as number[];
  });
}

async function updateExisting(
  entries: { note: AnkiNoteSpec; ids: number[] }[],
  opts: AnkiClientOptions,
): Promise<void> {
  const actions: MultiAction[] = [];
  for (const { note, ids } of entries) {
    for (const id of ids) {
      actions.push(
        multi('updateNoteFields', {
          note: { id, fields: note.fields },
        }),
      );
    }
    if (note.tags.length > 0) {
      actions.push(
        multi('addTags', {
          notes: ids,
          tags: note.tags.join(' '),
        }),
      );
    }
  }
  await invokeMulti(actions, opts);
}

async function addNew(
  notes: AnkiNoteSpec[],
  opts: AnkiClientOptions,
): Promise<void> {
  const result = await invoke(
    'addNotes',
    {
      notes: notes.map((note) => ({
        deckName: note.deck,
        modelName: note.model,
        fields: { ...note.fields, [ANKI_ID_FIELD]: note.id },
        tags: note.tags,
        options: { allowDuplicate: false },
      })),
    },
    opts,
  );
  if (!Array.isArray(result)) {
    throw new AnkiError('addNotes', 'expected an array of note ids');
  }
  const failed = notes.filter((_, index) => result[index] == null);
  if (failed.length > 0) {
    throw new AnkiError(
      'addNotes',
      `failed to add notes: ${failed.map((n) => n.id).join(', ')}`,
    );
  }
}

/**
 * Exports a pack to Anki: ensures models and decks exist, updates found notes
 * in place, and adds the rest. Scheduling is left entirely to Anki.
 */
export async function exportPack(
  pack: AnkiPack,
  opts: AnkiClientOptions = {},
): Promise<AnkiExportResult> {
  const version = await invoke('version', {}, opts);
  const numericVersion = typeof version === 'number' ? version : Number(version);
  if (!Number.isFinite(numericVersion) || numericVersion < API_VERSION) {
    throw new AnkiOutdated(
      'version',
      `got ${String(version)}, need at least ${API_VERSION}`,
    );
  }

  await ensureModels(pack.models, opts);

  const decks = [...new Set(pack.notes.map((note) => note.deck))].sort();
  await ensureDecks(decks, opts);

  const found = await findNoteIds(pack.notes, opts);

  const existing: { note: AnkiNoteSpec; ids: number[] }[] = [];
  const fresh: AnkiNoteSpec[] = [];
  pack.notes.forEach((note, index) => {
    const ids = found[index];
    if (ids.length > 0) existing.push({ note, ids });
    else fresh.push(note);
  });

  await updateExisting(existing, opts);
  if (fresh.length > 0) await addNew(fresh, opts);

  return {
    added: fresh.length,
    updated: existing.length,
    decks,
  };
}

/** Cheap ping for the UI: true when AnkiConnect answers at all. */
export async function ankiReachable(
  opts: AnkiClientOptions = {},
): Promise<boolean> {
  try {
    await invoke('version', {}, opts);
    return true;
  } catch {
    return false;
  }
}
