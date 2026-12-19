import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { runtimeNotices } from './runtime-notices.mjs';

const outfile = 'src/renderer/bundle.js';
const { metafile, outputFiles } = await build({
  entryPoints: ['src/renderer/app.mjs'],
  bundle: true,
  format: 'esm',
  target: 'es2023',
  outfile,
  metafile: true,
  write: false,
});

const dependencies = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const dependency = input.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
  if (dependency) dependencies.add(dependency);
}

const notices = await Promise.all([...dependencies].sort().map(async dependency => {
  const license = await readFile(join('node_modules', dependency, 'LICENSE'), 'utf8');
  const { version } = JSON.parse(await readFile(join('node_modules', dependency, 'package.json'), 'utf8'));
  return `${dependency} ${version}\n\n${license.trimEnd()}`;
}));
const noticeText = `KinoMind renderer dependency notices\n\n${notices.join('\n\n')}\n`;
const banner = `/*! ${noticeText.replaceAll('*/', '* /')}*/\n`;
await mkdir('dist', { recursive: true });
await writeFile('dist/RENDERER-LICENSES.txt', noticeText);
await writeFile(outfile, banner + outputFiles[0].text);
await writeFile('dist/RUNTIME-LICENSES.txt', await runtimeNotices(process.cwd()));
