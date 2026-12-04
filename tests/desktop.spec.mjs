import { expect, test, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function start(root, extraEnvironment = {}, executable = {}) {
  const app = await electron.launch({
    args: ['.'],
    ...executable,
    env: {
      ...process.env,
      SCRIPT_MIND_TEST_ROOT: root,
      SCRIPT_MIND_TEST_HIDDEN: '1',
      ...extraEnvironment,
    },
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('textbox', { name: 'Screenplay editor' })).toBeVisible();
    return { app, window };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function withApp(callback, extraEnvironment = {}, executable = {}) {
  const root = await mkdtemp(join(tmpdir(), 'scriptmind-desktop-'));
  let app;
  try {
    const extra = typeof extraEnvironment === 'function' ? await extraEnvironment(root) : extraEnvironment;
    const session = await start(root, extra, executable);
    app = session.app;
    await callback(session.window, root, app);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
}

async function makeScript(window, title) {
  await window.getByRole('button', { name: 'New script', exact: true }).click();
  await window.getByLabel('Screenplay title').fill(title);
  await window.getByLabel('Written by').fill('Test Writer');
  await window.getByRole('button', { name: 'Create screenplay' }).click();
  await expect(window.getByRole('heading', { name: title })).toBeVisible();
}

async function capture(window, name) {
  const directory = process.env.SCRIPT_MIND_REVIEW_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await window.screenshot({ path: join(directory, `${name}.png`) });
}

async function captureThemes(window, name) {
  if (!process.env.SCRIPT_MIND_REVIEW_DIR) return;
  const initial = await window.locator('html').getAttribute('data-theme');
  for (const theme of ['dark', 'light']) {
    await window.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await capture(window, `${theme}-${name}`);
  }
  await window.evaluate(value => { document.documentElement.dataset.theme = value; }, initial);
}

test('writing, keyboard formatting, search, and recovery after closing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scriptmind-desktop-'));
  let app;
  try {
    const first = await start(root);
    app = first.app;
    const { window } = first;
    const editor = window.getByRole('textbox', { name: 'Screenplay editor' });
    await expect(window.getByRole('heading', { name: 'The Quiet Hour' })).toBeVisible();
    await capture(window, 'dark-workspace');
    await window.getByRole('button', { name: 'Switch to light theme' }).click();
    await capture(window, 'light-workspace');

    await makeScript(window, 'Last Train');
    await expect(editor).toBeFocused();
    await window.keyboard.insertText('EXT. TRAIN STATION – NIGHT');
    await window.keyboard.press('Enter');
    await window.keyboard.insertText('A single light flickers.');
    await window.keyboard.press('Enter');
    await window.keyboard.press('Alt+3');
    await window.keyboard.insertText('RILEY');
    await window.keyboard.press('Enter');
    await window.keyboard.insertText('Did we miss it?');
    await expect(editor.locator('[data-type="character"]')).toHaveText('RILEY');
    await expect(editor.locator('[data-type="dialogue"]')).toHaveText('Did we miss it?');

    await window.keyboard.press('Shift+Enter');
    await window.keyboard.insertText('Did you hear me?');
    await expect(editor.locator('[data-type="dialogue"]')).toHaveText('Did we miss it? Did you hear me?');
    await window.keyboard.press('Enter');
    await window.keyboard.press('Tab');
    await expect(window.locator('#current-type')).toHaveText('Character');
    await window.keyboard.press('Shift+Tab');
    await expect(window.locator('#current-type')).toHaveText('Action');

    await editor.evaluate(element => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'Title: A prop label\n/* literal text */');
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await expect(editor).toContainText('Title: A prop label');
    await expect(editor).toContainText('/* literal text */');
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(editor).not.toContainText('Title: A prop label');
    await window.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(editor).toContainText('/* literal text */');

    await window.keyboard.press(`${mod}+f`);
    await window.getByRole('searchbox', { name: 'Find in screenplay' }).fill('light');
    await expect(window.locator('.find-current')).toHaveText('light');
    await expect(window.locator('#find-count')).toHaveText('1 of 1');
    await window.keyboard.press('Escape');
    await expect(window.getByRole('searchbox', { name: 'Find in screenplay' })).toBeHidden();
    await window.getByRole('button', { name: 'Focus mode', exact: true }).click();
    await expect(window.getByRole('complementary', { name: 'Script navigation' })).toBeHidden();
    await window.keyboard.press('Escape');
    await expect(window.getByRole('complementary', { name: 'Script navigation' })).toBeVisible();

    await editor.locator('[data-type="action"]').last().click();
    await window.keyboard.press('End');
    await window.keyboard.press('Enter');
    await window.keyboard.insertText('The station clock is still running.');
    await app.close();
    app = undefined;

    const second = await start(root);
    app = second.app;
    await expect(second.window.getByRole('heading', { name: 'Last Train' })).toBeVisible();
    await expect(second.window.getByRole('textbox', { name: 'Screenplay editor' })).toContainText('The station clock is still running.');
    await expect(second.window.locator('html')).toHaveAttribute('data-theme', 'light');
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('scene builder, notes, timestamps, and portable exports', async () => {
  await withApp(async (window, root) => {
    const editor = window.getByRole('textbox', { name: 'Screenplay editor' });
    await makeScript(window, 'Signal Fire');
    await window.getByRole('button', { name: 'Build a scene' }).click();
    await expect(window.getByRole('dialog', { name: 'Build a scene' })).toBeVisible();
    await window.getByLabel('Setting').selectOption('EXT.');
    await window.getByLabel('Time of day').selectOption('DUSK');
    await window.getByLabel('Location').fill('Lighthouse');
    await expect(window.locator('.scene-preview')).toHaveText('EXT. LIGHTHOUSE – DUSK');
    await captureThemes(window, 'scene-builder');
    await window.getByRole('button', { name: 'Insert scene', exact: true }).click();
    await expect(editor.locator('[data-type="scene"]')).toHaveText('EXT. LIGHTHOUSE – DUSK');
    await window.keyboard.insertText('A bright orange light fills the horizon.');

    await window.getByRole('button', { name: 'Timestamp', exact: true }).click();
    await window.getByRole('dialog').getByLabel('Timestamp').fill('00:04:12');
    await captureThemes(window, 'timestamp');
    await window.getByRole('button', { name: 'Insert timestamp' }).click();
    await expect(editor.locator('[data-type="timestamp"]')).toHaveText('00:04:12');

    await window.locator('button[data-command="note"]').click();
    await window.getByRole('textbox', { name: 'Writer’s note' }).fill('Keep the lighthouse dark until the last shot.');
    await captureThemes(window, 'note');
    await window.getByRole('button', { name: 'Insert note' }).click();
    await window.getByRole('tab', { name: /Notes/ }).click();
    await window.getByRole('button', { name: 'Keep the lighthouse dark until the last shot.' }).click();
    await expect(editor.locator('[data-type="note"]')).toHaveClass(/has-caret/);
    await window.getByRole('button', { name: 'Title page', exact: true }).click();
    await window.getByLabel('Screenplay title').fill('Signal Fire Revision');
    await captureThemes(window, 'title-page');
    await window.getByRole('button', { name: 'Apply', exact: true }).click();

    await window.getByRole('button', { name: 'Export', exact: true }).click();
    await window.getByLabel('Show scene numbers').check();
    await captureThemes(window, 'export');
    await window.getByRole('button', { name: 'Export file' }).click();
    await expect(window.getByRole('dialog')).toBeHidden();
    const output = join(root, 'Exports');
    const pdf = await readFile(join(output, 'Signal Fire Revision.pdf'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');

    for (const [label, extension, content] of [
      ['Fountain', 'fountain', 'EXT. LIGHTHOUSE'],
      ['Final Draft', 'fdx', '<FinalDraft'],
      ['ScriptMind', 'scriptmind', 'Keep the lighthouse dark'],
    ]) {
      await window.getByRole('button', { name: 'Export', exact: true }).click();
      await window.getByRole('radio', { name: label, exact: true }).check();
      await window.getByRole('button', { name: 'Export file' }).click();
      await expect(window.getByRole('dialog')).toBeHidden();
      expect(await readFile(join(output, `Signal Fire Revision.${extension}`), 'utf8')).toContain(content);
    }
  }, root => ({ SCRIPT_MIND_TEST_EXPORT_DIR: join(root, 'Exports') }));
});

test('import a long Fountain draft, navigate, and move a script to Recently Deleted', async () => {
  await withApp(async (window, root) => {
    await window.getByRole('button', { name: 'Script library', exact: true }).click();
    await window.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(window.getByRole('heading', { name: 'The Observatory Along the Northern Ridge' })).toBeVisible();
    await expect(window.getByRole('tab', { name: /Scenes 84/ })).toBeVisible();
    const endScene = window.getByRole('button', { name: /OBSERVATORY PLATFORM 84/ });
    await endScene.click();
    await expect(endScene).toHaveAttribute('aria-current', 'true');
    await capture(window, 'dark-long-draft');
    await window.getByRole('button', { name: 'Switch to light theme' }).click();
    await capture(window, 'light-long-draft');
    await window.getByRole('button', { name: 'Script library', exact: true }).click();
    await captureThemes(window, 'library');
    await window.getByRole('button', { name: /Move The Observatory/ }).click();
    await window.getByRole('button', { name: 'Move screenplay', exact: true }).click();
    await expect(window.getByRole('dialog', { name: 'Script library' })).toBeVisible();
    await expect(window.getByRole('button', { name: /The Observatory/ })).toHaveCount(0);
    const recoverable = await readdir(join(root, 'Library', 'Recently Deleted'));
    expect(recoverable).toHaveLength(1);
  }, async root => {
    const fixture = join(root, 'observatory.fountain');
    const scenes = Array.from({ length: 84 }, (_, index) => [
      `EXT. OBSERVATORY PLATFORM ${index + 1} – NIGHT`,
      'The cable car swings above the ravine. Inside, a row of empty seats tilts towards the dim emergency lights, then away again as the wind changes direction.',
      'RILEY\nThe second tunnel is the one we have to take.',
    ].join('\n\n')).join('\n\n');
    await writeFile(fixture, `Title: The Observatory Along the Northern Ridge\nAuthor: Test Writer\n\n${scenes}\n`);
    return { SCRIPT_MIND_TEST_IMPORT: fixture };
  });
});
