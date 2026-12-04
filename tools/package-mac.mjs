import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { _electron as electron } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const electronFiles = join(root, 'node_modules/electron/dist');
const [output] = await packager({
  dir: root,
  name: 'ScriptMind',
  platform: 'darwin',
  arch: 'arm64',
  out: join(root, 'dist'),
  overwrite: true,
  asar: true,
  appBundleId: 'net.mindsuite.scriptmind',
  appCategoryType: 'public.app-category.productivity',
  icon: join(root, 'assets/icons/desktop/icon.icns'),
  extraResource: ['LICENSE', 'LICENSES.chromium.html'].map(file => join(electronFiles, file)),
  ignore: [
    /^\/(?:tests|tools|test-results|playwright-report|assets\/icons\/(?:ios|android|web))(?:\/|$)/,
    /^\/(?:AGENTS\.md|README\.md|playwright\.config\.mjs|package-lock\.json)$/,
  ],
  osxSign: {
    identity: '-',
    identityValidation: false,
    optionsForFile: () => ({
      entitlements: join(root, 'tools/entitlements.local.plist'),
      hardenedRuntime: false,
    }),
  },
});
const app = join(output, 'ScriptMind.app');
execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });

const profile = await mkdtemp(join(tmpdir(), 'scriptmind-package-'));
let running;
try {
  running = await electron.launch({
    executablePath: join(app, 'Contents/MacOS/ScriptMind'),
    cwd: profile,
    env: { ...process.env, SCRIPT_MIND_TEST_ROOT: profile, SCRIPT_MIND_TEST_HIDDEN: '1' },
    timeout: 12_000,
  });
  const window = await running.firstWindow({ timeout: 12_000 });
  await window.getByRole('heading', { name: 'The Quiet Hour' }).waitFor({ timeout: 10_000 });
  await window.getByRole('textbox', { name: 'Screenplay editor' }).waitFor({ timeout: 10_000 });
  console.log('Packaged ScriptMind loaded its sample in a hidden window.');
} finally {
  if (running) await running.close();
  await rm(profile, { recursive: true, force: true });
}
console.log(app);
