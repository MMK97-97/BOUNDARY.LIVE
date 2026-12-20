import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clean, normalizeScore } from '../../web/score-data.mjs';
import { calculateEquation } from '../../web/score-graphic.mjs';
import { KNOWN_FRONTIERS, refreshLiveScheduleItems } from '../../web/cricclubs-schedule.mjs';
import { formatWhatsAppReport } from '../../web/match-visuals.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v74 clean() decodes CricClubs wicketkeeper dagger & numeric entities safely without allowing angle-bracket XSS', () => {
  assert.equal(clean('c &#8224; Adithya G b Likhith Babu P'), 'c † Adithya G b Likhith Babu P');
  assert.equal(clean('st &#x2020; Keeper&nbsp;Name'), 'st † Keeper Name');
  assert.equal(clean('Men&#39;s &amp; Women&apos;s'), "Men's & Women's");
  assert.equal(clean('&#60;script&#62;alert(1)&#60;/script&#62;'), 'scriptalert(1)/script');
});

test('v74 normalizeScore strips placeholder --.-- runRate and omits unstarted 2nd innings during live 1st innings', () => {
  const liveFirstInningsRaw = {
    isSecondInningsStarted: false,
    view: 1,
    balls: ['.', '.', '4', '.', '2'],
    values: {
      clubId: '1507',
      matchId: '3985',
      t1ID: '962',
      t1Name: 'Mystics',
      t1Code: 'MYT',
      t1Total: '42',
      t1Wickets: '2',
      t1Overs: '6.5',
      t1RR: '6.15',
      t2ID: '961',
      t2Name: 'Men In Blue',
      t2Code: 'MIB',
      t2Total: '0',
      t2Wickets: '0',
      t2Overs: '0',
      t2RR: '--.--',
      maxOvers: '16',
      isMatchEnded: false,
      batsman1Name: 'Sai Akhilesh P',
      batsman1Runs: '11',
      batsman1Balls: '9',
      bowlerName: 'Lakshmi N',
      bowlerOvers: '0.5',
      bowlerRuns: '6',
      bowlerWickets: '0',
      lastOutName: 'Srinivas N',
      lastOutRuns: '4',
      lastOutBalls: '9',
      lastOutString: 'c &#8224; Adithya G b Likhith Babu P'
    }
  };
  const s = normalizeScore(liveFirstInningsRaw, { clubId: '1507', matchId: '3985', league: 'TampaCricket' });
  assert.equal(s.status, 'live');
  assert.equal(s.lastOut.status, 'c † Adithya G b Likhith Babu P');
  assert.equal(s.teams[0].runRate, '6.15');
  assert.equal(s.teams[1].runRate, '');
  assert.equal(s.inningsCards.length, 1, 'Unstarted 2nd innings card must be omitted during 1st innings');
  assert.equal(s.inningsCards[0].team, 'Mystics');

  // Even when CricClubs pre-populates requiredRate in 1st innings, calculateEquation must stay in 1st innings (PROJ, no REQ)
  const eq1 = calculateEquation({ ...s, requiredRate: '3.94' });
  assert.equal(eq1.isChasing, false);
  assert.equal(eq1.rrr, null);
  assert.ok(eq1.projected >= 42);

  const report = formatWhatsAppReport(s, { league: 'TPL' });
  assert.match(report, /\*Men In Blue\*: Yet to bat/);
  assert.doesNotMatch(report, /RR --\.--/);
  assert.doesNotMatch(report, /0\/0 \(0 ov/);

  // Once 2nd innings starts, both innings cards appear
  const secondInningsRaw = structuredClone(liveFirstInningsRaw);
  secondInningsRaw.isSecondInningsStarted = true;
  secondInningsRaw.values.t2Total = '12';
  secondInningsRaw.values.t2Overs = '1.3';
  secondInningsRaw.values.t2RR = '8.00';
  const s2 = normalizeScore(secondInningsRaw, { clubId: '1507', matchId: '3985', league: 'TampaCricket' });
  assert.equal(s2.inningsCards.length, 2);
  assert.equal(s2.teams[1].runRate, '8.00');
});

test('v74 refreshLiveScheduleItems refreshes only active live matches with minimal requests', async () => {
  const requested = [];
  const fakeFetch = async url => {
    requested.push(String(url));
    const mid = new URL(url).searchParams.get('matchId');
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          values: {
            clubId: '1507',
            matchId: mid,
            t1Name: 'Silver Hawks CC',
            t2Name: 'Team Penske',
            t1Code: 'SHC',
            t2Code: 'PNS',
            t1Total: '55',
            t1Wickets: '1',
            t1Overs: '6.0',
            t2Total: '0',
            t2Wickets: '0',
            t2Overs: '0',
            isMatchEnded: false
          }
        });
      }
    };
  };

  const items = [
    { clubId: '1507', matchId: '3986', league: 'TampaCricket', status: 'live' },
    { clubId: '1507', matchId: '3984', league: 'TampaCricket', status: 'complete' },
    { clubId: '1507', matchId: '3990', league: 'TampaCricket', status: 'scheduled' }
  ];
  const updated = await refreshLiveScheduleItems(items, { fetchFn: fakeFetch });
  assert.equal(requested.length, 1);
  assert.match(requested[0], /matchId=3986/);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].matchId, '3986');
  assert.equal(updated[0].t1Score, '55/1 (6.0)');
});

test('v74 updated frontiers, client-side multi-league radar, smart live jump, 20s ticker & v74 stamps are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  assert.ok(KNOWN_FRONTIERS['300'] >= 1008);
  assert.ok(KNOWN_FRONTIERS['1507'] >= 3956);
  assert.ok(KNOWN_FRONTIERS['157'] >= 6240);

  assert.match(app, /prewarmOtherLeagues/);
  assert.match(app, /tickLiveScheduleCards/);
  assert.match(app, /refreshLiveScheduleItems/);
  assert.match(app, /watch \? 9000 : 4500/);

  assert.match(hub, /is-live-jump/);
  assert.match(hub, /Live in \$\{liveLeagueLbl\}/);
  assert.match(hub, /cb-live-runs' \+ \(scoreTicked \? ' is-tick' : ''\)/);
  assert.match(hub, /fullBatName/);

  assert.match(css, /v74: Match-Day Live Jump Chip/);
  assert.match(css, /@keyframes mk97ScoreTick/);
  assert.match(css, /\.cb-quiet-chip\.is-live-jump/);

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 74, `Expected Build >= v74 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
