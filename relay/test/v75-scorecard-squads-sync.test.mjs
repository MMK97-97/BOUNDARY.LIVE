import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseBrowserScorecard, enrichBrowserScore } from '../../web/scorecard-import.mjs';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';
import { ServerLiveAccumulator, MemoryMatchStore } from '../lib/live-accumulator.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v75 parseBrowserScorecard extracts full 11-player Playing XI squads including Did Not Bat, fielders, and captain/WK tags', () => {
  const copiedText = `
ICAT 153-9 (34.2/35 ov)
Batting R B 4s 6s SR
Arjun K (c) c † Rahul V b Ravi M 42 51 4 1 82.35
Suresh P b Ravi M 18 22 2 0 81.82
Nandhu K not out 31 28 3 1 110.71
Extras 12 (w 8, lb 4)
Total 153/9 (34.2 overs)
Did not bat: Sarath K, Vikram D (wk), Manoj R, Kiran T, Deepak S, Venkat P, Harish N, Praveen G
Bowling O M R W Econ
Ravi M 7 1 28 2 4.00
Koushik S 6.2 0 34 1 5.37

Floridians CC 154-1 (18.1/35 ov)
Batting R B 4s 6s SR
Ashish P (c) not out 85 60 8 3 141.67
Yuvraj S b Nandhu K 22 25 2 0 88.00
Koushik S not out 33 24 2 1 137.50
Extras 14 (w 10, nb 4)
Total 154/1 (18.1 overs)
Did not bat: † Rahul V, Ravi M, Siddharth M, Akhil K, Rohan B, Nikhil T, Varun J, Teja P
Bowling O M R W Econ
Nandhu K 6 0 42 1 7.00
Sarath K 4.1 0 35 0 8.40
`;
  const doc = parseBrowserScorecard(copiedText, { clubId: '300', matchId: '1015', league: 'FWCWL' });
  assert.equal(doc.inningsCards.length, 2);
  assert.equal(doc.squads.length, 2);

  const icat = doc.squads.find(s => s.team === 'ICAT');
  const fcc = doc.squads.find(s => s.team === 'Floridians CC');
  assert.ok(icat && icat.players.length === 11, `Expected 11 ICAT players, got ${icat?.players?.length}`);
  assert.ok(fcc && fcc.players.length === 11, `Expected 11 Floridians CC players, got ${fcc?.players?.length}`);
  assert.equal(icat.players.find(p => p.name === 'Arjun K')?.isCaptain, true);
  assert.equal(icat.players.find(p => p.name === 'Vikram D')?.isWicketKeeper, true);
  assert.equal(fcc.players.find(p => p.name === 'Rahul V')?.isWicketKeeper, true);
  assert.equal(fcc.players.some(p => p.name.includes('†')), false, 'Dagger must be stripped from player name');
});

test('v75 parseBrowserScorecard supports pasting standalone Playing XI / Squads from CricClubs Info tab', () => {
  const squadsOnly = `
Playing XI
ICAT (11)
Arjun K (c), Suresh P, Nandhu K, Sarath K, Vikram D (wk), Manoj R, Kiran T, Deepak S, Venkat P, Harish N, Praveen G
Floridians CC (11)
Ashish P (c), Yuvraj S, Koushik S, † Rahul V, Ravi M, Siddharth M, Akhil K, Rohan B, Nikhil T, Varun J, Teja P
`;
  const doc = parseBrowserScorecard(squadsOnly, { clubId: '300', matchId: '1015', league: 'FWCWL' });
  assert.equal(doc.origin, 'imported-squads');
  assert.equal(doc.squads.length, 2);
  assert.equal(doc.squads[0].players.length, 11);
  assert.equal(doc.squads[1].players.length, 11);

  const baseScore = {
    clubId: '300', matchId: '1015', status: 'complete',
    batting: 'Floridians CC', bowling: 'ICAT', runs: '154', wickets: '1', overs: '18.1',
    inningsCards: [{ id: '2', team: 'Floridians CC', bowling: 'ICAT', runs: '154', wickets: '1', overs: '18.1', batting: [], bowlers: [] }]
  };
  const enriched = enrichBrowserScore(baseScore, doc);
  assert.equal(enriched.squads.length, 2);
  assert.equal(enriched.squads[0].players.length, 11);
  assert.equal(enriched.squads[1].players.length, 11);
});

test('v75 client & server accumulators sanitize HTML entities, strip † into isWicketKeeper, and ignore unstarted 2nd innings', () => {
  const acc = createMatchAccumulator();
  const baseLive = {
    clubId: '1507', matchId: '3985', status: 'live', innings: '1',
    batting: 'MYT', bowling: 'MIB', runs: '72', wickets: '2', overs: '10.2',
    teams: [
      { id: '962', name: 'Mystics', code: 'MYT', runs: '72', wickets: '2', overs: '10.2', runRate: '6.97' },
      { id: '961', name: 'Men In Blue', code: 'MIB', runs: '0', wickets: '0', overs: '0', runRate: '' }
    ],
    inningsCards: [{ id: '1', team: 'Mystics', bowling: 'Men In Blue', runs: '72', wickets: '2', overs: '10.2', runRate: '6.97', batting: [], bowlers: [] }]
  };
  const legacyServerRec = {
    schema: 'mk97.accumulated.view.v1',
    clubId: '1507',
    matchId: '3985',
    status: 'live',
    inningsCards: [
      {
        id: '1', team: 'Mystics', bowling: 'Men In Blue', runs: '72', wickets: '2', overs: '10.2', runRate: '6.97',
        batting: [{ id: '3600641', name: 'Srinivas N', runs: '4', balls: '9', status: 'c &#8224; Adithya G b Likhith Babu P' }],
        bowlers: [{ id: '7002669', name: 'Likhith Babu P', overs: '2.2', maidens: '0', runs: '11', wickets: '2' }]
      },
      {
        id: '2', team: 'Men In Blue', bowling: 'Mystics', runs: '0', wickets: '0', overs: '0', runRate: '--.--',
        batting: [], bowlers: []
      }
    ],
    squads: [
      { team: 'Men In Blue', teamId: '961', players: [{ id: '', name: '&#8224; Adithya G', played: true }] }
    ]
  };
  const merged = acc.mergeServerRecord(baseLive, legacyServerRec);
  assert.equal(merged.inningsCards.length, 1, 'Unstarted 2nd innings from server must be omitted in 1st innings');
  assert.equal(merged.inningsCards[0].batting[0].status, 'c † Adithya G b Likhith Babu P');
  const mibSquad = merged.squads.find(s => s.team === 'Men In Blue');
  const keeper = mibSquad?.players.find(p => p.name === 'Adithya G');
  assert.ok(keeper, 'Wicketkeeper name should be cleaned of &#8224; / †');
  assert.equal(keeper.isWicketKeeper, true);

  // Server LiveMatchAccumulator also cleans † and omits unstarted 2nd innings in getAccumulatedView
  const srvAcc = new ServerLiveAccumulator({ store: new MemoryMatchStore(), clubs: [] });
  srvAcc.recordScore({
    ...baseLive,
    lastOut: { id: '3600641', name: 'Srinivas N', runs: '4', balls: '9', status: 'c † Adithya G b Likhith Babu P' }
  }, { league: 'TampaCricket' });
  const view = srvAcc.getAccumulatedView('1507', '3985');
  assert.equal(view.inningsCards.length, 1);
  const srvKeeper = view.squads.find(s => s.team === 'Men In Blue')?.players.find(p => p.name === 'Adithya G');
  assert.ok(srvKeeper);
  assert.equal(srvKeeper.isWicketKeeper, true);
});

test('v75 continuous live cloud scorecard sync, inline Paste Full Scorecard & Playing XI controls, and v75 stamps are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  assert.match(app, /25_000/);
  assert.match(app, /completedMatchCache\.delete\(`\$\{s\.clubId\}:\$\{s\.matchId\}`\)/);
  assert.match(hub, /Paste Full Scorecard/);
  assert.match(hub, /Paste Playing XI/);
  assert.match(hub, /cb-inline-paste-btn/);
  assert.match(hub, /cb-squads-head/);
  assert.match(css, /v75: Complete Scorecard & Playing XI Inline Actions/);

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 75, `Expected Build >= v75 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
