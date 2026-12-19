import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveMatchWinner,
  computeLeagueStandings,
  computeHeadToHead,
  computeTeamForm
} from '../../web/league-analytics.mjs';
import { inspectLiveTransition, createMatchAnnouncer } from '../../web/match-voice.mjs';
import { formatWhatsAppReport } from '../../web/match-visuals.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const SAMPLE_MATCHES = [
  { clubId: '300', matchId: '1013', status: 'complete', team1: 'Royal Phoenix CC', team2: 'Florida Panthers CC', t1Code: 'RPC', t2Code: 'FPC', t1Score: '126/10 (25.5)', t2Score: '127/0 (17)', result: 'FPCC won by 10 Wickets' },
  { clubId: '300', matchId: '1010', status: 'complete', team1: 'Florida Panthers CC', team2: 'Royal Bulls CC', t1Code: 'FPC', t2Code: 'RBCC', t1Score: '215/6 (35)', t2Score: '188/9 (35)', result: 'Florida Panthers CC won by 27 Runs' },
  { clubId: '300', matchId: '1008', status: 'complete', team1: 'Royal Phoenix CC', team2: 'Florida Panthers CC', t1Code: 'RPC', t2Code: 'FPC', t1Score: '190/7 (35)', t2Score: '175/10 (33.2)', result: 'Royal Phoenix CC won by 15 Runs' },
  { clubId: '300', matchId: '1004', status: 'complete', team1: 'ICAT', team2: 'Royal Bulls CC', t1Code: 'ICAT', t2Code: 'RBCC', t1Score: '208/5 (30.5)', t2Score: '204/8 (35)', result: 'ICAT won by 5 Wickets' },
  { clubId: '1507', matchId: '3990', status: 'complete', team1: 'Tampa Lions', team2: 'Tampa Kings', t1Code: 'TL', t2Code: 'TK', t1Score: '140/4 (20)', t2Score: '139/9 (20)', result: 'Tampa Lions won by 1 Run' }
];

test('v68 resolveMatchWinner & computeLeagueStandings handle acronyms (FPCC), form arrays, highest totals, and club isolation', () => {
  assert.equal(resolveMatchWinner(SAMPLE_MATCHES[0]), 'team2');
  assert.equal(resolveMatchWinner(SAMPLE_MATCHES[2]), 'team1');

  const st = computeLeagueStandings(SAMPLE_MATCHES, { clubId: '300' });
  assert.equal(st.totalCompleted, 4);
  assert.equal(st.leader.team, 'Florida Panthers CC');
  assert.equal(st.leader.won, 2);
  assert.equal(st.leader.lost, 1);
  assert.deepEqual(st.leader.form, ['W', 'W', 'L']);
  assert.equal(st.highestTotal.team, 'Florida Panthers CC');
  assert.equal(st.highestTotal.display, '215/6');
  assert.equal(st.table.some(r => r.team === 'Tampa Lions'), false, 'must isolate by clubId');
});

test('v68 computeHeadToHead and computeTeamForm compute prior clashes and recent averages cleanly', () => {
  const h2h = computeHeadToHead(SAMPLE_MATCHES, 'Royal Phoenix CC', 'Florida Panthers CC', { excludeMatchId: '1013' });
  assert.equal(h2h.played, 1);
  assert.equal(h2h.teamAWins, 1);
  assert.equal(h2h.teamBWins, 0);

  const form = computeTeamForm(SAMPLE_MATCHES, 'Florida Panthers CC');
  assert.equal(form.played, 3);
  assert.equal(form.won, 2);
  assert.equal(form.lost, 1);
  assert.equal(form.bestScore, 215);
  assert.equal(form.avgRuns, Math.round((127 + 215 + 175) / 3));
});

test('v68 inspectLiveTransition & createMatchAnnouncer fire chimes/voice strictly on live transitions and stay silent by default', () => {
  const base = {
    clubId: '300', matchId: '991', innings: '1', status: 'live',
    batting: 'ICAT', bowling: 'RBCC', runs: '46', wickets: '1', overs: '7.2',
    batters: [{ id: '1', name: 'Deva', runs: '46', balls: '30' }],
    balls: ['1', '2']
  };
  // Fifty milestone takes priority over 4/6
  const fifty = { ...base, runs: '52', overs: '7.3', batters: [{ id: '1', name: 'Deva', runs: '52', balls: '31' }], balls: ['1', '2', '6'] };
  assert.equal(inspectLiveTransition(base, fifty)?.kind, 'milestone');

  // Wicket takes highest priority
  const wkt = { ...base, runs: '46', wickets: '2', overs: '7.3', lastOut: { name: 'Deva' } };
  assert.equal(inspectLiveTransition(base, wkt)?.kind, 'wicket');

  // Four / Six detection
  const six = { ...base, runs: '52', overs: '7.3', batters: [{ id: '1', name: 'Deva', runs: '18', balls: '11' }], balls: ['1', '2', '6'] };
  assert.equal(inspectLiveTransition({ ...base, batters: [{ id: '1', name: 'Deva', runs: '12', balls: '10' }] }, six)?.kind, 'six');

  // Completed initial state never fires
  assert.equal(inspectLiveTransition({ ...base, status: 'complete' }, { ...base, status: 'complete', runs: '50' }), null);

  // Announcer defaults to 'off', cycles cleanly, and calls speech only in 'voice' mode
  const spoken = [];
  const ann = createMatchAnnouncer({
    storage: { getItem: () => null, setItem: () => {} },
    speech: { cancel() {}, speak(u) { spoken.push(u.text); } }
  });
  assert.equal(ann.getMode(), 'off');
  ann.handleScore(base);
  assert.equal(ann.handleScore(wkt), null, 'off mode must stay silent');
  assert.equal(ann.cycleMode(), 'chimes');
  assert.equal(ann.cycleMode(), 'voice');
  ann.handleScore(base);
  const ev = ann.handleScore(wkt);
  assert.equal(ev?.kind, 'wicket');
  assert.equal(spoken.length, 1);
  assert.match(spoken[0], /Wicket! Deva is out/);
});

test('v68 formatWhatsAppReport produces rich structured summary and v68 stamps & UI elements are synced', () => {
  const report = formatWhatsAppReport({
    clubId: '300', matchId: '1013', status: 'complete', series: 'FWCWL 2026-27 Season',
    ground: 'Hamilton', totalOvers: '35', batting: 'Florida Panthers CC', bowling: 'Royal Phoenix CC',
    result: 'FPCC won by 10 Wickets',
    teams: [
      { name: 'Royal Phoenix CC', runs: '126', wickets: '10', overs: '25.5', runRate: '4.88' },
      { name: 'Florida Panthers CC', runs: '127', wickets: '0', overs: '17', runRate: '7.47' }
    ],
    stats: { playerOfMatch: 'Farid D', toss: 'Royal Phoenix CC won the toss and elected to bat' }
  }, { league: 'FWCWL' });
  assert.match(report, /FINAL RESULT · FWCWL 2026-27 Season/);
  assert.match(report, /Florida Panthers CC.*127\/0/);
  assert.match(report, /Player of the Match.*Farid D/);
  assert.match(report, /MK97 Cricket Live Studio · Match #1013/);

  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 68, `Expected Build >= v68 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
  assert.match(sw, /league-analytics\.mjs/);
  assert.match(sw, /match-voice\.mjs/);
  assert.match(html, /id="cbStandingsToggle"/);
  assert.match(html, /id="cbShareSheetOverlay"/);
  assert.match(html, /id="cbShareStoryBtn"/);
  assert.match(html, /id="cbMatchVoiceBtn"/);
  assert.match(html, /id="studioDeckThemeDots"/);
  assert.match(css, /\.cb-standings-panel/);
  assert.match(css, /\.cb-share-sheet/);
  assert.match(css, /\.studio-theme-dots/);
});
