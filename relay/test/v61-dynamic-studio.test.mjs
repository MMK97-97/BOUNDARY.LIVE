import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v61 upgrades Broadcast Studio deck with live hero card, 4-system readiness pills, and telemetry pods', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'web', 'home.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');

  assert.ok(html.includes('id="studioDeckHero"'), 'Broadcast Studio hero control card present');
  assert.ok(html.includes('id="studioDeckBadge"'), 'Dynamic broadcast status badge present');
  assert.ok(html.includes('id="studioDeckLaunch"'), 'Hero 1-tap Launch Live Studio CTA present');
  assert.ok(html.includes('id="deckSysCloud"') && html.includes('id="deckSysCamera"'), '4-system live readiness pills present');
  assert.ok(html.includes('id="telemPodRelay"') && html.includes('id="telemPodCamera"'), '3 structured dynamic telemetry pods present');
  assert.match(html, /Build v(6[1-9]|[7-9]\d|\d{3,})/);

  assert.ok(home.includes("studioDeckLaunch')?.addEventListener"), 'Hero launch CTA opens Live Studio');
  assert.ok(home.includes("studioDeckBadge"), 'home.mjs dynamically syncs deck badge & readiness LEDs');

  assert.ok(css.includes('@keyframes mk97-radar-breathe'), 'Subtle radar breathe animation defined');
  assert.ok(css.includes('.design-v19 .studio-deck-hero'), 'Broadcast Studio hero styled');
  assert.ok(css.includes('.design-v19 .studio-telem-pod'), 'Dynamic telemetry pods styled');
});

test('v61 upgrades Live Studio with dynamic standby match pill, state-reactive tally frame, and full desktop height', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const studio = fs.readFileSync(path.join(ROOT, 'web', 'studio.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');

  assert.ok(html.includes('id="standbyMatchPill"'), 'Dynamic standby match context pill present in Live Studio');
  assert.ok(studio.includes("standbyMatchPill"), 'studio.mjs dynamically updates standby match context pill');
  assert.ok(studio.includes("strip.classList.toggle('all-ready'"), 'studio.mjs illuminates readiness strip when all 4 systems are ready');
  assert.ok(css.includes('@keyframes mk97-tally-glow'), 'Crimson broadcast tally glow defined for on-air streaming');
  assert.ok(css.includes('.design-v19 .studio.is-streaming .viewfinder'), 'State-reactive on-air viewfinder tally border styled');
  assert.ok(css.includes('.design-v19 .studio{min-height:100dvh}'), 'Desktop Live Studio fills 100% viewport height cleanly');
  assert.ok(css.includes('prefers-reduced-motion:reduce'), 'Respects prefers-reduced-motion accessibility setting');
});
