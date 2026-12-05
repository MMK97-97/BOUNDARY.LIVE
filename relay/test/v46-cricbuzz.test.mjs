import test from 'node:test';
import assert from 'node:assert/strict';
import { teamMonogram, formatStrikeRate, formatEconomy, ballTone, buildCarouselCards } from '../../web/cricbuzz-hub.mjs';

test('Cricbuzz hub helpers compute monograms, strike rates, economy, and ball tones cleanly', () => {
  assert.equal(teamMonogram('Royal Bulls CC'), 'RB');
  assert.equal(teamMonogram('ICAT'), 'ICA');
  assert.equal(formatStrikeRate('50', '25'), '200.0');
  assert.equal(formatStrikeRate('10', '0'), '—');
  assert.equal(formatEconomy('24', '3.0'), '8.00');
  assert.equal(formatEconomy('18', '2.3'), '7.20');
  assert.equal(ballTone('4'), 'four');
  assert.equal(ballTone('4lb'), 'four');
  assert.equal(ballTone('6'), 'six');
  assert.equal(ballTone('NB+6'), 'six');
  assert.equal(ballTone('W'), 'wicket');
  assert.equal(ballTone('wd'), 'extra');
  assert.equal(ballTone('.'), 'dot');
});

test('buildCarouselCards pins active loaded match first and deduplicates schedule items', () => {
  const activeScore = {
    clubId: '300',
    matchId: '986',
    status: 'complete',
    series: 'FWCWL 2026-27 Season',
    batting: 'ICAT',
    bowling: 'Royal Bulls CC',
    runs: '208',
    wickets: '5',
    overs: '30.5',
    result: 'ICAT won by 5 Wickets',
    teams: [
      { name: 'Royal Bulls CC', code: 'RBCC', runs: '207', wickets: '9', overs: '35' },
      { name: 'ICAT', code: 'ICAT', runs: '208', wickets: '5', overs: '30.5' }
    ]
  };
  const scheduleMatches = [
    { clubId: '300', matchId: '986', team1: 'Royal Bulls CC', team2: 'ICAT', status: 'complete' },
    { clubId: '300', matchId: '991', team1: 'Chargers', team2: 'Titans', status: 'live', t1Score: '112/3 (14.2)', series: 'FWCWL' },
    { clubId: '300', matchId: '995', team1: 'Hawks', team2: 'Eagles', status: 'scheduled', date: 'Sunday 9:00 AM' }
  ];
  const cards = buildCarouselCards({ score: activeScore, scheduleMatches });
  assert.equal(cards.length, 3);
  assert.equal(cards[0].matchId, '986');
  assert.equal(cards[0].active, true);
  assert.equal(cards[0].t1Score, '207/9 (35)');
  assert.equal(cards[0].t2Score, '208/5 (30.5)');
  assert.equal(cards[0].summary, 'ICAT won by 5 Wickets');
  assert.equal(cards[1].matchId, '991');
  assert.equal(cards[1].status, 'live');
  assert.equal(cards[2].matchId, '995');
  assert.equal(cards[2].status, 'scheduled');
});
