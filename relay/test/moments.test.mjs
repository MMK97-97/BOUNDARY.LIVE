import test from 'node:test';
import assert from 'node:assert/strict';
import { BroadcastMoments, formatChapterTime } from '../../web/moments.mjs';

test('formatChapterTime formats mm:ss and h:mm:ss cleanly for YouTube chapters', () => {
  assert.equal(formatChapterTime(0), '00:00');
  assert.equal(formatChapterTime(65), '01:05');
  assert.equal(formatChapterTime(3661), '1:01:01');
  assert.equal(formatChapterTime(-5), '00:00');
});

test('BroadcastMoments timestamps highlights, deduplicates rapid repeats, and exports YouTube chapters', () => {
  const m = new BroadcastMoments();
  m.start(1000, 'ICAT vs RBCC · Stream Start');
  const first = m.record({ kind: 'six', label: 'MAXIMUM SIX!', score: { batting: 'ICAT', runs: '84', wickets: '2', overs: '9.3' }, now: 1000 + 125000 });
  const dup = m.record({ kind: 'six', label: 'MAXIMUM SIX!', score: { batting: 'ICAT', runs: '84', wickets: '2', overs: '9.3' }, now: 1000 + 127000 });
  assert.equal(dup, first, 'Identical event within 4s must deduplicate');

  m.record({ kind: 'wicket', label: 'WICKET!', score: { batting: 'ICAT', runs: '112', wickets: '3', overs: '13.1' }, now: 1000 + 3720000 });
  const list = m.list();
  assert.equal(list.length, 3);
  assert.equal(list[0].timestamp, '00:00');
  assert.equal(list[1].timestamp, '02:05');
  assert.equal(list[2].timestamp, '1:02:00');

  const chapters = m.toYouTubeChapters({ title: 'ICAT vs RBCC · FWCWL' });
  assert.match(chapters, /ICAT vs RBCC · FWCWL/);
  assert.match(chapters, /00:00 ICAT vs RBCC · Stream Start/);
  assert.match(chapters, /02:05 MAXIMUM SIX! · ICAT 84\/2 \(9\.3 ov\)/);
  assert.match(chapters, /1:02:00 WICKET! · ICAT 112\/3 \(13\.1 ov\)/);
});
