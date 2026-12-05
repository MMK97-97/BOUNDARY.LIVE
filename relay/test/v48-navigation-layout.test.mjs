import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from 'cheerio';

const html = fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../web/design-system.css', import.meta.url), 'utf8');

test('bottom navigation replaces Scorecard with Broadcast Studio and wires Home / Matches / Go Live / Broadcast Studio / More', () => {
  const $ = load(html);
  const navButtons = $('#cbBottomNav button[data-cb-nav]').toArray();
  assert.deepEqual(
    navButtons.map(b => $(b).attr('data-cb-nav')),
    ['home', 'matches', 'golive', 'studio', 'more']
  );
  assert.equal($('#cbBottomNav button[data-cb-nav="scorecard"]').length, 0, 'Scorecard tab must be replaced');
  assert.match($('#cbBottomNav button[data-cb-nav="studio"]').text().replace(/\s+/g, ' ').trim(), /Broadcast\s*Studio/i);
});

test('All Matches feed and status filters are moved out of Home page into the Matches tab view', () => {
  const $ = load(html);
  assert.equal($('#home').attr('data-cb-page'), 'home');
  assert.equal($('#cbLeagueFeedSection #cbStatusPills').length, 1, 'Status filter pills must live inside the Matches feed section');
  assert.equal($('#cbLeagueFeedSection #cbLeagueFeedList').length, 1, 'All Matches feed must live inside #cbLeagueFeedSection');
  assert.equal($('#cbCarouselSection #cbStatusPills').length, 0, 'Status filter pills must not clutter the Home carousel');
  assert.equal($('#cbBackToMatches').length, 1, 'Back to All Matches control must exist for Match detail view');
  assert.match(css, /\.cb-app\[data-cb-page="home"\]\s+#cbLeagueFeedSection,\s*\.design-v19\s+\.cb-app\[data-cb-page="home"\]\s+\.cb-broadcast-deck\{display:none\}/);
  assert.match(css, /\.cb-app\[data-cb-page="matches"\]\s+#cbCarouselSection/);
  assert.match(css, /\.cb-app\[data-cb-page="studio"\]\s+#cbLeagueBar/);
});
