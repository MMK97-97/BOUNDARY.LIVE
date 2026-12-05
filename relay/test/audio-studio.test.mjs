import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_PRESETS, normalizeAudioPreset, clampMicGain, BroadcastAudioProcessor } from '../../web/audio-studio.mjs';

test('audio presets and mic gain normalize and clamp safely', () => {
  assert.equal(normalizeAudioPreset('wind'), 'wind');
  assert.equal(normalizeAudioPreset('commentary'), 'commentary');
  assert.equal(normalizeAudioPreset('invalid'), 'wind');
  assert.equal(clampMicGain(0.1), 0.5);
  assert.equal(clampMicGain(5), 2.0);
  assert.equal(clampMicGain('bad'), 1);
  assert.equal(AUDIO_PRESETS.commentary.highPassHz, 125);
});

test('BroadcastAudioProcessor passes raw track through at unity gain and builds filter chain for wind/commentary', () => {
  const rawTrack = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const rawProc = new BroadcastAudioProcessor({ preset: 'raw', gain: 1 });
  const outRaw = rawProc.attach([rawTrack]);
  assert.deepEqual(outRaw, [rawTrack]);
  assert.equal(rawProc.active, false);

  const createdNodes = [];
  const outTrack = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.closed = false; }
    createMediaStreamSource() { const n = { kind: 'source', connect() {}, disconnect() {} }; createdNodes.push(n); return n; }
    createBiquadFilter() { const n = { kind: 'filter', type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect() {}, disconnect() {} }; createdNodes.push(n); return n; }
    createDynamicsCompressor() { const n = { kind: 'comp', threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 1 }, attack: { value: 0 }, release: { value: 0 }, connect() {}, disconnect() {} }; createdNodes.push(n); return n; }
    createGain() { const n = { kind: 'gain', gain: { value: 1 }, connect() {}, disconnect() {} }; createdNodes.push(n); return n; }
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [outTrack] } }; }
    close() { this.closed = true; }
  }
  class FakeMediaStream {
    constructor(tracks) { this.tracks = tracks; }
    getAudioTracks() { return this.tracks; }
  }

  const proc = new BroadcastAudioProcessor({ preset: 'commentary', gain: 1.5, env: { AudioContext: FakeAudioContext, MediaStream: FakeMediaStream } });
  const processed = proc.attach([rawTrack]);
  assert.equal(processed.length, 1);
  assert.equal(processed[0], outTrack);
  assert.equal(proc.active, true);
  assert.equal(proc.highPass.frequency.value, 125);
  assert.equal(proc.presence.gain.value, 4.5);
  assert.equal(proc.gainNode.gain.value, 1.5);

  proc.setMuted(true);
  assert.equal(rawTrack.enabled, false);
  assert.equal(outTrack.enabled, false);

  proc.detach();
  assert.equal(proc.active, false);
  assert.equal(outTrack.stopped, true);
});
