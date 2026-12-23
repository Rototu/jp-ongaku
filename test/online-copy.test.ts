import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _setDbForTests } from '../server/db';
import { api } from '../server/routes/api';
import { Db, replicaCaughtUp } from '../server/sqlite';

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'online-copy-'));
  path = join(dir, 'replica.db');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  _setDbForTests(null);
});

/** A replica on disk with `written` frames in its log, of which it says `sent` went up. */
function replica(written: number, sent: number, pageSize = 4096) {
  const log = Buffer.alloc(32 + written * (pageSize + 24));
  log.writeUInt32BE(pageSize, 8);
  writeFileSync(`${path}-wal`, log);
  writeFileSync(`${path}-info`, JSON.stringify({ hash: 1, version: 0, durable_frame_num: sent, generation: 1 }));
}

test('a replica that sent every frame it wrote is caught up', () => {
  replica(26, 26);
  expect(replicaCaughtUp(path)).toBe(true);
  replica(3, 3, 1024);
  expect(replicaCaughtUp(path)).toBe(true);
  expect(replicaCaughtUp(join(dir, 'brand-new.db'))).toBe(true);
});

test('a log that was folded away while the counter stayed is not', () => {
  replica(4, 2479);
  expect(replicaCaughtUp(path)).toBe(false);
  writeFileSync(`${path}-wal`, '');
  expect(replicaCaughtUp(path)).toBe(false);
});

test('frames that never went up are not', () => {
  replica(30, 26);
  expect(replicaCaughtUp(path)).toBe(false);
});

test('health reports a gap once it has lasted, and nothing for a local database', async () => {
  const behind = async () => (await (await api.request('/health')).json()).onlineCopy;
  const db = new Db(':memory:');
  _setDbForTests(db);
  expect(await behind()).toBeNull();

  Object.assign(db, { remote: true });
  expect(await behind()).toEqual({ behindMinutes: 0 });
  db.behindSince = new Date(Date.now() - 2 * 60_000);
  expect(await behind()).toEqual({ behindMinutes: 0 });
  db.behindSince = new Date(Date.now() - 90 * 60_000);
  expect(await behind()).toEqual({ behindMinutes: 90 });
  Object.assign(db, { remote: false });
});
