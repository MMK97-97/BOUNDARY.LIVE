import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseAppRoute, buildMatchShareUrl, buildAppHash } from '../../web/match-router.mjs';
import { formatWhatsAppReport } from '../../web/match-visuals.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v73 match-router parses query and hash deep links safely and rejects malformed IDs', () => {
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?club=300&match=1013'),
    { page: 'match', clubId: '300', matchId: '1013', tab: '', explicit: true }
  );
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?clubId=1507&matchId=4502&tab=info'),
    { page: 'match', clubId: '1507', matchId: '4502', tab: 'info', explicit: true }
  );
  assert.deepEqual(
    parseAppRoute({ search: '', hash: '#match/157/6231/commentary' }),
    { page: 'match', clubId: '157', matchId: '6231', tab: 'commentary', explicit: true }
  );
  assert.deepEqual(
    parseAppRoute({ search: '', hash: '#matches' }),
    { page: 'matches', clubId: '', matchId: '', tab: '', explicit: true }
  );
  assert.deepEqual(
    parseAppRoute({ search: '', hash: '#studio' }),
    { page: 'studio', clubId: '', matchId: '', tab: '', explicit: true }
  );
  // Explicit hash route (#home / #matches) takes precedence over leftover deep-link query params on Back nav
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?club=300&match=1013#home'),
    { page: 'home', clubId: '', matchId: '', tab: '', explicit: false }
  );
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?club=300&match=1013#matches'),
    { page: 'matches', clubId: '', matchId: '', tab: '', explicit: true }
  );
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?club=../etc&match=1013'),
    { page: 'home', clubId: '', matchId: '', tab: '', explicit: false }
  );
  assert.deepEqual(
    parseAppRoute('https://mmk97-97.github.io/BOUNDARY.LIVE/?club=0&match=999999999999999'),
    { page: 'home', clubId: '', matchId: '', tab: '', explicit: false }
  );
});

test('v73 buildMatchShareUrl and buildAppHash produce canonical share links and clean history fragments', () => {
  assert.equal(
    buildMatchShareUrl('300', '1013', 'https://mmk97-97.github.io/BOUNDARY.LIVE/?v=73#home'),
    'https://mmk97-97.github.io/BOUNDARY.LIVE/?club=300&match=1013'
  );
  assert.equal(buildMatchShareUrl('bad', '1013'), '');
  assert.equal(buildAppHash({ page: 'match', clubId: '300', matchId: '1013', tab: 'scorecard' }), '#match/300/1013');
  assert.equal(buildAppHash({ page: 'match', clubId: '300', matchId: '1013', tab: 'info' }), '#match/300/1013/info');
  assert.equal(buildAppHash({ page: 'matches' }), '#matches');
  assert.equal(buildAppHash({ page: 'studio' }), '#studio');
  assert.equal(buildAppHash({ page: 'home' }), '#home');
});

test('v73 formatWhatsAppReport appends clickable matchUrl when provided', () => {
  const score = {
    clubId: '300',
    matchId: '1013',
    status: 'complete',
    series: 'FWCWL 2026-27 Season',
    batting: 'Florida Panthers CC',
    bowling: 'Royal Phoenix CC',
    runs: '127',
    wickets: '0',
    overs: '17',
    result: 'FPCC won by 10 Wickets',
    teams: [
      { name: 'Royal Phoenix CC', runs: '126', wickets: '10', overs: '25.5' },
      { name: 'Florida Panthers CC', runs: '127', wickets: '0', overs: '17' }
    ]
  };
  const withUrl = formatWhatsAppReport(score, {
    league: 'FWCWL',
    matchUrl: 'https://mmk97-97.github.io/BOUNDARY.LIVE/?club=300&match=1013'
  });
  assert.match(withUrl, /🔗 Scorecard: https:\/\/mmk97-97\.github\.io\/BOUNDARY\.LIVE\/\?club=300&match=1013/);

  const withoutUrl = formatWhatsAppReport(score, { league: 'FWCWL' });
  assert.doesNotMatch(withoutUrl, /🔗 Scorecard:/);
});

test('v73 deep links, history back nav, instant league/match cache, live radar, pull-to-refresh & v73 stamps are wired', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const acc = fs.readFileSync(path.join(ROOT, 'relay', 'lib', 'live-accumulator.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  // Share link button & Pull-to-refresh container in DOM
  assert.match(html, /id="cbShareLinkBtn"/);
  assert.match(html, /id="cbPullRefresh"/);

  // Instant cache, multi-league live radar & deep-link boot in app.mjs
  assert.match(app, /import \{ parseAppRoute \} from '\.\/match-router\.mjs'/);
  assert.match(app, /completedMatchCache/);
  assert.match(app, /leagueScheduleMemCache/);
  assert.match(app, /\/api\/live-accumulator\/status/);
  assert.match(app, /openDeepLinkMatch/);

  // History popstate, cross-league search, keyboard arrows, live pill dots & pull-to-refresh in hub
  assert.match(hub, /window\.addEventListener\('popstate'/);
  assert.match(hub, /syncBrowserHistory/);
  assert.match(hub, /cbShareLinkBtn/);
  assert.match(hub, /cachedLeagueMatches/);
  assert.match(hub, /highlightQuickSearchItem/);
  assert.match(hub, /cbPullRefresh/);
  assert.match(hub, /btn\.classList\.toggle\('has-live', liveCount > 0\)/);

  // CSS rules for live radar dots, pull-to-refresh & search selection
  assert.match(css, /v73: Native Speed/);
  assert.match(css, /\.cb-league-pills button\.has-live::after/);
  assert.match(css, /\.cb-pull-refresh/);
  assert.match(css, /\.cb-qsearch-item\.is-selected/);

  // Faster Render cold-start live accumulator discovery (3s)
  assert.match(acc, /start\(\{ initialDelayMs = 3_000 \} = \{\}\)/);

  // Service worker precaches match-router.mjs & all 4 build stamps synced at >= v73
  assert.match(sw, /'\.\/match-router\.mjs'/);
  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 73, `Expected Build >= v73 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
