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
  const studioBtn = $('#cbBottomNav button[data-cb-nav="studio"]');
  assert.match((studioBtn.attr('aria-label') || studioBtn.text()).replace(/\s+/g, ' ').trim(), /Broadcast\s*Studio/i);
  assert.match(studioBtn.text().replace(/\s+/g, ' ').trim(), /Studio/i);
});

test('Home page shows League selection, + ID, and Live / Schedule / Results tabs while hiding All Matches and Broadcast Studio', () => {
  const $ = load(html);
  assert.equal($('#home').attr('data-cb-page'), 'home');
  assert.deepEqual(
    $('#cbLeaguePills button[data-cb-club]').toArray().map(b => $(b).attr('data-cb-club')),
    ['300', '1507', '157', 'refresh', 'custom']
  );
  assert.deepEqual(
    $('#cbHomeTabs button[data-cb-home-tab]').toArray().map(b => $(b).attr('data-cb-home-tab')),
    ['live', 'scheduled', 'complete']
  );
  assert.deepEqual(
    $('#cbHomeTabs button[data-cb-home-tab]').toArray().map(b => $(b).text().replace(/^[●\s]+/, '').trim()),
    ['Live', 'Schedule', 'Results']
  );
  assert.equal($('#cbLeagueFeedSection #cbStatusPills').length, 1, 'Status filter pills must live inside the Matches feed section');
  assert.equal($('#cbLeagueFeedSection #cbLeagueFeedList').length, 1, 'All Matches feed must live inside #cbLeagueFeedSection');
  assert.equal($('#cbCarouselSection #cbStatusPills').length, 0, 'Status filter pills must not clutter the Home carousel');
  assert.equal($('#cbBackToMatches').length, 1, 'Back navigation control must exist for Match detail view');
  assert.match(css, /\.cb-app\[data-cb-page="home"\]\s+#cbLeagueFeedSection,\s*\.design-v19\s+\.cb-app\[data-cb-page="home"\]\s+\.cb-broadcast-deck,\s*\.design-v19\s+\.cb-app\[data-cb-page="home"\]\s+#cbMatchCenter\{display:none\}/);
  assert.match(css, /\.cb-app\[data-cb-page="matches"\]\s+#cbCarouselSection/);
  assert.match(css, /\.cb-app\[data-cb-page="studio"\]\s+#cbLeagueBar/);
});
