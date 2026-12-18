'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createStore, safeFilename } = require('../src/main/storage.cjs');
const { mkdtemp, readFile, readdir, rm, writeFile } = fs;

async function fixture(t) {
  const root = await mkdtemp(path.join(process.env.KINO_MIND_FIXTURES || tmpdir(), 'kinomind-library-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const core = await import('../src/core/screenplay.mjs');
  const pair = await import('../src/core/fountain-pair.mjs');
  const open = () => createStore(root, { ...core, ...pair });
  const document = core.createDocument({
    title: 'The Crossing', author: 'Scriptwriter',
    blocks: [
      core.createBlock('scene', 'EXT. PIER – NIGHT'),
      core.createBlock('timestamp', '00:02:14'),
      core.createBlock('shot', 'CLOSE ON THE LANTERN'),
      core.createBlock('note', 'Let the lamp go out early.'),
      core.createBlock('action'),
    ],
  });
  const active = files(path.join(root, 'Screenplays'), document.id);
  const backup = files(path.join(root, 'Recovery'), document.id);
  return { root, open, document, active, backup, ...pair };
}

function files(directory, stem) {
  return { fountain: path.join(directory, stem + '.fountain'), metadata: path.join(directory, stem + '.scpm'), legacy: path.join(directory, stem + '.scriptmind') };
}

function changeTitle(document, title) {
  return { ...document, title };
}

async function pairContents(paths) {
  return {
    fountain: await readFile(paths.fountain, 'utf8'),
    metadata: await readFile(paths.metadata, 'utf8'),
  };
}

test('serialized Fountain autosaves preserve metadata and the previous complete pair', async t => {
  const { open, document, active, backup, encodePair } = await fixture(t);
  const library = open();
  assert.deepEqual(await library.list(), []);
  const second = changeTitle(document, 'The Second Crossing');
  const third = changeTitle(document, 'The Last Crossing');
  await Promise.all([library.save(document), library.save(second), library.save(third)]);
  const reopened = open();
  assert.deepEqual(await reopened.load(document.id), third);
  const { fountain, metadata } = await pairContents(active);
  assert.match(fountain, /^Title: The Last Crossing/m);
  assert.match(fountain, /Let the lamp go out early/);
  assert.doesNotMatch(metadata, /The Last Crossing|PIER|LANTERN|lamp|00:02:14/);
  assert.deepEqual(await pairContents(active), encodePair(third));
  assert.deepEqual(await pairContents(backup), encodePair(second));
  const [item] = await reopened.list();
  assert.deepEqual(await reopened.save(third), item);
  assert.deepEqual((await readdir(path.dirname(active.fountain))).sort(), [
    path.basename(active.fountain), path.basename(active.metadata),
  ]);
});

test('an interrupted pair save uses metadata from the same Fountain revision and can be retried', async t => {
  const { open, document, active, backup, encodePair } = await fixture(t);
  const library = open();
  await library.save(document);
  const updated = changeTitle(document, 'Latest draft');
  const rename = fs.rename;
  const failure = t.mock.method(fs, 'rename', async (source, destination) => {
    if (destination === active.fountain) throw new Error('Fountain file is temporarily locked.');
    return rename(source, destination);
  });
  await assert.rejects(library.save(updated), /temporarily locked/);
  const partial = await pairContents(active);
  assert.equal(partial.fountain, encodePair(document).fountain);
  assert.equal(partial.metadata, encodePair(updated).metadata);
  assert.deepEqual(await open().load(document.id), document);

  failure.mock.restore();
  await library.save(updated);
  assert.deepEqual(await open().load(document.id), updated);
  assert.deepEqual(await pairContents(backup), encodePair(document));
});

test('legacy library projects migrate on open and retain their original JSON in Recovery', async t => {
  const { open, document, active, backup, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  const original = JSON.stringify(document);
  await writeFile(active.metadata, original);

  assert.equal((await library.list())[0].title, document.title);
  await assert.rejects(readFile(active.fountain), { code: 'ENOENT' });
  assert.equal(await readFile(active.metadata, 'utf8'), original);

  assert.deepEqual(await library.load(document.id), document);
  assert.deepEqual(await pairContents(active), encodePair(document));
  const archive = backup.metadata.replace(/\.scpm$/, '.legacy.scriptmind');
  assert.equal(await readFile(archive, 'utf8'), original);
  assert.deepEqual(await open().load(document.id), document);
});

test('legacy migration can resume after Fountain is written and metadata replacement fails', async t => {
  const { open, document, active, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  const original = JSON.stringify(document);
  await writeFile(active.metadata, original);
  const rename = fs.rename;
  const failure = t.mock.method(fs, 'rename', async (source, destination) => {
    if (destination === active.metadata) throw new Error('Metadata is temporarily locked.');
    return rename(source, destination);
  });
  await assert.rejects(library.load(document.id), /temporarily locked/);
  assert.equal(await readFile(active.fountain, 'utf8'), encodePair(document).fountain);
  assert.equal(await readFile(active.metadata, 'utf8'), original);
  failure.mock.restore();
  assert.deepEqual(await open().load(document.id), document);
  assert.deepEqual(await pairContents(active), encodePair(document));
});

test('an interrupted ScriptMind migration keeps IDs, blank elements and literal note text', async t => {
  const { open, document, active, backup, encodePair, matchesMigration } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  document.blocks.find(block => block.type === 'note').text = 'KinoMind shot';
  const original = JSON.stringify(document);
  const prior = encodePair(document).fountain
    .replace('[[KinoMind timestamp]]', '[[ScriptMind timestamp]]')
    .replace('[[KinoMind shot]]', '[[ScriptMind shot]]');
  await writeFile(active.metadata, original);
  await writeFile(active.fountain, prior);
  assert.equal(matchesMigration(document, prior.replace('[[KinoMind shot]]', '[[ScriptMind shot]]')), false);
  assert.deepEqual(await library.load(document.id), document);
  assert.deepEqual(await pairContents(active), encodePair(document));
  assert.equal(await readFile(backup.metadata.replace(/\.scpm$/, '.legacy.scriptmind'), 'utf8'), original);
  assert.deepEqual(await open().load(document.id), document);
});

test('external Fountain edits stay authoritative even with stale or missing companions', async t => {
  const { open, document, active } = await fixture(t);
  const library = open();
  await library.save(document);
  const oldSource = await readFile(active.fountain, 'utf8');
  const newSource = oldSource.replace('The Crossing', 'Edited in a text editor');
  await writeFile(active.fountain, newSource);
  await assert.rejects(library.save(changeTitle(document, 'Unsaved edits')), /changed outside KinoMind/);
  assert.equal(await readFile(active.fountain, 'utf8'), newSource);

  const reopened = await library.load(document.id);
  assert.equal(reopened.title, 'Edited in a text editor');
  assert.equal(reopened.id, document.id);
  assert.ok(reopened.blocks.some(block => block.type === 'note' && block.text === 'Let the lamp go out early.'));
  assert.ok(reopened.blocks.some(block => block.type === 'timestamp' && block.text === '00:02:14'));
  assert.ok(reopened.blocks.some(block => block.type === 'shot' && block.text === 'CLOSE ON THE LANTERN'));
  await fs.unlink(active.metadata);
  const standalone = await open().load(document.id);
  assert.equal(standalone.title, reopened.title);
  assert.ok(standalone.blocks.some(block => block.type === 'shot'));

  await writeFile(active.metadata, '{damaged');
  assert.equal((await open().load(document.id)).title, reopened.title);
});

test('newer companion data stays discoverable and is protected from rewriting', async t => {
  const { open, document, active } = await fixture(t);
  const library = open();
  await library.save(document);
  const future = JSON.stringify({ format: 'scriptmind-metadata', version: 100 });
  await writeFile(active.metadata, future);
  assert.equal((await library.list())[0].unreadable, true);
  await assert.rejects(library.load(document.id), /needs a newer version/);
  await assert.rejects(library.save(document), /needs a newer version/);
  assert.equal(await readFile(active.metadata, 'utf8'), future);
});

test('deleted screenplays leave a readable pair and remain out of the library', async t => {
  const { open, document, encodePair } = await fixture(t);
  const library = open();
  await library.save(document);
  const current = changeTitle(document, 'A / B: Night');
  await library.save(current);
  const result = await library.remove(document.id);
  assert.equal(result.removed, true);
  assert.equal(path.basename(path.dirname(result.path)), 'Recently Deleted');
  assert.equal(path.extname(result.path), '.fountain');
  assert.deepEqual(await pairContents({ fountain: result.path, metadata: result.path.replace(/\.fountain$/, '.scpm') }), encodePair(current));
  await assert.rejects(library.save(document), /moved to Recently Deleted/);
  const reopened = open();
  assert.deepEqual(await reopened.list(), []);
  await assert.rejects(reopened.load(document.id), { code: 'ENOENT' });
  assert.deepEqual(await reopened.remove(document.id), { removed: false });
});

test('a failed delete restores the active companion and leaves no staged pair', async t => {
  const { root, open, document, active, encodePair } = await fixture(t);
  const library = open();
  await library.save(document);
  const unlink = fs.unlink;
  t.mock.method(fs, 'unlink', async target => {
    if (target === active.fountain) throw new Error('The active screenplay is temporarily locked.');
    return unlink(target);
  });
  await assert.rejects(library.remove(document.id), /temporarily locked/);
  assert.deepEqual(await pairContents(active), encodePair(document));
  assert.deepEqual(await readdir(path.join(root, 'Recently Deleted')), []);
});

test('deleting corrupt legacy JSON preserves the readable pair and the damaged source', async t => {
  const { root, open, document, active, backup, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  await writeFile(backup.metadata, JSON.stringify(document));
  await writeFile(active.metadata, '{truncated');
  assert.equal((await library.list())[0].recovered, true);
  assert.deepEqual(await library.load(document.id), document);

  const result = await library.remove(document.id);
  const removed = { fountain: result.path, metadata: result.path.replace(/\.fountain$/, '.scpm') };
  assert.deepEqual(await pairContents(removed), encodePair(document));
  assert.deepEqual(await open().list(), []);
  const recovery = path.join(root, 'Recovery');
  const damaged = (await readdir(recovery)).find(name => name.includes('.damaged-'));
  assert.equal(await readFile(path.join(recovery, damaged), 'utf8'), '{truncated');
  assert.deepEqual(JSON.parse(await readFile(backup.metadata, 'utf8')), document);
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

test('a pre-0.4.0 pair named .scriptmind opens and is renamed to .scpm', async t => {
  const { open, document, active, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  const pair = encodePair(document);
  await writeFile(active.fountain, pair.fountain);
  await writeFile(active.legacy, pair.metadata);

  assert.equal((await library.list()).length, 1);
  assert.deepEqual(await library.load(document.id), document);
  assert.deepEqual(await pairContents(active), pair);
  await assert.rejects(readFile(active.legacy), { code: 'ENOENT' });
  assert.deepEqual(await open().load(document.id), document);
});

test('a pre-0.4.0 single-file .scriptmind draft migrates to a .scpm pair', async t => {
  const { open, document, active, backup, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  const original = JSON.stringify(document);
  await writeFile(active.legacy, original);

  assert.equal((await library.list())[0].title, document.title);
  assert.deepEqual(await library.load(document.id), document);
  assert.deepEqual(await pairContents(active), encodePair(document));
  await assert.rejects(readFile(active.legacy), { code: 'ENOENT' });
  assert.equal(await readFile(backup.metadata.replace(/\.scpm$/, '.legacy.scriptmind'), 'utf8'), original);
});

test('deleting a draft with a .scriptmind companion removes it from the library', async t => {
  const { open, document, active, encodePair } = await fixture(t);
  const library = open();
  await library.ensureLibrary();
  const pair = encodePair(document);
  await writeFile(active.fountain, pair.fountain);
  await writeFile(active.legacy, pair.metadata);

  const result = await library.remove(document.id);
  assert.equal(result.removed, true);
  assert.deepEqual(await readdir(path.dirname(active.fountain)), []);
  assert.deepEqual(await pairContents({ fountain: result.path, metadata: result.path.replace(/\.fountain$/, '.scpm') }), pair);
});
