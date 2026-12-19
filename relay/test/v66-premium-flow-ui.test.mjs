import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeScore } from '../../web/score-data.mjs';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';
import { formatTossText } from '../../web/cricbuzz-hub.mjs';
import { ServerLiveAccumulator, MemoryMatchStore } from '../lib/live-accumulator.mjs';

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

test('v66 zero-wicket innings ignores stale 1st-innings lastOut, reconciles unitemized extras, and marks partnership Unbroken', () => {
  const raw = {
    view: 1,
    isSecondInningsStarted: true,
    balls: ['1', '0', '4', '1', '0', '1'],
    values: {
      clubId: '300',
      matchId: '1013',
      seriesName: 'FWCWL 2026-27 Season',
      t1Name: 'Royal Phoenix CC',
      t2Name: 'Florida Panthers CC',
      t1Total: '126', t1Wickets: '10', t1Overs: '25.5', t1RR: '4.88',
      t2Total: '127', t2Wickets: '0', t2Overs: '17.0', t2RR: '7.47',
      batsman1ID: 10, batsman1Name: 'Opener One', batsman1Runs: '53', batsman1Balls: '48', batsman1Fours: '7', batsman1Sixers: '1',
      batsman2ID: 11, batsman2Name: 'Opener Two', batsman2Runs: '69', batsman2Balls: '54', batsman2Fours: '9', batsman2Sixers: '2',
      // Stale lastOut left over from 1st innings on CricClubs!
      lastOutID: 99, lastOutName: 'Ameya P', lastOutRuns: '0', lastOutBalls: '2', lastOutFours: '0', lastOUtSixers: '0', lastOutString: 'lbw b Nagaraju P',
      bowlerID: 55, bowlerName: 'Bowler Z', bowlerOvers: '4.0', bowlerMaidens: '0', bowlerRuns: '31', bowlerWickets: '0',
      currentPartnershipMap: {
        partnershipTotalRuns: '127',
        partnershipTotalBalls: '102',
        partnershipBatsman1Name: 'Opener One', partnershipBatsman1Runs: '53', partnershipBatsman1Balls: '48',
        partnershipBatsman2Name: 'Opener Two', partnershipBatsman2Runs: '69', partnershipBatsman2Balls: '54'
      },
      isMatchEnded: true,
      shortResult: 'FPCC won by 10 Wickets'
    }
  };
  const score = normalizeScore(raw, { clubId: '300', matchId: '1013' });

  // Client accumulator — also verify stale pre-v66 cached log with bogus dismissed batter is purged
  const storage = memoryStorage();
  storage.setItem('mk97.matchlog.300:1013', JSON.stringify({
    matchKey: '300:1013',
    innings: { '2': { id: '2', batters: { 'id:99': { id: '99', name: 'Ameya P', status: 'lbw b Nagaraju P' } }, bowlers: {}, fow: [{ wicket: '1', runs: '0', batter: 'Ameya P' }], partnerships: [], overs: {} } },
    squads: {}
  }));
  const clientAcc = createMatchAccumulator({ storage });
  const enriched = clientAcc.record(score);
  const inn2 = enriched.inningsCards[1];
  assert.equal(inn2.batting.length, 2, '0-wicket chase must not include stale 1st-innings lastOut');
  assert.equal(inn2.batting.some(b => b.name === 'Ameya P'), false);
  assert.equal(inn2.fallOfWicketsList, undefined, '0-wicket innings must have no FOW list');
  assert.equal(inn2.extras?.total, '5', '127 - (53 + 69) = 5 unitemized extras');
  assert.equal(inn2.partnerships[0].wicket, 'Unbroken');

  // Server accumulator
  const serverAcc = new ServerLiveAccumulator({ store: new MemoryMatchStore(10) });
  const srvView = serverAcc.recordScore(score, { league: 'FWCWL' });
  const srvInn2 = srvView.inningsCards.find(c => c.id === '2');
  assert.equal(srvInn2.batting.length, 2, 'Server accumulator must also ignore stale 1st-innings lastOut when wickets === 0');
  assert.equal(srvInn2.fallOfWicketsList.length, 0);
});

test('v66 formatTossText normalizes ALL CAPS toss strings while preserving cricket acronyms', () => {
  assert.equal(
    formatTossText('FLORIDA PANTHERS CC WON THE TOSS AND ELECTED TO FIELD'),
    'Florida Panthers CC won the toss and elected to field'
  );
  assert.equal(
    formatTossText('ROYAL PHOENIX CC WON THE TOSS AND OPTED TO BAT FIRST'),
    'Royal Phoenix CC won the toss and opted to bat first'
  );
  assert.equal(
    formatTossText('Royal Phoenix CC WON THE TOSS AND ELECTED TO BAT'),
    'Royal Phoenix CC won the toss and elected to bat'
  );
  assert.equal(
    formatTossText('ICAT won the toss and elected to bat'),
    'ICAT won the toss and elected to bat'
  );
  assert.equal(formatTossText(''), '');
});

test('v66 UI & flow upgrades, stepper fix, bottom nav clearance, menu close, and v66 build stamps are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'web', 'home.mjs'), 'utf8');
  const setup = fs.readFileSync(path.join(ROOT, 'web', 'stream-setup.mjs'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 66, `Expected Build >= v66, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);

  assert.match(html, /id="homeMenuClose"/);
  assert.match(html, /Pre-Flight Checklist/);
  assert.match(html, /danger-subtle/);
  assert.match(html, /Paste your RELAY_TOKEN/);
  assert.match(css, /font-size:0!important;line-height:0/);
  assert.match(css, /padding-bottom:max\(146px/);
  assert.match(css, /\.cb-header-pill\.offline/);
  assert.match(css, /\.studio-launch-btn\.is-preview/);
  assert.match(css, /\.cb-meta-tag/);
  assert.match(home, /Open Camera Preview/);
  assert.match(setup, /QUICK PRE-FLIGHT/);
  assert.match(hub, /openingCard/);
  assert.match(hub, /formatTossText/);
});
