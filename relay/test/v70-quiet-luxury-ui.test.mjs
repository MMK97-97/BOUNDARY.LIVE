import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v70 suppresses noisy action notifications for info/success/good and reserves banner alerts for errors/warnings only', () => {
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const studio = fs.readFileSync(path.join(ROOT, 'web', 'studio.mjs'), 'utf8');

  assert.match(app, /function shouldShowNoticeBanner\(type = 'info'\)\s*\{\s*return type === 'error' \|\| type === 'warning';\s*\}/);
  assert.match(app, /if \(!text \|\| !shouldShowNoticeBanner\(type\)\)/);
  assert.match(hub, /const flashButtonLabel =/);
  assert.match(hub, /flashButtonLabel\(copyCardBtn, '✓ Copied'\)/);
  assert.match(studio, /const flashCopyBtn =/);
  assert.doesNotMatch(hub, /Following \$\{teamLabel\} — filter anytime/);
  assert.doesNotMatch(hub, /Live Voice \+ Chimes enabled/);
});

test('v70 applies flagship quiet-luxury obsidian glass polish with zero green notice banner and synced v70 stamps', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  assert.doesNotMatch(css, /#092c21f7/);
  assert.match(css, /v70: Quiet-Luxury Flagship Obsidian Glass Polish/);
  assert.match(css, /\.is-confirmed/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.cb-bottom-nav>button\.active::before/);

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 70, `Expected Build >= v70 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
