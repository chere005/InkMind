'use strict';

const { BrowserWindow, dialog, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { EXTENSION, atomicWrite, decodeNative, encodeNative, readDocumentFile, safeFilename } = require('./storage.cjs');

const FORMATS = Object.freeze({
  scriptmind: 'ScriptMind Screenplay', fountain: 'Fountain Screenplay', fdx: 'Final Draft Screenplay', pdf: 'PDF Document',
});
const PRINT_URL = 'scriptmind://print/document.html';
const PRINT_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function isWithin(file, directory) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function createDocumentIO({ getWindow, library, core, documentsPath, testing }) {
  let exportsQueue = Promise.resolve();
  let printSession;
  let activeHTML;
  let latestExport;

  function serializeExport(operation) {
    const result = exportsQueue.then(operation);
    exportsQueue = result.catch(() => {});
    return result;
  }

  async function destination(title, format) {
    const fileName = `${safeFilename(title)}.${format}`;
    if (testing) {
      const directory = process.env.SCRIPT_MIND_TEST_EXPORT_DIR;
      if (!directory) return null;
      await fs.mkdir(directory, { recursive: true });
      return path.join(directory, fileName);
    }
    const result = await dialog.showSaveDialog(getWindow(), {
      title: `Export ${FORMATS[format]}`,
      defaultPath: path.join(documentsPath, fileName),
      filters: [{ name: FORMATS[format], extensions: [format] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    const file = result.filePath;
    if (result.canceled || !file) return null;
    return file.toLowerCase().endsWith(`.${format}`) ? file : `${file}.${format}`;
  }

  async function checkDestination(file) {
    await library.ensureLibrary();
    const directory = await fs.realpath(path.dirname(file));
    for (const reserved of library.reservedDirectories) {
      if (isWithin(directory, await fs.realpath(reserved))) {
        throw new Error('Choose an export location outside the ScriptMind library folders.');
      }
    }
  }

  async function importDocument() {
    let file;
    if (testing) {
      file = process.env.SCRIPT_MIND_TEST_IMPORT;
    } else {
      const result = await dialog.showOpenDialog(getWindow(), {
        title: 'Import Screenplay',
        properties: ['openFile'],
        filters: [{ name: 'Screenplays', extensions: ['scriptmind', 'fountain', 'txt'] }],
      });
      if (result.canceled) return null;
      [file] = result.filePaths;
    }
    if (!file) return null;
    const extension = path.extname(file).toLowerCase();
    if (![EXTENSION, '.fountain', '.txt'].includes(extension)) throw new Error('Choose a ScriptMind, Fountain, or plain text screenplay.');
    const { bytes } = await readDocumentFile(file);
    if (extension === EXTENSION) {
      return { ...decodeNative(bytes, core.normalizeDocument), id: core.createDocument().id };
    }
    return core.importFountain(bytes.replace(/^\uFEFF/, ''), path.basename(file, path.extname(file)));
  }

  async function writeExport(file, bytes) {
    await atomicWrite(file, bytes);
    latestExport = file;
    return { canceled: false, path: file };
  }

  function exportDocument(value, format) {
    return serializeExport(async () => {
      if (!['scriptmind', 'fountain', 'fdx'].includes(format)) throw new Error('Choose a ScriptMind, Fountain, or Final Draft export.');
      const document = core.normalizeDocument(value);
      const file = await destination(document.title, format);
      if (!file) return { canceled: true };
      await checkDestination(file);
      const generate = { scriptmind: encodeNative, fountain: core.exportFountain, fdx: core.exportFDX }[format];
      return writeExport(file, generate(document));
    });
  }

  function getPrintSession() {
    if (printSession) return printSession;
    printSession = session.fromPartition('scriptmind-print', { cache: false });
    printSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    printSession.setPermissionCheckHandler(() => false);
    printSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: details.url !== PRINT_URL }));
    printSession.protocol.handle('scriptmind', request => {
      if (request.url !== PRINT_URL || !activeHTML) return new Response(null, { status: 404 });
      return new Response(activeHTML, { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PRINT_CSP, 'Cache-Control': 'no-store',
      } });
    });
    return printSession;
  }

  async function printBytes(html) {
    activeHTML = html;
    let printWindow;
    let timeout;
    try {
      printWindow = new BrowserWindow({
        width: 816, height: 1056, show: false, focusable: false,
        webPreferences: {
          session: getPrintSession(), sandbox: true, contextIsolation: true, nodeIntegration: false,
          javascript: false, backgroundThrottling: false,
        },
      });
      const contents = printWindow.webContents;
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.on('will-frame-navigate', event => event.preventDefault());
      contents.on('will-redirect', event => event.preventDefault());
      return await Promise.race([
        (async () => {
          await printWindow.loadURL(PRINT_URL);
          return contents.printToPDF({
            pageSize: 'Letter', preferCSSPageSize: true, printBackground: true,
            margins: { top: 0, right: 0, bottom: 0, left: 0 },
          });
        })(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('PDF export took too long.')), 40_000); }),
      ]);
    } finally {
      clearTimeout(timeout);
      if (printWindow && !printWindow.isDestroyed()) printWindow.destroy();
      activeHTML = undefined;
    }
  }

  function exportPdf(html, title) {
    return serializeExport(async () => {
      if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > 48 * 1024 * 1024) {
        throw new Error('The screenplay could not be prepared for PDF export.');
      }
      const file = await destination(typeof title === 'string' ? title : '', 'pdf');
      if (!file) return { canceled: true };
      await checkDestination(file);
      return writeExport(file, await printBytes(html));
    });
  }

  function revealExport(file) {
    if (!file || file !== latestExport) return false;
    if (!testing) shell.showItemInFolder(file);
    return true;
  }

  return { importDocument, exportDocument, exportPdf, revealExport };
}

module.exports = { createDocumentIO };
