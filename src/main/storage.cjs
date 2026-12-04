'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const EXTENSION = '.scriptmind';
const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

class InvalidDocumentError extends Error {}

function validId(id) {
  if (typeof id !== 'string' || !DOCUMENT_ID.test(id)) throw new TypeError('Invalid screenplay ID.');
  return id;
}

function safeFilename(title) {
  const normalized = String(title ?? '').normalize('NFKC').replace(/[<>:"/\\|?*\p{Cc}]/gu, '-');
  let filename = '';
  for (const character of normalized) {
    if (Buffer.byteLength(filename) + Buffer.byteLength(character) > 176) break;
    filename += character;
  }
  return filename.trim().replace(/^[. ]+|[. ]+$/g, '')
    .replace(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?=\.|$)/i, '$&-') || 'Untitled Screenplay';
}

async function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  const handle = await fs.open(directory, 'r');
  try {
    await handle.sync();
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP'].includes(error.code)) throw error;
  } finally {
    await handle.close();
  }
}

async function replaceFile(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 6) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

async function atomicWrite(destination, content) {
  const directory = path.dirname(destination);
  const temp = path.join(directory, `.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temp, 'wx', 0o600);
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await replaceFile(temp, destination);
    await syncDirectory(directory);
  } finally {
    await handle?.close().catch(() => {});
    await fs.unlink(temp).catch(() => {});
  }
}

async function readDocumentFile(file) {
  const handle = await fs.open(file, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > MAX_DOCUMENT_BYTES) {
      throw new Error('Choose a screenplay file smaller than 32 MB.');
    }
    const bytes = await handle.readFile({ encoding: 'utf8' });
    return { bytes, modifiedAt: stats.mtime.toISOString() };
  } finally {
    await handle.close();
  }
}

function decodeNative(bytes, normalizeDocument, expectedId) {
  let value;
  try {
    value = JSON.parse(bytes.replace(/^\uFEFF/, ''));
  } catch {
    throw new InvalidDocumentError('ScriptMind could not read this screenplay file.');
  }
  if (Number.isInteger(value?.version) && value.version > 1) {
    throw new Error('This screenplay needs a newer version of ScriptMind.');
  }
  try {
    const document = normalizeDocument(value);
    if (expectedId && document.id !== expectedId) throw new Error('Mismatched screenplay ID.');
    return document;
  } catch {
    throw new InvalidDocumentError('ScriptMind could not read this screenplay file.');
  }
}

function encodeNative(document) {
  const bytes = `${JSON.stringify(document, null, 2)}\n`;
  if (Buffer.byteLength(bytes) > MAX_DOCUMENT_BYTES) throw new Error('This screenplay is larger than 32 MB.');
  return bytes;
}

function summary(document, modifiedAt, recovered = false) {
  const { id, title, author } = document;
  return { id, title, author, modifiedAt, ...(recovered && { recovered: true }) };
}

function createStore(root, normalizeDocument) {
  const scripts = path.join(root, 'Screenplays');
  const recovery = path.join(root, 'Recovery');
  const recentlyDeleted = path.join(root, 'Recently Deleted');
  const primaryPath = id => path.join(scripts, `${validId(id)}${EXTENSION}`);
  const recoveryPath = id => path.join(recovery, `${validId(id)}${EXTENSION}`);
  const damagedPath = id => path.join(recovery, `${id}.damaged-${randomUUID()}${EXTENSION}`);
  const removedIds = new Set();
  let queue = Promise.resolve();
  let init;

  function serialize(operation) {
    const result = queue.then(async () => {
      init ??= Promise.all([scripts, recovery, recentlyDeleted].map(directory => fs.mkdir(directory, { recursive: true, mode: 0o700 })));
      try {
        await init;
      } catch (error) {
        init = undefined;
        throw error;
      }
      return operation();
    });
    queue = result.catch(() => {});
    return result;
  }

  async function readActive(id) {
    const active = await readDocumentFile(primaryPath(id));
    try {
      return { document: decodeNative(active.bytes, normalizeDocument, id), modifiedAt: active.modifiedAt };
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      let backup;
      try {
        backup = await readDocumentFile(recoveryPath(id));
      } catch (backupError) {
        if (backupError.code === 'ENOENT') throw error;
        throw backupError;
      }
      return { document: decodeNative(backup.bytes, normalizeDocument, id), modifiedAt: backup.modifiedAt, recovered: true };
    }
  }

  function list() {
    return serialize(async () => {
      const entries = await fs.readdir(scripts, { withFileTypes: true });
      const documents = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(EXTENSION)) continue;
        const id = entry.name.slice(0, -EXTENSION.length);
        if (!DOCUMENT_ID.test(id)) continue;
        try {
          const { document, modifiedAt, recovered } = await readActive(id);
          documents.push(summary(document, modifiedAt, recovered));
        } catch (error) {
          if (error.code === 'ENOENT') continue;
          const info = await fs.stat(primaryPath(id)).catch(() => null);
          if (info) documents.push({ id, title: 'Unreadable screenplay', author: '', modifiedAt: info.mtime.toISOString(), unreadable: true });
        }
      }
      return documents.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    });
  }

  function load(id) {
    return serialize(async () => (await readActive(id)).document);
  }

  function save(value) {
    return serialize(async () => {
      const document = normalizeDocument(value);
      if (removedIds.has(document.id)) throw new Error('This screenplay was moved to Recently Deleted.');
      const file = primaryPath(document.id);
      const content = encodeNative(document);
      let previous;
      try {
        previous = await readDocumentFile(file);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (previous?.bytes === content) return summary(document, previous.modifiedAt);
      if (previous) {
        let backup = recoveryPath(document.id);
        try {
          decodeNative(previous.bytes, normalizeDocument, document.id);
        } catch (error) {
          if (!(error instanceof InvalidDocumentError)) throw error;
          backup = damagedPath(document.id);
        }
        await atomicWrite(backup, previous.bytes);
      }
      await atomicWrite(file, content);
      return summary(document, (await fs.stat(file)).mtime.toISOString());
    });
  }

  function remove(id) {
    return serialize(async () => {
      const file = primaryPath(id);
      let active;
      try {
        active = await readActive(id);
      } catch (error) {
        if (error.code === 'ENOENT') return { removed: false };
      }
      const date = new Date().toISOString().slice(0, 10);
      const title = active?.document.title ?? 'Screenplay';
      const destination = path.join(recentlyDeleted, `${safeFilename(title)} — ${date} — ${randomUUID()}${EXTENSION}`);
      if (active?.recovered) {
        // Keep a readable copy before moving the damaged source out of the active library.
        try {
          await atomicWrite(destination, encodeNative(active.document));
          await replaceFile(file, damagedPath(id));
        } catch (error) {
          await fs.unlink(destination).catch(() => {});
          throw error;
        }
      } else {
        await replaceFile(file, destination);
      }
      removedIds.add(id);
      await syncDirectory(scripts);
      await syncDirectory(active?.recovered ? recovery : recentlyDeleted);
      return { removed: true, path: destination };
    });
  }

  function ensureLibrary() {
    return serialize(() => root);
  }

  return { list, load, save, remove, ensureLibrary, reservedDirectories: [scripts, recovery, recentlyDeleted] };
}

module.exports = { EXTENSION, atomicWrite, createStore, decodeNative, encodeNative, readDocumentFile, safeFilename };
