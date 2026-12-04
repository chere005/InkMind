import { Fragment, Schema, Slice } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { baseKeymap } from 'prosemirror-commands';
import { history, redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { BLOCK_TYPES, createBlock, inferBlockType, nextBlockType, TYPE_ORDER } from '../core/screenplay.mjs';

const schema = new Schema({
  nodes: {
    doc: { content: 'element+' },
    element: {
      content: 'text*',
      group: 'block',
      whitespace: 'pre',
      attrs: { id: { default: null }, type: { default: 'action' } },
      parseDOM: [
        { tag: 'p[data-type]', getAttrs: element => ({
          type: Object.hasOwn(BLOCK_TYPES, element.dataset.type) ? element.dataset.type : 'action',
        }) },
        { tag: 'p' },
      ],
      toDOM: node => ['p', { 'data-type': node.attrs.type, 'data-block-id': node.attrs.id ?? '' }, 0],
    },
    text: {},
  },
});

const searchKey = new PluginKey('script-search');

function makeElement({ id, type, text }) {
  return schema.nodes.element.create({ id, type }, text ? schema.text(text) : null);
}

function activeBlock(state) {
  const { $head } = state.selection;
  const index = Math.min($head.index(0), state.doc.childCount - 1);
  const node = state.doc.child(index);
  const position = $head.depth ? $head.before(1) : $head.pos === state.doc.content.size ? $head.pos - node.nodeSize : $head.pos;
  return { index, node, position };
}

function startOfBlock(transaction, position) {
  return TextSelection.near(transaction.doc.resolve(position + 1), 1);
}

function updateIds() {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(transaction => transaction.docChanged)) return null;
      const ids = new Set();
      const repair = state.tr;
      state.doc.forEach((node, position) => {
        let { id } = node.attrs;
        if (!id || ids.has(id)) {
          id = createBlock().id;
          repair.setNodeMarkup(position, null, { ...node.attrs, id });
        }
        ids.add(id);
      });
      return repair.docChanged ? repair.setMeta('addToHistory', false) : null;
    },
  });
}

function advanceBlock(state, dispatch) {
  const { selection } = state;
  const transaction = state.tr.deleteSelection();
  const $cursor = transaction.selection.$head;
  const node = $cursor.parent;
  const type = node.attrs.type;
  if (!type) return false;
  const text = node.textContent;
  const position = $cursor.before(1);
  if (!text.trim()) {
    if (type !== 'action' && dispatch) transaction.setNodeMarkup(position, null, { ...node.attrs, type: 'action' });
    if (transaction.docChanged && dispatch) dispatch(transaction.scrollIntoView());
    return true;
  }

  const atEnd = $cursor.parentOffset === node.content.size;
  let currentType = type;
  if (type === 'action' && atEnd && /^(?:\s*(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E)(?:\.|\s)|\s*@\S)/i.test(text)) {
    currentType = text.trim().startsWith('@') ? 'character' : 'scene';
    transaction.setNodeMarkup(position, null, { ...node.attrs, type: currentType });
    if (currentType === 'character') {
      const cueStart = text.indexOf('@');
      transaction.delete(position + 1 + cueStart, position + 2 + cueStart);
    }
  }
  const nextType = atEnd ? nextBlockType(currentType, text) : currentType;
  if (dispatch) {
    const nextAttrs = { type: nextType, id: createBlock().id };
    const splitPosition = transaction.mapping.map(selection.from);
    transaction.split(splitPosition, 1, [{ type: schema.nodes.element, attrs: nextAttrs }]);
    dispatch(transaction.scrollIntoView());
  }
  return true;
}

function setType(view, type) {
  const { state } = view;
  const { from, to } = state.selection;
  const active = activeBlock(state);
  const transaction = state.tr;
  state.doc.forEach((node, position) => {
    const containsSelection = from === to
      ? position === active.position
      : position + node.nodeSize > from && position + 1 < to;
    if (containsSelection && node.attrs.type !== type) transaction.setNodeMarkup(position, null, { ...node.attrs, type });
  });
  if (transaction.docChanged) view.dispatch(transaction.scrollIntoView());
  view.focus();
}

function cycleType(state, delta, view) {
  const { node } = activeBlock(state);
  const nextIndex = (TYPE_ORDER.indexOf(node.attrs.type) + delta + TYPE_ORDER.length) % TYPE_ORDER.length;
  setType(view, TYPE_ORDER[nextIndex]);
  return true;
}

function shortcuts() {
  return keymap({
    Enter: advanceBlock,
    'Shift-Enter': (state, dispatch) => {
      if (dispatch) dispatch(state.tr.insertText('\n').scrollIntoView());
      return true;
    },
    Tab: (state, _dispatch, view) => cycleType(state, 1, view),
    'Shift-Tab': (state, _dispatch, view) => cycleType(state, -1, view),
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
  });
}

function findMatches(doc, query) {
  const matches = [];
  if (query) {
    const matcher = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    doc.forEach((node, position) => {
      for (const match of node.textContent.matchAll(matcher)) {
        matches.push({ from: position + 1 + match.index, to: position + 1 + match.index + match[0].length });
      }
    });
  }
  return matches;
}

function searchPlugin() {
  return new Plugin({
    key: searchKey,
    state: {
      init: () => ({ query: '', index: -1, matches: [] }),
      apply(transaction, current, _old, state) {
        const update = transaction.getMeta(searchKey);
        if (!update && !transaction.docChanged) return current;
        const query = update?.query ?? current.query;
        const matches = findMatches(state.doc, query);
        const index = matches.length ? Math.max(0, Math.min(update?.index ?? current.index, matches.length - 1)) : -1;
        return { query, index, matches };
      },
    },
    props: {
      decorations(state) {
        const search = searchKey.getState(state);
        const handles = search.matches.map(({ from, to }, index) =>
          Decoration.inline(from, to, { class: index === search.index ? 'find-match find-current' : 'find-match' }));
        const { node, position } = activeBlock(state);
        const placeholder = node.content.size ? {} : { 'data-placeholder': BLOCK_TYPES[node.attrs.type].placeholder };
        handles.push(Decoration.node(position, position + node.nodeSize, {
          class: node.content.size ? 'has-caret' : 'has-caret empty-block',
          ...placeholder,
        }));
        return DecorationSet.create(state.doc, handles);
      },
    },
  });
}

function pasteScreenplay(view, event) {
  if (event.clipboardData?.getData('text/html').includes('data-pm-slice')) return false;
  const text = event.clipboardData?.getData('text/plain');
  if (!text || !/[\r\n]/.test(text)) return false;
  const state = view.state;
  const { node } = activeBlock(state);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let type = node.attrs.type;
  const blocks = lines.map((line, index) => {
    if (index) type = inferBlockType(line, type);
    return makeElement(createBlock(type, line));
  });
  const slice = new Slice(Fragment.fromArray(blocks), 1, 1);
  view.dispatch(state.tr.replaceSelection(slice).scrollIntoView());
  return true;
}

function insertBlocks(view, blocks) {
  const { state } = view;
  const { node, position } = activeBlock(state);
  const contents = blocks.map(makeElement);
  const transaction = state.tr;
  const start = node.textContent.trim() ? position + node.nodeSize : position;
  transaction.replaceWith(start, position + node.nodeSize, contents);
  const offset = contents.reduce((sum, element) => sum + element.nodeSize, 0) - 1;
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(start + offset), -1));
  view.dispatch(transaction.scrollIntoView());
  view.focus();
}

export function createEditor(container, blocks, onChange) {
  const plugins = [history(), updateIds(), searchPlugin(), shortcuts(), keymap(baseKeymap)];
  const stateFor = elements => EditorState.create({ schema, doc: schema.nodes.doc.create(null, elements.map(makeElement)), plugins });
  const view = new EditorView(container, {
    state: stateFor(blocks),
    attributes: { role: 'textbox', 'aria-label': 'Screenplay editor', 'aria-multiline': 'true', spellcheck: 'true' },
    handlePaste: pasteScreenplay,
    dispatchTransaction(transaction) {
      view.updateState(view.state.apply(transaction));
      onChange(transaction.docChanged);
    },
  });

  function search(query, delta = 0) {
    const state = view.state;
    const previous = searchKey.getState(state);
    const matches = query === previous.query ? previous.matches : findMatches(state.doc, query);
    const changed = query !== previous.query;
    let index = changed ? Math.max(0, matches.findIndex(match => match.from >= state.selection.from)) : previous.index;
    if (matches.length && delta) index = (index + delta + matches.length) % matches.length;
    if (!matches.length) index = -1;
    const transaction = state.tr.setMeta(searchKey, { query, index });
    if (index >= 0) transaction.setSelection(TextSelection.create(transaction.doc, matches[index].from));
    view.dispatch(transaction);
    if (index >= 0) {
      const direct = view.dom.querySelector('.find-current');
      direct?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return { index, total: matches.length };
  }

  return {
    get blocks() {
      const elements = [];
      view.state.doc.forEach(node => elements.push({ ...node.attrs, text: node.textContent }));
      return elements;
    },
    get active() {
      const { index, node } = activeBlock(view.state);
      return { index, ...node.attrs, text: node.textContent };
    },
    get canUndo() { return undoDepth(view.state) > 0; },
    get canRedo() { return redoDepth(view.state) > 0; },
    setBlocks: elements => view.updateState(stateFor(elements)),
    focus: () => view.focus(),
    undo: () => { undo(view.state, view.dispatch); view.focus(); },
    redo: () => { redo(view.state, view.dispatch); view.focus(); },
    setType: type => setType(view, type),
    insert: elements => insertBlocks(view, elements),
    search,
    searchStatus() {
      const status = searchKey.getState(view.state);
      return { index: status.index, total: status.matches.length };
    },
    goTo(id, focus = true) {
      const { state } = view;
      state.doc.forEach((node, position) => {
        if (node.attrs.id !== id) return;
        const transaction = state.tr;
        view.dispatch(transaction.setSelection(startOfBlock(transaction, position)));
        view.nodeDOM(position)?.scrollIntoView({ block: 'center', inline: 'nearest' });
        if (focus) view.focus();
      });
    },
  };
}
