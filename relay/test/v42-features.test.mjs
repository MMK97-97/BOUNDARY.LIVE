import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyConnection, runNetworkProbe } from '../../web/network-probe.mjs';
import { chooseLocalMime, buildClipFilename, LocalClipRecorder } from '../../web/local-recorder.mjs';
import { graphicSvg } from '../lib/graphics.mjs';

test('classifyConnection maps live RTT and uplink Mbps to optimal broadcast profiles', () => {
  const fast = classifyConnection({ rttMs: 42, uploadMbps: 14.5 });
  assert.equal(fast.grade, 'excellent');
  assert.equal(fast.recommendedResolution, '1080');
  assert.equal(fast.recommendCoolMode, false);

  const good = classifyConnection({ rttMs: 95, uploadMbps: 5.8 });
  assert.equal(good.grade, 'good');
  assert.equal(good.recommendedResolution, '720');
  assert.equal(good.recommendCoolMode, false);

  const moderate = classifyConnection({ rttMs: 140, uploadMbps: 2.6 });
  assert.equal(moderate.grade, 'fair');
  assert.equal(moderate.recommendedResolution, '720');
  assert.equal(moderate.recommendCoolMode, true);

  const poor = classifyConnection({ rttMs: 320, uploadMbps: 0.9 });
  assert.equal(poor.grade, 'poor');
  assert.equal(poor.recommendedResolution, '480');
  assert.equal(poor.recommendCoolMode, true);

  const rttOnly = classifyConnection({ rttMs: 75, uploadMbps: null });
  assert.equal(rttOnly.grade, 'good');
  assert.equal(rttOnly.recommendedResolution, '1080');
});

test('runNetworkProbe measures RTT and authenticated upload throughput without storing data', async () => {
  let clock = 1000;
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, bodyLen: opts.body?.byteLength || 0 });
    if (url.includes('/health')) {
      clock += 35;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.includes('/api/network-test')) {
      clock += 160;
      return { ok: true, status: 200, json: async () => ({ ok: true, bytes: opts.body.byteLength, serverMs: 25 }) };
    }
    throw new Error('Unexpected URL ' + url);
  };
  const result = await runNetworkProbe({
    relayUrl: 'https://studio.example',
    sessionToken: 'session-token-123',
    origin: 'https://mmk97-97.github.io',
    fetchFn: fakeFetch,
    nowFn: () => clock,
    payloadBytes: 131072
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].headers.Authorization, 'Bearer session-token-123');
  assert.equal(calls[2].headers['X-MK97-Origin'], 'https://mmk97-97.github.io');
  assert.equal(result.rttMs, 35);
  assert.equal(result.testedBytes, 131072);
  assert.ok(result.uploadMbps > 5 && result.uploadMbps < 12);
  assert.equal(result.recommendedResolution, '720');
});

test('LocalClipRecorder saves sanitized local clips and clears memory after stop', () => {
  const filename = buildClipFilename({
    matchLabel: 'ICAT vs Royal Bulls!! <Finals>',
    mimeType: 'video/mp4;codecs=avc1',
    now: new Date(2026, 6, 15, 14, 5, 9)
  });
  assert.equal(filename, 'MK97-ICAT-vs-Royal-Bulls-Finals-20260715-140509.mp4');

  const FakeMediaRecorder = class {
    static isTypeSupported(m) { return m === 'video/webm;codecs=vp8,opus'; }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts.mimeType || 'video/webm';
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])]) });
    }
    stop() {
      this.state = 'inactive';
      this.onstop?.();
    }
  };
  assert.equal(chooseLocalMime(FakeMediaRecorder), 'video/webm;codecs=vp8,opus');

  const savedFiles = [];
  const rec = new LocalClipRecorder({
    Recorder: FakeMediaRecorder,
    saveBlob: (blob, name) => savedFiles.push({ size: blob.size, name })
  });
  assert.equal(rec.isSupported(), true);
  rec.start({ id: 'mock-stream' }, { matchLabel: 'Final Match' });
  assert.equal(rec.recording, true);
  assert.equal(rec.bytes, 4);
  rec.stop();
  assert.equal(rec.recording, false);
  assert.equal(rec.bytes, 0);
  assert.equal(savedFiles.length, 1);
  assert.equal(savedFiles[0].size, 4);
  assert.match(savedFiles[0].name, /^MK97-Final-Match-\d{8}-\d{6}\.webm$/);
});

test('graphicSvg renders breaking broadcast lower-third banners with XML escaping', () => {
  const svg = graphicSvg(
    { batting: 'ICAT', bowling: 'RBCC', runs: '112', wickets: '3', overs: '14.2', fetchedAt: Date.now(), status: 'live', batters: [], balls: [] },
    { type: 'banner', title: 'DRINKS BREAK <script>alert(1)</script>', subtitle: 'Play resumes in 5 mins' },
    true,
    { width: 1920, height: 1080 },
    'gold'
  );
  assert.ok(svg.includes('LIVE UPDATE'));
  assert.ok(svg.includes('DRINKS BREAK'));
  assert.ok(svg.includes('Play resumes in 5 mins'));
  assert.equal(svg.includes('<script>'), false);
  assert.ok(svg.includes('&lt;SCRIPT&gt;'));
});
