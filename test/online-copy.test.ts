import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _setDbForTests } from '../server/db';
import { api } from '../server/routes/api';
import { Db, replicaState } from '../server/sqlite';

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
function replica(written: number, sent: number) {
  const index = Buffer.alloc(32 * 1024);
  index.writeUInt32LE(written, 16);
  writeFileSync(`${path}-shm`, index);
  writeFileSync(`${path}-info`, JSON.stringify({ hash: 1, version: 0, durable_frame_num: sent, generation: 1 }));
}

/** An open replica whose sync leaves the files as `replica` last set them. */
function open(sync: () => void = () => {}): Db {
  const db = new Db(path);
  Object.assign(db, { remote: true, sync });
  return db;
}

test('the counter and the log say which state a replica is in', () => {
  expect(replicaState(path)).toBe('caught up');
  replica(26, 26);
  expect(replicaState(path)).toBe('caught up');
  replica(30, 26);
  expect(replicaState(path)).toBe('behind');
  replica(4, 2479);
  expect(replicaState(path)).toBe('cut off');
});

test('a real log is counted without its rolled-back writes', () => {
  const db = new Db(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA cache_size = 5');
  db.exec('CREATE TABLE t (x)');
  const sent = readFileSync(`${path}-shm`).readUInt32LE(16);
  expect(sent).toBeGreaterThan(0);
  writeFileSync(`${path}-info`, JSON.stringify({ durable_frame_num: sent }));
  const spill = db.transaction(() => {
    for (let i = 0; i < 200; i++) db.prepare('INSERT INTO t VALUES (?)').run('x'.repeat(4000));
    throw new Error('undo');
  });
  expect(spill).toThrow('undo');
  expect(statSync(`${path}-wal`).size).toBeGreaterThan(32 + sent * (4096 + 24));
  expect(replicaState(path)).toBe('caught up');
  db.prepare('INSERT INTO t VALUES (?)').run('kept');
  expect(replicaState(path)).toBe('behind');
  db.close();
});

test('a sync that sent nothing is tried again until it does', () => {
  jest.useFakeTimers();
  replica(30, 26);
  let syncs = 0;
  const db = open(() => {
    if (++syncs === 3) replica(30, 30);
  });
  db.trySync();
  expect(db.behindSince).not.toBeNull();
  jest.advanceTimersByTime(30_000);
  expect(syncs).toBe(2);
  expect(db.behindSince).not.toBeNull();
  jest.advanceTimersByTime(30_000);
  expect(db.behindSince).toBeNull();
  jest.advanceTimersByTime(300_000);
  expect(syncs).toBe(3);
  jest.useRealTimers();
});

test('a replica that was cut off stays so, even once its new log catches the old counter', () => {
  replica(4, 26);
  const db = open();
  db.trySync();
  const since = db.behindSince;
  expect(since).not.toBeNull();
  replica(26, 26);
  db.trySync();
  expect(db.behindSince).toBe(since);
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
