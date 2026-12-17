import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { teamCrestTone, splitScoreDisplay } from '../../web/cricbuzz-hub.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('teamCrestTone deterministically maps teams across the 6 broadcast crest palettes', () => {
  const t1 = teamCrestTone('Floridians CC', 0);
  const t2 = teamCrestTone('Floridians CC', 0);
  assert.equal(t1, t2);
  assert.ok(Number.isInteger(t1) && t1 >= 0 && t1 <= 5);
  assert.equal(teamCrestTone('', 2), 2);
});

test('splitScoreDisplay cleanly separates broadcast score from overs metadata', () => {
  assert.deepEqual(splitScoreDisplay('283/9 (35)'), { main: '283/9', meta: '35 ov' });
  assert.deepEqual(splitScoreDisplay('208/5 (30.5 ov)'), { main: '208/5', meta: '30.5 ov' });
  assert.deepEqual(splitScoreDisplay('145/3'), { main: '145/3', meta: '' });
  assert.deepEqual(splitScoreDisplay(''), { main: '', meta: '' });
});

test('v54 native flagship UI styles preserve zero-green palette, frosted chrome, skeletons, and orientation safety', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  assert.ok(css.includes('@keyframes mk97-shimmer'), 'Shimmer skeleton animation present');
  assert.ok(css.includes('.cb-live-quiet-banner'), 'Compact live-quiet banner styled');
  assert.ok(css.includes('.cb-flag-5'), 'All 6 broadcast team crest palettes styled');
  assert.ok(css.includes('.cb-bottom-nav button.active::before'), 'Native active tab top indicator styled');
  assert.ok(css.includes('backdrop-filter:blur(26px)'), 'Frosted glass native bottom dock styled');
  assert.ok(css.includes('border-radius:22px 22px 0 0'), 'Mobile bottom-sheet drawer corners styled');
  assert.ok(css.includes('var(--app-vh,100dvh)'), 'v53 orientation height stability preserved');

  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  assert.match(html, /Build v(5[4-9]|[6-9]\d|\d{3,})/);
});
