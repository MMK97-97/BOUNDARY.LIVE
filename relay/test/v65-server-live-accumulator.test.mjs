import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeScore } from '../../web/score-data.mjs';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';
import { ScoreService } from '../lib/score.mjs';
import {
  MemoryMatchStore,
  FileMatchStore,
  PostgresMatchStore,
  ServerLiveAccumulator
} from '../lib/live-accumulator.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function makeOverlay(overrides = {}) {
  const values = {
    matchId: '991',
    seriesName: 'FWCWL Spring 2026',
    t1Name: 'Alpha CC',
    t2Name: 'Beta CC',
    t1Total: '0',
    t1Wickets: '0',
    t1Overs: '0.0',
    t1RR: '0.00',
    t2Total: '0',
    t2Wickets: '0',
    t2Overs: '0.0',
    t2RR: '0.00',
    totalOvers: '20',
    groundName: 'Tampa Oval',
    toss: 'Alpha CC won the toss and elected to bat',
    ...overrides.values
  };
  return {
    view: overrides.view ?? 1,
    isSecondInningsStarted: Boolean(overrides.isSecondInningsStarted),
    balls: overrides.balls || [],
    values
  };
}

function makeJsonResponse(data, status = 200, headers = {}) {
  const body = JSON.stringify(data);
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
}

test('v65 ServerLiveAccumulator records full multi-innings scorecard, exact FOW, bowling reconciliation & ball-by-ball from ball 1', async () => {
  let clock = 1_770_000_000_000;
  const store = new MemoryMatchStore(20);
  const acc = new ServerLiveAccumulator({ store, now: () => (clock += 5000), flushIntervalMs: 1000 });
  await acc.ready();

  // Innings 1, over 0.1 (observed from start!)
  const s1 = normalizeScore(makeOverlay({
    balls: ['4'],
    values: {
      t1Total: '4', t1Wickets: '0', t1Overs: '0.1', t1RR: '24.00',
      batsman1ID: 101, batsman1Name: 'Rohit A', batsman1Runs: '4', batsman1Balls: '1', batsman1Fours: '1', batsman1Sixers: '0',
      batsman2ID: 102, batsman2Name: 'Virat B', batsman2Runs: '0', batsman2Balls: '0', batsman2Fours: '0', batsman2Sixers: '0',
      bowlerID: 201, bowlerName: 'Pace One', bowlerOvers: '0.1', bowlerMaidens: '0', bowlerRuns: '4', bowlerWickets: '0',
      partnershipRuns: '4', partnershipBalls: '1'
    }
  }), { clubId: '300', matchId: '991' }, clock);
  acc.recordScore(s1, { league: 'FWCWL' });

  // End of over 1.0 + first wicket falls at 10-1 (1.0)
  const s2 = normalizeScore(makeOverlay({
    balls: ['4', '1', '0', '4', '1', 'W'],
    values: {
      t1Total: '10', t1Wickets: '1', t1Overs: '1.0', t1RR: '10.00',
      batsman1ID: 103, batsman1Name: 'Surya C', batsman1Runs: '0', batsman1Balls: '0', batsman1Fours: '0', batsman1Sixers: '0',
      batsman2ID: 102, batsman2Name: 'Virat B', batsman2Runs: '2', batsman2Balls: '2', batsman2Fours: '0', batsman2Sixers: '0',
      lastOutID: 101, lastOutName: 'Rohit A', lastOutRuns: '8', lastOutBalls: '4', lastOutFours: '2', lastOUtSixers: '0', lastOutString: 'c Keeper K b Pace One',
      bowlerID: 201, bowlerName: 'Pace One', bowlerOvers: '1.0', bowlerMaidens: '0', bowlerRuns: '10', bowlerWickets: '1',
      partnershipRuns: '0', partnershipBalls: '0'
    }
  }), { clubId: '300', matchId: '991' }, clock);
  acc.recordScore(s2, { league: 'FWCWL' });

  // Over 2.0 bowled by Spin Two
  const s3 = normalizeScore(makeOverlay({
    balls: ['6', '1', '1', '0', '2', '0'],
    values: {
      t1Total: '20', t1Wickets: '1', t1Overs: '2.0', t1RR: '10.00',
      batsman1ID: 103, batsman1Name: 'Surya C', batsman1Runs: '8', batsman1Balls: '4', batsman1Fours: '0', batsman1Sixers: '1',
      batsman2ID: 102, batsman2Name: 'Virat B', batsman2Runs: '4', batsman2Balls: '4', batsman2Fours: '0', batsman2Sixers: '0',
      lastOutID: 101, lastOutName: 'Rohit A', lastOutRuns: '8', lastOutBalls: '4', lastOutFours: '2', lastOUtSixers: '0', lastOutString: 'c Keeper K b Pace One',
      bowlerID: 202, bowlerName: 'Spin Two', bowlerOvers: '1.0', bowlerMaidens: '0', bowlerRuns: '10', bowlerWickets: '0',
      partnershipRuns: '10', partnershipBalls: '6'
    }
  }), { clubId: '300', matchId: '991' }, clock);
  acc.recordScore(s3, { league: 'FWCWL' });

  // Innings 2 complete chase
  const s4 = normalizeScore(makeOverlay({
    isSecondInningsStarted: true,
    balls: ['4', '6', '6', '4', '1'],
    values: {
      t1Total: '20', t1Wickets: '1', t1Overs: '2.0', t1RR: '10.00',
      t2Total: '21', t2Wickets: '0', t2Overs: '0.5', t2RR: '25.20',
      batsman1ID: 205, batsman1Name: 'Chaser X', batsman1Runs: '17', batsman1Balls: '4', batsman1Fours: '2', batsman1Sixers: '1',
      batsman2ID: 206, batsman2Name: 'Chaser Y', batsman2Runs: '4', batsman2Balls: '1', batsman2Fours: '1', batsman2Sixers: '0',
      bowlerID: 108, bowlerName: 'Alpha Bowler', bowlerOvers: '0.5', bowlerMaidens: '0', bowlerRuns: '21', bowlerWickets: '0',
      partnershipRuns: '21', partnershipBalls: '5',
      result: 'Beta CC won by 10 wickets',
      isMatchEnded: true
    }
  }), { clubId: '300', matchId: '991' }, clock);
  const view = acc.recordScore(s4, { league: 'FWCWL', flushNow: true });

  assert.equal(view.schema, 'mk97.accumulated.view.v1');
  assert.equal(view.status, 'complete');
  assert.equal(view.meta.observedFromStart, true);
  assert.equal(view.meta.pollsRecorded, 4);
  assert.equal(view.inningsCards.length, 2);

  const inn1 = view.inningsCards[0];
  assert.equal(inn1.id, '1');
  assert.equal(inn1.complete, false);
  assert.equal(inn1.serverAccumulated, true);
  assert.equal(inn1.bowlingReconciled, true);
  assert.deepEqual(inn1.batting.map(b => b.name), ['Rohit A', 'Virat B', 'Surya C']);
  assert.equal(inn1.batting[0].status, 'c Keeper K b Pace One');
  assert.equal(inn1.batting[0].dismissalKind, 'caught');
  assert.deepEqual(inn1.bowlers.map(b => b.name), ['Pace One', 'Spin Two']);
  assert.equal(inn1.fallOfWicketsList.length, 1);
  assert.equal(inn1.fallOfWicketsList[0].runs, '10');
  assert.equal(inn1.fallOfWicketsList[0].over, '1.0');
  assert.equal(inn1.overSummary.length, 2);

  const inn2 = view.inningsCards[1];
  assert.equal(inn2.id, '2');
  assert.equal(inn2.bowlingReconciled, true);
  assert.deepEqual(inn2.batting.map(b => b.name), ['Chaser X', 'Chaser Y']);
  assert.deepEqual(inn2.bowlers.map(b => b.name), ['Alpha Bowler']);
  assert.ok(view.ballByBall.length >= 3);
  assert.ok(view.squads.some(sq => sq.team === 'Beta CC' && sq.players.some(p => p.name === 'Keeper K')));
});

test('v65 FileMatchStore persists accumulated scorecards atomically across server restarts', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mk97-acc-test-'));
  try {
    const store1 = new FileMatchStore(dir, 20);
    const acc1 = new ServerLiveAccumulator({ store: store1 });
    await acc1.ready();
    const score = normalizeScore(makeOverlay({
      balls: ['1', '4'],
      values: {
        matchId: '882', t1Total: '5', t1Wickets: '0', t1Overs: '0.2',
        batsman1ID: 11, batsman1Name: 'Opener One', batsman1Runs: '4', batsman1Balls: '1', batsman1Fours: '1', batsman1Sixers: '0',
        batsman2ID: 12, batsman2Name: 'Opener Two', batsman2Runs: '1', batsman2Balls: '1', batsman2Fours: '0', batsman2Sixers: '0',
        bowlerID: 21, bowlerName: 'Fast Bowler', bowlerOvers: '0.2', bowlerMaidens: '0', bowlerRuns: '5', bowlerWickets: '0'
      }
    }), { clubId: '1507', matchId: '882' });
    acc1.recordScore(score, { league: 'TampaCricket', flushNow: true });
    await acc1.flushAll();

    // Simulate process restart with a brand new FileMatchStore + ServerLiveAccumulator
    const store2 = new FileMatchStore(dir, 20);
    const acc2 = new ServerLiveAccumulator({ store: store2 });
    const restored = await acc2.getAccumulatedViewAsync('1507', '882');
    assert.ok(restored);
    assert.equal(restored.league, 'TampaCricket');
    assert.equal(restored.meta.backend, 'file');
    assert.equal(restored.inningsCards[0].batting.length, 2);
    assert.equal(restored.inningsCards[0].bowlers[0].name, 'Fast Bowler');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v65 PostgresMatchStore creates hardened mk97_private table with RLS and upserts JSONB records', async () => {
  const calls = [];
  const rows = new Map();
  let ended = false;
  const fakePool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/INSERT INTO mk97_private\.match_scorecards/i.test(sql)) {
        rows.set(params[0], JSON.parse(params[6]));
        return { rows: [], rowCount: 1 };
      }
      if (/WHERE match_key = \$1/i.test(sql)) {
        const val = rows.get(params[0]);
        return { rows: val ? [{ payload: val }] : [] };
      }
      if (/ORDER BY updated_at DESC/i.test(sql)) {
        return { rows: [...rows.values()].map(payload => ({ payload })) };
      }
      return { rows: [] };
    },
    async end() { ended = true; }
  };

  const store = new PostgresMatchStore(fakePool, 50, false);
  await store.init();
  assert.match(calls[0].sql, /CREATE SCHEMA IF NOT EXISTS mk97_private/);
  assert.match(calls[0].sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(calls[0].sql, /REVOKE ALL ON TABLE mk97_private\.match_scorecards FROM PUBLIC/);

  const sample = {
    schema: 'mk97.accumulated.match.v1',
    matchKey: '300:777',
    clubId: '300',
    matchId: '777',
    league: 'FWCWL',
    status: 'live',
    updatedAt: 123456
  };
  await store.save(sample);
  const fetched = await store.get('300:777');
  assert.equal(fetched.matchId, '777');
  const all = await store.loadAll();
  assert.equal(all.length, 1);

  await store.close();
  assert.equal(ended, false, 'borrowed vault pool must not be closed by PostgresMatchStore');

  const owned = new PostgresMatchStore(fakePool, 50, true);
  await owned.close();
  assert.equal(ended, true, 'owned pool should close cleanly on shutdown');
});

test('v65 ServerLiveAccumulator auto-polls watched live match, handles 429 backoff, and stops watching when complete', async () => {
  let clock = 1_770_000_000_000;
  let pollStep = 0;
  const fetchFn = async url => {
    const href = String(url);
    if (href.includes('matchId=555')) {
      pollStep++;
      if (pollStep === 1) {
        return makeJsonResponse(makeOverlay({
          balls: ['2'],
          values: {
            matchId: '555', t1Total: '2', t1Wickets: '0', t1Overs: '0.1',
            batsman1ID: 1, batsman1Name: 'Batter One', batsman1Runs: '2', batsman1Balls: '1',
            bowlerID: 9, bowlerName: 'Bowler One', bowlerOvers: '0.1', bowlerRuns: '2', bowlerWickets: '0'
          }
        }));
      }
      if (pollStep === 2) {
        return new Response('', { status: 429, headers: { 'Retry-After': '30' } });
      }
      return makeJsonResponse(makeOverlay({
        balls: ['2', '4'],
        values: {
          matchId: '555', t1Total: '6', t1Wickets: '0', t1Overs: '0.2',
          batsman1ID: 1, batsman1Name: 'Batter One', batsman1Runs: '6', batsman1Balls: '2', batsman1Fours: '1',
          bowlerID: 9, bowlerName: 'Bowler One', bowlerOvers: '0.2', bowlerRuns: '6', bowlerWickets: '0',
          result: 'Alpha CC won by 6 runs',
          isMatchEnded: true
        }
      }));
    }
    return new Response('{}', { status: 404 });
  };

  const acc = new ServerLiveAccumulator({ store: new MemoryMatchStore(10), fetchFn, now: () => clock });
  acc.watchMatch({ clubId: '300', matchId: '555', league: 'FWCWL' });
  assert.equal(acc.status().activeLiveWatches.length, 1);

  await acc.pollWatchedOnce();
  assert.equal(acc.getAccumulatedView('300', '555').status, 'live');
  assert.equal(acc.status().activeLiveWatches.length, 1);

  // Poll 2 hits 429 -> sets retryAfter backoff (+30s)
  await acc.pollWatchedOnce();
  assert.equal(acc.status().activeLiveWatches.length, 1);
  // Polling immediately during backoff skips request
  const skipped = await acc.pollWatchedOnce();
  assert.equal(skipped, 0);

  // Advance clock past 30s backoff -> Poll 3 sees complete match & unregisters watch while keeping scorecard
  clock += 35_000;
  await acc.pollWatchedOnce();
  assert.equal(acc.status().activeLiveWatches.length, 0);
  assert.equal(acc.status().storedMatches, 1);
  const finalView = acc.getAccumulatedView('300', '555');
  assert.equal(finalView.status, 'complete');
  assert.equal(finalView.inningsCards[0].batting[0].runs, '6');
});

test('v65 ScoreService enriches live responses with ServerLiveAccumulator without overriding complete imported cards', async () => {
  const acc = new ServerLiveAccumulator({ store: new MemoryMatchStore(10) });
  // Pre-seed innings 1 in the server accumulator
  acc.recordScore(normalizeScore(makeOverlay({
    balls: ['4', '2'],
    values: {
      matchId: '601', t1Total: '6', t1Wickets: '0', t1Overs: '0.2',
      batsman1ID: 1, batsman1Name: 'First Inn Opener', batsman1Runs: '6', batsman1Balls: '2', batsman1Fours: '1',
      bowlerID: 9, bowlerName: 'First Inn Bowler', bowlerOvers: '0.2', bowlerRuns: '6', bowlerWickets: '0'
    }
  }), { clubId: '300', matchId: '601' }), { league: 'FWCWL' });

  const service = new ScoreService({
    fetchFn: async () => makeJsonResponse(makeOverlay({
      isSecondInningsStarted: true,
      balls: ['1'],
      values: {
        matchId: '601', t1Total: '6', t1Wickets: '0', t1Overs: '0.2',
        t2Total: '1', t2Wickets: '0', t2Overs: '0.1',
        batsman1ID: 50, batsman1Name: 'Chase Opener', batsman1Runs: '1', batsman1Balls: '1',
        bowlerID: 60, bowlerName: 'Chase Bowler', bowlerOvers: '0.1', bowlerRuns: '1', bowlerWickets: '0'
      }
    })),
    liveAccumulator: acc
  });
  service.select('300', '601', 'FWCWL');
  const snap = await service.refresh();
  assert.equal(snap.score.inningsCards.length, 2);
  assert.equal(snap.score.inningsCards[0].batting[0].name, 'First Inn Opener');
  assert.equal(snap.score.inningsCards[1].batting[0].name, 'Chase Opener');
  assert.equal(snap.score.serverAccumulator.pollsRecorded, 2);

  // Import a complete scorecard and confirm enrichScore preserves complete: true
  const imported = service.importScorecard({
    league: 'FWCWL',
    document: {
      schema: 'mk97.cricclubs.scorecard.v1',
      clubId: '300',
      matchId: '601',
      league: 'FWCWL',
      inningsCards: [{
        id: '1', team: 'Alpha CC', bowling: 'Beta CC', runs: '6', wickets: '0', overs: '0.2', complete: true, issues: [],
        batting: [
          { name: 'Official Batter 1', runs: '4', balls: '1', fours: '1', sixes: '0', status: 'not out' },
          { name: 'Official Batter 2', runs: '2', balls: '1', fours: '0', sixes: '0', status: 'not out' }
        ],
        bowlers: [{ name: 'Official Bowler', overs: '0.2', maidens: '0', runs: '6', wickets: '0' }]
      }],
      commentary: []
    }
  });
  const enrichedAfterImport = acc.enrichScore(imported.score);
  assert.equal(enrichedAfterImport.inningsCards[0].complete, true);
  assert.equal(enrichedAfterImport.inningsCards[0].batting[0].name, 'Official Batter 1');
});

test('v65 frontend matchAccumulator.mergeServerRecord merges Render server innings and preserves them across later direct polls', () => {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
  const clientAcc = createMatchAccumulator({ storage });

  const serverAcc = new ServerLiveAccumulator({ store: new MemoryMatchStore(10) });
  serverAcc.recordScore(normalizeScore(makeOverlay({
    balls: ['4', '6', '1', '0', '2', 'W'],
    values: {
      matchId: '999', t1Total: '13', t1Wickets: '1', t1Overs: '1.0',
      batsman1ID: 1, batsman1Name: 'Early Batter', batsman1Runs: '12', batsman1Balls: '5', batsman1Fours: '1', batsman1Sixers: '1',
      batsman2ID: 2, batsman2Name: 'Second Batter', batsman2Runs: '1', batsman2Balls: '1',
      bowlerID: 8, bowlerName: 'Opening Bowler', bowlerOvers: '1.0', bowlerMaidens: '0', bowlerRuns: '13', bowlerWickets: '1'
    }
  }), { clubId: '300', matchId: '999' }), { league: 'FWCWL' });
  const serverRecord = serverAcc.getAccumulatedView('300', '999');

  // User opens the match late in 2nd innings via direct CricClubs feed (1st innings has no batters)
  const lateDirectScore = normalizeScore(makeOverlay({
    isSecondInningsStarted: true,
    balls: ['1'],
    values: {
      matchId: '999', t1Total: '13', t1Wickets: '1', t1Overs: '1.0',
      t2Total: '1', t2Wickets: '0', t2Overs: '0.1',
      batsman1ID: 5, batsman1Name: 'Chase Batter', batsman1Runs: '1', batsman1Balls: '1',
      bowlerID: 9, bowlerName: 'Defender Bowler', bowlerOvers: '0.1', bowlerRuns: '1', bowlerWickets: '0'
    }
  }), { clubId: '300', matchId: '999' });

  const merged = clientAcc.mergeServerRecord(lateDirectScore, serverRecord);
  assert.equal(merged.inningsCards[0].serverAccumulated, true);
  assert.equal(merged.inningsCards[0].bowlingReconciled, true);
  assert.equal(merged.inningsCards[0].batting.length, 2);
  assert.equal(merged.inningsCards[0].batting[0].name, 'Early Batter');
  assert.equal(merged.inningsCards[0].bowlers[0].name, 'Opening Bowler');
  assert.equal(merged.serverAccumulator.pollsRecorded, 1);

  // Subsequent direct poll without serverRecord still retains merged 1st-innings data
  const afterNextPoll = clientAcc.record(lateDirectScore);
  assert.equal(afterNextPoll.inningsCards[0].batting.length, 2);
  assert.equal(afterNextPoll.inningsCards[0].serverAccumulated, true);
  assert.equal(afterNextPoll.serverAccumulator.pollsRecorded, 1);
});

test('v65 build stamps, Render env vars, endpoints, and Match Center Auto-Recorded UI are wired', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const renderYaml = fs.readFileSync(path.join(ROOT, 'render.yaml'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 65, `Expected Build >= v65, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
  assert.match(server, /\/api\/score\/accumulated/);
  assert.match(server, /\/api\/live-accumulator\/status/);
  assert.match(server, /\/api\/live-accumulator\/watch/);
  assert.match(renderYaml, /LIVE_ACCUMULATOR_ENABLED/);
  assert.match(renderYaml, /LIVE_ACCUMULATOR_CLUBS/);
  assert.match(hub, /Auto-Recorded/);
  assert.match(hub, /Cloud Recorder/);
  assert.match(app, /fetchServerAccumulated/);
  assert.match(app, /mergeServerRecord/);
});

test('v65 relay HTTP server exposes /api/live-accumulator/status, /api/score/accumulated with CORS, and gates /api/live-accumulator/watch', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mk97-srv-v65-'));
  const tok = 'b'.repeat(40);
  const port = 18796;
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      RELAY_TOKEN: tok,
      LIVE_ACCUMULATOR_ENABLED: 'true',
      LIVE_ACCUMULATOR_DIR: dir,
      LIVE_ACCUMULATOR_DISCOVER_MS: '600000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    assert.ok(ready, `Relay server failed to boot: ${stderr}`);

    const build = await (await fetch(`http://127.0.0.1:${port}/build.json`)).json();
    assert.ok(Number(String(build.build).replace(/^v/, '')) >= 65);

    const pubCfg = await (await fetch(`http://127.0.0.1:${port}/api/public-config`)).json();
    assert.equal(pubCfg.liveAccumulator.enabled, true);
    assert.deepEqual(pubCfg.liveAccumulator.clubs, ['300', '1507', '157']);

    const statusRes = await fetch(`http://127.0.0.1:${port}/api/live-accumulator/status`, {
      headers: { Origin: 'https://mmk97-97.github.io' }
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('access-control-allow-origin'), 'https://mmk97-97.github.io');
    const st = await statusRes.json();
    assert.equal(st.enabled, true);
    assert.equal(st.running, true);
    assert.equal(st.backend, 'file');

    // Seed a stored file in dir? Already verified via FileMatchStore test; test miss + validation here
    const missRes = await fetch(`http://127.0.0.1:${port}/api/score/accumulated?clubId=300&matchId=986`, {
      headers: { Origin: 'https://mmk97-97.github.io' }
    });
    assert.equal(missRes.status, 200);
    const miss = await missRes.json();
    assert.equal(miss.ok, true);
    assert.equal(miss.found, false);

    const badRes = await fetch(`http://127.0.0.1:${port}/api/score/accumulated?clubId=bad&matchId=986`);
    assert.equal(badRes.status, 400);

    const unauthWatch = await fetch(`http://127.0.0.1:${port}/api/live-accumulator/watch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clubId: '300', matchId: '986' })
    });
    assert.equal(unauthWatch.status, 401);
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 1500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
