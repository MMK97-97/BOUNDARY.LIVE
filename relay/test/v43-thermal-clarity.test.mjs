import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyThermal, ThermalGuardian, THERMAL_STATES } from '../../web/thermal-guardian.mjs';
import { STABILIZER_MODES, GimbalStabilizer, applyHardwareStabilization } from '../../web/stabilizer.mjs';
import { recordingBitrates, normalizeRecordingQuality, chooseLocalMime } from '../../web/local-recorder.mjs';
import { supportedMimes } from '../../web/core.mjs';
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

test('Recording clarity profiles, High Profile H.264 preference, and Lanczos server scaling work as expected', () => {
  assert.equal(normalizeRecordingQuality('master'), 'master');
  assert.equal(normalizeRecordingQuality('invalid'), 'high');
  assert.deepEqual(recordingBitrates('master', 1080), { videoBitsPerSecond: 16_000_000, audioBitsPerSecond: 192_000 });
  assert.deepEqual(recordingBitrates('high', 1080), { videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
  assert.deepEqual(recordingBitrates('high', 720), { videoBitsPerSecond: 6_500_000, audioBitsPerSecond: 192_000 });
  assert.deepEqual(recordingBitrates('compact', 720), { videoBitsPerSecond: 3_500_000, audioBitsPerSecond: 128_000 });

  const Recorder = {
    isTypeSupported: m => m === 'video/mp4;codecs=avc1.640028,mp4a.40.2' || m === 'video/mp4;codecs=avc1.42E028,mp4a.40.2'
  };
  assert.equal(supportedMimes(Recorder)[0], 'video/mp4;codecs=avc1.640028,mp4a.40.2');
  assert.equal(chooseLocalMime(Recorder), 'video/mp4;codecs=avc1.640028,mp4a.40.2');

  const args = liveProgramArgs({ width: 1920, height: 1080, framing: 'fit' });
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.ok(fc.includes('flags=lanczos'));
});
