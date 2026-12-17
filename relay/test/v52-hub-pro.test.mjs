import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from 'cheerio';
import { computeInningsProgress, formatMatchSummaryText } from '../../web/cricbuzz-hub.mjs';
import { KNOWN_FRONTIERS } from '../../web/cricclubs-schedule.mjs';

test('computeInningsProgress computes chase target and first-innings overs progress accurately', () => {
  const chasing = computeInningsProgress({
    status: 'live', innings: '2', batting: 'ICAT', bowling: 'RBCC',
    runs: '104', wickets: '3', overs: '15.0', totalOvers: '35', target: '208',
    teams: [
      { name: 'RBCC', runs: '207', wickets: '9', overs: '35' },
      { name: 'ICAT', runs: '104', wickets: '3', overs: '15.0' }
    ]
  });
  assert.equal(chasing.mode, 'chase');
  assert.equal(chasing.pct, 50);
  assert.equal(chasing.leftLabel, 'Chase 104/208');
  assert.match(chasing.rightLabel, /Need 104 off 120b/);

  const firstInn = computeInningsProgress({
    status: 'live', innings: '1', batting: 'Fort Myers CC', bowling: 'Royal Phoenix CC',
    runs: '100', wickets: '2', overs: '10.0', totalOvers: '20'
  });
  assert.equal(firstInn.mode, 'overs');
  assert.equal(firstInn.pct, 50);
  assert.equal(firstInn.leftLabel, 'Overs 10.0/20');

  assert.equal(computeInningsProgress({ status: 'scheduled' }), null);
});

test('formatMatchSummaryText builds crisp shareable summaries for live, scheduled, and completed matches', () => {
  const completed = formatMatchSummaryText({
    clubId: '300', matchId: '986', status: 'complete', series: 'FWCWL 2026-27 Season',
    batting: 'ICAT', bowling: 'Royal Bulls CC', runs: '208', wickets: '5', overs: '30.5',
    result: 'ICAT won by 5 Wickets', ground: 'Rodney Park',
    teams: [
      { name: 'Royal Bulls CC', runs: '207', wickets: '9', overs: '35' },
      { name: 'ICAT', runs: '208', wickets: '5', overs: '30.5' }
    ],
    batters: [{ name: 'Opener A', runs: '72', balls: '54' }],
    bowler: { name: 'Bowler B', wickets: '2', runs: '31', overs: '7.0' }
  });
  assert.match(completed, /FWCWL 2026-27 Season · Match #986/);
  assert.match(completed, /Royal Bulls CC: 207\/9 \(35 ov\)/);
  assert.match(completed, /ICAT: 208\/5 \(30\.5 ov\)/);
  assert.match(completed, /Result: ICAT won by 5 Wickets/);
  assert.match(completed, /Bat: Opener A 72\(54\)/);
  assert.match(completed, /Bowl: Bowler B 2\/31 \(7\.0\)/);
  assert.match(completed, /Venue: Rodney Park/);

  const sched = formatMatchSummaryText({
    clubId: '1507', matchId: '3960', status: 'scheduled', series: 'TPL Super',
    batting: 'Titans', bowling: 'Rhinos', ground: 'Evans Park', stats: { date: '12/12/2026 09:00 AM' }
  });
  assert.match(sched, /Titans vs Rhinos \(Scheduled\)/);
  assert.match(sched, /12\/12\/2026 09:00 AM · Evans Park/);
});

test('Matches tab search bar and updated league frontiers are present for Build v52+', () => {
  const html = fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  const $ = load(html);
  assert.equal($('#cbLeagueFeedSection #cbMatchesSearch').length, 1);
  assert.equal($('#cbLeagueFeedSection #cbMatchesSearchClear').length, 1);
  assert.match($('#appVersionBadge').text(), /Build v(5[2-9]|[6-9]\d|\d{3,})/);
  assert.ok(KNOWN_FRONTIERS['300'] >= 1008);
  assert.ok(KNOWN_FRONTIERS['1507'] >= 3956);
  assert.ok(KNOWN_FRONTIERS['157'] >= 6240);
});
