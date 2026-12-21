import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasLetterBodyText,
  sanitizeLetterBody,
} from '../src/modules/official-letters/sanitizeLetterHtml.js';

test('sanitizeLetterBody preserves allowed rich-text formatting and alignment classes', () => {
  const input =
    '<h3 class="letter-align-center">Notice</h3><p class="letter-align-justify">Dear <strong>Parent</strong>, please note <em>important</em> <u>dates</u>:</p><ul><li>First<br>line</li><li>Second</li></ul><ol><li>One</li></ol>';
  const output = sanitizeLetterBody(input);
  assert.equal(output, input);
  assert.equal(hasLetterBodyText(output), true);
});

test('sanitizeLetterBody strips dangerous tags, scripts, styles, event handlers, and unknown classes', () => {
  const input =
    '<p class="evil letter-align-right" style="color:red" onclick="alert(1)">Hello <b>World</b></p>' +
    '<script>alert("xss")</script>' +
    '<style>body{display:none}</style>' +
    '<iframe src="https://evil.test"></iframe>' +
    '<!-- hidden comment -->' +
    '<scr<script>ipt>alert(2)</script>' +
    '<img src="x" onerror="alert(3)">' +
    '<span data-x="1">safe text</span>';
  const output = sanitizeLetterBody(input);
  assert.equal(output, '<p class="letter-align-right">Hello <b>World</b></p>safe text');
  assert.equal(output.includes('<script'), false);
  assert.equal(output.includes('onclick'), false);
  assert.equal(output.includes('style='), false);
  assert.equal(output.includes('evil'), false);
  assert.equal(output.includes('onerror'), false);
});

test('sanitizeLetterBody preserves legacy plain text untouched', () => {
  const plain = 'Dear Parent,\n\nPlease clear fees where score < 50 is reviewed.\nRegards.';
  assert.equal(sanitizeLetterBody(plain), plain);
  assert.equal(hasLetterBodyText(plain), true);
});

test('hasLetterBodyText rejects empty, whitespace-only, tag-only, and script-only bodies', () => {
  assert.equal(hasLetterBodyText(''), false);
  assert.equal(hasLetterBodyText('   \n\t  '), false);
  assert.equal(hasLetterBodyText('<p><br></p>'), false);
  assert.equal(hasLetterBodyText('<p>&nbsp; &nbsp;</p>'), false);
  assert.equal(hasLetterBodyText('<script>alert(1)</script>'), false);
  assert.equal(hasLetterBodyText('<style>p{color:red}</style>'), false);
  assert.equal(hasLetterBodyText('<ul><li><br></li></ul>'), false);
});
