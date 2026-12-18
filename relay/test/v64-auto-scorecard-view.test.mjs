import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeScore } from '../../web/score-data.mjs';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const fwcwl986 = JSON.parse(fs.readFileSync(new URL('./fixtures/fwcwl-986.json', import.meta.url), 'utf8'));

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

test('v64 matchAccumulator automatically populates active innings batters, bowler, partnership, over balls, and squads on 1 click', () => {
  const storage = memoryStorage();
  const acc = createMatchAccumulator({ storage });
  const raw = {
    ...fwcwl986,
    values: {
      ...fwcwl986.values,
      lastOutID: 3688982,
      lastOutName: 'Sriraj K',
      lastOutRuns: '19',
      lastOutBalls: '22',
      lastOutFours: '1',
      lastOUtSixers: '0',
      lastOutString: 'b Hemant Kumar D'
    }
  };
  const base = normalizeScore(raw, { clubId: '300', matchId: '986' });
  const enriched = acc.record(base);

  assert.equal(enriched.inningsCards.length, 2);
  const inn2 = enriched.inningsCards[1];
  assert.equal(inn2.complete, false);
  assert.equal(inn2.batting.length, 3);
  assert.equal(inn2.batting[0].name, 'Devalapalli Lakshmi Narasimha K');
  assert.equal(inn2.batting[0].strikeRate, '125.0');
  assert.equal(inn2.batting[2].name, 'Sriraj K');
  assert.equal(inn2.bowlers.length, 1);
  assert.equal(inn2.bowlers[0].name, 'Kaushal T');
  assert.equal(inn2.bowlers[0].economy, '9.53');
  assert.equal(inn2.partnerships.length, 1);
  assert.equal(inn2.partnerships[0].runs, '88');
  assert.equal(inn2.partnerships[0].batter1Runs, '53');
  assert.equal(inn2.fallOfWicketsList.length, 1);
  assert.equal(inn2.fallOfWicketsList[0].runs, '120');
  assert.equal(inn2.fallOfWicketsList[0].wicket, '5');
  assert.equal(inn2.fallOfWicketsList[0].over, '');
  assert.equal(inn2.overSummary.length, 1);
  assert.equal(inn2.overSummary[0].over, '31');
  assert.ok(enriched.squads.some(s => s.team === 'Royal Bulls CC' && s.players.some(p => p.name === 'Hemant Kumar D')));
});

test('v64 matchAccumulator accumulates live batters, bowlers, FOW, and overs across polls and persists cleanly', () => {
  const storage = memoryStorage();
  const acc1 = createMatchAccumulator({ storage });

  const poll1 = normalizeScore({
    view: 1,
    isSecondInningsStarted: false,
    balls: ['1', '4', '.', '2', '0', '1'],
    values: {
      matchId: '777', t1Name: 'Alpha CC', t2Name: 'Beta CC',
      t1Total: '8', t1Wickets: '0', t1Overs: '1.0', t1RR: '8.00',
      t2Total: '0', t2Wickets: '0', t2Overs: '0',
      batsman1ID: 1, batsman1Name: 'Opener A', batsman1Runs: '6', batsman1Balls: '4', batsman1Fours: '1', batsman1Sixers: '0',
      batsman2ID: 2, batsman2Name: 'Opener B', batsman2Runs: '2', batsman2Balls: '2', batsman2Fours: '0', batsman2Sixers: '0',
      bowlerID: 10, bowlerName: 'Pacer One', bowlerOvers: '1.0', bowlerMaidens: '0', bowlerRuns: '8', bowlerWickets: '0'
    }
  }, { clubId: '300', matchId: '777' });
  acc1.record(poll1);

  const poll2 = normalizeScore({
    view: 1,
    isSecondInningsStarted: false,
    balls: ['W', '4', '1'],
    values: {
      matchId: '777', t1Name: 'Alpha CC', t2Name: 'Beta CC',
      t1Total: '13', t1Wickets: '1', t1Overs: '1.3', t1RR: '8.67',
      t2Total: '0', t2Wickets: '0', t2Overs: '0',
      batsman1ID: 3, batsman1Name: 'Batter Three', batsman1Runs: '5', batsman1Balls: '2', batsman1Fours: '1', batsman1Sixers: '0',
      batsman2ID: 2, batsman2Name: 'Opener B', batsman2Runs: '2', batsman2Balls: '2', batsman2Fours: '0', batsman2Sixers: '0',
      lastOutID: 1, lastOutName: 'Opener A', lastOutRuns: '6', lastOutBalls: '5', lastOutFours: '1', lastOUtSixers: '0', lastOutString: 'c Keeper b Pacer Two',
      bowlerID: 11, bowlerName: 'Pacer Two', bowlerOvers: '0.3', bowlerMaidens: '0', bowlerRuns: '5', bowlerWickets: '1'
    }
  }, { clubId: '300', matchId: '777' });

  // Simulate reopening app with a fresh accumulator instance reading from storage
  const acc2 = createMatchAccumulator({ storage });
  const combined = acc2.record(poll2);
  const inn1 = combined.inningsCards[0];
  assert.equal(inn1.batting.length, 3);
  assert.equal(inn1.bowlers.length, 2);
  assert.equal(inn1.fallOfWicketsList.length, 1);
  assert.equal(inn1.fallOfWicketsList[0].batter, 'Opener A');
  assert.equal(inn1.overSummary.length, 2);
});

test('v64 build stamps and Match Center automatic hero UI are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 64, `Expected Build >= v64 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
  assert.match(sw, /match-accumulator\.mjs/);
  assert.match(hub, /cb-match-hero/);
  assert.match(hub, /cb-advanced-tools/);
});
