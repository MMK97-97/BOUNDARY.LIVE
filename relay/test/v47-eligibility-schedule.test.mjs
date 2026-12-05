import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseMatchDate, matchStreamEligibility } from '../../web/score-data.mjs';
import { preflight } from '../../web/core.mjs';
import { buildCarouselCards } from '../../web/cricbuzz-hub.mjs';
import { discoverLeagueSchedule, clearScheduleCache } from '../../web/cricclubs-schedule.mjs';

const TODAY = new Date(2026, 11, 5, 11, 30, 0); // Local Dec 5, 2026

test('parseMatchDate parses ISO, US MM/DD/YYYY, Month-Day, Day-Month and relative dates cleanly', () => {
  assert.equal(parseMatchDate('2026-12-05', TODAY)?.iso, '2026-12-05');
  assert.equal(parseMatchDate('12/05/2026 09:00 AM', TODAY)?.iso, '2026-12-05');
  assert.equal(parseMatchDate('Dec 5, 2026', TODAY)?.iso, '2026-12-05');
  assert.equal(parseMatchDate('05 Dec 2026', TODAY)?.iso, '2026-12-05');
  assert.equal(parseMatchDate('Dec 12 · 09:00 AM', TODAY)?.iso, '2026-12-12');
  assert.equal(parseMatchDate('Today · 10:00 AM', TODAY)?.iso, '2026-12-05');
  assert.equal(parseMatchDate('Tomorrow · 10:00 AM', TODAY)?.iso, '2026-12-06');
  assert.equal(parseMatchDate('Yesterday', TODAY)?.iso, '2026-12-04');
  assert.equal(parseMatchDate('09:30 AM', TODAY), null);
  assert.equal(parseMatchDate('', TODAY), null);
});

test('matchStreamEligibility blocks completed matches and non-match-day scheduled matches, allows live & match-day', () => {
  const completed = matchStreamEligibility({ status: 'complete', result: 'ICAT won by 5 Wickets' }, { now: TODAY });
  assert.equal(completed.allowed, false);
  assert.equal(completed.reason, 'complete');
  assert.match(completed.message, /Completed matches cannot be streamed/i);

  const futureMatch = matchStreamEligibility({ status: 'scheduled', stats: { date: 'Dec 12, 2026 · 09:00 AM' } }, { now: TODAY });
  assert.equal(futureMatch.allowed, false);
  assert.equal(futureMatch.reason, 'not_match_day');
  assert.match(futureMatch.message, /match day/i);

  const pastMatch = matchStreamEligibility({ status: 'scheduled', date: '12/01/2026' }, { now: TODAY });
  assert.equal(pastMatch.allowed, false);
  assert.equal(pastMatch.reason, 'past_match_day');

  const todayMatch = matchStreamEligibility({ status: 'scheduled', date: '12/05/2026 09:00 AM' }, { now: TODAY });
  assert.equal(todayMatch.allowed, true);
  assert.equal(todayMatch.reason, 'match_day');

  const liveMatch = matchStreamEligibility({ status: 'live', batting: 'Fort Myers CC' }, { now: TODAY });
  assert.equal(liveMatch.allowed, true);
  assert.equal(liveMatch.reason, 'live');
});

test('preflight rejects streaming completed or non-match-day matches while permitting live and match-day matches', () => {
  const base = { connected: true, encoderReady: true, camera: { width: 1920, height: 1080 }, destinations: ['youtube'], overlay: true, now: TODAY };
  assert.match(preflight({ ...base, score: { status: 'complete', result: 'ICAT won by 5 Wickets' } }), /Completed matches cannot be streamed/i);
  assert.match(preflight({ ...base, score: { status: 'scheduled', stats: { date: '2026-12-08' } } }), /match day/i);
  assert.equal(preflight({ ...base, score: { status: 'scheduled', stats: { date: '2026-12-05' } } }), null);
  assert.equal(preflight({ ...base, score: { status: 'live' } }), null);
});

test('buildCarouselCards marks streamAllowed correctly and isolates selected league when clubId is supplied', () => {
  const activeFwcwl = {
    clubId: '300', matchId: '986', status: 'complete', series: 'FWCWL',
    batting: 'ICAT', bowling: 'RBCC', runs: '208', wickets: '5', overs: '30.5', result: 'ICAT won by 5 Wickets'
  };
  const tplMatches = [
    { clubId: '1507', matchId: '3941', status: 'live', team1: 'Lions XI', team2: 'Nightfury RJ', t1Score: '23/3 (5)' },
    { clubId: '1507', matchId: '3945', status: 'scheduled', team1: 'Kings', team2: 'Titans', date: 'Dec 12, 2026' },
    { clubId: '1507', matchId: '3942', status: 'scheduled', team1: 'Hawks', team2: 'Rhinos', date: 'Dec 5, 2026' },
    { clubId: '1507', matchId: '3939', status: 'complete', team1: 'Elite Hawks', team2: 'Rhinos', result: 'RHN won by 4 Wickets' }
  ];

  const cards = buildCarouselCards({ score: activeFwcwl, scheduleMatches: tplMatches, clubId: '1507', now: TODAY });
  assert.equal(cards.length, 4, 'Switching to TPL (1507) must not leak FWCWL (300) match into TPL cards');
  const byId = new Map(cards.map(c => [c.matchId, c]));
  assert.equal(byId.get('3941').streamAllowed, true);
  assert.equal(byId.get('3942').streamAllowed, true);
  assert.equal(byId.get('3945').streamAllowed, false);
  assert.equal(byId.get('3939').streamAllowed, false);

  assert.equal(buildCarouselCards({ score: activeFwcwl, scheduleMatches: tplMatches, clubId: '1507', filter: 'complete', now: TODAY }).length, 1);
  assert.equal(buildCarouselCards({ score: activeFwcwl, scheduleMatches: tplMatches, clubId: '1507', filter: 'live', now: TODAY }).length, 1);
  assert.equal(buildCarouselCards({ score: activeFwcwl, scheduleMatches: tplMatches, clubId: '1507', filter: 'scheduled', now: TODAY }).length, 2);
});

test('discoverLeagueSchedule finds live match across skipped ID gap above frontier (like TCL #6230 -> #6231)', async () => {
  clearScheduleCache();
  const db = {
    '6229': { view: 1, values: { clubId: '157', matchId: '6229', t1Name: 'Assassins', t2Name: 'Gators', t1Total: '112', t1Wickets: '8', t1Overs: '20', t2Total: '113', t2Wickets: '2', t2Overs: '18.1', isMatchEnded: '1', shortResult: 'Gators won by 8 Wickets' } },
    '6231': { view: 1, values: { clubId: '157', matchId: '6231', t1Name: 'Aryans', t2Name: 'RoyalRenegades', t1Total: '93', t1Wickets: '7', t1Overs: '16', t2Total: '12', t2Wickets: '1', t2Overs: '2.1', isMatchEnded: '0', batsman1Name: 'Opener' } }
  };
  const fetchFn = async url => {
    const id = new URL(url).searchParams.get('matchId');
    return new Response(JSON.stringify(db[id] || {}), { status: 200 });
  };
  const res = await discoverLeagueSchedule({ clubId: '157', league: 'TCL', seedMatchId: 6229, fetchFn, limit: 20 });
  assert.equal(res.frontier, 6231);
  assert.deepEqual(res.matches.map(m => [m.matchId, m.status]), [
    ['6231', 'live'],
    ['6229', 'complete']
  ]);
});

test('restored MK97 palette removes all Cricbuzz emerald green colors from design-system.css', () => {
  const css = fs.readFileSync(new URL('../../web/design-system.css', import.meta.url), 'utf8');
  for (const green of ['--cb-emerald', '#009270', '#00c896', '#008a69', '#006d53', '#009c77', '#007559', '#007257', '#5ee8c0', '#6cf7cf', 'rgba(0,146,112', 'rgba(0,200,150']) {
    assert.equal(css.includes(green), false, `Removed Cricbuzz green token still present: ${green}`);
  }
});
