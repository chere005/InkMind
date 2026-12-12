import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { addArchiveLicense, verifyArchiveLicenses } from '../tools/package-mac.mjs';

test('the Mac download includes the app license beside the app and inside it', { skip: process.platform !== 'darwin' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'scriptmind-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const app = join(dir, 'ScriptMind.app');
  const resources = join('ScriptMind.app', 'Contents', 'Resources');
  const archive = join(dir, 'download.zip.tmp');
  const extracted = join(dir, 'extracted');
  await mkdir(join(dir, resources), { recursive: true });
  await copyFile(new URL('../LICENSE.txt', import.meta.url), join(dir, resources, 'LICENSE.txt'));
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
  addArchiveLicense(archive);
  execFileSync('ditto', ['-x', '-k', archive, extracted]);
  await verifyArchiveLicenses(extracted);
  assert.match(await readFile(join(extracted, 'LICENSE.txt'), 'utf8'), /BSD Zero Clause License \(0BSD\)/);
  await writeFile(join(extracted, resources, 'LICENSE.txt'), 'wrong license');
  await assert.rejects(verifyArchiveLicenses(extracted), /Incorrect ScriptMind license/);
  await rm(join(extracted, 'LICENSE.txt'));
  await assert.rejects(verifyArchiveLicenses(extracted), { code: 'ENOENT' });
});
