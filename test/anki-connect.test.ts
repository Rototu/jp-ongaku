import { describe, expect, test } from 'bun:test';
import {
  AnkiError,
  AnkiOutdated,
  AnkiUnreachable,
  ankiReachable,
  escapeSearchValue,
  exportPack,
  type AnkiTransport,
} from '../server/anki/connect';
import {
  ANKI_ID_FIELD,
  ANKI_TAG,
  type AnkiModelSpec,
  type AnkiNoteSpec,
  type AnkiPack,
} from '../server/anki/types';

interface Recorded {
  action: string;
  version?: unknown;
  params: Record<string, unknown>;
  url?: string;
}

interface FakeModel {
  fields: string[];
  css: string;
  templates: Record<string, { Front: string; Back: string }>;
}

interface FakeNote {
  id: number;
  deck: string;
  model: string;
  fields: Record<string, string>;
  tags: string[];
}

interface FakeOptions {
  state?: {
    models?: Record<string, FakeModel>;
    decks?: string[];
    notes?: FakeNote[];
  };
  actionErrors?: Record<string, string>;
  nthActionErrors?: Record<string, Record<number, string>>;
  rawReplies?: Record<string, unknown>;
  addNotesFailures?: number[];
  version?: number;
  networkError?: string;
}

const ok = (result: unknown) => ({ result, error: null as string | null });
const err = (error: string) => ({ result: null as unknown, error });

function unescapeSearch(value: string): string {
  return value.replace(/\\(.)/g, '$1');
}

/**
 * A small in-memory AnkiConnect: enough to exercise every action exportPack
 * uses, recording each top-level request and answering `multi` with nested
 * version-6 envelopes.
 */
function fakeAnki(opts: FakeOptions = {}) {
  const state = {
    models: structuredClone(opts.state?.models ?? {}),
    decks: [...(opts.state?.decks ?? [])],
    notes: structuredClone(opts.state?.notes ?? []),
  };
  let nextNoteId = 5000;
  const calls: Recorded[] = [];
  const seen: Record<string, number> = {};

  const handle = (req: Recorded) => {
    const action = req.action;
    const p = req.params ?? {};
    const occurrence = seen[action] ?? 0;
    seen[action] = occurrence + 1;
    if (opts.actionErrors?.[action]) {
      return err(opts.actionErrors[action]);
    }
    const nthError = opts.nthActionErrors?.[action]?.[occurrence];
    if (nthError) return err(nthError);

    switch (action) {
      case 'version':
        return ok(opts.version ?? 6);
      case 'modelNames':
        return ok(Object.keys(state.models));
      case 'createModel': {
        const templates: Record<string, { Front: string; Back: string }> = {};
        for (const t of p.cardTemplates as {
          Name: string;
          Front: string;
          Back: string;
        }[]) {
          templates[t.Name] = { Front: t.Front, Back: t.Back };
        }
        state.models[String(p.modelName)] = {
          fields: [...(p.inOrderFields as string[])],
          css: String(p.css ?? ''),
          templates,
        };
        return ok(null);
      }
      case 'modelFieldNames': {
        const model = state.models[String(p.modelName)];
        if (!model) return err(`model was not found: ${String(p.modelName)}`);
        return ok([...model.fields]);
      }
      case 'modelFieldAdd': {
        const model = state.models[String(p.modelName)];
        if (!model) return err(`model was not found: ${String(p.modelName)}`);
        const field = String(p.fieldName);
        if (typeof p.index === 'number') model.fields.splice(p.index, 0, field);
        else model.fields.push(field);
        return ok(null);
      }
      case 'updateModelTemplates': {
        const patch = p.model as {
          name: string;
          templates: Record<string, { Front: string; Back: string }>;
        };
        const model = state.models[patch.name];
        if (!model) return err(`model was not found: ${patch.name}`);
        for (const [name, template] of Object.entries(patch.templates)) {
          if (Object.hasOwn(model.templates, name)) {
            model.templates[name] = structuredClone(template);
          }
        }
        return ok(null);
      }
      case 'updateModelStyling': {
        const patch = p.model as { name: string; css: string };
        const model = state.models[patch.name];
        if (!model) return err(`model was not found: ${patch.name}`);
        model.css = patch.css;
        return ok(null);
      }
      case 'createDeck': {
        const deck = String(p.deck);
        if (!state.decks.includes(deck)) state.decks.push(deck);
        return ok(1);
      }
      case 'findNotes': {
        const match = /^jpOngakuId:"(.*)"$/.exec(String(p.query));
        if (!match) return err('invalid query');
        const id = unescapeSearch(match[1]);
        return ok(
          state.notes
            .filter((note) => note.fields[ANKI_ID_FIELD] === id)
            .map((note) => note.id),
        );
      }
      case 'updateNoteFields': {
        const patch = p.note as { id: number; fields: Record<string, string> };
        const note = state.notes.find((n) => n.id === patch.id);
        if (!note) return err('note was not found');
        Object.assign(note.fields, patch.fields);
        return ok(null);
      }
      case 'addTags': {
        const ids = p.notes as number[];
        const tags = String(p.tags).split(/\s+/).filter(Boolean);
        for (const id of ids) {
          const note = state.notes.find((n) => n.id === id);
          if (!note) return err('note was not found');
          for (const tag of tags) {
            if (!note.tags.includes(tag)) note.tags.push(tag);
          }
        }
        return ok(null);
      }
      case 'addNotes': {
        const input = p.notes as {
          deckName: string;
          modelName: string;
          fields: Record<string, string>;
          tags?: string[];
        }[];
        const result = input.map((note, index) => {
          if (opts.addNotesFailures?.includes(index)) return null;
          const id = nextNoteId++;
          state.notes.push({
            id,
            deck: note.deckName,
            model: note.modelName,
            fields: { ...note.fields },
            tags: [...(note.tags ?? [])],
          });
          return id;
        });
        return ok(result);
      }
      default:
        return err(`unsupported action: ${action}`);
    }
  };

  const transport: AnkiTransport = async (url, init) => {
    if (opts.networkError) throw new Error(opts.networkError);
    const request = JSON.parse(init.body) as Recorded;
    calls.push({ ...request, url });
    if (Object.hasOwn(opts.rawReplies ?? {}, request.action)) {
      return Response.json(opts.rawReplies![request.action]);
    }
    if (request.action === 'multi') {
      const nested = (request.params.actions ?? []) as Recorded[];
      const slots = nested.map((child) => handle(child));
      return Response.json({ result: slots, error: null });
    }
    return Response.json(handle(request));
  };

  return { state, calls, transport };
}

const VOCAB_MODEL: AnkiModelSpec = {
  name: 'jp-ongaku Vocab',
  fields: [ANKI_ID_FIELD, 'Expression', 'Reading', 'Meaning'],
  css: '.card { font-family: "Yu Gothic"; }',
  templates: [
    {
      name: 'Recognition',
      front: '{{Expression}}',
      back: '{{Reading}}<br>{{Meaning}}',
    },
  ],
};

const NOTE_A: AnkiNoteSpec = {
  id: 'vocab-42-abcdef123456',
  deck: 'jp-ongaku::Song::Vocab',
  model: VOCAB_MODEL.name,
  fields: {
    Expression: '夜に駆ける',
    Reading: 'よるにかける',
    Meaning: 'to run into the night',
  },
  tags: [ANKI_TAG, 'jp-ongaku::song-42'],
};

const NOTE_B: AnkiNoteSpec = {
  id: 'vocab-7-0123456789ab',
  deck: 'jp-ongaku::Other::Vocab',
  model: VOCAB_MODEL.name,
  fields: {
    Expression: '紅蓮華',
    Reading: 'ぐれんげ',
    Meaning: 'crimson lotus',
  },
  tags: [ANKI_TAG, 'jp-ongaku::song-7'],
};

const packOf = (notes: AnkiNoteSpec[]): AnkiPack => ({
  models: [VOCAB_MODEL],
  notes,
});

function expectVersionSix(calls: Recorded[]) {
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    expect(call.version).toBe(6);
    if (call.action === 'multi') {
      const nested = call.params.actions as Recorded[];
      for (const child of nested) {
        expect(child.version).toBe(6);
      }
    }
  }
}

function nestedActions(call: Recorded): Recorded[] {
  return (call.params.actions ?? []) as Recorded[];
}

describe('anki connect client', () => {
  test('first export creates the model, decks and notes', async () => {
    const { state, calls, transport } = fakeAnki();

    const result = await exportPack(packOf([NOTE_A, NOTE_B]), { transport });

    expect(result).toEqual({
      added: 2,
      updated: 0,
      decks: ['jp-ongaku::Other::Vocab', 'jp-ongaku::Song::Vocab'],
    });
    expect(calls.map((c) => c.action)).toEqual([
      'version',
      'modelNames',
      'createModel',
      'multi',
      'multi',
      'addNotes',
    ]);
    expectVersionSix(calls);

    expect(state.models[VOCAB_MODEL.name]).toEqual({
      fields: VOCAB_MODEL.fields,
      css: VOCAB_MODEL.css,
      templates: {
        Recognition: {
          Front: '{{Expression}}',
          Back: '{{Reading}}<br>{{Meaning}}',
        },
      },
    });
    expect(state.decks).toEqual([
      'jp-ongaku::Other::Vocab',
      'jp-ongaku::Song::Vocab',
    ]);

    const deckMulti = calls.find(
      (c) => c.action === 'multi' && nestedActions(c)[0]?.action === 'createDeck',
    )!;
    expect(nestedActions(deckMulti).map((a) => a.params.deck)).toEqual([
      'jp-ongaku::Other::Vocab',
      'jp-ongaku::Song::Vocab',
    ]);

    const findMulti = calls.find(
      (c) => c.action === 'multi' && nestedActions(c)[0]?.action === 'findNotes',
    )!;
    expect(nestedActions(findMulti).map((a) => a.params.query)).toEqual([
      `jpOngakuId:"${NOTE_A.id}"`,
      `jpOngakuId:"${NOTE_B.id}"`,
    ]);

    const addCall = calls.find((c) => c.action === 'addNotes')!;
    expect(addCall.params).toEqual({
      notes: [NOTE_A, NOTE_B].map((note) => ({
        deckName: note.deck,
        modelName: note.model,
        fields: { ...note.fields, [ANKI_ID_FIELD]: note.id },
        tags: note.tags,
        options: { allowDuplicate: false },
      })),
    });
  });

  test('re-export updates fields and tags in place without adding or moving', async () => {
    const { state, calls, transport } = fakeAnki();
    await exportPack(packOf([NOTE_A]), { transport });
    calls.length = 0;

    const changed: AnkiNoteSpec = {
      ...NOTE_A,
      fields: { ...NOTE_A.fields, Meaning: 'to run at night' },
      tags: [ANKI_TAG, 'jp-ongaku::song-42', 'jp-ongaku::edited'],
    };
    const result = await exportPack(packOf([changed]), { transport });

    expect(result).toEqual({
      added: 0,
      updated: 1,
      decks: [NOTE_A.deck],
    });
    expect(calls.some((c) => c.action === 'addNotes')).toBe(false);
    expect(calls.some((c) => c.action === 'changeDeck')).toBe(false);

    const updateMulti = calls.find(
      (c) =>
        c.action === 'multi' &&
        nestedActions(c).some((a) => a.action === 'updateNoteFields'),
    )!;
    expect(nestedActions(updateMulti)).toEqual([
      {
        action: 'updateNoteFields',
        version: 6,
        params: { note: { id: 5000, fields: changed.fields } },
      },
      {
        action: 'addTags',
        version: 6,
        params: {
          notes: [5000],
          tags: `${ANKI_TAG} jp-ongaku::song-42 jp-ongaku::edited`,
        },
      },
    ]);

    const note = state.notes[0];
    expect(note.deck).toBe(NOTE_A.deck);
    expect(note.fields).toEqual({
      [ANKI_ID_FIELD]: NOTE_A.id,
      ...changed.fields,
    });
    expect(note.tags).toEqual(changed.tags);
  });

  test('a mix of found and new notes updates the old and adds only the new', async () => {
    const { calls, transport } = fakeAnki();
    await exportPack(packOf([NOTE_A]), { transport });
    calls.length = 0;

    const result = await exportPack(packOf([NOTE_A, NOTE_B]), { transport });

    expect(result).toEqual({
      added: 1,
      updated: 1,
      decks: ['jp-ongaku::Other::Vocab', 'jp-ongaku::Song::Vocab'],
    });
    const updateMulti = calls.find(
      (c) =>
        c.action === 'multi' &&
        nestedActions(c).some((a) => a.action === 'updateNoteFields'),
    )!;
    expect(nestedActions(updateMulti).map((a) => a.action)).toEqual([
      'updateNoteFields',
      'addTags',
    ]);
    const addCall = calls.find((c) => c.action === 'addNotes')!;
    const added = addCall.params.notes as { fields: Record<string, string> }[];
    expect(added).toHaveLength(1);
    expect(added[0].fields[ANKI_ID_FIELD]).toBe(NOTE_B.id);
  });

  test('an existing model gets missing fields before its template update', async () => {
    const { state, calls, transport } = fakeAnki({
      state: {
        models: {
          [VOCAB_MODEL.name]: {
            fields: [ANKI_ID_FIELD, 'Expression', 'Legacy'],
            css: '',
            templates: {
              Recognition: { Front: '{{Expression}}', Back: 'old back' },
            },
          },
        },
        decks: [],
        notes: [],
      },
    });

    await exportPack(packOf([NOTE_A]), { transport });

    const actions = calls.map((c) => c.action);
    expect(actions).not.toContain('createModel');

    const addFields = calls.filter((c) => c.action === 'modelFieldAdd');
    expect(addFields.map((c) => c.params.fieldName)).toEqual([
      'Reading',
      'Meaning',
    ]);
    expect(actions.lastIndexOf('modelFieldAdd')).toBeLessThan(
      actions.indexOf('updateModelTemplates'),
    );
    expect(actions.indexOf('updateModelTemplates')).toBeLessThan(
      actions.indexOf('updateModelStyling'),
    );
    expect(state.models[VOCAB_MODEL.name].fields).toEqual([
      ANKI_ID_FIELD,
      'Expression',
      'Legacy',
      'Reading',
      'Meaning',
    ]);

    const templatesCall = calls.find(
      (c) => c.action === 'updateModelTemplates',
    )!;
    expect(templatesCall.params).toEqual({
      model: {
        name: VOCAB_MODEL.name,
        templates: {
          Recognition: {
            Front: '{{Expression}}',
            Back: '{{Reading}}<br>{{Meaning}}',
          },
        },
      },
    });
    const stylingCall = calls.find((c) => c.action === 'updateModelStyling')!;
    expect(stylingCall.params).toEqual({
      model: { name: VOCAB_MODEL.name, css: VOCAB_MODEL.css },
    });
  });

  test('a multi slot error raises AnkiError with the action and message', async () => {
    const { transport } = fakeAnki({
      actionErrors: { findNotes: 'collection is busy' },
    });

    try {
      await exportPack(packOf([NOTE_A]), { transport });
      throw new Error('expected exportPack to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnkiError);
      expect((error as AnkiError).action).toBe('findNotes');
      expect((error as Error).message).toContain('findNotes');
      expect((error as Error).message).toContain('collection is busy');
    }
  });

  test('an unsupported action raises AnkiOutdated', async () => {
    const { transport } = fakeAnki({
      actionErrors: { createModel: 'unsupported action: createModel' },
    });

    try {
      await exportPack(packOf([NOTE_A]), { transport });
      throw new Error('expected exportPack to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnkiOutdated);
      expect((error as Error).message).toContain('Update the AnkiConnect add-on');
    }
  });

  test('a multi slot partial failure raises AnkiError', async () => {
    const { transport } = fakeAnki({
      nthActionErrors: { findNotes: { 1: 'note search failed' } },
    });

    try {
      await exportPack(packOf([NOTE_A, NOTE_B]), { transport });
      throw new Error('expected exportPack to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnkiError);
      expect((error as AnkiError).action).toBe('findNotes');
      expect((error as Error).message).toContain('note search failed');
    }
  });

  test('an unsupported action inside multi raises AnkiOutdated', async () => {
    const { transport } = fakeAnki({
      actionErrors: { findNotes: 'unsupported action: findNotes' },
    });

    try {
      await exportPack(packOf([NOTE_A]), { transport });
      throw new Error('expected exportPack to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnkiOutdated);
      expect((error as AnkiOutdated).action).toBe('findNotes');
      expect((error as Error).message).toContain('Update the AnkiConnect add-on');
    }
  });

  test('a version below 6 raises AnkiOutdated', async () => {
    const { transport } = fakeAnki({ version: 5 });
    await expect(exportPack(packOf([NOTE_A]), { transport })).rejects.toBeInstanceOf(
      AnkiOutdated,
    );
  });

  test('malformed or truncated multi replies raise AnkiError', async () => {
    const malformed = [
      [],
      [null],
      [42],
      [{ result: null }],
    ];
    for (const result of malformed) {
      const { transport } = fakeAnki({
        rawReplies: { multi: { result, error: null } },
      });
      await expect(
        exportPack(packOf([NOTE_A]), { transport }),
      ).rejects.toBeInstanceOf(AnkiError);
    }
  });

  test('a non-AnkiConnect reply raises AnkiUnreachable and pings false', async () => {
    for (const body of [{}, [], { result: 6 }]) {
      const transport: AnkiTransport = async () => Response.json(body);
      try {
        await exportPack(packOf([NOTE_A]), { transport });
        throw new Error('expected exportPack to fail');
      } catch (error) {
        expect(error).toBeInstanceOf(AnkiUnreachable);
        expect((error as Error).message).toContain('not from AnkiConnect');
      }
      expect(await ankiReachable({ transport })).toBe(false);
    }
  });

  test('defaults to 127.0.0.1:8765 and honors ANKICONNECT_URL', async () => {
    const previous = process.env.ANKICONNECT_URL;
    try {
      delete process.env.ANKICONNECT_URL;
      const byDefault = fakeAnki();
      await ankiReachable({ transport: byDefault.transport });
      expect(byDefault.calls[0].url).toBe('http://127.0.0.1:8765');

      process.env.ANKICONNECT_URL = 'http://127.0.0.1:9999';
      const overridden = fakeAnki();
      await ankiReachable({ transport: overridden.transport });
      expect(overridden.calls[0].url).toBe('http://127.0.0.1:9999');
    } finally {
      if (previous === undefined) delete process.env.ANKICONNECT_URL;
      else process.env.ANKICONNECT_URL = previous;
    }
  });

  test('a found note with no tags updates fields without addTags', async () => {
    const { calls, transport } = fakeAnki();
    await exportPack(packOf([NOTE_A]), { transport });
    calls.length = 0;

    const untagged: AnkiNoteSpec = { ...NOTE_A, tags: [] };
    await exportPack(packOf([untagged]), { transport });

    const updateMulti = calls.find(
      (c) =>
        c.action === 'multi' &&
        nestedActions(c).some((a) => a.action === 'updateNoteFields'),
    )!;
    expect(nestedActions(updateMulti).map((a) => a.action)).toEqual([
      'updateNoteFields',
    ]);
  });

  test('a network failure raises AnkiUnreachable', async () => {
    const { transport } = fakeAnki({
      networkError: 'connect ECONNREFUSED 127.0.0.1:8765',
    });

    await expect(exportPack(packOf([NOTE_A]), { transport })).rejects.toBeInstanceOf(
      AnkiUnreachable,
    );
    expect(await ankiReachable({ transport })).toBe(false);
  });

  test('ankiReachable reports true when AnkiConnect answers', async () => {
    const { transport } = fakeAnki();
    expect(await ankiReachable({ transport })).toBe(true);
  });

  test('a null addNotes slot raises AnkiError naming the failing ids', async () => {
    const { transport } = fakeAnki({ addNotesFailures: [1] });

    try {
      await exportPack(packOf([NOTE_A, NOTE_B]), { transport });
      throw new Error('expected exportPack to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AnkiError);
      expect((error as Error).message).toContain(NOTE_B.id);
    }
  });

  test('every request and nested multi action carries version 6', async () => {
    const { calls, transport } = fakeAnki();
    await exportPack(packOf([NOTE_A]), { transport });
    await exportPack(packOf([NOTE_A, NOTE_B]), { transport });
    expectVersionSix(calls);
  });

  test('escapeSearchValue escapes search syntax characters', () => {
    expect(escapeSearchValue('')).toBe('');
    expect(escapeSearchValue('vocab-42-abcdef123456')).toBe(
      'vocab-42-abcdef123456',
    );
    expect(escapeSearchValue('a\\b')).toBe('a\\\\b');
    expect(escapeSearchValue('a"b')).toBe('a\\"b');
    expect(escapeSearchValue('a*b')).toBe('a\\*b');
    expect(escapeSearchValue('a_b')).toBe('a\\_b');
    expect(escapeSearchValue('a:b')).toBe('a\\:b');
    expect(escapeSearchValue('\\"*_:')).toBe(
      ['\\\\', '\\"', '\\*', '\\_', '\\:'].join(''),
    );
  });
});
