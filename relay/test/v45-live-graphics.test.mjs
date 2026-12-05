import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CricketEvents, bowlerIdentity } from '../lib/events.mjs';
import { LiveProgram, shouldCloseOverBreak } from '../lib/program.mjs';
import { ScoreService } from '../lib/score.mjs';
import { graphicSvg } from '../lib/graphics.mjs';

const makeScore = (extra = {}) => ({
  clubId: '300',
  matchId: '2026',
  innings: '1',
  batting: 'ICAT',
  bowling: 'RBCC',
  runs: '62',
  wickets: '1',
  overs: '7.4',
  status: 'live',
  fetchedAt: Date.now(),
  batters: [{ id: 'p1', name: 'Virat K', runs: '31', balls: '22', fours: '3', sixes: '1' }],
  bowler: { id: 'b1', name: 'Bowler One', overs: '1.4', maidens: '0', runs: '12', wickets: '1' },
  balls: ['1', '.', '0', '2'],
  ...extra
});

test('CricketEvents detects real-time 4, 6, W including NB/LB extras and ball-6 over resets without duplicates', () => {
  const e = new CricketEvents();
  e.update(makeScore());

  // Leg-bye four (4LB) when batter fours count does NOT increment
  const lb4 = makeScore({ runs: '66', overs: '7.5', balls: ['1', '.', '0', '2', '4lb'] });
  e.update(lb4);
  assert.deepEqual(e.lastMoments.map(m => m.type), ['four']);

  // Repeat same poll -> no duplicate
  e.update(lb4);
  assert.deepEqual(e.lastMoments, []);

  // Ball 6 of over is a SIX, and CricClubs immediately resets balls: [] at 8.0 without updating batter sixes yet
  const overEndSix = makeScore({ runs: '72', overs: '8.0', balls: [] });
  const events = e.update(overEndSix);
  assert.equal(events.some(ev => ev.type === 'over' && ev.over === 8 && ev.exactEnd === true), true);
  assert.deepEqual(e.lastMoments.map(m => m.type), ['six']);

  // No-ball + 4 (NB+4) with 0 legal balls elapsed
  const nb4 = makeScore({ runs: '77', overs: '8.0', balls: ['NB+4'], bowler: { id: 'b2', name: 'Bowler Two', overs: '0.0', maidens: '0', runs: '5', wickets: '0' } });
  e.update(nb4);
  assert.deepEqual(e.lastMoments.map(m => m.type), ['four']);

  // Wicket via RO / wicket increment
  const wkt = makeScore({
    runs: '77', wickets: '2', overs: '8.1', balls: ['NB+4', 'W'],
    bowler: { id: 'b2', name: 'Bowler Two', overs: '0.1', maidens: '0', runs: '5', wickets: '1' },
    lastOut: { name: 'Virat K', runs: '31', balls: '24', status: 'b Bowler Two' }
  });
  e.update(wkt);
  assert.deepEqual(e.lastMoments.map(m => m.type), ['wicket']);
});

test('Over-end batting & bowling scorecards hold until next bowler is selected and close immediately', () => {
  assert.equal(bowlerIdentity({ bowler: { id: '', name: '—' } }), '');
  assert.equal(bowlerIdentity({ bowler: { id: 'b2', name: 'Bowler Two' } }), 'b2');

  // Construct lightweight LiveProgram harness without spawning FFmpeg
  const prog = Object.create(LiveProgram.prototype);
  EventEmitter.call(prog);
  prog.options = { milestones: true, cards: true };
  prog.stingers = true;
  prog.detector = new CricketEvents();
  prog.score = null;
  prog.queue = [];
  prog.current = null;
  prog.overBreak = null;
  prog.graphicFps = 2;
  prog.eventFrames = 4;
  prog.stingerFrames = 6;
  prog.overCardFrames = 10;
  prog.closing = false;
  const emitted = [];
  prog.on('graphic', g => emitted.push(g));

  // Ball 7.5
  prog.setScore(makeScore({ overs: '7.5', runs: '64', balls: ['1', '.', '0', '2', '2'] }));
  assert.equal(prog.queue.length, 0);
  assert.equal(prog.overBreak, null);

  // Over 8 completes on a FOUR (7.5 -> 8.0) with same Bowler One still shown
  const endOver8 = makeScore({ overs: '8.0', runs: '68', balls: ['1', '.', '0', '2', '2', '4'] });
  prog.setScore(endOver8);
  // Real-time FOUR stinger MUST be queued FIRST, followed by Batting & Bowling over-break scorecards!
  assert.deepEqual(prog.queue.map(q => q.type), ['four', 'batting', 'bowling']);
  assert.equal(prog.queue[1].overBreak, true);
  assert.equal(prog.queue[2].overBreak, true);
  assert.ok(prog.overBreak);
  assert.equal(prog.overBreak.bowlerId, 'b1');

  // Simulate batting over-break card currently displaying on air
  prog.queue.shift(); // four played
  prog.current = { ...prog.queue.shift(), position: 2 };
  assert.equal(prog.current.type, 'batting');
  assert.equal(prog.current.overBreak, true);

  // Another poll arrives while Bowler One is still selected -> scorecard MUST stay open!
  prog.setScore({ ...endOver8, fetchedAt: Date.now() + 2000 });
  assert.ok(prog.overBreak);
  assert.equal(prog.current?.type, 'batting');

  // CricClubs clears bowler temporarily while scorer picks next bowler -> still open, now waitingForNonEmptyBowler
  prog.setScore({ ...endOver8, bowler: null, fetchedAt: Date.now() + 4000 });
  assert.ok(prog.overBreak);
  assert.equal(prog.overBreak.waitingForNonEmptyBowler, true);
  assert.equal(prog.current?.type, 'batting');

  // Scorer selects NEXT BOWLER (Bowler Two) while overs is STILL 8.0 -> MUST CLOSE IMMEDIATELY!
  const nextBowlerScore = {
    ...endOver8,
    bowler: { id: 'b2', name: 'Bowler Two', overs: '0.0', maidens: '0', runs: '0', wickets: '0' },
    fetchedAt: Date.now() + 6000
  };
  prog.setScore(nextBowlerScore);
  assert.equal(prog.overBreak, null);
  assert.equal(prog.current, null);
  assert.equal(prog.queue.length, 0);
  assert.equal(emitted.at(-1), null);
});

test('shouldCloseOverBreak handles direct bowler switch, next ball fallback, and SVG renders over-break header', () => {
  const ob = { over: 8, overBalls: 48, bowlerId: 'b1', waitingForNonEmptyBowler: false, runs: '68', wickets: '1', ballsSig: '1,.,0,2,2,4' };
  // Same bowler, same over -> stays open
  assert.equal(shouldCloseOverBreak(ob, makeScore({ overs: '8.0', runs: '68', wickets: '1', balls: ['1', '.', '0', '2', '2', '4'] })).close, false);
  // Different bowler picked directly -> closes with reason next_bowler
  const switched = shouldCloseOverBreak(ob, makeScore({
    overs: '8.0', runs: '68', wickets: '1', balls: ['1', '.', '0', '2', '2', '4'],
    bowler: { id: 'b3', name: 'Bowler Three', overs: '0.0', runs: '0', wickets: '0' }
  }));
  assert.deepEqual({ close: switched.close, reason: switched.reason }, { close: true, reason: 'next_bowler' });
  // Next ball bowled -> closes with reason next_ball
  const nextBall = shouldCloseOverBreak(ob, makeScore({ overs: '8.1', runs: '68', wickets: '1', balls: ['.'] }));
  assert.equal(nextBall.close, true);
  assert.equal(nextBall.reason, 'next_ball');

  // Over-break SVG shows clear broadcast subtitle
  const svg = graphicSvg(makeScore(), { type: 'batting', over: 8, overBreak: true, cards: { battingTeam: 'ICAT', batting: [] } });
  assert.ok(svg.includes('END OF OVER 8'));
  assert.ok(svg.includes('NEXT BOWLER PENDING'));
});

test('ScoreService accelerates live polling to 2 seconds while a broadcast is active', async () => {
  const service = new ScoreService({
    pollSeconds: 5,
    fetchFn: async () => new Response(JSON.stringify({
      schema: 'mk97.score.v1', clubId: '300', matchId: '2026', batting: 'ICAT', bowling: 'RBCC', runs: 50, wickets: 1, overs: '6.0', status: 'live'
    }))
  });
  service.select('300', '2026');
  await service.refresh();
  assert.equal(service.snapshot().pollSeconds, 5);
  service.setLiveMode(true);
  assert.equal(service.snapshot().pollSeconds, 2);
  service.setLiveMode(false);
  assert.equal(service.snapshot().pollSeconds, 5);
});
