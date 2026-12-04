import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrintHtml } from '../src/renderer/print.mjs';

function script(blocks, metadata = {}) {
  return { title: 'Half Light', author: 'A. Writer', blocks, ...metadata };
}

test('PDF includes a cover and screenplay formatting and excludes notes by default', () => {
  const html = buildPrintHtml(script([
    { type: 'scene', text: 'Ext. station - dawn' },
    { type: 'action', text: 'A train arrives.' },
    { type: 'character', text: 'Jules (v.o.)' },
    { type: 'parenthetical', text: 'softly' },
    { type: 'dialogue', text: 'We made it.\nKeep walking.' },
    { type: 'shot', text: 'close on the ticket' },
    { type: 'transition', text: 'cut to:' },
    { type: 'title', text: 'Later that year' },
    { type: 'timestamp', text: '00:00:42' },
    { type: 'note', text: 'Confirm station access.' },
  ]));

  assert.match(html, /size: letter;/);
  assert.match(html, /margin: 1in 0\.25in 1in 0\.75in;/);
  assert.match(html, /\.screenplay \{ padding-inline: 0\.75in; \}/);
  assert.match(html, /font: 12pt\/12pt "Courier New"/);
  assert.match(html, /<header class="cover"><h1>Half Light<\/h1><p class="byline">Written by<\/p><p>A\. Writer<\/p><\/header>/);
  assert.match(html, /<p class="scene">EXT\. STATION - DAWN<\/p>/);
  assert.match(html, /<p class="action">A train arrives\.<\/p>/);
  assert.match(html, /<p class="character">JULES \(V\.O\.\)<\/p>/);
  assert.match(html, /<p class="parenthetical">\(softly\)<\/p>/);
  assert.match(html, /<p class="dialogue">We made it\.\nKeep walking\.<\/p>/);
  assert.match(html, /<p class="shot">CLOSE ON THE TICKET<\/p>/);
  assert.match(html, /<p class="transition">CUT TO:<\/p>/);
  assert.match(html, /<p class="title">Later that year<\/p>/);
  assert.match(html, /<p class="timestamp">00:00:42<\/p>/);
  assert.doesNotMatch(html, /Confirm station access|<span class="scene-number/);
});

test('PDF options include notes and honor explicit scene numbers', () => {
  const doc = script([
    { type: 'scene', text: 'INT. HALL #7A#' },
    { type: 'scene', text: ' ' },
    { type: 'note', text: 'Bring an extra coat.' },
    { type: 'scene', text: 'EXT. COURT' },
    { type: 'parenthetical', text: '(under her breath)' },
  ]);
  const html = buildPrintHtml(doc, { titlePage: false, sceneNumbers: true, includeNotes: true });
  assert.doesNotMatch(html, /<header|A\. Writer|#7A#/);
  assert.match(html, /class="scene-number left">7A<\/span><span class="scene-number right" aria-hidden="true">7A<\/span>INT\. HALL/);
  assert.match(html, /class="scene-number left">2<\/span><span class="scene-number right" aria-hidden="true">2<\/span>EXT\. COURT/);
  assert.match(html, /<p class="note">\[Note: Bring an extra coat\.\]<\/p>/);
  assert.match(html, /<p class="parenthetical">\(under her breath\)<\/p>/);
  assert.match(buildPrintHtml(doc), /<p class="scene">INT\. HALL<\/p>/);
});

test('PDF treats metadata and block content as text and keeps long unbroken lines', () => {
  const longWord = 'Z'.repeat(15000);
  const markup = '<img src="https://example.test/pixel.png"> & <script>alert(1)</script> \'quoted\'';
  const html = buildPrintHtml(script([
    { type: 'action', text: `${markup}\n${longWord}` },
    { type: 'action" onclick="void(0)', text: 'Unknown element' },
  ], { title: '</title><style>body{display:none}</style>', author: 'A & B' }));

  assert.match(html, /<title>&lt;\/title&gt;&lt;style&gt;body\{display:none\}&lt;\/style&gt;<\/title>/);
  assert.match(html, /<p>A &amp; B<\/p>/);
  assert.match(html, /&lt;img src=&quot;https:\/\/example\.test\/pixel\.png&quot;&gt; &amp; &lt;script&gt;alert\(1\)&lt;\/script&gt; &#39;quoted&#39;/);
  assert.match(html, /<p class="action">Unknown element<\/p>/);
  assert.ok(html.includes(longWord));
  assert.doesNotMatch(html, /<img\b|<script\b|onclick=/);
});

test('PDF handles a blank draft and suppresses an empty byline', () => {
  const doc = script([{ type: 'action', text: '\n' }], { title: ' ', author: '' });
  assert.match(buildPrintHtml(doc), /<body><header class="cover"><h1>Untitled Screenplay<\/h1><\/header><\/body>/);
  assert.match(buildPrintHtml(doc, { titlePage: false }), /<body><\/body>/);
});
