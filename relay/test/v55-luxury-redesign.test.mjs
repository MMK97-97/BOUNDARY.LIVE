import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v55 MK97 4.0 luxury broadcast redesign includes hero matchup cards, floating pill dock, brushed gold pills, and desktop 2-col grids', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  assert.ok(css.includes('.cb-hero-card'), 'Featured broadcast hero matchup card styled');
  assert.ok(css.includes('.cb-hero-faceoff'), 'Symmetric team face-off layout styled');
  assert.ok(css.includes('.cb-hero-vs'), 'Sculpted VS medallion styled');
  assert.ok(css.includes('border-radius:26px'), 'Floating liquid-glass pill bottom dock styled');
  assert.ok(css.includes('#fae08d'), 'Brushed champagne-gold active league pill styled');
  assert.ok(css.includes('.cb-feed-grid'), 'Desktop/tablet 2-column Matches grid styled');
  assert.ok(css.includes('@media(min-width:720px)'), 'Responsive 2-column desktop/tablet breakpoint present');
  assert.ok(css.includes('@media(min-width:1080px)'), 'Desktop top bar column alignment present');

  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  assert.ok(hub.includes('cb-hero-card'), 'Home renders Featured Broadcast Hero card');
  assert.ok(hub.includes('cb-hero-faceoff'), 'Featured Hero renders symmetric face-off layout');
  assert.ok(hub.includes('cb-feed-grid'), 'Matches feed wraps rows in 2-col responsive grid');

  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  assert.match(html, /Build v(5[5-9]|[6-9]\d|\d{3,})/);
});
