import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPackage } from '@electron/asar';
import { verifyAppPayload } from '../tools/package-mac.mjs';

test('a merged Mac app requires its main process, preload and populated renderer', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kinomind-asar-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, 'KinoMind.app');
  const archive = join(app, 'Contents/Resources/app.asar');
  const source = join(root, 'source');
  for (const dir of ['src/main', 'src/renderer']) await mkdir(join(source, dir), { recursive: true });
  await mkdir(join(app, 'Contents/Resources'), { recursive: true });
  assert.throws(() => verifyAppPayload(app));
  await writeFile(join(source, 'package.json'), JSON.stringify({ main: 'src/main/main.cjs' }));
  for (const file of ['src/main/main.cjs', 'src/main/preload.cjs', 'src/renderer/index.html']) {
    await writeFile(join(source, file), 'fixture');
  }
  const bundle = join(source, 'src/renderer/bundle.js');
  await writeFile(bundle, '');
  await createPackage(source, archive);
  assert.throws(() => verifyAppPayload(app), /Empty app.asar entry/);
  await writeFile(bundle, 'fixture');
  await createPackage(source, archive);
  verifyAppPayload(app);
});
