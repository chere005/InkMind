export const BLOCK_TYPES = Object.freeze({
  scene: Object.freeze({ label: 'Scene Heading', placeholder: 'INT. LOCATION – DAY' }),
  action: Object.freeze({ label: 'Action', placeholder: 'What happens on screen?' }),
  character: Object.freeze({ label: 'Character', placeholder: 'CHARACTER NAME' }),
  dialogue: Object.freeze({ label: 'Dialogue', placeholder: 'What do they say?' }),
  parenthetical: Object.freeze({ label: 'Parenthetical', placeholder: '(how they say it)' }),
  transition: Object.freeze({ label: 'Transition', placeholder: 'CUT TO:' }),
  shot: Object.freeze({ label: 'Shot', placeholder: 'CLOSE ON THE LETTER' }),
  title: Object.freeze({ label: 'Title Card', placeholder: 'THREE YEARS LATER' }),
  timestamp: Object.freeze({ label: 'Timestamp', placeholder: '00:00:00' }),
  note: Object.freeze({ label: 'Note', placeholder: 'Add a production or writing note…' }),
});

export const TYPE_ORDER = Object.freeze(Object.keys(BLOCK_TYPES));

const VERSION = 1;
const DEFAULT_TITLE = 'Untitled Screenplay';
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const LOCATION = /^(?:INT\.?\/EXT|EXT\.?\/INT|I\/E|INT|EXT|EST)(?:\.|\s|$)/i;
const TRANSITION = /(?:\bTO:|^FADE OUT\.?$|^FADE IN:$|^CUT TO BLACK\.?$)/i;
const TIMESTAMP = /^(?:\d{1,2}:)?[0-5]?\d:[0-5]\d(?:[.:]\d{1,3})?(?:\s+[AP]\.?M\.?)?$/i;
const PARENTHETICAL = /^\([^\n]*\)$/u;
const CHARACTER_TEXT = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}\-_'’ .&/]*$/u;
const SPOKEN_TYPES = new Set(['character', 'dialogue', 'parenthetical']);

function lineEndings(value) {
  return value.replace(/\r\n?/g, '\n').replaceAll('\0', '');
}

function singleLine(value) {
  return typeof value === 'string' ? lineEndings(value).replace(/\s*\n\s*/g, ' ').trim() : '';
}

function allocateID(value, used = new Set()) {
  let id = typeof value === 'string' && SAFE_ID.test(value) ? value : '';
  while (!id || used.has(id)) id = globalThis.crypto.randomUUID();
  used.add(id);
  return id;
}

export function createBlock(type = 'action', text = '') {
  if (typeof type !== 'string' || !Object.hasOwn(BLOCK_TYPES, type) || typeof text !== 'string') {
    throw new TypeError('Invalid screenplay element.');
  }
  return { id: allocateID(), type, text: lineEndings(text) };
}

export function createDocument({ title = '', author = '', blocks = [] } = {}) {
  return normalizeDocument({ version: VERSION, title, author, blocks });
}

export function normalizeDocument(value) {
  if (!value || value.version !== VERSION || !Array.isArray(value.blocks)) {
    throw new TypeError('This is not a supported KinoMind document.');
  }
  if ((value.title !== undefined && typeof value.title !== 'string') ||
      (value.author !== undefined && typeof value.author !== 'string')) {
    throw new TypeError('The screenplay title or author is invalid.');
  }

  const id = allocateID(value.id);
  const blockIDs = new Set();
  const blocks = [];
  for (const block of value.blocks) {
    if (!block || typeof block.type !== 'string' || !Object.hasOwn(BLOCK_TYPES, block.type) || typeof block.text !== 'string') {
      throw new TypeError('The screenplay contains an invalid element.');
    }
    blocks.push({ id: allocateID(block.id, blockIDs), type: block.type, text: lineEndings(block.text) });
  }

  return {
    version: VERSION,
    id,
    title: singleLine(value.title) || DEFAULT_TITLE,
    author: singleLine(value.author),
    blocks: blocks.length ? blocks : [createBlock()],
  };
}

export function nextBlockType(type, text) {
  if (typeof text === 'string' && !text.trim()) return 'action';
  if (type === 'character' || type === 'parenthetical') return 'dialogue';
  return 'action';
}

function uppercaseCue(value) {
  const name = value.replace(/\s*\^$/, '').replace(/\s*\([^\n)]*\)$/, '').trim();
  return /\p{L}/u.test(name) && name === name.toUpperCase() && CHARACTER_TEXT.test(name);
}

export function inferBlockType(text, previousType) {
  const line = text.trim();
  if (!line || line.startsWith('!')) return 'action';
  if (line.startsWith('@')) return 'character';
  if (/^\[\[[\s\S]*\]\]$/.test(line)) return 'note';
  if (/^>[^\n]*<$/.test(line)) return 'title';
  if (line.startsWith('>') || TRANSITION.test(line)) return 'transition';
  if (LOCATION.test(line) || /^\.[^.\s]/.test(line)) return 'scene';
  if (SPOKEN_TYPES.has(previousType)) return PARENTHETICAL.test(line) ? 'parenthetical' : 'dialogue';
  if (TIMESTAMP.test(line)) return 'timestamp';
  if (/^(?:CLOSE (?:UP|ON)|WIDE SHOT|ANGLE ON|INSERT|POV|MONTAGE)(?:[ :–—-]|$)/i.test(line)) return 'shot';
  if (line.length <= 36 && uppercaseCue(line)) return 'character';
  return 'action';
}

const METADATA_KEY = /^(title|credit|authors?|source|notes|draft date|date|contact|copyright|revision):\s*([^\n]*)$/i;
const INLINE_MARKER = /^(?:KinoMind|InkMind|ScriptMind) (shot|timestamp|parenthetical|dialogue)$/;

function fountainMetadata(lines, fallbackTitle) {
  let cursor = 0;
  while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
  if (!METADATA_KEY.test(lines[cursor] || '')) return { title: fallbackTitle, author: '', cursor: 0 };

  const fields = new Map();
  let key;
  for (; cursor < lines.length; cursor += 1) {
    const line = lines[cursor];
    const field = line.match(METADATA_KEY);
    if (field) {
      key = field[1].toLowerCase();
      fields.set(key, field[2]);
    } else if (/^(?:\t| {3})\s*\S/.test(line) && key) {
      const existing = fields.get(key);
      fields.set(key, existing ? `${existing} ${line.trim()}` : line.trim());
    } else {
      break;
    }
  }

  return {
    title: fields.get('title') || fallbackTitle,
    author: fields.get('author') || fields.get('authors') || '',
    cursor,
  };
}

function fountainRows(source) {
  const notes = [];
  const parts = [];
  let row = 0;
  let cursor = 0;
  let opening = null;
  for (const token of source.matchAll(/\\[\s\S]|\[\[|\]\]|\/\*|\*\//g)) {
    const [delimiter] = token;
    if (!opening && (delimiter === '[[' || delimiter === '/*')) {
      opening = token;
      continue;
    }
    if (!opening || (opening[0] === '[[' ? delimiter !== ']]' : delimiter !== '*/')) continue;

    const outside = source.slice(cursor, opening.index);
    row += outside.split('\n').length - 1;
    parts.push(outside);
    cursor = token.index + delimiter.length;
    if (opening[0] === '[[') {
      const note = source.slice(opening.index + 2, token.index);
      notes[row] ??= [];
      notes[row].push(note.replace(/\\([\\\]])/g, '$1').replace(/^ {2}$/gm, ''));
    }
    opening = null;
  }
  parts.push(source.slice(cursor));
  return parts.join('').split('\n').map((text, index) => ({ text, notes: notes[index] || [] }));
}

function fountainMarker(text, notes) {
  if (text.startsWith('!')) {
    return notes.map((note) => note.match(INLINE_MARKER)?.[1]).find((type) => type && type !== 'timestamp');
  }
  if (/^>[^\n]*<$/.test(text.trim()) && notes.some(note => note.match(INLINE_MARKER)?.[1] === 'timestamp')) return 'timestamp';
  return undefined;
}

function fountainElement(line, context, separated, hasNext, marker) {
  const trimmed = line.trim();
  if (marker === 'timestamp' && trimmed.startsWith('>') && trimmed.endsWith('<')) {
    return { type: marker, text: trimmed.slice(1, -1).trim() };
  }
  if (line.startsWith('!')) {
    return { type: marker || 'action', text: line.slice(1) };
  }
  if (trimmed.startsWith('@')) return { type: 'character', text: trimmed.slice(1).trimStart() };
  if (SPOKEN_TYPES.has(context) && !separated) {
    return PARENTHETICAL.test(trimmed)
      ? { type: 'parenthetical', text: trimmed }
      : { type: 'dialogue', text: trimmed };
  }
  if (trimmed.startsWith('>') && trimmed.endsWith('<')) {
    return { type: 'title', text: trimmed.slice(1, -1).trim() };
  }
  if (/^\.[^.\s]/.test(trimmed)) return { type: 'scene', text: trimmed.slice(1) };
  if (LOCATION.test(trimmed) && separated) return { type: 'scene', text: trimmed };
  if (trimmed.startsWith('>')) return { type: 'transition', text: trimmed.slice(1).trimStart() };
  if (trimmed === line.trimStart() && TRANSITION.test(trimmed) && separated && !hasNext) {
    return { type: 'transition', text: trimmed };
  }
  if (/^#+\s|^=[^=]|^={3,}$/.test(trimmed)) return { type: 'note', text: trimmed };
  if (separated && hasNext && uppercaseCue(trimmed)) return { type: 'character', text: trimmed };
  return { type: 'action', text: line };
}

function restoreLiteralFountainText({ type, text }) {
  const escapes = type === 'dialogue'
    ? /\\(\\|\[(?=\[))|(?<=\/)\\(\*)|^([ \t]*)\\([!@(])/g
    : /\\(\\|\[(?=\[))|(?<=\/)\\(\*)/g;
  return text.replace(escapes, (_match, literal, asterisk, indentation, speech) =>
    literal || asterisk || `${indentation}${speech}`);
}

export function importFountain(source, fallbackTitle = DEFAULT_TITLE) {
  const input = lineEndings(source).replace(/^\uFEFF/, '');
  const lines = input.split('\n');
  const { title, author, cursor } = fountainMetadata(lines, fallbackTitle);
  const rows = fountainRows(lines.slice(cursor).join('\n'));
  const blocks = [];
  let separated = true;
  let context = 'action';

  for (const [index, row] of rows.entries()) {
    const text = row.text;
    const marker = fountainMarker(text, row.notes);
    const manualBreak = /^ {2,}$/.test(text) && !separated;
    if (text.trim() || manualBreak) {
      const nextLine = rows[index + 1]?.text.trim();
      const element = fountainElement(text, context, separated, Boolean(nextLine), marker);
      element.text = restoreLiteralFountainText(element);
      const previous = blocks.at(-1);
      if (!separated && previous?.type === element.type && (element.type === 'action' || element.type === 'dialogue')) {
        previous.text += `\n${manualBreak ? '' : element.text}`;
      } else {
        blocks.push(createBlock(element.type, element.text));
      }
      context = element.type;
      separated = false;
    } else if (!row.notes.length) {
      separated = true;
    }

    for (const note of row.notes) {
      if ((!marker || note.match(INLINE_MARKER)?.[1] !== marker) && note.trim()) blocks.push(createBlock('note', note));
    }
  }
  return createDocument({ title, author, blocks });
}

export function formatParenthetical(value) {
  const text = value.trim();
  return text.startsWith('(') && text.endsWith(')') ? text : `(${text})`;
}

function formatFountainBlock(block, inDialogue) {
  const { type, text } = block;
  if (type === 'action') {
    return text.split('\n').map((line) => line ? `!${line}` : '  ').join('\n');
  }
  if (type === 'scene') return `.${text}`;
  if (type === 'character') return `@${text}`;
  if (type === 'transition') return `> ${text}`;
  if (type === 'title') return `> ${text} <`;
  if (type === 'timestamp') return `> ${text}[[KinoMind timestamp]] <`;
  if (type === 'shot') return `!${text}[[KinoMind shot]]`;
  if (type === 'note') {
    const escaped = text.replaceAll('\\', '\\\\').replaceAll(']', '\\]').replace(/^$/gm, '  ');
    return `[[${escaped}]]`;
  }
  if (type === 'parenthetical') {
    return inDialogue ? formatParenthetical(text) : `!${text}[[KinoMind parenthetical]]`;
  }
  if (!inDialogue) return `!${text}[[KinoMind dialogue]]`;
  return text.replace(/^$/gm, '  ');
}

export function exportFountain(value) {
  const document = normalizeDocument(value);
  const metadata = [`Title: ${document.title}`];
  if (document.author) metadata.push('Credit: Written by', `Author: ${document.author}`);
  let output = `${metadata.join('\n')}\n`;
  let previous;

  for (const block of document.blocks) {
    if (!block.text.trim()) continue;
    const spoken = block.type === 'dialogue' || block.type === 'parenthetical';
    const inDialogue = spoken && SPOKEN_TYPES.has(previous?.type);
    output += `${inDialogue ? '' : '\n'}${formatFountainBlock(block, inDialogue)}\n`;
    previous = block;
  }
  return output;
}

const FDX_TYPES = Object.freeze({
  scene: 'Scene Heading', action: 'Action', character: 'Character', dialogue: 'Dialogue',
  parenthetical: 'Parenthetical', transition: 'Transition', shot: 'Shot', title: 'Action', timestamp: 'Action',
});

const XML_ENTITY = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' });

function xmlText(text) {
  const validText = text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
  return `<Text>${validText.replace(/[&<>"']/g, (character) => XML_ENTITY[character])}</Text>`;
}

export function splitSceneHeading(value) {
  const match = value.match(/\s+#([A-Z\d.-]+)#\s*$/i);
  return match ? { text: value.slice(0, match.index), number: match[1] } : { text: value, number: null };
}

function fdxParagraph({ type, text, notes }) {
  const alignment = type === 'title' || type === 'timestamp' ? ' Alignment="Center"' : '';
  const heading = type === 'scene' ? splitSceneHeading(text) : null;
  const number = heading?.number ? ` Number="${heading.number}"` : '';
  const display = type === 'parenthetical' ? formatParenthetical(text) : heading?.text ?? text;
  const lines = [`    <Paragraph Type="${FDX_TYPES[type]}"${alignment}${number}>`];
  lines.push(`      ${xmlText(display)}`);
  for (const note of notes) {
    lines.push(`      <ScriptNote><Paragraph>${xmlText(note)}</Paragraph></ScriptNote>`);
  }
  lines.push('    </Paragraph>');
  return lines.join('\n');
}

export function exportFDX(value) {
  const document = normalizeDocument(value);
  const paragraphs = [];
  let leadingNotes = [];
  for (const block of document.blocks) {
    if (!block.text.trim()) continue;
    if (block.type === 'note') {
      (paragraphs.at(-1)?.notes || leadingNotes).push(block.text);
    } else {
      paragraphs.push({ ...block, notes: leadingNotes });
      leadingNotes = [];
    }
  }
  if (!paragraphs.length) paragraphs.push({ type: 'action', text: '', notes: leadingNotes });

  const title = `      <Paragraph Alignment="Center" SpaceBefore="192">${xmlText(document.title)}</Paragraph>`;
  const author = document.author ? [
    '      <Paragraph Alignment="Center" SpaceBefore="24"><Text>Written by</Text></Paragraph>',
    `      <Paragraph Alignment="Center">${xmlText(document.author)}</Paragraph>`,
  ] : [];

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>',
    '<FinalDraft DocumentType="Script" Template="No" Version="1">',
    '  <Content>', ...paragraphs.map(fdxParagraph), '  </Content>',
    '  <TitlePage>', '    <Content>', title, ...author, '    </Content>', '  </TitlePage>',
    '</FinalDraft>', '',
  ].join('\n');
}

const SCREENPLAY_COLUMNS = Object.freeze({ character: 25, dialogue: 35, parenthetical: 28, transition: 28 });
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;

function wrappedLines(text, columns) {
  let lines = 1;
  let length = 0;
  for (const word of text.trim().split(/\s+/u)) {
    const width = [...word].length;
    if (length && length + 1 + width > columns) {
      lines += 1;
      length = 0;
    }
    length += length ? 1 + width : width;
    if (length > columns) {
      const wraps = Math.floor((length - 1) / columns);
      lines += wraps;
      length -= wraps * columns;
    }
  }
  return lines;
}

export function getStats(document) {
  let words = 0;
  let scenes = 0;
  let lines = 0;
  let previous;
  for (const { type, text } of document.blocks) {
    if (!text.trim() || type === 'note') continue;
    if (type === 'scene') scenes += 1;
    words += text.match(WORD)?.length || 0;
    const inDialogue = (type === 'dialogue' || type === 'parenthetical') && SPOKEN_TYPES.has(previous);
    if (lines && !inDialogue) lines += 1;
    for (const line of text.split('\n')) lines += wrappedLines(line, SCREENPLAY_COLUMNS[type] || 60);
    previous = type;
  }
  return { words, scenes, pages: Math.ceil(lines / 54) };
}
