import { execFileSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Make a disposable agent before launching. Keep both app bundles used for distribution
// and the Electron installation unmodified.
export function hiddenMacExecutable(executable, scratch, architecture) {
  const source = resolve(executable, '../../..');
  const app = join(scratch, basename(source));
  const binary = join(app, 'Contents/MacOS', basename(executable));
  execFileSync('ditto', [source, app]);
  execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'YES', join(app, 'Contents/Info.plist')]);
  if (architecture) {
    execFileSync('lipo', [executable, '-thin', architecture, '-output', binary]);
  }
  const entitlements = fileURLToPath(new URL('entitlements.mac.plist', import.meta.url));
  execFileSync('codesign', ['--force', '--sign', '-', '--entitlements', entitlements, app]);
  return binary;
}
