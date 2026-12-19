import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPackage } from '@electron/asar';
import { packagerIgnore, verifyAppPayload } from '../tools/package-mac.mjs';

// @electron/asar cannot look up forward-slash entries in an archive it packed on Windows; the Mac release runs this on a Mac.
test('a merged Mac app requires its main process, preload and populated renderer', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'kinomind-asar-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, 'KinoMind.app');
  const archive = join(app, 'Contents/Resources/app.asar');
  const source = join(root, 'source');
  for (const dir of ['src/main', 'src/renderer']) await mkdir(join(source, dir), { recursive: true });
  await mkdir(join(app, 'Contents/Resources'), { recursive: true });
  assert.throws(() => verifyAppPayload(app));
  await writeFile(join(source, 'package.json'), JSON.stringify({ main: 'src/main/main.cjs' }));
  await mkdir(join(source, 'node_modules/electron-updater'), { recursive: true });
  for (const file of ['src/main/main.cjs', 'src/main/preload.cjs', 'src/main/updater.cjs', 'src/renderer/index.html', 'node_modules/electron-updater/package.json']) {
    await writeFile(join(source, file), 'fixture');
  }
  const bundle = join(source, 'src/renderer/bundle.js');
  await writeFile(bundle, '');
  await createPackage(source, archive);
  assert.throws(() => verifyAppPayload(app), /Empty app.asar entry/);
  await writeFile(bundle, 'fixture');
  await createPackage(source, archive);
  assert.throws(() => verifyAppPayload(app), /feed|ENOENT/);
  await writeFile(join(app, 'Contents/Resources/app-update.yml'), 'provider: github\nowner: chere005\nrepo: KinoMind\n');
  verifyAppPayload(app);
});

test('the Mac packager keeps runtime dependencies and drops everything else outside the app folders', () => {
  const dropped = path => packagerIgnore.some(pattern => pattern.test(path));
  for (const kept of ['/src/main/main.cjs', '/assets/logo.svg', '/node_modules/electron-updater/package.json', '/package.json', '/LICENSE']) assert.equal(dropped(kept), false, kept);
  for (const gone of ['/tests/desktop.spec.mjs', '/tools/release-mac.mjs', '/dist/x', '/build/app-update.yml', '/assets/icons/ios/a.png', '/assets/icons/web']) assert.equal(dropped(gone), true, gone);
});
