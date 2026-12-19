import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMatchAccumulator } from '../../web/match-accumulator.mjs';
import { normalizeScore } from '../../web/score-data.mjs';
import { graphicSvg } from '../../web/score-graphic.mjs';
import { MemoryMatchStore, ServerLiveAccumulator } from '../lib/live-accumulator.mjs';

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

test('v71 deduplicates squad players when merging playerId live rows and name-only imported rows', () => {
  const raw = {
    view: 1,
    isSecondInningsStarted: true,
    values: {
      clubId: '300', matchId: '1013',
      t1Name: 'Royal Phoenix CC', t1Total: '126', t1Wickets: '10', t1Overs: '25.5',
      t2Name: 'Florida Panthers CC', t2Total: '127', t2Wickets: '0', t2Overs: '17',
      isMatchEnded: '1',
      batsman1ID: 646600, batsman1Name: 'Ravikiran M', batsman1Runs: '53', batsman1Balls: '51',
      batsman2ID: 4846019, batsman2Name: 'Farid D', batsman2Runs: '69', batsman2Balls: '51',
      bowlerID: 3645512, bowlerName: 'Charan B', bowlerOvers: '1', bowlerRuns: '7', bowlerWickets: '0'
    }
  };
  const live = normalizeScore(raw, { clubId: '300', matchId: '1013' });
  const withImportedSquads = {
    ...live,
    squads: [
      { team: 'Florida Panthers CC', players: [{ id: '', name: 'Ravikiran M' }, { id: '', name: 'Farid D' }, { id: '', name: 'Nagaraju P' }] },
      { team: 'Royal Phoenix CC', players: [{ id: '', name: 'Charan B' }, { id: '', name: 'Ameya P' }] }
    ]
  };
  const acc = createMatchAccumulator({ storage: memoryStorage() });
  acc.record(live);
  const merged = acc.record({ ...withImportedSquads, squads: [] });
  const fpcc = merged.squads.find(s => s.team === 'Florida Panthers CC');
  const rpcc = merged.squads.find(s => s.team === 'Royal Phoenix CC');
  assert.equal(fpcc.players.filter(p => p.name === 'Ravikiran M').length, 1);
  assert.equal(fpcc.players.filter(p => p.name === 'Farid D').length, 1);
  assert.equal(rpcc.players.filter(p => p.name === 'Charan B').length, 1);

  // ServerLiveAccumulator also deduplicates squad entries across live IDs and imported name-only records
  const srv = new ServerLiveAccumulator({ store: new MemoryMatchStore(10) });
  srv.recordScore(live, { league: 'FWCWL' });
  const view = srv.recordImportedScorecard(live, {
    clubId: '300', matchId: '1013', league: 'FWCWL',
    inningsCards: [],
    squads: withImportedSquads.squads
  }, { league: 'FWCWL', flushNow: false });
  const srvFpcc = view.squads.find(s => s.team === 'Florida Panthers CC');
  const srvRpcc = view.squads.find(s => s.team === 'Royal Phoenix CC');
  assert.equal(srvFpcc.players.filter(p => p.name === 'Ravikiran M').length, 1);
  assert.equal(srvRpcc.players.filter(p => p.name === 'Charan B').length, 1);
});

test('v71 scorebar SVG leaves clear horizontal spacing between batter names and scores without text collision', () => {
  const score = normalizeScore({
    view: 1,
    isSecondInningsStarted: true,
    values: {
      clubId: '300', matchId: '1013',
      t1Name: 'Royal Phoenix CC', t1Code: 'RPCC', t1Total: '126', t1Wickets: '10', t1Overs: '25.5',
      t2Name: 'Florida Panthers CC', t2Code: 'FPCC', t2Total: '127', t2Wickets: '0', t2Overs: '17',
      batsman1ID: 646600, batsman1Name: 'Ravikiran M', batsman1Runs: '53', batsman1Balls: '51',
      batsman2ID: 4846019, batsman2Name: 'Farid D', batsman2Runs: '69', batsman2Balls: '51',
      bowlerID: 3645512, bowlerName: 'Charan B', bowlerOvers: '1', bowlerRuns: '7', bowlerWickets: '0'
    }
  }, { clubId: '300', matchId: '1013' });

  const svg = graphicSvg(score, null, true, '', { width: 1920, height: 1080 }, 'gold', '');
  assert.match(svg, /x="360"[^>]*font-size="21"[^>]*>RAVIKIRAN M</);
  assert.match(svg, /x="612"[^>]*>53</);
  assert.match(svg, /x="1226"[^>]*font-size="21"[^>]*>CHARAN B</);
});

test('v71 responsive layout overhaul, nav clearance, Info mobile grid, single-line Studio tab & v71 stamps are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'web', 'cricbuzz-hub.mjs'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  assert.match(html, /<div id="authAlternatives" hidden="">/);
  assert.doesNotMatch(html, /Broadcast<br>Studio/);
  assert.match(html, /aria-label="Broadcast Studio"[\s\S]*?<span>Studio<\/span>/);
  assert.match(css, /v71: Responsive Layout Overhaul/);
  assert.match(css, /\.cb-info-list[\s\S]*?grid-template-columns:1fr!important/);
  assert.match(css, /\.cb-standings-table\{width:100%;table-layout:fixed/);
  assert.match(css, /\.cb-cmp-split/);
  assert.match(css, /\.cb-partnerships-table/);
  assert.match(hub, /cb-cmp-split/);
  assert.match(hub, /cb-upload-btn/);
  assert.match(hub, /Show all \$\{cards\.length\} matches/);
  assert.match(server, /url\.searchParams\.get\('watch'\) === '1'/);

  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 71, `Expected Build >= v71 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
