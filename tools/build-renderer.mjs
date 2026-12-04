import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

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
  return `${dependency}\n\n${license.trim()}`;
}));
const noticeText = notices.join('\n\n').replaceAll('*/', '* /');
const banner = `/*! Bundled dependency notices\n\n${noticeText}\n*/\n`;
await writeFile(outfile, banner + outputFiles[0].text);
