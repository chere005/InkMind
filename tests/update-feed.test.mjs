import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { feedYaml, verifyAppFeed, verifyFeed, writeFeed } from '../tools/update-feed.mjs';
import { verifyConfiguration } from '../tools/release-win.mjs';

const sha512 = 'A'.repeat(86) + '==';

test('the feed names one file with its checksum and rejects anything unsafe', () => {
  const text = feedYaml({ version: '0.7.0', file: 'KinoMind-0.7.0-universal.zip', sha512, size: 10, releaseDate: '2026-01-01T00:00:00.000Z' });
  assert.match(text, /^version: 0\.7\.0\nfiles:\n  - url: KinoMind-0\.7\.0-universal\.zip\n/);
  assert.throws(() => feedYaml({ version: '0.7', file: 'a.zip', sha512, size: 1, releaseDate: 'x' }));
  assert.throws(() => feedYaml({ version: '0.7.0', file: '../a.zip', sha512, size: 1, releaseDate: 'x' }));
  assert.throws(() => feedYaml({ version: '0.7.0', file: 'a.zip', sha512: 'short', size: 1, releaseDate: 'x' }));
  assert.throws(() => feedYaml({ version: '0.7.0', file: 'a.zip', sha512, size: 0, releaseDate: 'x' }));
});

test('a written feed verifies against its file and fails once the file changes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'kinomind-feed-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'KinoMind-0.7.0-win-x64-setup.exe');
  await writeFile(file, 'installer bytes');
  const feed = join(directory, 'latest.yml');
  await writeFeed(feed, { version: '0.7.0', file });
  await verifyFeed(await readFile(feed, 'utf8'), { version: '0.7.0', file });
  await assert.rejects(verifyFeed(await readFile(feed, 'utf8'), { version: '0.8.0', file }));
  await writeFile(file, 'other bytes');
  await assert.rejects(verifyFeed(await readFile(feed, 'utf8'), { version: '0.7.0', file }));
});

test('the packaged app must carry this repository\'s GitHub feed', () => {
  const target = { owner: 'chere005', repo: 'KinoMind' };
  verifyAppFeed('provider: github\nowner: chere005\nrepo: KinoMind\n', target);
  assert.throws(() => verifyAppFeed('provider: github\nowner: chere005\nrepo: Other\n', target));
  assert.throws(() => verifyAppFeed('', target));
});

test('package.json is configured for the per-user, unsigned, data-keeping Windows installer and the shipped feed', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  verifyConfiguration(manifest);
  const feedFile = await readFile(new URL('../build/app-update.yml', import.meta.url), 'utf8');
  verifyAppFeed(feedFile, manifest.build.publish[0]);
  assert.throws(() => verifyConfiguration({ ...manifest, build: { ...manifest.build, nsis: { ...manifest.build.nsis, deleteAppDataOnUninstall: true } } }));
  assert.throws(() => verifyConfiguration({ ...manifest, build: { ...manifest.build, nsis: { ...manifest.build.nsis, perMachine: true } } }));
  assert.throws(() => verifyConfiguration({ ...manifest, build: { ...manifest.build, nsis: { ...manifest.build.nsis, menuCategory: undefined } } }));
  assert.throws(() => verifyConfiguration({ ...manifest, build: { ...manifest.build, nsis: { ...manifest.build.nsis, include: undefined } } }));
});

test('the Start menu script removes only this install\'s old top-level shortcut, after the new one is made', async () => {
  const script = await readFile(new URL('../installer-start-menu.nsh', import.meta.url), 'utf8');
  const code = script.split('\n').filter(line => !line.trim().startsWith(';')).join('\n');
  assert.match(code, /!macro customInstall\n[\s\S]*Delete "\$SMPROGRAMS\\\$\{SHORTCUT_NAME\}\.lnk"[\s\S]*!macroend/);
  assert.match(code, /\$\{if\} "\$newStartMenuLink" != "\$SMPROGRAMS\\\$\{SHORTCUT_NAME\}\.lnk"/);
  // A --test-name build must not delete the real KinoMind shortcut, and uninstall must not touch the folder's other apps.
  assert.doesNotMatch(code, /KinoMind\.lnk|RMDir|customUnInstall/);
});
