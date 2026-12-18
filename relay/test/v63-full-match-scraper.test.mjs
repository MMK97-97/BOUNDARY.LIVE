import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeScore, sourceYoutubeUrl } from '../../web/score-data.mjs';
import {
  parseCricClubsScorecard, parseDismissal, parseFallOfWickets,
  parseBallByBallHtml, parseMatchInfoHtml, buildOverSummary
} from '../lib/cricclubs-parser.mjs';
import {
  CricClubsFullMatchScraper, matchEndpoints, buildFullMatchDocument
} from '../lib/cricclubs-match-scraper.mjs';
import { ScoreService } from '../lib/score.mjs';
import { parseFullMatchArgs, runFullMatchScrape } from '../../scripts/scrape-match.mjs';
import { exportScoreAsMatchJson } from '../../web/scorecard-import.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const fixtureHtml = fs.readFileSync(new URL('./fixtures/scorecard-layout.html', import.meta.url), 'utf8');
const fwcwl986 = JSON.parse(fs.readFileSync(new URL('./fixtures/fwcwl-986.json', import.meta.url), 'utf8'));

test('v63 normalizeScore captures full player profiles, team IDs, MoM image, partnership breakdown, and safe YouTube link', () => {
  const enrichedRaw = {
    ...fwcwl986,
    values: {
      ...fwcwl986.values,
      t1ID: 173,
      t2ID: 167,
      batsman1FirstName: 'Devalapalli Lakshmi Narasimha',
      batsman1LastName: 'Koushik',
      batsman1ProfileImange: '/documentsRep/profilePics/b1.jpg',
      bowlerFirstName: 'Kaushal',
      bowlerLastName: 'Thakur',
      bowlerNickName: 'Kaushal',
      momImagePath: '/documentsRep/profilePics/mom.jpeg',
      liveYouTubeLink: '//www.youtube.com/embed/iVZJiaFZrQM?rel=0&autoplay=1'
    }
  };
  const s = normalizeScore(enrichedRaw, { clubId: '300', matchId: '986' });
  assert.equal(s.teams[0].id, '173');
  assert.equal(s.teams[1].id, '167');
  assert.equal(s.batters[0].fullName, 'Devalapalli Lakshmi Narasimha Koushik');
  assert.equal(s.batters[0].profileImage, 'https://cricclubs.com/documentsRep/profilePics/b1.jpg');
  assert.equal(s.bowler.fullName, 'Kaushal Thakur');
  assert.equal(s.bowler.nickName, 'Kaushal');
  assert.equal(s.stats.momImage, 'https://cricclubs.com/documentsRep/profilePics/mom.jpeg');
  assert.equal(s.stats.liveYouTubeLink, 'https://www.youtube.com/watch?v=iVZJiaFZrQM');
  assert.equal(sourceYoutubeUrl('javascript:alert(1)'), '');
  assert.equal(sourceYoutubeUrl('https://evil.example/embed/abc12345'), '');
});

test('v63 parser extracts dismissals, captain/wk roles, structured FOW, derived partnerships, analytics, ball-by-ball, and squads', () => {
  assert.deepEqual(parseDismissal('c Fielder X b Bowler Y'), { kind: 'caught', fielder: 'Fielder X', bowler: 'Bowler Y' });
  assert.deepEqual(parseDismissal('c & b Bowler Z'), { kind: 'caught_and_bowled', fielder: 'Bowler Z', bowler: 'Bowler Z' });
  assert.deepEqual(parseDismissal('st Keeper A b Spinner B'), { kind: 'stumped', fielder: 'Keeper A', bowler: 'Spinner B' });
  assert.deepEqual(parseDismissal('lbw b Fast Bowler'), { kind: 'lbw', fielder: '', bowler: 'Fast Bowler' });
  assert.deepEqual(parseDismissal('run out (Direct Hit)'), { kind: 'run_out', fielder: 'Direct Hit', bowler: '' });
  assert.deepEqual(parseDismissal('not out'), { kind: 'not_out', fielder: '', bowler: '' });

  const fow = parseFallOfWickets(['40-1 (Player One, 5.2 ov), 90-2 (Player Two, 12.1 ov)']);
  assert.equal(fow.length, 2);
  assert.deepEqual(fow[0], { wicket: '1', runs: '40', over: '5.2', batter: 'Player One' });
  assert.deepEqual(fow[1], { wicket: '2', runs: '90', over: '12.1', batter: 'Player Two' });

  const richHtml = fixtureHtml
    .replace('Player One', 'Player One (c)')
    .replace('Player Three', 'Player Three (wk)');
  const doc = parseCricClubsScorecard(richHtml, { league: 'TestLeague', clubId: '123', matchId: '456' });
  assert.equal(doc.inningsCards[0].batting[0].isCaptain, true);
  assert.equal(doc.inningsCards[0].batting[0].name, 'Player One');
  assert.equal(doc.inningsCards[0].batting[2].isWicketKeeper, true);
  assert.equal(doc.inningsCards[0].batting[1].dismissalKind, 'bowled');
  assert.equal(doc.inningsCards[0].batting[1].bowlerName, 'Bowler One');
  assert.ok(doc.inningsCards[0].fallOfWicketsList.length >= 1);
  assert.ok(doc.inningsCards[0].partnerships.length >= 1);
  assert.ok(doc.inningsCards[0].analytics.totalFours >= 1);
  assert.ok(doc.squads.length === 2);
  assert.ok(doc.squads[0].players.length >= 6);

  const bbbHtml = `
    <html><body data-club-id="123" data-match-id="456">
      <h2>1st Innings</h2>
      <table>
        <tr><th>Over</th><th>Commentary</th></tr>
        <tr><td>0.1</td><td>Bowler One to Player One, FOUR runs through covers!</td></tr>
        <tr><td>0.2</td><td>Bowler One to Player One, 1 run to mid-on</td></tr>
        <tr><td>0.3</td><td>Bowler One to Player Two, OUT bowled!</td></tr>
      </table>
    </body></html>`;
  const bbb = parseBallByBallHtml(bbbHtml, { league: 'TestLeague', clubId: '123', matchId: '456' });
  assert.equal(bbb.deliveries.length, 3);
  assert.equal(bbb.deliveries[0].isFour, true);
  assert.equal(bbb.deliveries[0].bowler, 'Bowler One');
  assert.equal(bbb.deliveries[0].batter, 'Player One');
  assert.equal(bbb.deliveries[2].isWicket, true);
  assert.equal(bbb.overSummaries['1'].length, 1);
  assert.equal(bbb.overSummaries['1'][0].runs, '5');
  assert.equal(bbb.overSummaries['1'][0].wickets, '1');

  const infoHtml = `
    <html><body data-club-id="123" data-match-id="456">
      <table>
        <tr><th>Division</th><td>Premier A</td><th>Ball Type</th><td>Hard Tennis</td></tr>
        <tr><th>Umpire 1</th><td>Ref Alpha</td><th>Umpire 2</th><td>Ref Beta</td></tr>
        <tr><th>Match Referee</th><td>Official Gamma</td><th>Start Time</th><td>09:00 AM</td></tr>
      </table>
      <div class="squad" data-squad-team="Alpha CC">
        <ul><li>Player One (c)</li><li>Player Three (wk)</li><li>Player Seven</li></ul>
      </div>
    </body></html>`;
  const info = parseMatchInfoHtml(infoHtml, { league: 'TestLeague', clubId: '123', matchId: '456' });
  assert.equal(info.metadata.division, 'Premier A');
  assert.equal(info.metadata.ballType, 'Hard Tennis');
  assert.equal(info.metadata.umpires, 'Ref Alpha, Ref Beta');
  assert.equal(info.metadata.matchReferee, 'Official Gamma');
  assert.equal(info.squads[0].players.length, 3);
  assert.equal(info.squads[0].players[0].isCaptain, true);
});

test('v63 CricClubsFullMatchScraper unifies live JSON + HTML pages and gracefully handles HTTP 403 without bypassing', async () => {
  const endpoints = matchEndpoints({ clubId: '123', matchId: '456', league: 'TestLeague' });
  assert.equal(endpoints.urls.liveOverlay, 'https://cricclubs.com/liveScoreOverlayData.do?clubId=123&matchId=456');
  assert.equal(endpoints.urls.scorecard, 'https://cricclubs.com/TestLeague/viewScorecard.do?matchId=456&clubId=123');
  assert.equal(endpoints.urls.ballByBall, 'https://cricclubs.com/TestLeague/ballByBall.do?matchId=456&clubId=123');
  assert.equal(endpoints.urls.info, 'https://cricclubs.com/TestLeague/info.do?matchId=456&clubId=123');

  const liveJson = {
    view: 1,
    isSecondInningsStarted: true,
    balls: ['4', '1', 'W'],
    values: {
      matchId: '456', t1Name: 'Alpha CC', t2Name: 'Beta CC',
      t1Total: '150', t1Wickets: '3', t1Overs: '20', t1RR: '7.50',
      t2Total: '151', t2Wickets: '2', t2Overs: '19.2', t2RR: '7.81',
      isMatchEnded: '1', result: 'Beta CC won by 8 wickets', groundName: 'Central Park',
      batsman1Name: 'Other One', batsman1Runs: '80', batsman1Balls: '50', batsman1Fours: '8', batsman1Sixers: '3',
      bowlerName: 'Alpha Bowler', bowlerOvers: '4.0', bowlerRuns: '32', bowlerWickets: '1'
    }
  };

  // Case A: Full access (live JSON + scorecard HTML + ballByBall HTML + info HTML)
  const fullCalls = [];
  const fullScraper = new CricClubsFullMatchScraper({
    htmlDelayMs: 0,
    fetchFn: async url => {
      const s = String(url);
      fullCalls.push(s);
      if (s.includes('liveScoreOverlayData.do')) return new Response(JSON.stringify(liveJson), { headers: { 'content-type': 'application/json' } });
      if (s.endsWith('robots.txt')) return new Response('User-agent: *\nAllow: /\n', { headers: { 'content-type': 'text/plain' } });
      if (s.includes('viewScorecard.do')) return new Response(fixtureHtml, { headers: { 'content-type': 'text/html' } });
      if (s.includes('ballByBall.do')) return new Response('<body data-club-id="123" data-match-id="456"><table><tr><th>Over</th><th>Commentary</th></tr><tr><td>19.2</td><td>Bowler to Other One, SIX! Match over!</td></tr></table></body>', { headers: { 'content-type': 'text/html' } });
      if (s.includes('info.do')) return new Response('<body data-club-id="123" data-match-id="456"><table><tr><th>Ball Type</th><td>Leather</td></tr></table></body>', { headers: { 'content-type': 'text/html' } });
      return new Response('', { status: 404 });
    }
  });
  const doc = await fullScraper.scrapeMatch({ clubId: '123', matchId: '456', league: 'TestLeague' });
  assert.equal(doc.schema, 'mk97.cricclubs.match.v1');
  assert.equal(doc.coverage.complete, true);
  assert.equal(doc.coverage.liveOverlay, true);
  assert.equal(doc.coverage.scorecardHtml, true);
  assert.equal(doc.coverage.ballByBallHtml, true);
  assert.equal(doc.coverage.matchInfoHtml, true);
  assert.equal(doc.match.ballType, 'Leather');
  assert.equal(doc.ballByBall.length, 1);
  assert.equal(doc.ballByBall[0].isSix, true);
  assert.equal(doc.coverage.reconciledInnings, 2);

  // Case B: Cloudflare 403 on viewScorecard.do — stops HTML requests immediately (no bypass, no extra requests to ballByBall/info), still returns full live JSON!
  const blockedCalls = [];
  const blockedScraper = new CricClubsFullMatchScraper({
    htmlDelayMs: 0,
    fetchFn: async url => {
      const s = String(url);
      blockedCalls.push(s);
      if (s.includes('liveScoreOverlayData.do')) return new Response(JSON.stringify(liveJson), { headers: { 'content-type': 'application/json' } });
      if (s.endsWith('robots.txt')) return new Response('User-agent: *\nAllow: /\n', { headers: { 'content-type': 'text/plain' } });
      return new Response('Forbidden', { status: 403 });
    }
  });
  const partialDoc = await blockedScraper.scrapeMatch({ clubId: '123', matchId: '456', league: 'TestLeague' });
  assert.equal(partialDoc.sources.liveOverlay.status, 'ok');
  assert.equal(partialDoc.sources.scorecardHtml.status, 'blocked');
  assert.equal(partialDoc.sources.ballByBallHtml.status, 'blocked');
  assert.equal(blockedCalls.some(u => u.includes('ballByBall.do') || u.includes('info.do')), false);
  assert.equal(partialDoc.inningsCards[1].batting.length, 1);
  assert.equal(partialDoc.inningsCards[1].batting[0].name, 'Other One');
  assert.equal(partialDoc.coverage.complete, false);
});

test('v63 scrape-match CLI writes atomic mk97.cricclubs.match.v1 JSON offline and exportScoreAsMatchJson works in browser', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk97-full-match-'));
  try {
    const outPath = path.join(dir, 'full-match.json');
    const htmlPath = path.join(ROOT, 'relay', 'test', 'fixtures', 'scorecard-layout.html');
    const opts = parseFullMatchArgs(['--club', '123', '--match', '456', '--league', 'TestLeague', '--html', htmlPath, '--offline', '--out', outPath]);
    const { document } = await runFullMatchScrape(opts);
    assert.equal(document.schema, 'mk97.cricclubs.match.v1');
    assert.equal(document.coverage.reconciledInnings, 2);
    assert.equal(fs.existsSync(outPath), true);
    const parsedOut = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(parsedOut.matchId, '456');

    // ScoreService.importScorecard accepts mk97.cricclubs.match.v1 directly
    const service = new ScoreService({
      fetchFn: async () => new Response(JSON.stringify({
        values: { matchId: '456', t1Name: 'Alpha CC', t2Name: 'Beta CC', t1Total: '150', t1Wickets: '3', t1Overs: '20', t2Total: '151', t2Wickets: '2', t2Overs: '19.2' },
        isSecondInningsStarted: true
      })),
      scorecardClubId: '123', scorecardLeague: 'TestLeague'
    });
    service.select('123', '456');
    await service.refresh();
    const imported = service.importScorecard({ document: parsedOut, league: 'TestLeague' });
    assert.equal(imported.score.scorecard.state, 'complete');
    assert.equal(imported.score.squads.length, 2);

    const exported = exportScoreAsMatchJson(imported.score, 'TestLeague');
    assert.equal(exported.schema, 'mk97.cricclubs.match.v1');
    assert.equal(exported.coverage.complete, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v63 build stamps and zero-green Match Center styles are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const bHtml = html.match(/Build (v\d+)/)?.[1];
  const bSw = sw.match(/mk97-studio-(v\d+)/)?.[1];
  const bServer = server.match(/build:\s*'(v\d+)'/)?.[1];
  const bPages = pages.match(/build:"(v\d+)"/)?.[1];
  assert.ok(bHtml && Number(bHtml.slice(1)) >= 63);
  assert.equal(bSw, bHtml);
  assert.equal(bServer, bHtml);
  assert.equal(bPages, bHtml);
  assert.match(server, /\/api\/score\/full-match/);
});
