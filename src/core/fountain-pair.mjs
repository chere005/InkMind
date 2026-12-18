import { createHash } from 'node:crypto';
import { BLOCK_TYPES, importFountain, normalizeDocument } from './screenplay.mjs';

const FORMAT = 'kinomind-metadata';
const VERSION = 1;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CHECKSUM = /^[a-f0-9]{64}$/;
const SPOKEN = new Set(['character', 'dialogue', 'parenthetical']);
const FIXED_WRAPPERS = Object.freeze({
  scene: ['.', ''],
  action: ['!', ''],
  character: ['@', ''],
  transition: ['> ', ''],
  shot: ['!', '[[KinoMind shot]]'],
  title: ['> ', ' <'],
  timestamp: ['> ', '[[KinoMind timestamp]] <'],
});

function checksum(fountain) {
  return createHash('sha256').update(fountain, 'utf8').digest('hex');
}

function escapeText(text, mode) {
  let escaped = text.replace(/\\(?=[\\\[\]*!@(\uD800-\uDFFF]|u[dD][89a-fA-F][a-fA-F0-9]{2}|$)|[\uD800-\uDFFF]/gu, character => {
    if (character === '\\') return '\\\\';
    return `\\u${character.charCodeAt(0).toString(16)}`;
  });
  if (mode === 'note') return escaped.replace(/\](?=\]|$)/g, '\\]');
  if (mode === 'title-page') return escaped;

  escaped = escaped.replace(/\[(?=\[)|(?<=\/)\*/g, '\\$&');
  return mode === 'dialogue' ? escaped.replace(/^(\s*)([!@(])/, '$1\\$2') : escaped;
}

function unescapeText(text) {
  return text.replace(/\\(?:u([dD][89a-fA-F][a-fA-F0-9]{2})|([\\\[\]*!@(]))/gu, (_match, surrogate, symbol) =>
    surrogate ? String.fromCharCode(Number.parseInt(surrogate, 16)) : symbol);
}

function wrappers(type, text, inDialogue) {
  if (inDialogue && type === 'dialogue') return ['', ''];
  if (inDialogue && type === 'parenthetical') {
    return /^\([^\n]*\)$/.test(text.trim()) ? ['', ''] : ['(', ')'];
  }
  return FIXED_WRAPPERS[type] || ['!', `[[KinoMind ${type}]]`];
}

export function encodePair(value) {
  return buildPair(value, false);
}

// A migration can stop after writing Fountain but before replacing the original
// JSON. Compare both encodings exactly, without rewriting the author's notes.
export function matchesMigration(value, fountain) {
  return encodePair(value).fountain === fountain ||
    ['ScriptMind', 'InkMind'].some(name => fountain.includes(`[[${name} `) && buildPair(value, name).fountain === fountain);
}

function buildPair(value, legacyName) {
  const document = normalizeDocument(value);
  const parts = [];
  let length = 0;
  function append(text) {
    parts.push(text);
    length += text.length;
  }
  function payload(text, mode) {
    const source = escapeText(text, mode);
    // Ranges count JavaScript string units so they can be read with String.slice.
    const range = [length, source.length];
    append(source);
    return range;
  }

  append('Title: ');
  const titleRange = payload(document.title, 'title-page');
  let authorRange = null;
  if (document.author) {
    append('\nCredit: Written by\nAuthor: ');
    authorRange = payload(document.author, 'title-page');
  }
  append('\n');

  const blocks = [];
  let previous;
  for (const { id, type, text } of document.blocks) {
    const data = { id, type, ranges: [] };
    blocks.push(data);
    if (!text) {
      data.ranges.push([length, 0]);
      continue;
    }

    const speaking = type === 'dialogue' || type === 'parenthetical';
    const inDialogue = speaking && SPOKEN.has(previous);
    if (!inDialogue) append('\n');
    const lines = text.split('\n');
    if (type === 'note') append('[[');
    for (const line of lines) {
      const emptyLine = line === '';
      const [prefix, suffix] = wrappers(type, line, inDialogue);
      if (type !== 'note' && !(inDialogue && type === 'dialogue' && emptyLine)) append(prefix);
      if (emptyLine && (type === 'note' || (inDialogue && type === 'dialogue'))) append('  ');
      data.ranges.push(payload(line, inDialogue && type === 'dialogue' ? 'dialogue' : type));
      if (type !== 'note') append(legacyName ? suffix.replace('[[KinoMind ', `[[${legacyName} `) : suffix);
      if (type !== 'note' || data.ranges.length < lines.length) append('\n');
    }
    if (type === 'note') append(']]\n');
    previous = type;
  }

  const fountain = parts.join('');
  const metadata = JSON.stringify({
    format: FORMAT, version: VERSION, id: document.id, checksum: checksum(fountain), titleRange, authorRange, blocks,
  });
  return { fountain, metadata: `${metadata}\n` };
}

function isID(value) {
  return typeof value === 'string' && ID.test(value);
}

function rangeEnd(range, previousEnd) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const [start, length] = range;
  return Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= previousEnd && length >= 0 &&
    Number.isSafeInteger(start + length) ? start + length : null;
}

function metadataObject(metadata) {
  if (typeof metadata !== 'string') return null;
  try {
    const value = JSON.parse(metadata.replace(/^\uFEFF/, ''));
    return [FORMAT, 'inkmind-metadata', 'scriptmind-metadata'].includes(value?.format) ? value : null;
  } catch {
    return null;
  }
}

export function isPairMetadata(metadata) {
  return metadataObject(metadata) !== null;
}

function parseMetadata(metadata, sourceLength = Infinity) {
  const value = metadataObject(metadata);
  if (!value || value.version !== VERSION || !isID(value.id) ||
      typeof value.checksum !== 'string' || !CHECKSUM.test(value.checksum) || !Array.isArray(value.blocks) || !value.blocks.length) {
    return null;
  }

  let end = rangeEnd(value.titleRange, 0);
  if (end === null || !value.titleRange[1]) return null;
  if (value.authorRange !== null) end = rangeEnd(value.authorRange, end);
  if (end === null) return null;

  const ids = new Set();
  for (const block of value.blocks) {
    if (!block || !isID(block.id) || ids.has(block.id) || typeof block.type !== 'string' ||
        !Object.hasOwn(BLOCK_TYPES, block.type) || !Array.isArray(block.ranges) || !block.ranges.length) return null;
    for (const range of block.ranges) {
      end = rangeEnd(range, end);
      if (end === null) return null;
    }
    ids.add(block.id);
  }
  return end <= sourceLength ? value : null;
}

export function inspectPairMetadata(metadata) {
  return parseMetadata(metadata);
}

function matchingMetadata(fountain, metadata) {
  const data = parseMetadata(metadata, fountain.length);
  return data && data.checksum === checksum(fountain) ? data : null;
}

export function pairMetadataMatches(fountain, metadata) {
  return matchingMetadata(fountain, metadata) !== null;
}

export function decodePair(fountain, metadata, { id, fallbackTitle } = {}) {
  const data = matchingMetadata(fountain, metadata);
  if (!data) {
    const document = importFountain(fountain, fallbackTitle);
    return id === undefined ? document : normalizeDocument({ ...document, id });
  }

  function read([offset, length]) {
    return unescapeText(fountain.slice(offset, offset + length));
  }
  return normalizeDocument({
    version: 1,
    id: id ?? data.id,
    title: read(data.titleRange),
    author: data.authorRange ? read(data.authorRange) : '',
    blocks: data.blocks.map(({ id: blockID, type, ranges }) => ({ id: blockID, type, text: ranges.map(read).join('\n') })),
  });
}
