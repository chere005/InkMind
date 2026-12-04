'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createStore, encodeNative, safeFilename } = require('../src/main/storage.cjs');
const { mkdtemp, readFile, readdir, rm, writeFile } = fs;

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'scriptmind-library-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const { createDocument, createBlock, normalizeDocument } = await import('../src/core/screenplay.mjs');
  const open = () => createStore(root, normalizeDocument);
  const document = createDocument({ title: 'The Crossing', author: 'Scriptwriter', blocks: [createBlock('scene', 'EXT. PIER – NIGHT')] });
  const active = path.join(root, 'Screenplays', `${document.id}.scriptmind`);
  const backup = path.join(root, 'Recovery', `${document.id}.scriptmind`);
  return { root, open, document, active, backup };
}

test('concurrent autosaves retain the latest screenplay and previous complete version', async t => {
  const { open, document, active, backup } = await fixture(t);
  const library = open();
  assert.deepEqual(await library.list(), []);
  const second = { ...document, title: 'The Second Crossing' };
  const third = { ...document, title: 'The Last Crossing' };
  await Promise.all([library.save(document), library.save(second), library.save(third)]);
  const reopened = open();
  assert.deepEqual(await reopened.load(document.id), third);
  assert.deepEqual(JSON.parse(await readFile(active, 'utf8')), third);
  assert.deepEqual(JSON.parse(await readFile(backup, 'utf8')), second);
  const [item] = await reopened.list();
  assert.deepEqual(await reopened.save(third), item);
  assert.deepEqual(await readdir(path.dirname(active)), [`${document.id}.scriptmind`]);
});

test('damaged active documents open from recovery and a subsequent save preserves the recovery copy', async t => {
  const { open, document, active, backup } = await fixture(t);
  const library = open();
  await library.save(document);
  await library.save({ ...document, title: 'Latest draft' });
  await writeFile(active, '{truncated');
  assert.equal((await library.list())[0].recovered, true);
  assert.deepEqual(await library.load(document.id), document);
  const recovered = { ...document, title: 'Recovered draft' };
  await library.save(recovered);
  assert.deepEqual(await library.load(document.id), recovered);
  assert.deepEqual(JSON.parse(await readFile(backup, 'utf8')), document);
  assert.equal((await readdir(path.dirname(backup))).filter(name => name.includes('.damaged-')).length, 1);
});

test('unreadable and newer files stay discoverable and newer files cannot be overwritten', async t => {
  const { open, document, active } = await fixture(t);
  const library = open();
  await library.save(document);
  const future = encodeNative({ ...document, version: 100 });
  await writeFile(active, future);
  assert.equal((await library.list())[0].unreadable, true);
  await assert.rejects(library.load(document.id), /needs a newer version/);
  await assert.rejects(library.save(document), /needs a newer version/);
  assert.equal(await readFile(active, 'utf8'), future);
  await writeFile(active, 'broken file');
  assert.equal((await library.list())[0].unreadable, true);
  await assert.rejects(library.load(document.id), /could not read/);
  await library.save(document);
  assert.deepEqual(await library.load(document.id), document);
});

test('removed screenplays leave a recoverable native copy without reappearing after relaunch', async t => {
  const { open, document } = await fixture(t);
  const library = open();
  await library.save(document);
  const current = { ...document, title: 'A / B: Night' };
  await library.save(current);
  const result = await library.remove(document.id);
  assert.equal(result.removed, true);
  assert.equal(path.basename(path.dirname(result.path)), 'Recently Deleted');
  assert.deepEqual(JSON.parse(await readFile(result.path, 'utf8')), current);
  await assert.rejects(library.save(document), /moved to Recently Deleted/);
  const reopened = open();
  assert.deepEqual(await reopened.list(), []);
  await assert.rejects(reopened.load(document.id), { code: 'ENOENT' });
  assert.deepEqual(await reopened.remove(document.id), { removed: false });
});

test('removing a damaged screenplay leaves the readable recovery version in Recently Deleted', async t => {
  const { root, open, document, active, backup } = await fixture(t);
  const library = open();
  await library.save(document);
  await library.save({ ...document, title: 'Latest draft' });
  await writeFile(active, '{truncated');

  const rename = fs.rename;
  const failDamagedMove = t.mock.method(fs, 'rename', async (source, destination) => {
    if (source === active) throw new Error('The active screenplay is temporarily locked.');
    return rename(source, destination);
  });
  await assert.rejects(library.remove(document.id), /temporarily locked/);
  assert.deepEqual(await library.load(document.id), document);
  assert.deepEqual(await readdir(path.join(root, 'Recently Deleted')), []);
  failDamagedMove.mock.restore();

  const result = await library.remove(document.id);
  assert.deepEqual(JSON.parse(await readFile(result.path, 'utf8')), document);
  assert.equal(path.basename(path.dirname(result.path)), 'Recently Deleted');
  assert.deepEqual(await open().list(), []);
  const damaged = (await readdir(path.dirname(backup))).find(name => name.includes('.damaged-'));
  assert.ok(damaged);
  assert.equal(await readFile(path.join(path.dirname(backup), damaged), 'utf8'), '{truncated');
  assert.deepEqual(JSON.parse(await readFile(backup, 'utf8')), document);
});

test('rejects path-like IDs and makes export filenames portable', async t => {
  const { open, document } = await fixture(t);
  const library = open();
  await assert.rejects(library.load('../screenplay'), /Invalid screenplay ID/);
  await assert.rejects(library.remove('blanks and / separators'), /Invalid screenplay ID/);
  await library.save(document);
  assert.equal((await library.list()).length, 1);
  assert.equal(safeFilename('CON'), 'CON-');
  assert.equal(safeFilename(' ../Graal: The Tale?. '), '-Graal- The Tale-');
  assert.ok(Buffer.byteLength(safeFilename('遅'.repeat(200))) < 190);
});
