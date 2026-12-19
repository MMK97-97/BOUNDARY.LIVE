import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v59 enhances Matches page command toolbar, sculpted cards, winner cues, and search icon', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');

  assert.ok(html.includes('id="i-search"'), 'Inline magnifying glass SVG symbol present');
  assert.ok(html.includes('class="cb-matches-toolbar"'), 'Unified frosted Matches toolbar wrapper present');
  assert.ok(html.includes('class="cb-search-icon"'), 'Search icon rendered inside Matches search row');
  assert.match(html, /Build v(59|[6-9]\d|\d{3,})/);

  assert.ok(hub.includes('cb-group-count'), 'Matches groups render structured pill count badges');
  assert.ok(hub.includes('cb-feed-badges'), 'Matches cards render structured badge cluster including match-time pills');
  assert.ok(hub.includes('cb-feed-actions'), 'Matches cards render frosted footer action bar for active/upcoming matches');
  assert.ok(hub.includes("btn.classList.toggle('has-live'"), 'Matches status pills highlight live count dynamically');

  assert.ok(css.includes('.design-v19 .cb-matches-toolbar'), 'Matches frosted toolbar styled');
  assert.ok(css.includes('.design-v19 .cb-feed-row.status-live::before'), 'Status-coded live left rail styled on Matches cards');
  assert.ok(css.includes('.design-v19 .cb-feed-team.is-winner'), 'Matches card winner highlight styled');
});

test('v59 enhances Go Live Cinema Studio header, floating standby stage, color-coded dock, and crimson Go-Live transport', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');

  assert.ok(css.includes('.design-v19 .stage-header>.screen-steps{display:none}'), 'Redundant second header row hidden to maximize cinema viewfinder height');
  assert.ok(css.includes('.design-v19 .studio:not(.camera-open) .standby-copy'), 'Floating frosted glass standby stage styled');
  assert.ok(css.includes('.design-v19 .side-actions button:nth-child(2)>span'), 'Color-coded broadcast tool icon tiles styled');
  assert.ok(css.includes('.design-v19 .player-controls .red-pill'), 'Crimson broadcast Go-Live pill CTA styled');
  assert.ok(css.includes('height:auto!important'), 'Portrait & landscape standby glass stage hugs content without vertical stretch');
  assert.ok(css.includes('var(--app-vh,100dvh)'), 'Mobile viewport orientation height lock preserved');
});
