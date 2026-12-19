import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v72 radical declutter removes redundant widgets, noisy chrome, stale DLS Par, and keeps all build stamps synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  // Header live status pill hides cleanly when offline
  assert.match(hub, /pill\.hidden\s*=\s*pillMode\s*===\s*'offline'/);

  // Home pulse / form table clutter is hidden
  assert.match(hub, /if\s*\(pulse\)\s*pulse\.hidden\s*=\s*true;\s*if\s*\(panel\)\s*panel\.hidden\s*=\s*true;/);

  // Completed match cards have no redundant "Scorecard only" footer
  assert.match(hub, /function renderCardFooter\(card\)\s*\{\s*if\s*\(card\.status === 'complete'\)\s*return null;/);
  assert.doesNotMatch(hub, /Scorecard only/);

  // Home quiet state uses sleek 1-line bar instead of heavy boxed banner
  assert.match(hub, /cb-live-quiet-line/);
  assert.match(hub, /cb-quiet-chip/);

  // DLS Par is strictly gated on isDls so normal completed matches never show fake "DLS Par: 42"
  assert.match(hub, /if\s*\(s\.stats\?\.isDls\)\s*heroPills\.append/);

  // Scorecard & Info decluttered: no giant MATCH INSIGHTS, SCORECARD COVERAGE, RECENT FORM, or Download Match JSON
  assert.doesNotMatch(hub, /MATCH INSIGHTS/);
  assert.doesNotMatch(hub, /SCORECARD COVERAGE/);
  assert.doesNotMatch(hub, /RECENT FORM & HEAD-TO-HEAD/);
  assert.doesNotMatch(hub, /Download Match JSON/);
  assert.doesNotMatch(hub, /Analytics & Momentum/);
  assert.doesNotMatch(hub, /SCORING BREAKDOWN/);

  // Redundant Match Center top buttons, Studio duplicate bars, and Home install button hidden while preserving DOM IDs
  assert.match(html, /id="cbMatchVoiceBtn"[^>]*hidden=""/);
  assert.match(html, /id="cbMatchRefreshBtn"[^>]*hidden=""/);
  assert.match(html, /class="cb-section-head studio-deck-subhead" hidden=""/);
  assert.match(html, /class="home-state cb-status-strip" hidden=""/);
  assert.match(html, /class="home-links" hidden=""/);
  assert.match(html, /id="installAppHome" hidden=""/);
  assert.match(app, /\$\('installAppHome'\)\.hidden = true/);

  // Declutter CSS present (including explicit !important hide for offline header pill and full-width quiet strip)
  assert.match(css, /v72: Radical Declutter/);
  assert.match(css, /\.design-v19 \.cb-header-pill\.offline[\s\S]*?display:none!important/);
  assert.match(css, /\.design-v19 \.cb-home-cards>\.cb-live-quiet-line\{grid-column:1 \/ -1;width:100%\}/);

  // All 4 build stamps synced at >= v72
  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 72, `Expected Build >= v72 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
