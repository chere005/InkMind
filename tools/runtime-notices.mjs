import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'License', 'LICENCE'];

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

const ownerOf = manifest => (typeof manifest.author === 'string' ? manifest.author : manifest.author?.name) ?? 'its authors';

// Production dependencies of the app (the ones packaged beside the main process), found by walking package.json "dependencies".
export async function runtimeDependencies(root) {
  const found = new Map();
  async function visit(name, from) {
    for (let directory = from; ; directory = join(directory, '..')) {
      const folder = join(directory, 'node_modules', name);
      const manifest = await readJson(join(folder, 'package.json')).catch(() => null);
      if (manifest) {
        if (found.has(folder)) return;
        found.set(folder, { name, version: manifest.version, folder });
        for (const dependency of Object.keys(manifest.dependencies ?? {})) await visit(dependency, folder);
        return;
      }
      if (directory === root || directory === join(directory, '..')) throw new Error(`Cannot find dependency ${name}`);
    }
  }
  for (const dependency of Object.keys((await readJson(join(root, 'package.json'))).dependencies ?? {})) await visit(dependency, root);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

export async function runtimeNotices(root = process.cwd()) {
  const entries = await Promise.all((await runtimeDependencies(root)).map(async ({ name, version, folder }) => {
    for (const file of LICENSE_NAMES) {
      const text = await readFile(join(folder, file), 'utf8').catch(() => null);
      if (text) return `${name} ${version}\n\n${text.trimEnd()}`;
    }
    // Some packages publish no license file; record the license their manifest declares.
    const manifest = await readJson(join(folder, 'package.json'));
    if (!manifest.license) throw new Error(`${name} ${version} declares no license.`);
    return `${name} ${version}\n\nLicense: ${manifest.license} (declared in package.json by ${ownerOf(manifest)}; the package ships no license file)`;
  }));
  return `KinoMind runtime dependency notices\n\n${entries.join('\n\n')}\n`;
}
