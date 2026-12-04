import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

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
  osxSign: { identity: '-', identityValidation: false },
});
const app = join(output, 'ScriptMind.app');
execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
console.log(app);
