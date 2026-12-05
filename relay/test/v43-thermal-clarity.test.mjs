import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyThermal, ThermalGuardian, THERMAL_STATES } from '../../web/thermal-guardian.mjs';
import { STABILIZER_MODES, GimbalStabilizer, applyHardwareStabilization } from '../../web/stabilizer.mjs';
import { recordingBitrates, normalizeRecordingQuality, chooseLocalMime, LocalClipRecorder } from '../../web/local-recorder.mjs';
import { supportedMimes, cloudIngestBitrate } from '../../web/core.mjs';
import { liveProgramArgs } from '../lib/program.mjs';

test('classifyThermal and ThermalGuardian detect cool, optimal, warm, and hot states cleanly', () => {
  assert.equal(classifyThermal({ pressure: 'nominal', slowFrameRatio: 0, hardwarePassthrough: true }).id, 'cool');
  assert.equal(classifyThermal({ pressure: 'nominal', slowFrameRatio: 0, hardwarePassthrough: false, coolMode: false }).id, 'optimal');
  assert.equal(classifyThermal({ pressure: 'serious', slowFrameRatio: 0.1, hardwarePassthrough: true }).id, 'warm');
  assert.equal(classifyThermal({ pressure: 'critical', slowFrameRatio: 0.1, hardwarePassthrough: true }).id, 'hot');
  assert.equal(classifyThermal({ pressure: 'nominal', slowFrameRatio: 0.5, hardwarePassthrough: true }).id, 'hot');

  let latest = null;
  let observedCallback = null;
  const fakeEnv = {
    PressureObserver: class {
      constructor(cb) { observedCallback = cb; }
      observe() { return Promise.resolve(); }
      disconnect() {}
    }
  };
  const g = new ThermalGuardian({ onChange: s => { latest = s; }, env: fakeEnv });
  g.start();
  assert.equal(latest.id, THERMAL_STATES.cool.id);
  observedCallback([{ state: 'serious' }]);
  assert.equal(latest.id, 'warm');
  observedCallback([{ state: 'critical' }]);
  assert.equal(latest.id, 'hot');
  g.stop();
  assert.equal(latest.id, 'cool');
});

test('Hardware OIS mode uses zero-copy passthrough (no canvas heat) and requests optical sharpness when supported', async () => {
  assert.equal(STABILIZER_MODES.hardware.zeroCopy, true);
  let applied = null;
  const track = {
    getCapabilities: () => ({
      focusMode: ['continuous'],
      imageStabilizationMode: ['optical', 'off'],
      sharpness: { min: 0, max: 10 }
    }),
    applyConstraints: async c => { applied = c; }
  };
  const res = await applyHardwareStabilization(track, 'hardware');
  assert.equal(res.applied, true);
  assert.ok(res.features.includes('optical-sharpness'));
  assert.equal(applied.advanced[0].imageStabilizationMode, 'optical');
  assert.ok(applied.advanced[0].sharpness > 5 && applied.advanced[0].sharpness <= 10);

  const rawStream = { getVideoTracks: () => [track], getAudioTracks: () => [] };
  const stab = new GimbalStabilizer({ mode: 'hardware', pictureProfile: 'natural', env: {} });
  const out = await stab.attach(rawStream, { fps: 30 });
  assert.equal(out, rawStream);
  assert.equal(stab.running, false);
});

test('Recording clarity profiles, High Profile H.264 preference, cloud-safe ingest, and FFmpeg cloud scaling work as expected', () => {
  assert.equal(normalizeRecordingQuality('master'), 'master');
  assert.equal(normalizeRecordingQuality('invalid'), 'high');
  assert.deepEqual(recordingBitrates('master', 1080), { videoBitsPerSecond: 16_000_000, audioBitsPerSecond: 192_000 });
  assert.deepEqual(recordingBitrates('high', 1080), { videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 128_000 });
  assert.deepEqual(recordingBitrates('high', 720), { videoBitsPerSecond: 7_500_000, audioBitsPerSecond: 128_000 });
  assert.deepEqual(recordingBitrates('compact', 720), { videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 });

  // Cloud ingest shaping prevents 8 Mbps upload/encoder stalls while preserving self-hosted full bitrates
  assert.equal(cloudIngestBitrate('balanced', '1080', false, true), 4_800_000);
  assert.equal(cloudIngestBitrate('balanced', '720', false, true), 3_600_000);
  assert.equal(cloudIngestBitrate('balanced', '1080', true, true), 3_200_000);
  assert.equal(cloudIngestBitrate('balanced', '1080', false, false), 8_000_000);

  // LocalClipRecorder steps down bitrate cleanly instead of dropping to blurry browser default when 192k audio or 16M is rejected
  let acceptedOpts = null;
  const PickyRecorder = class {
    static isTypeSupported(m) { return m === 'video/mp4;codecs=avc1.640028,mp4a.40.2'; }
    constructor(stream, opts) {
      if (opts.audioBitsPerSecond > 128_000 || opts.videoBitsPerSecond > 10_000_000) throw new Error('NotSupportedError');
      acceptedOpts = opts;
      this.mimeType = opts.mimeType;
      this.state = 'inactive';
    }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  };
  const rec = new LocalClipRecorder({ Recorder: PickyRecorder, saveBlob: () => {} });
  rec.start({ getVideoTracks: () => [{ getSettings: () => ({ width: 1920, height: 1080 }) }] }, { quality: 'master', width: 1920, height: 1080 });
  assert.equal(acceptedOpts.videoBitsPerSecond, 10_000_000);
  assert.equal(rec.resolutionLabel, '1080p HD');
  assert.equal(rec.appliedBitrate, 10_000_000);
  rec.stop();

  const Recorder = {
    isTypeSupported: m => m === 'video/mp4;codecs=avc1.640028,mp4a.40.2' || m === 'video/mp4;codecs=avc1.42E028,mp4a.40.2'
  };
  assert.equal(supportedMimes(Recorder)[0], 'video/mp4;codecs=avc1.640028,mp4a.40.2');
  assert.equal(chooseLocalMime(Recorder), 'video/mp4;codecs=avc1.640028,mp4a.40.2');

  const cloudArgs = liveProgramArgs({ width: 1920, height: 1080, framing: 'fit', preset: 'ultrafast' });
  const cloudFc = cloudArgs[cloudArgs.indexOf('-filter_complex') + 1];
  assert.ok(cloudFc.includes('flags=fast_bilinear'));
  assert.equal(cloudFc.includes('[1:v]scale='), false);
  assert.equal(cloudArgs[cloudArgs.indexOf('-max_muxing_queue_size') + 1], '1024');

  const localArgs = liveProgramArgs({ width: 1920, height: 1080, framing: 'fit', preset: 'veryfast' });
  const localFc = localArgs[localArgs.indexOf('-filter_complex') + 1];
  assert.ok(localFc.includes('flags=lanczos'));
});
