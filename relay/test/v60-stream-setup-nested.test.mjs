import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v60 structures Stream Setup into a 2x2 pre-flight bento card and clean nested accordions', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const setup = fs.readFileSync(path.join(ROOT, 'web', 'stream-setup.mjs'), 'utf8');
  const studio = fs.readFileSync(path.join(ROOT, 'web', 'studio.mjs'), 'utf8');

  assert.ok(html.includes('class="setup-intro setup-hero-card"'), 'Hero pre-flight card present');
  assert.ok(html.includes('class="setup-launch-card"'), 'Elevated launch card positioned above nested sections');
  assert.ok(html.includes('id="setupPlatformsAccordion"'), 'Streaming Platforms nested accordion present');
  assert.ok(html.includes('id="setupCloudAccordion"'), 'Cloud Studio & Account nested accordion present');
  assert.ok(html.includes('id="setupQuickStudioAccordion"'), 'Broadcast Controls & Quality nested accordion present');
  assert.ok(html.includes('id="setupPrivacyGuideAccordion"'), 'Privacy & Hosting Guide nested accordion present');
  assert.ok(html.includes('id="moreStudioToolsAccordion"'), 'Stream Settings More Studio Tools nested accordion present');
  assert.match(html, /Build v(6\d|[7-9]\d|\d{3,})/);

  assert.ok(setup.includes('setupPlatformsBadge'), 'stream-setup.mjs syncs live platform count badge');
  assert.ok(setup.includes('setupCloudBadge'), 'stream-setup.mjs syncs live cloud connection badge');
  assert.ok(setup.includes("setupCloudAccordion').open = true"), 'Step 2 auto-expands nested Cloud Studio accordion');
  assert.ok(studio.includes("ancestor.tagName === 'DETAILS'"), 'ui.panel(name, target) auto-expands enclosing nested accordions');

  assert.ok(css.includes('.design-v19 .setup-hero-card .setup-checklist'), '2x2 bento readiness grid styled');
  assert.ok(css.includes('.design-v19 .setup-nested-group'), 'Nested glass accordion groups styled');
  assert.ok(css.includes('.design-v19 .setup-quick-grid'), '2x2 quick broadcast shortcuts grid styled');
  assert.equal((css.match(/v60: MK97 8\.0/g) || []).length, 1, 'v60 CSS block appears exactly once without duplication');
});
