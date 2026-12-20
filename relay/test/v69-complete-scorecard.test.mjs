import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseCricClubsScorecard, enrichCricClubsScore } from '../lib/cricclubs-parser.mjs';
import { parseBrowserScorecard, enrichBrowserScore } from '../../web/scorecard-import.mjs';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';
import { normalizeScore } from '../../web/score-data.mjs';
import { MemoryMatchStore, ServerLiveAccumulator } from '../lib/live-accumulator.mjs';
import { ScoreService } from '../lib/score.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

const MATCH_1013_HTML = `<!doctype html>
<html>
<head>
  <title>Scorecard - Royal Phoenix CC vs Florida Panthers CC</title>
  <link rel="canonical" href="https://cricclubs.com/FWCWL/viewScorecard.do?matchId=1013&clubId=300">
</head>
<body>
  <input type="hidden" name="clubId" value="300">
  <input type="hidden" name="matchId" value="1013">
  <!-- Secondary sidebar widget referencing another recent match must NOT falsely reject this page -->
  <form class="sidebar-recent"><input type="hidden" name="matchId" value="986"></form>
  <!-- Passive Cloudflare RUM beacon present on normal browser-saved HTTP 200 CricClubs HTML -->
  <script>(function(){var s='/cdn-cgi/challenge-platform/scripts/jsd/main.js';})();</script>
  <div class="card-header">Royal Phoenix CC 126/10 (25.5/35 ov)</div>
  <table>
    <tr><th>Batsman</th><th>Status</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
    <tr><td><a href="/FWCWL/viewPlayer.do?playerId=101">Opener One (c)</a></td><td>b Nagaraju P</td><td>45</td><td>40</td><td>6</td><td>1</td><td>112.50</td></tr>
    <tr><td><a href="/FWCWL/viewPlayer.do?playerId=102">Middle Two</a></td><td>c Keeper b Nagaraju P</td><td>63</td><td>72</td><td>5</td><td>2</td><td>87.50</td></tr>
    <tr><td><a href="/FWCWL/viewPlayer.do?playerId=296097">Ameya P</a></td><td>lbw b Nagaraju P</td><td>4</td><td>2</td><td>1</td><td>0</td><td>200.00</td></tr>
    <tr><td>Extras</td><td>(b 1, lb 2, w 10, nb 1)</td><td>14</td><td></td><td></td><td></td><td></td></tr>
    <tr><td>Total</td><td>(10 wickets, 25.5/35 overs)</td><td>126</td><td></td><td></td><td></td><td></td></tr>
    <tr><td colspan="7">Fall of wickets: 1-50 (Opener One, 10.2 ov), 10-126 (Ameya P, 25.5 ov)</td></tr>
  </table>
  <table>
    <tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>WD</th><th>NB</th><th>Econ</th></tr>
    <tr><td>Nagaraju P</td><td>7.0</td><td>1</td><td>24</td><td>4</td><td>1</td><td>0</td><td>3.43</td></tr>
    <tr><td>Pacer Two</td><td>7.0</td><td>0</td><td>38</td><td>3</td><td>4</td><td>1</td><td>5.43</td></tr>
    <tr><td>Spinner Three</td><td>7.0</td><td>0</td><td>40</td><td>2</td><td>3</td><td>0</td><td>5.71</td></tr>
    <tr><td>Closer Four</td><td>4.5</td><td>0</td><td>21</td><td>1</td><td>2</td><td>0</td><td>4.34</td></tr>
  </table>
  <div class="card-header">Florida Panthers CC 127-0 (17/35 Overs)</div>
  <table>
    <tr><th>Batsman</th><th>Status</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>
    <tr><td><a href="/FWCWL/viewPlayer.do?playerId=646600">Ravikiran M</a></td><td>not out</td><td>53</td><td>51</td><td>0</td><td>3</td><td>103.92</td></tr>
    <tr><td><a href="/FWCWL/viewPlayer.do?playerId=4846019">Farid D (wk)</a></td><td>not out</td><td>69</td><td>51</td><td>2</td><td>4</td><td>135.29</td></tr>
    <tr><td>Extras</td><td>(w 5)</td><td>5</td><td></td><td></td><td></td><td></td></tr>
    <tr><td>Total</td><td>(0 wickets, 17/35 overs)</td><td>127</td><td></td><td></td><td></td><td></td></tr>
    <tr><td colspan="7">Did not bat: Nagaraju P, Pacer Two, Spinner Three</td></tr>
  </table>
  <table>
    <tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr>
    <tr><td>RPCC Bowler A</td><td>7.0</td><td>0</td><td>52</td><td>0</td><td>7.43</td></tr>
    <tr><td>RPCC Bowler B</td><td>6.0</td><td>0</td><td>46</td><td>0</td><td>7.67</td></tr>
    <tr><td>RPCC Bowler C</td><td>3.0</td><td>0</td><td>22</td><td>0</td><td>7.33</td></tr>
    <tr><td>Charan B</td><td>1.0</td><td>0</td><td>7</td><td>0</td><td>7.00</td></tr>
  </table>
</body>
</html>`;

const MATCH_1013_LIVE_RAW = {
  view: 1,
  isSecondInningsStarted: true,
  balls: ['1', '1', '1', '.', '1', '3'],
  values: {
    clubId: '300',
    matchId: '1013',
    seriesName: 'FWCWL 2026-27 Season',
    groundName: 'Hamilton',
    t1Name: 'Royal Phoenix CC',
    t1Code: 'RPCC',
    t1Total: '126',
    t1Wickets: '10',
    t1Overs: '25.5',
    t1RR: '4.88',
    t2Name: 'Florida Panthers CC',
    t2Code: 'FPCC',
    t2Total: '127',
    t2Wickets: '0',
    t2Overs: '17',
    t2RR: '7.47',
    totalOvers: '35',
    isMatchEnded: '1',
    result: 'Florida Panthers CC won by 10 Wickets',
    manOfTheMatch: 'Nagaraju P',
    toss: 'Royal Phoenix CC WON THE TOSS AND ELECTED TO BAT',
    batsman1ID: 646600,
    batsman1Name: 'Ravikiran M',
    batsman1Runs: '53',
    batsman1Balls: '51',
    batsman1Fours: '0',
    batsman1Sixers: '3',
    batsman1OutString: 'not out',
    batsman2ID: 4846019,
    batsman2Name: 'Farid D',
    batsman2Runs: '69',
    batsman2Balls: '51',
    batsman2Fours: '2',
    batsman2Sixers: '4',
    batsman2OutString: 'not out',
    lastOutID: 296097,
    lastOutName: 'Ameya P',
    lastOutRuns: '4',
    lastOutBalls: '2',
    lastOutString: 'lbw b Nagaraju P',
    bowlerID: 3645512,
    bowlerName: 'Charan B',
    bowlerOvers: '1',
    bowlerMaidens: '0',
    bowlerRuns: '7',
    bowlerWickets: '0'
  }
};

test('v69 HTML parser parses (25.5/35 ov) & hyphenated totals, tolerates passive Cloudflare beacon & sidebar inputs, and reconciles both innings', () => {
  const ref = { clubId: '300', matchId: '1013', league: 'FWCWL' };
  const parsed = parseCricClubsScorecard(MATCH_1013_HTML, ref);
  assert.equal(parsed.inningsCards.length, 2);
  assert.equal(parsed.coverage.reconciledInnings, 2);
  assert.equal(parsed.inningsCards[0].overs, '25.5');
  assert.equal(parsed.inningsCards[0].complete, true);
  assert.equal(parsed.inningsCards[0].batting.length, 3);
  assert.equal(parsed.inningsCards[0].bowlers.length, 4);
  assert.equal(parsed.inningsCards[0].extras.total, '14');
  assert.equal(parsed.inningsCards[1].overs, '17');
  assert.equal(parsed.inningsCards[1].complete, true);
  assert.equal(parsed.inningsCards[1].bowlers.length, 4);
  assert.deepEqual(parsed.inningsCards[1].didNotBat, ['Nagaraju P', 'Pacer Two', 'Spinner Three']);

  const live = normalizeScore(MATCH_1013_LIVE_RAW, ref);
  const enriched = enrichCricClubsScore(live, parsed);
  assert.equal(enriched.scorecard.state, 'complete');
  assert.equal(enriched.cards.complete, true);
  assert.equal(enriched.inningsCards[0].batting.length, 3);
  assert.equal(enriched.inningsCards[1].bowlers.length, 4);
});

test('v69 plain-text parser handles real multi-line Chrome copy-paste & 10-column CricClubs bowling tables across both innings', () => {
  const copiedText = `
Royal Phoenix CC
126/10 (25.5/35 ov)
Batsman\tR\tB\t4s\t6s\tSR
Opener One (c)
b Nagaraju P
45\t40\t6\t1\t112.50
Middle Two
c Keeper b Nagaraju P
63\t72\t5\t2\t87.50
Ameya P
lbw b Nagaraju P
4\t2\t1\t0\t200.00
Extras\t14 (b 1, lb 2, w 10, nb 1)
Total\t126/10 (25.5/35 overs)
Fall of wickets
1-50 (Opener One, 10.2 ov), 10-126 (Ameya P, 25.5 ov)
Bowler\tO\tM\tR\tW\t0s\t4s\t6s\tWD\tNB\tEcon
Nagaraju P
7.0\t1\t24\t4\t28\t2\t0\t1\t0\t3.43
Pacer Two
7.0\t0\t38\t3\t19\t4\t1\t4\t1\t5.43
Spinner Three
7.0\t0\t40\t2\t15\t3\t2\t3\t0\t5.71
Closer Four
4.5\t0\t21\t1\t14\t2\t0\t2\t0\t4.34

Florida Panthers CC 127/0 (17/35 ov)
Batsman\tR\tB\t4s\t6s\tSR
Ravikiran M\tnot out\t53\t51\t0\t3\t103.92
Farid D (wk)\tnot out\t69\t51\t2\t4\t135.29
Extras\t5 (w 5)
Total\t127/0 (17 overs)
Did not bat: Nagaraju P, Pacer Two, Spinner Three
Bowler\tO\tM\tR\tW\tEcon
RPCC Bowler A\t7.0\t0\t52\t0\t7.43
RPCC Bowler B\t6.0\t0\t46\t0\t7.67
RPCC Bowler C\t3.0\t0\t22\t0\t7.33
Charan B\t1.0\t0\t7\t0\t7.00
`;
  const ref = { clubId: '300', matchId: '1013', league: 'FWCWL' };
  const parsed = parseBrowserScorecard(copiedText, ref);
  assert.equal(parsed.origin, 'imported-text');
  assert.equal(parsed.inningsCards.length, 2);
  assert.equal(parsed.inningsCards[0].complete, true);
  assert.equal(parsed.inningsCards[0].batting.length, 3);
  assert.equal(parsed.inningsCards[0].batting[0].isCaptain, true);
  assert.equal(parsed.inningsCards[0].bowlers.length, 4);
  assert.equal(parsed.inningsCards[0].bowlers[0].wides, '1');
  assert.equal(parsed.inningsCards[0].bowlers[0].economy, '3.43');
  assert.equal(parsed.inningsCards[0].fallOfWicketsList.length, 2);
  assert.equal(parsed.inningsCards[0].partnerships.length, 2);
  assert.equal(parsed.inningsCards[1].complete, true);
  assert.equal(parsed.inningsCards[1].batting[1].isWicketKeeper, true);
  assert.deepEqual(parsed.inningsCards[1].didNotBat, ['Nagaraju P', 'Pacer Two', 'Spinner Three']);
  assert.equal(parsed.squads.length, 2);
});

test('v69 matchAccumulator preserves complete imported scorecards across subsequent partial live polls and browser reloads', () => {
  const storage = memoryStorage();
  const ref = { clubId: '300', matchId: '1013', league: 'FWCWL' };
  const live = normalizeScore(MATCH_1013_LIVE_RAW, ref);
  const parsed = parseCricClubsScorecard(MATCH_1013_HTML, ref);
  const imported = enrichBrowserScore(live, parsed);

  const acc1 = createMatchAccumulator({ storage });
  const saved = acc1.record(imported);
  assert.equal(saved.inningsCards[0].complete, true);
  assert.equal(saved.inningsCards[0].batting.length, 3);
  assert.equal(saved.inningsCards[0].extras.total, '14');
  assert.equal(saved.inningsCards[1].complete, true);
  assert.equal(saved.cards.complete, true);

  // Subsequent raw partial liveScoreOverlayData.do poll in a brand new accumulator instance must NEVER wipe complete data!
  const acc2 = createMatchAccumulator({ storage });
  const afterPoll = acc2.record(normalizeScore(MATCH_1013_LIVE_RAW, ref));
  assert.equal(afterPoll.inningsCards[0].complete, true);
  assert.equal(afterPoll.inningsCards[0].batting.length, 3);
  assert.equal(afterPoll.inningsCards[0].bowlers.length, 4);
  assert.equal(afterPoll.inningsCards[0].extras.total, '14');
  assert.equal(afterPoll.inningsCards[1].complete, true);
  assert.equal(afterPoll.inningsCards[1].bowlers.length, 4);
  assert.deepEqual(afterPoll.inningsCards[1].didNotBat, ['Nagaraju P', 'Pacer Two', 'Spinner Three']);
  assert.equal(afterPoll.cards.complete, true);
  assert.equal(afterPoll.scorecard.state, 'complete');
});

test('v69 ServerLiveAccumulator & ScoreService persist imported complete scorecards durably for all viewers', async () => {
  const store = new MemoryMatchStore(20);
  const liveAccumulator = new ServerLiveAccumulator({ store });
  await liveAccumulator.ready();

  const service = new ScoreService({
    fetchFn: async () => new Response(JSON.stringify(MATCH_1013_LIVE_RAW), { headers: { 'Content-Type': 'application/json' } }),
    scorecardClubId: '300',
    scorecardLeague: 'FWCWL',
    liveAccumulator
  });
  service.select('300', '1013', 'FWCWL');
  await service.refresh();
  const importedSnap = service.importScorecard({ html: MATCH_1013_HTML, league: 'FWCWL' });
  assert.equal(importedSnap.score.scorecard.state, 'complete');
  await liveAccumulator.flushAll();

  // Public /api/score/accumulated view now serves BOTH complete innings to every viewer!
  const view = await liveAccumulator.getAccumulatedViewAsync('300', '1013');
  assert.ok(view);
  assert.equal(view.inningsCards.length, 2);
  assert.equal(view.inningsCards[0].complete, true);
  assert.equal(view.inningsCards[0].batting.length, 3);
  assert.equal(view.inningsCards[0].extras.total, '14');
  assert.equal(view.inningsCards[1].complete, true);
  assert.equal(view.inningsCards[1].bowlers.length, 4);
  assert.equal(view.meta.completeInnings, 2);

  // Fresh browser client merging server view gets the full 2-innings scorecard immediately
  const clientAcc = createMatchAccumulator({ storage: memoryStorage() });
  const clientScore = clientAcc.mergeServerRecord(normalizeScore(MATCH_1013_LIVE_RAW, { clubId: '300', matchId: '1013' }), view);
  assert.equal(clientScore.inningsCards[0].complete, true);
  assert.equal(clientScore.inningsCards[0].batting.length, 3);
  assert.equal(clientScore.inningsCards[1].complete, true);
  assert.equal(clientScore.inningsCards[1].bowlers.length, 4);
  assert.equal(clientScore.scorecard.state, 'complete');
});

test('v69 Studio 0-wicket lastOut guard, completed feed stop-poll, Match Center coverage bar & v69 build stamps are synced', () => {
  const studio = fs.readFileSync(path.join(ROOT, 'web', 'studio.mjs'), 'utf8');
  const feed = fs.readFileSync(path.join(ROOT, 'web', 'feed.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  assert.match(studio, /s\.lastOut\s*&&\s*Number\(s\.wickets\)\s*>\s*0/);
  assert.match(studio, /onScoreUpdate/);
  assert.match(feed, /last\?\.score\?\.status === 'complete' && !last\?\.error/);
  assert.match(hub, /Import Full.*Scorecard/);
  assert.match(hub, /Official CricClubs/);

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 69, `Expected Build >= v69 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
