import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { _electron as electron } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const electronFiles = join(root, 'node_modules/electron/dist');
const appLicense = join(root, 'LICENSE.txt');
const licenseFiles = [
  appLicense,
  join(root, 'COPYRIGHT.txt'),
  join(root, 'dist/RENDERER-LICENSES.txt'),
  ...['LICENSE', 'LICENSES.chromium.html'].map(file => join(electronFiles, file)),
];
export const macEntitlements = join(root, 'tools/entitlements.mac.plist');

// Only the distribution ZIP needs a readable copy beside the signed app.
export function addArchiveLicense(archive) {
  execFileSync('/usr/bin/zip', ['-qj', archive, appLicense]);
}

export async function verifyArchiveLicenses(directory) {
  const expected = await readFile(appLicense);
  for (const folder of [directory, join(directory, 'ScriptMind.app', 'Contents', 'Resources')]) {
    const file = join(folder, basename(appLicense));
    if (!(await readFile(file)).equals(expected)) throw new Error(`Incorrect ScriptMind license in ${file}`);
  }
}

export async function packageMac({ out = join(root, 'dist'), identity = '-', keychain } = {}) {
  const release = identity !== '-';
  const [output] = await packager({
    dir: root,
    name: 'ScriptMind',
    platform: 'darwin',
    arch: 'arm64',
    out,
    overwrite: true,
    asar: true,
    appBundleId: 'net.mindsuite.scriptmind',
    appCategoryType: 'public.app-category.productivity',
    icon: join(root, 'assets/icons/desktop/icon.icns'),
    extraResource: licenseFiles,
    ignore: [
      /^\/(?!assets(?:\/|$)|src(?:\/|$)|package\.json$|LICENSE$)/,
      /^\/assets\/icons\/(?:ios|android|web)(?:\/|$)/,
    ],
    osxSign: {
      identity,
      keychain,
      identityValidation: release,
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      optionsForFile: () => ({
        entitlements: macEntitlements,
        hardenedRuntime: release,
      }),
    },
  });
  const app = join(output, 'ScriptMind.app');
  for (const file of licenseFiles) {
    const bundled = join(app, 'Contents', 'Resources', basename(file));
    if (!(await readFile(bundled)).equals(await readFile(file))) {
      throw new Error(`The packaged license differs from ${file}`);
    }
  }
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  return app;
}

export async function smokeMac(app) {
  const profile = await mkdtemp(join(tmpdir(), 'scriptmind-package-'));
  let running;
  try {
    running = await electron.launch({
      executablePath: join(app, 'Contents/MacOS/ScriptMind'),
      cwd: profile,
      env: { ...process.env, SCRIPT_MIND_TEST_ROOT: profile, SCRIPT_MIND_TEST_HIDDEN: '1' },
      timeout: 18_000,
    });
    const window = await running.firstWindow({ timeout: 15_000 });
    await window.getByRole('heading', { name: 'The Quiet Hour' }).waitFor({ timeout: 10_000 });
    await window.getByRole('textbox', { name: 'Screenplay editor' }).waitFor({ timeout: 10_000 });
    console.log('Packaged ScriptMind loaded its sample in a hidden window.');
  } finally {
    try { if (running) await running.close(); }
    finally { await rm(profile, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await packageMac();
  await smokeMac(app);
  console.log(app);
}
