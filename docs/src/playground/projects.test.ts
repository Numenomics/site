import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { openProjects, type Project } from './projects.ts';

const project = (id: string, updated: number, more: Partial<Project> = {}): Project => ({
  id,
  name: id,
  source: 'model m() {}',
  data: '{}',
  settings: { sampler: 'nuts', chains: 12, warmup: 1000, draws: 4000, seed: 7 },
  updated,
  ...more,
});

const encodings = { dims: { School: ['A', 'B'] }, variables: { school: ['A', 'B'] } };

test('projects survive a reload, with the last saved first', async () => {
  const disk = new IDBFactory();
  const first = await openProjects(() => disk);
  await first!.save(project('a', 1, { encodings }));
  await first!.save(project('b', 2));
  const later = await openProjects(() => disk);
  assert.deepEqual((await later!.list()).map((p) => p.id), ['b', 'a']);
  assert.deepEqual((await later!.list())[1], project('a', 1, { encodings }));
});

test('saving again replaces a project, and delete removes only that one', async () => {
  const disk = new IDBFactory();
  const store = (await openProjects(() => disk))!;
  await store.save(project('a', 1));
  await store.save(project('b', 2));
  await store.save(project('a', 3, { name: 'renamed' }));
  assert.deepEqual((await store.list()).map((p) => p.name), ['renamed', 'b']);
  await store.remove('a');
  assert.deepEqual((await store.list()).map((p) => p.name), ['b']);
});

test('blocked storage gives null instead of an error', async () => {
  assert.equal(await openProjects(() => undefined), null);
  assert.equal(
    await openProjects(() => {
      throw new DOMException('denied', 'SecurityError');
    }),
    null,
  );
  const refuses = {
    open() {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.({} as Event));
      return request;
    },
  } as unknown as IDBFactory;
  assert.equal(await openProjects(() => refuses), null);
});
