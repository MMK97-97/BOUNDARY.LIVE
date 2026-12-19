import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildScoringBreakdown,
  computeTopPerformers,
  computeWinProbability,
  manhattanSvgUri
} from '../../web/match-visuals.mjs';
import { createFavoritesStore } from '../../web/favorites.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function memoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); }
  };
}

test('v67 buildScoringBreakdown computes accurate boundary/running/extras percentages without fabricating', () => {
  const bd = buildScoringBreakdown({
    runs: '127',
    wickets: '0',
    complete: false,
    extras: { total: '5', text: 'unitemized' },
    batting: [
      { name: 'Ravikiran M', runs: '53', balls: '51', fours: '0', sixes: '3' },
      { name: 'Farid D', runs: '69', balls: '51', fours: '2', sixes: '4' }
    ]
  });
  assert.ok(bd);
  assert.equal(bd.partial, false);
  assert.equal(bd.sixesRuns, 42);
  assert.equal(bd.foursRuns, 8);
  assert.equal(bd.extrasRuns, 5);
  assert.equal(bd.runningRuns, 72);
  assert.equal(bd.boundaryRuns, 50);
  assert.equal(bd.segments.length, 4);
  assert.equal(buildScoringBreakdown({ runs: '126', wickets: '10', batting: [] }), null);
});

test('v67 computeTopPerformers extracts real Top Batter and Best Bowler across innings', () => {
  const perf = computeTopPerformers({
    inningsCards: [
      {
        id: '1', team: 'Alpha CC', bowling: 'Beta CC',
        batting: [{ name: 'Opener A', runs: '41', balls: '30', fours: '4', sixes: '1', status: 'out' }],
        bowlers: [{ name: 'Pacer B', overs: '4.0', maidens: '1', runs: '18', wickets: '3' }]
      },
      {
        id: '2', team: 'Beta CC', bowling: 'Alpha CC',
        batting: [{ name: 'Finisher C', runs: '69', balls: '51', fours: '2', sixes: '4', status: 'not out' }],
        bowlers: [{ name: 'Spinner D', overs: '3.0', maidens: '0', runs: '24', wickets: '1' }]
      }
    ]
  });
  assert.equal(perf.topBatter?.name, 'Finisher C');
  assert.equal(perf.topBatter?.notOut, true);
  assert.equal(perf.topBowler?.name, 'Pacer B');
  assert.equal(perf.topBowler?.wickets, 3);
  assert.equal(perf.topBowler?.econ, '4.50');
});

test('v67 computeWinProbability estimates live 2nd-innings chases and returns null for completed or 1st-innings matches', () => {
  // Completed match -> null
  assert.equal(computeWinProbability({ status: 'complete', innings: '2', runs: '127', wickets: '0', overs: '17.0', totalOvers: '35', teams: [{ runs: '126' }, { runs: '127' }] }), null);
  // 1st innings -> null
  assert.equal(computeWinProbability({ status: 'live', innings: '1', runs: '95', wickets: '2', overs: '12.0', totalOvers: '20' }), null);

  // Comfortable live chase: chasing 121 in 20 ov, at 105/1 in 14.0 (need 16 off 36 balls with 9 wkts left)
  const easy = computeWinProbability({
    status: 'live', innings: '2', batting: 'Florida Panthers CC', bowling: 'Royal Phoenix CC',
    runs: '105', wickets: '1', overs: '14.0', totalOvers: '20', target: '121',
    teams: [
      { name: 'Royal Phoenix CC', code: 'RPC', runs: '120', wickets: '8', overs: '20.0' },
      { name: 'Florida Panthers CC', code: 'FPC', runs: '105', wickets: '1', overs: '14.0' }
    ]
  });
  assert.ok(easy);
  assert.ok(easy.chasingPct >= 75, `Expected chaser favored, got ${easy.chasingPct}%`);
  assert.equal(easy.chasingPct + easy.defendingPct, 100);

  // Tough live chase: chasing 181 in 20 ov, at 110/8 in 17.0 (need 71 off 18 balls with 2 wkts left)
  const tough = computeWinProbability({
    status: 'live', innings: '2', batting: 'Chasers', bowling: 'Defenders',
    runs: '110', wickets: '8', overs: '17.0', totalOvers: '20', target: '181',
    teams: [
      { name: 'Defenders', code: 'DEF', runs: '180', wickets: '5', overs: '20.0' },
      { name: 'Chasers', code: 'CHS', runs: '110', wickets: '8', overs: '17.0' }
    ]
  });
  assert.ok(tough);
  assert.ok(tough.chasingPct <= 25, `Expected defender favored, got ${tough.chasingPct}%`);
});

test('v67 manhattanSvgUri generates CSP-safe SVG data URI with wicket markers and skips < 2 overs', () => {
  assert.equal(manhattanSvgUri([{ over: '1', runs: '6', wickets: '0' }]), '');
  const uri = manhattanSvgUri([
    { over: '1', runs: '8', wickets: '0' },
    { over: '2', runs: '14', wickets: '0' },
    { over: '3', runs: '5', wickets: '1' }
  ], { title: 'Runs Per Over' });
  assert.ok(uri.startsWith('data:image/svg+xml;charset=utf-8,'));
  const decoded = decodeURIComponent(uri);
  assert.match(decoded, /<svg /);
  assert.match(decoded, /RUNS PER OVER/);
  assert.match(decoded, /<circle /);
  assert.match(decoded, /mkBarGold/);
  assert.match(decoded, /mkBarWkt/);
});

test('v67 favorites store toggles teams & matches cleanly and persists across reloads', () => {
  const storage = memoryStorage();
  const fav1 = createFavoritesStore({ storage });
  assert.equal(fav1.count(), 0);
  assert.equal(fav1.toggleTeam('Florida Panthers CC'), true);
  assert.equal(fav1.hasTeam('florida panthers cc'), true);
  assert.equal(fav1.isCardFollowed({ clubId: '300', matchId: '1013', team1: 'Royal Phoenix CC', team2: 'Florida Panthers CC' }), true);
  assert.equal(fav1.isCardFollowed({ clubId: '300', matchId: '999', team1: 'Alpha CC', team2: 'Beta CC' }), false);

  // Reopen store from storage
  const fav2 = createFavoritesStore({ storage });
  assert.equal(fav2.hasTeam('Florida Panthers CC'), true);
  assert.equal(fav2.toggleTeam('Florida Panthers CC'), false);
  assert.equal(fav2.hasTeam('Florida Panthers CC'), false);
});

test('v67 Quick Search, Share Card PNG, Studio Preview, Favorites, and v67 stamps are wired cleanly', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 67, `Expected Build >= v67, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
  assert.match(sw, /match-visuals\.mjs/);
  assert.match(sw, /favorites\.mjs/);

  assert.match(html, /id="cbQuickSearchBtn"/);
  assert.match(html, /id="cbQuickSearchOverlay"/);
  assert.match(html, /id="cbMatchShareCardBtn"/);
  assert.match(html, /id="cbMatchRefreshBtn"/);
  assert.match(html, /id="cbFollowingFilterBtn"/);
  assert.match(html, /id="studioDeckPreview"/);
  assert.match(css, /\.cb-qsearch-overlay/);
  assert.match(css, /\.cb-insights-card/);
  assert.match(css, /\.cb-breakdown-bar/);
  assert.match(css, /\.cb-winprob-card/);
  assert.match(css, /\.studio-deck-preview/);
});
