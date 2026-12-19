import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v56 MK97 5.0 cinema broadcast polish wires stadium pitch arcs, winner tags, arena strip, milestone badges, and viewfinder reticles', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  assert.ok(css.includes('.cb-hero-body::before'), 'Concentric stadium pitch-arc hero backdrop styled');
  assert.ok(css.includes('.cb-hero-winner-tag'), 'Hero winner micro-badge styled');
  assert.ok(css.includes('.cb-arena-strip'), 'Match Center dual-crest arena header styled');
  assert.ok(css.includes('.cb-milestone-badge'), 'Sculpted gold milestone badges styled');
  assert.ok(css.includes('.camera-placeholder::after'), 'Live Studio cinema viewfinder corner reticles styled');
  assert.ok(css.includes('.stage-header>.icon-button svg'), 'Landscape back chevron sizing fixed');
  assert.ok(css.includes('.design-v19 #authHome'), 'Executive Auth entry pill button styled');

  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  assert.ok(hub.includes('cb-hero-winner-tag'), 'Hero card renders winner tag');
  assert.ok(hub.includes('cb-arena-strip'), 'Match Center renders arena matchup header');
  assert.ok(hub.includes('cb-milestone-badge'), 'Scorecard renders structured milestone pills');
  assert.ok(hub.includes('cb-quiet-chip'), 'League pulse strip includes 1-tap quick-action chips');

  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  assert.match(html, /Build v(5[6-9]|[6-9]\d|\d{3,})/);
});
