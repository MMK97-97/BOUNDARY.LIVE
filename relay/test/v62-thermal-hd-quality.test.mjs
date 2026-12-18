import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openNativeCamera } from '../../web/capture.mjs';
import { BroadcastAudioProcessor } from '../../web/audio-studio.mjs';
import { supportedMimes, thermalAdaptiveBitrate } from '../../web/core.mjs';
import { recordingBitrates, chooseLocalMime, LocalClipRecorder } from '../../web/local-recorder.mjs';
import { ThermalGuardian, THERMAL_STATES, recommendedThermalActions } from '../../web/thermal-guardian.mjs';
import { liveProgramArgs } from '../lib/program.mjs';
import { ingestArgs } from '../lib/encoder.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v62 openNativeCamera caps camera ISP frame rate, requests 48kHz mono audio, and sets contentHint', async () => {
  const requests = [];
  const videoTrack = { stop() {}, getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }) };
  const audioTrack = { stop() {} };
  const fakeStream = {
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [audioTrack],
    getTracks: () => [videoTrack, audioTrack]
  };
  const media = {
    getSupportedConstraints: () => ({ resizeMode: true }),
    getUserMedia: async constraints => { requests.push(constraints); return fakeStream; }
  };

  await openNativeCamera(media, '1080', '', false, { frameRate: 24, contentHint: 'detail' });
  assert.deepEqual(requests[0].video.frameRate, { ideal: 24, max: 30 });
  assert.deepEqual(requests[0].audio.sampleRate, { ideal: 48000 });
  assert.deepEqual(requests[0].audio.channelCount, { ideal: 1 });
  assert.equal(requests[0].audio.echoCancellation, false);
  assert.equal(videoTrack.contentHint, 'detail');
  assert.equal(audioTrack.contentHint, 'music');

  requests.length = 0;
  await openNativeCamera(media, '1080', '', false, { frameRate: 30 });
  assert.deepEqual(requests[0].video.frameRate, { ideal: 30, max: 30 });
  assert.equal(videoTrack.contentHint, 'motion');
});

test('v62 BroadcastAudioProcessor initializes AudioContext with low-power playback latencyHint', () => {
  const receivedOpts = [];
  const fakeEnv = {
    AudioContext: class {
      constructor(opts) {
        receivedOpts.push(opts);
        this.state = 'running';
      }
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect() {} }; }
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, connect() {} };
      }
      createGain() { return { gain: { value: 1 }, connect() {} }; }
      createMediaStreamDestination() { return { stream: { getAudioTracks: () => [{ id: 'proc-1', enabled: true, stop() {} }] } }; }
      close() {}
    },
    MediaStream: class { constructor(tracks) { this.tracks = tracks; } }
  };
  const proc = new BroadcastAudioProcessor({ preset: 'wind', env: fakeEnv });
  const out = proc.attach([{ id: 'raw-1', enabled: true }]);
  assert.equal(out.length, 1);
  assert.deepEqual(receivedOpts[0], { latencyHint: 'playback' });
  proc.detach();
});

test('v62 hardware H.264 ASIC preference and software VP9 demotion across live and local recording', () => {
  // Live streaming prefers H.264 High@L4.2 first and NEVER selects webm/h264
  const liveAll = {
    isTypeSupported: m => [
      'video/mp4;codecs=avc1.64002a,mp4a.40.2',
      'video/mp4;codecs=avc1.640029,mp4a.40.2',
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=vp8,opus'
    ].includes(m)
  };
  const liveList = supportedMimes(liveAll);
  assert.equal(liveList[0], 'video/mp4;codecs=avc1.64002a,mp4a.40.2');
  assert.equal(liveList.includes('video/webm;codecs=h264,opus'), false);

  // Local recorder prefers High@L4.2 MP4 first
  assert.equal(chooseLocalMime(liveAll), 'video/mp4;codecs=avc1.64002a,mp4a.40.2');

  // On Android Chrome without MP4 support, local recorder prefers hardware WebM H.264 or VP8 over hot software VP9
  const webmWithH264 = {
    isTypeSupported: m => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus'].includes(m)
  };
  assert.equal(chooseLocalMime(webmWithH264), 'video/webm;codecs=h264,opus');

  const webmVp8Vp9 = {
    isTypeSupported: m => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'].includes(m)
  };
  assert.equal(chooseLocalMime(webmVp8Vp9), 'video/webm;codecs=vp8,opus');
});

test('v62 LocalClipRecorder caps dual-encode/warm bitrates and uses 4000ms cool timeslice', () => {
  // Standalone cool bitrates remain full HD clarity
  assert.deepEqual(recordingBitrates('master', 1080), { videoBitsPerSecond: 16_000_000, audioBitsPerSecond: 192_000 });
  assert.deepEqual(recordingBitrates('high', 1080), { videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 128_000 });

  // Concurrent live stream or warm thermal state caps cleanly to prevent dual-encode overheating
  assert.deepEqual(recordingBitrates('master', 1080, { concurrentStream: true }), { videoBitsPerSecond: 8_500_000, audioBitsPerSecond: 128_000 });
  assert.deepEqual(recordingBitrates('high', 720, { thermalLevel: 2 }), { videoBitsPerSecond: 5_500_000, audioBitsPerSecond: 128_000 });
  assert.deepEqual(recordingBitrates('compact', 1080, { concurrentStream: true }), { videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });

  let startSlice = null;
  let usedOpts = null;
  const FakeRecorder = class {
    static isTypeSupported(m) { return m === 'video/mp4;codecs=avc1.64002a,mp4a.40.2'; }
    constructor(_stream, opts) { usedOpts = opts; this.mimeType = opts.mimeType; this.state = 'inactive'; }
    start(ms) { startSlice = ms; this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  };
  const rec = new LocalClipRecorder({ Recorder: FakeRecorder, saveBlob: () => {} });
  rec.start(
    { getVideoTracks: () => [{ getSettings: () => ({ width: 1920, height: 1080 }) }] },
    { quality: 'master', width: 1920, height: 1080, concurrentStream: true }
  );
  assert.equal(startSlice, 4000);
  assert.equal(usedOpts.videoBitsPerSecond, 8_500_000);
  assert.equal(rec.dualSafe, true);
  assert.equal(rec.snapshot().timesliceMs, 4000);
  rec.stop();
});

test('v62 thermalAdaptiveBitrate and recommendedThermalActions protect device without killing HD stream', () => {
  assert.equal(thermalAdaptiveBitrate({ baseBitrate: 4_800_000, thermalLevel: 0, localRecording: false }), 4_800_000);
  assert.equal(thermalAdaptiveBitrate({ baseBitrate: 4_800_000, thermalLevel: 2, localRecording: false }), Math.round(4_800_000 * 0.88));
  assert.equal(thermalAdaptiveBitrate({ baseBitrate: 4_800_000, thermalLevel: 0, localRecording: true }), Math.round(4_800_000 * 0.88));
  assert.equal(thermalAdaptiveBitrate({ baseBitrate: 4_800_000, thermalLevel: 3, localRecording: false }), Math.round(4_800_000 * 0.75));
  assert.equal(thermalAdaptiveBitrate({ baseBitrate: 2_000_000, thermalLevel: 3 }), 1_800_000);

  const recCool = recommendedThermalActions({ thermalState: THERMAL_STATES.cool, localRecording: true, thermalShield: true });
  assert.equal(recCool.stripGpuEffects, true);
  assert.equal(recCool.autoPausePreview, false);

  const recHot = recommendedThermalActions({ thermalState: THERMAL_STATES.hot, live: true, previewOff: false, autoDim: true, thermalShield: true });
  assert.equal(recHot.stripGpuEffects, true);
  assert.equal(recHot.autoPausePreview, true);

  const recWarmEis = recommendedThermalActions({ thermalState: THERMAL_STATES.warm, live: false, stabilizerRunning: true, thermalShield: true });
  assert.equal(recWarmEis.suggestDropSoftwareEis, true);
});

test('v62 ThermalGuardian uses duty-cycled bursts instead of continuous 60fps rAF wakeups', () => {
  let rafCalls = 0;
  let scheduledTimers = [];
  const fakeEnv = {
    document: { hidden: false },
    requestAnimationFrame: () => { rafCalls++; return rafCalls; },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = scheduledTimers.length + 1; scheduledTimers.push({ fn, ms, id }); return id; },
    clearTimeout: () => {}
  };
  const g = new ThermalGuardian({ env: fakeEnv });
  g.start();
  // Immediately after start(), zero continuous rAF calls are fired — only a 10s duty-cycled timer is scheduled
  assert.equal(rafCalls, 0);
  assert.equal(scheduledTimers.length, 1);
  assert.equal(scheduledTimers[0].ms, 10000);

  // When preview is paused, firing the 10s burst skips rAF completely
  g.setConfig({ previewPaused: true });
  scheduledTimers[0].fn();
  assert.equal(rafCalls, 0);

  // When preview is visible, firing the burst takes a single sample tick
  g.setConfig({ previewPaused: false });
  scheduledTimers[1].fn();
  assert.equal(rafCalls, 1);
  g.stop();
});

test('v62 FFmpeg liveProgramArgs and ingestArgs apply BT.709 color metadata, psychovisual AQ, crisp deblock, and FLV-safe 44.1kHz AAC', () => {
  const veryfast = liveProgramArgs({ preset: 'veryfast', width: 1920, height: 1080, bitrateKbps: 6000, audioBitrateKbps: 128 });
  assert.equal(veryfast[veryfast.indexOf('-color_primaries') + 1], 'bt709');
  assert.equal(veryfast[veryfast.indexOf('-color_trc') + 1], 'bt709');
  assert.equal(veryfast[veryfast.indexOf('-colorspace') + 1], 'bt709');
  assert.equal(veryfast[veryfast.indexOf('-ar') + 1], '44100');
  assert.match(veryfast[veryfast.indexOf('-x264-params') + 1], /aq-mode=2/);
  assert.match(veryfast[veryfast.indexOf('-x264-params') + 1], /deblock=-1,-1/);

  const superfast = liveProgramArgs({ preset: 'superfast', audioBitrateKbps: 96 });
  const superFc = superfast[superfast.indexOf('-filter_complex') + 1];
  assert.ok(superFc.includes('flags=bicubic'));
  assert.match(superfast[superfast.indexOf('-x264-params') + 1], /aq-mode=2/);
  assert.equal(superfast[superfast.indexOf('-ar') + 1], '44100');

  const ultrafast = liveProgramArgs({ preset: 'ultrafast', audioBitrateKbps: 128 });
  assert.equal(ultrafast[ultrafast.indexOf('-x264-params') + 1], 'nal-hrd=cbr:force-cfr=1');
  assert.equal(ultrafast[ultrafast.indexOf('-colorspace') + 1], 'bt709');

  const legacyIngest = ingestArgs({ font: 'arial.ttf', overlay: false, bitrateKbps: 6000 });
  assert.equal(legacyIngest[legacyIngest.indexOf('-colorspace') + 1], 'bt709');
  assert.equal(legacyIngest[legacyIngest.indexOf('-ar') + 1], '44100');
  assert.match(legacyIngest[legacyIngest.indexOf('-x264-params') + 1], /aq-mode=2/);
});

test('v62 build markers and thermal-cool Safari GPU blur strip are synced', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  const bHtml = html.match(/Build (v\d+)/)?.[1];
  const bSw = sw.match(/mk97-studio-(v\d+)/)?.[1];
  const bServer = server.match(/build:\s*'(v\d+)'/)?.[1];
  const bPages = pages.match(/build:"(v\d+)"/)?.[1];
  assert.ok(bHtml && Number(bHtml.slice(1)) >= 62);
  assert.equal(bSw, bHtml);
  assert.equal(bServer, bHtml);
  assert.equal(bPages, bHtml);
  assert.match(css, /body\.thermal-cool \*::before[\s\S]*-webkit-backdrop-filter:none!important/);
});
