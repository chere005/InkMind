#!/usr/bin/env node
// The Windows installer lane, run on a Windows PC (no GitHub Actions workflow builds or publishes KinoMind).
//
//   node tools/release-win.mjs --check                 verify the packaging configuration, change nothing
//   node tools/release-win.mjs                         build dist/installer/KinoMind-<version>-win-x64-setup.exe, its .blockmap,
//                                                      .sha256 and latest.yml (run `npm run build` first, or use npm run package:win)
//   node tools/release-win.mjs --test-name <Name>      build a throwaway installer (own product name, app id, package name and install folder,
//                                                      output in dist/installer-test) that cannot collide with a real install
//   node tools/release-win.mjs --upload [vX.Y.Z]       attach the installer files to that tag's release (default v<version>);
//                                                      latest.yml goes last, and a published release's files are never replaced
//
// The installer is a per-user NSIS setup and is not Authenticode-signed (no certificate): Windows shows SmartScreen on a first
// manual install. Installed copies update themselves from latest.yml through electron-updater.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { verifyAppFeed, verifyFeed, writeFeed } from './update-feed.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const exec = promisify(execFile);
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const { version } = pkg;
const publish = pkg.build?.publish?.find(entry => entry.provider === 'github');
const names = v => ({ installer: `KinoMind-${v}-win-x64-setup.exe`, feed: 'latest.yml' });

export function verifyConfiguration(manifest) {
  const { build, dependencies = {}, devDependencies = {} } = manifest;
  const win = build?.win;
  const targets = [].concat(win?.target || []).map(target => (typeof target === 'string' ? target : target.target));
  if (!targets.includes('nsis')) throw new Error('The nsis target is required.');
  if (build.nsis?.perMachine !== false) throw new Error('build.nsis.perMachine must be false (a per-user install needs no administrator).');
  if (build.nsis.deleteAppDataOnUninstall !== false) throw new Error('build.nsis.deleteAppDataOnUninstall must be false: uninstalling keeps the writer\'s screenplays.');
  if (build.nsis.menuCategory !== 'MindSuite') throw new Error('build.nsis.menuCategory must be MindSuite: the shortcut goes in the MindSuite Start menu folder.');
  if (build.nsis.include !== 'installer-start-menu.nsh') throw new Error('build.nsis.include must be installer-start-menu.nsh, which removes the old top-level shortcut.');
  if (win.signExecutable !== false || win.forceCodeSigning !== false) throw new Error('Windows builds are unsigned: build.win.signExecutable and forceCodeSigning must be false.');
  if (build.artifactName !== 'KinoMind-${version}-win-x64-setup.${ext}') throw new Error('build.artifactName must be KinoMind-${version}-win-x64-setup.${ext}.');
  if (!publish || publish.owner !== 'chere005' || publish.repo !== 'KinoMind') throw new Error('build.publish must point at the chere005/KinoMind GitHub releases.');
  if (!dependencies['electron-updater']) throw new Error('electron-updater must be a runtime dependency.');
  if (!devDependencies['electron-builder']) throw new Error('electron-builder must be a development dependency.');
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error('The version must be a plain x.y.z.');
}

async function run(executable, args, { env = process.env } = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('close', code => (code === 0 ? resolve() : reject(new Error(`${path.basename(executable)} failed (${code})`))));
  });
}

const sha256 = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');

async function build(testName) {
  if (process.platform !== 'win32') throw new Error('The Windows installer is built on Windows.');
  verifyConfiguration(pkg);
  for (const file of ['dist/RENDERER-LICENSES.txt', 'dist/RUNTIME-LICENSES.txt', 'src/renderer/bundle.js']) {
    if (!(await fs.stat(path.join(root, file)).catch(() => null))?.size) throw new Error(`${file} is missing; run npm run build first.`);
  }
  const output = path.join('dist', testName ? 'installer-test' : 'installer');
  const outputDirectory = path.join(root, output);
  await fs.rm(outputDirectory, { recursive: true, force: true });
  const overrides = testName ? [`-c.extraMetadata.name=${testName.toLowerCase()}`, `-c.productName=${testName}`, `-c.appId=net.mindsuite.${testName.toLowerCase()}`, `-c.nsis.shortcutName=${testName}`, `-c.artifactName=${testName}-\${version}-win-x64-setup.\${ext}`] : [];
  console.log(`Building ${testName ?? 'KinoMind'} ${version} (win32 x64, unsigned).`);
  await run(process.execPath, [path.join(root, 'node_modules', 'electron-builder', 'cli.js'), '--win', 'nsis', '--x64', '--publish', 'never', `-c.directories.output=${output.replaceAll('\\', '/')}`, ...overrides], {
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  });
  const installer = path.join(outputDirectory, testName ? `${testName}-${version}-win-x64-setup.exe` : names(version).installer);
  const stat = await fs.stat(installer).catch(() => null);
  if (!stat?.isFile() || stat.size === 0) throw new Error(`${path.relative(root, installer)} was not produced.`);
  const handle = await fs.open(installer, 'r');
  const head = Buffer.alloc(2);
  try { await handle.read(head, 0, 2, 0); } finally { await handle.close(); }
  if (head.toString('latin1') !== 'MZ') throw new Error('The installer is not a Windows executable.');
  const unpacked = path.join(outputDirectory, 'win-unpacked');
  const asar = require('@electron/asar');
  const packaged = JSON.parse(asar.extractFile(path.join(unpacked, 'resources', 'app.asar'), 'package.json').toString('utf8'));
  if (packaged.version !== version || packaged.name !== (testName ? testName.toLowerCase() : pkg.name)) throw new Error('The packaged app version does not match package.json.');
  for (const file of ['src/main/updater.cjs', 'src/renderer/bundle.js', 'node_modules/electron-updater/package.json']) {
    if (!asar.extractFile(path.join(unpacked, 'resources', 'app.asar'), file.split('/').join(path.sep)).length) throw new Error(`The packaged app lacks ${file}.`);
  }
  verifyAppFeed(await fs.readFile(path.join(unpacked, 'resources', 'app-update.yml'), 'utf8').catch(() => ''), publish);
  for (const file of ['LICENSE.txt', 'COPYRIGHT.txt', 'RENDERER-LICENSES.txt', 'RUNTIME-LICENSES.txt']) {
    if (!(await fs.stat(path.join(unpacked, 'resources', file)).catch(() => null))?.size) throw new Error(`The packaged app lacks ${file}.`);
  }
  if (!(await fs.stat(`${installer}.blockmap`).catch(() => null))?.size) throw new Error('The installer has no .blockmap.');
  // electron-builder writes latest.yml (with the blockmap size that enables differential downloads). Keep it when it describes
  // this installer's real bytes; otherwise write a plain feed from them, so the feed can never describe another file.
  const feed = path.join(outputDirectory, names(version).feed);
  const builderFeed = await fs.readFile(feed, 'utf8').catch(() => '');
  try {
    await verifyFeed(builderFeed, { version, file: installer });
  } catch {
    await writeFeed(feed, { version, file: installer });
    await verifyFeed(await fs.readFile(feed, 'utf8'), { version, file: installer });
  }
  const sum = await sha256(installer);
  await fs.writeFile(`${installer}.sha256`, `${sum}  ${path.basename(installer)}\n`);
  console.log(`${path.relative(root, installer)}  ${(stat.size / 1048576).toFixed(1)} MiB\nSHA-256: ${sum}`);
  return installer;
}

async function gh(args) {
  return (await exec('gh', args, { cwd: root, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout;
}

async function upload(tagArgument) {
  verifyConfiguration(pkg);
  const tag = tagArgument ?? `v${version}`;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('Give the release tag as vX.Y.Z.');
  const tagVersion = tag.slice(1);
  const directory = path.join(root, 'dist', 'installer');
  const files = names(tagVersion);
  const installer = path.join(directory, files.installer);
  const feed = path.join(directory, files.feed);
  if (tagVersion !== version) throw new Error(`package.json is ${version}; check out the ${tag} sources to attach its installer.`);
  await verifyFeed(await fs.readFile(feed, 'utf8').catch(() => ''), { version: tagVersion, file: installer });
  if (await fs.readFile(`${installer}.sha256`, 'utf8') !== `${await sha256(installer)}  ${files.installer}\n`) throw new Error('The installer does not match its .sha256.');
  const repo = `${publish.owner}/${publish.repo}`;
  const rows = (await gh(['api', `repos/${repo}/releases?per_page=100`, '--paginate', '--jq', `.[] | select(.tag_name == ${JSON.stringify(tag)}) | {draft, assets: [.assets[].name]}`])).split('\n').filter(Boolean).map(line => JSON.parse(line));
  if (rows.length !== 1) throw new Error(`Expected exactly one ${tag} release on ${repo}, found ${rows.length}. Create the draft first.`);
  const [release] = rows;
  const attach = [installer, `${installer}.blockmap`, `${installer}.sha256`, feed];
  const present = attach.map(file => path.basename(file)).filter(name => release.assets.includes(name));
  if (present.length && !release.draft) throw new Error(`${tag} is published and already has ${present.join(', ')}; a published release's files are not replaced.`);
  for (const file of attach) { // latest.yml last: the updater only sees Windows once everything it names is there
    console.log(`Uploading ${path.basename(file)}`);
    await gh(['release', 'upload', tag, '--repo', repo, '--clobber', file]);
  }
  console.log(`Attached the Windows installer to ${tag} (${release.draft ? 'a draft: publish it when the Mac files are attached too' : 'published'}).`);
}

async function main() {
  const [mode, argument, ...extra] = process.argv.slice(2);
  if (extra.length || (mode && !['--check', '--upload', '--test-name'].includes(mode)) || (mode === '--test-name' && !/^[A-Za-z][A-Za-z0-9]{3,40}$/.test(argument ?? '') ) || (mode === '--check' && argument)) {
    throw new Error('Use --check, --test-name <Name>, --upload [vX.Y.Z], or no option.');
  }
  if (mode === '--check') { verifyConfiguration(pkg); console.log('Windows release configuration verified.'); return; }
  if (mode === '--upload') return upload(argument);
  if (mode === '--test-name' && argument === 'KinoMind') throw new Error('A test build needs a name other than KinoMind.');
  await build(argument);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
