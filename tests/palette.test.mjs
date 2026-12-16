import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the editor and screenplay paper match both palette variants', async () => {
  const { roles } = JSON.parse(await readFile(new URL('../palette/palette.json', import.meta.url), 'utf8'));
  const css = await readFile(new URL('../src/renderer/style.css', import.meta.url), 'utf8');
  const colors = {};
  for (const [mode, selector] of [['dark', ':root'], ['light', ':root[data-theme="light"]']]) {
    const block = css.split(selector + ' {')[1].split('}')[0];
    for (const [, name, color] of block.matchAll(/--([\w-]+): (#[\da-f]{6});/g)) {
      const role = ({ desk: 'background', muted: 'text-muted' })[name] ?? name;
      colors[role] = color;
    }
    for (const role of ['background', 'text', 'text-muted', 'accent', 'paper-text']) assert.ok(colors[role], role);
    for (const [role, value] of Object.entries(colors)) assert.equal(value, roles[role][mode], role);
  }
});
