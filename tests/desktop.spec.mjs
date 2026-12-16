import { expect, test, _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { hiddenMacExecutable } from '../tools/hidden-mac.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

let runtime;
let executablePath;
test.beforeAll(async () => {
  if (process.platform !== 'darwin') return;
  runtime = await mkdtemp(join(tmpdir(), 'inkmind-agent-'));
  executablePath = hiddenMacExecutable(createRequire(import.meta.url)('electron'), runtime);
});
test.afterAll(async () => {
  if (runtime) await rm(runtime, { recursive: true, force: true });
});

async function start(root, extraEnvironment = {}) {
  const app = await electron.launch({
    args: ['.'],
    executablePath,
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

async function withApp(callback, extraEnvironment = {}) {
  const root = await mkdtemp(join(tmpdir(), 'inkmind-desktop-'));
  let app;
  try {
    const extra = typeof extraEnvironment === 'function' ? await extraEnvironment(root) : extraEnvironment;
    const session = await start(root, extra);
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

async function setImportFixture(app, file) {
  await app.evaluate((_electron, filename) => { process.env.SCRIPT_MIND_TEST_IMPORT = filename; }, file);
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

test('writing, recovery after closing, and reloading an externally changed Fountain file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inkmind-desktop-'));
  let app;
  try {
    const first = await start(root);
    app = first.app;
    const { window } = first;
    expect(window.url()).toMatch(/^scriptmind:\/\/app\//);
    await expect(window.locator('.brand')).toContainText('InkMind');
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

    const screenplays = join(root, 'Library', 'Screenplays');
    const files = await readdir(screenplays);
    const fountains = await Promise.all(files.filter(file => file.endsWith('.fountain')).map(async file => ({
      file,
      text: await readFile(join(screenplays, file), 'utf8'),
    })));
    const draft = fountains.find(({ text }) => text.startsWith('Title: Last Train\n'));
    expect(draft?.text).toContain('The station clock is still running.');
    const sidecar = draft.file.replace(/\.fountain$/, '.scpm');
    expect(await readFile(join(screenplays, sidecar), 'utf8')).not.toContain('The station clock is still running.');

    const second = await start(root, { SCRIPT_MIND_TEST_EXPORT_DIR: join(root, 'Conflicted Export') });
    app = second.app;
    const reopenedEditor = second.window.getByRole('textbox', { name: 'Screenplay editor' });
    await expect(second.window.getByRole('heading', { name: 'Last Train' })).toBeVisible();
    await expect(reopenedEditor).toContainText('The station clock is still running.');
    await expect(second.window.locator('html')).toHaveAttribute('data-theme', 'light');

    const fountain = join(screenplays, draft.file);
    const externalText = 'The platform clock has stopped.';
    const externallyChanged = draft.text.replace('The station clock is still running.', externalText);
    await writeFile(fountain, externallyChanged);
    const unsavedText = 'A rider steps out of the shadows.';
    await reopenedEditor.locator('[data-type="action"]').last().click();
    await second.window.keyboard.press('End');
    await second.window.keyboard.press('Enter');
    await second.window.keyboard.insertText(unsavedText);
    const reload = second.window.getByRole('button', { name: 'Reload saved screenplay', exact: true });
    await expect(reload).toBeVisible();
    expect(await readFile(fountain, 'utf8')).toBe(externallyChanged);

    await reload.click();
    const confirmation = second.window.getByRole('dialog', { name: 'Reload saved screenplay?' });
    await expect(confirmation).toBeVisible();
    await captureThemes(second.window, 'reload-screenplay');
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(reopenedEditor).toContainText(unsavedText);

    await second.window.getByRole('button', { name: 'Export', exact: true }).click();
    await second.window.getByRole('radio', { name: 'Fountain', exact: true }).check();
    await second.window.getByRole('button', { name: 'Export file' }).click();
    await expect(second.window.getByRole('dialog')).toBeHidden();
    expect(await readFile(join(root, 'Conflicted Export', 'Last Train.fountain'), 'utf8')).toContain(unsavedText);

    await reload.click();
    await confirmation.getByRole('button', { name: 'Reload screenplay', exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(reopenedEditor).toContainText(externalText);
    await expect(reopenedEditor).not.toContainText(unsavedText);
    await reopenedEditor.locator('[data-type="action"]').last().click();
    await second.window.keyboard.press('End');
    await second.window.keyboard.press('Enter');
    await second.window.keyboard.insertText('The last train rolls in.');
    await expect.poll(() => readFile(fountain, 'utf8')).toContain('The last train rolls in.');
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('scene builder, notes, timestamps, and portable exports', async () => {
  await withApp(async (window, root, app) => {
    const editor = window.getByRole('textbox', { name: 'Screenplay editor' });
    const noteText = 'Keep the lighthouse dark until the last shot.';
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
    await expect(editor).toBeFocused();
    await window.keyboard.insertText('A bright orange light fills the horizon.');
    await expect(editor.locator('[data-type="action"]')).toHaveText('A bright orange light fills the horizon.');

    await window.getByRole('button', { name: 'Timestamp', exact: true }).click();
    await window.getByRole('dialog').getByLabel('Timestamp').fill('00:04:12');
    await captureThemes(window, 'timestamp');
    await window.getByRole('button', { name: 'Insert timestamp' }).click();
    await expect(editor.locator('[data-type="timestamp"]')).toHaveText('00:04:12');

    await window.locator('button[data-command="note"]').click();
    await window.getByRole('textbox', { name: 'Writer’s note' }).fill(noteText);
    await captureThemes(window, 'note');
    await window.getByRole('button', { name: 'Insert note' }).click();
    await window.getByRole('tab', { name: /Notes/ }).click();
    await window.getByRole('button', { name: noteText }).click();
    await expect(editor.locator('[data-type="note"]')).toHaveClass(/has-caret/);
    const noteId = await editor.locator('[data-type="note"]').getAttribute('data-block-id');
    expect(noteId).toBeTruthy();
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
      ['Fountain', 'fountain', `[[${noteText}]]`],
      ['Final Draft', 'fdx', '<FinalDraft'],
    ]) {
      await window.getByRole('button', { name: 'Export', exact: true }).click();
      await window.getByRole('radio', { name: label, exact: true }).check();
      await window.getByRole('button', { name: 'Export file' }).click();
      await expect(window.getByRole('dialog')).toBeHidden();
      expect(await readFile(join(output, `Signal Fire Revision.${extension}`), 'utf8')).toContain(content);
    }

    const fountain = join(output, 'Signal Fire Revision.fountain');
    const metadata = join(output, 'Signal Fire Revision.scpm');
    expect(await readdir(output)).not.toContain('Signal Fire Revision.scpm');
    await rm(fountain);

    await window.getByRole('button', { name: 'Export', exact: true }).click();
    await window.getByRole('radio', { name: 'InkMind pair', exact: true }).check();
    await captureThemes(window, 'export-inkmind-pair');
    await window.getByRole('button', { name: 'Export pair', exact: true }).click();
    await expect(window.getByRole('dialog')).toBeHidden();
    const source = await readFile(fountain, 'utf8');
    expect(source).toContain('EXT. LIGHTHOUSE – DUSK');
    expect(source).toContain('A bright orange light fills the horizon.');
    // Keep the established Fountain marker readable by older editors.
    expect(source).toMatch(/00:04:12\s*\[\[ScriptMind timestamp\]\]/);
    expect(source).toContain(`[[${noteText}]]`);
    const companion = await readFile(metadata, 'utf8');
    expect(companion).not.toContain('A bright orange light fills the horizon.');
    expect(companion).not.toContain(noteText);

    await makeScript(window, 'Alternate Draft');
    for (const file of [metadata, fountain]) {
      await setImportFixture(app, file);
      await window.getByRole('button', { name: 'Script library', exact: true }).click();
      await window.getByRole('button', { name: 'Import', exact: true }).click();
      await expect(window.getByRole('dialog')).toBeHidden();
      await expect(window.getByRole('heading', { name: 'Signal Fire Revision' })).toBeVisible();
      await expect(editor.locator('[data-type="timestamp"]')).toHaveText('00:04:12');
      await expect(editor.locator('[data-type="note"]')).toHaveText(noteText);
      await expect(editor.locator('[data-type="note"]')).toHaveAttribute('data-block-id', noteId);
    }
  }, root => ({ SCRIPT_MIND_TEST_EXPORT_DIR: join(root, 'Exports') }));
});

test('import a long Fountain draft, navigate, and move a script to Recently Deleted', async () => {
  await withApp(async (window, root, app) => {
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
    await captureThemes(window, 'delete');
    await window.getByRole('button', { name: 'Move screenplay', exact: true }).click();
    await expect(window.getByRole('dialog', { name: 'Script library' })).toBeVisible();
    await expect(window.getByRole('button', { name: /The Observatory/ })).toHaveCount(0);
    const deleted = join(root, 'Library', 'Recently Deleted');
    const recoverable = await readdir(deleted);
    const fountain = recoverable.find(file => file.endsWith('.fountain'));
    expect(fountain).toBeDefined();
    expect(recoverable.sort()).toEqual([fountain, fountain.replace(/\.fountain$/, '.scpm')].sort());
    await setImportFixture(app, join(deleted, fountain));
    await window.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(window.getByRole('heading', { name: 'The Observatory Along the Northern Ridge' })).toBeVisible();
    await expect(window.getByRole('tab', { name: /Scenes 84/ })).toBeVisible();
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
