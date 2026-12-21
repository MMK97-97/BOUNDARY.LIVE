import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  RECONNECT_DELAYS_MS,
  MAX_RECONNECT_ATTEMPTS,
  HEALTHY_STREAM_RESET_MS,
  nextReconnectDelay,
  classifyStreamDrop,
  canAutoRecover
} from '../../web/stream-resilience.mjs';
import { liveProgramArgs } from '../lib/program.mjs';
import { outputArgs } from '../lib/encoder.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('v76 classifyStreamDrop distinguishes transient mid-stream drops from fatal config/policy errors', () => {
  // Backpressure / upload congestion triggers Cool Mode + 720p step-down
  const bp = classifyStreamDrop({ code: 'BACKPRESSURE', message: 'Cloud encoder momentarily saturated.', recoverable: true });
  assert.equal(bp.canRecover, true);
  assert.equal(bp.adaptCool, true);
  assert.equal(bp.stepDownResolution, true);

  // Brief cellular offline waits for browser online event instead of aborting
  const off = classifyStreamDrop({ reason: 'offline', code: 'OFFLINE', message: 'Internet connection lost.' });
  assert.equal(off.canRecover, true);
  assert.equal(off.waitForOnline, true);

  // Temporary device camera interruption triggers auto camera reopen
  const cam = classifyStreamDrop({ reason: 'camera_ended', message: 'Camera was disconnected by the browser or device.' });
  assert.equal(cam.canRecover, true);
  assert.equal(cam.reopenCamera, true);

  // MediaRecorder unexpected stop or server encoder restart recovers cleanly
  const rec = classifyStreamDrop({ reason: 'recorder_stopped', message: 'Camera encoding ended unexpectedly.' });
  assert.equal(rec.canRecover, true);
  assert.equal(rec.adaptCool, true);

  const enc = classifyStreamDrop({ code: 'ENCODER_RESTART', recoverable: true, message: 'Cloud encoder interrupted' });
  assert.equal(enc.canRecover, true);

  const outDrop = classifyStreamDrop({ code: 'OUTPUT_DROPPED', recoverable: true, message: 'All destinations stopped.' });
  assert.equal(outDrop.canRecover, true);

  // Fatal errors never spam reconnect loops
  assert.equal(classifyStreamDrop({ message: 'Completed match cannot be streamed.' }).canRecover, false);
  assert.equal(classifyStreamDrop({ message: 'Platform rejected the connection. Check the current server URL, key and live eligibility.' }).canRecover, false);
  assert.equal(classifyStreamDrop({ message: 'Relay is already streaming. Stop the other session first.' }).canRecover, false);
});

test('v76 reconnect policy supports 8 exponential backoff attempts, 30s healthy reset, and respects manual stop', () => {
  assert.equal(MAX_RECONNECT_ATTEMPTS, 8);
  assert.equal(RECONNECT_DELAYS_MS.length, 8);
  assert.equal(HEALTHY_STREAM_RESET_MS, 30_000);
  assert.equal(nextReconnectDelay(0), 2000);
  assert.equal(nextReconnectDelay(7), 30000);
  assert.equal(nextReconnectDelay(99), 30000);

  assert.equal(canAutoRecover({ autoReconnect: true, closedByUser: false, hasSession: true, attempts: 5 }), true);
  assert.equal(canAutoRecover({ autoReconnect: true, closedByUser: true, hasSession: true, attempts: 0 }), false);
  assert.equal(canAutoRecover({ autoReconnect: true, autoEndStopped: true, hasSession: true, attempts: 0 }), false);
  assert.equal(canAutoRecover({ autoReconnect: true, closedByUser: false, hasSession: false, hasSavedStudio: true, attempts: 0 }), true);
  assert.equal(canAutoRecover({ autoReconnect: true, closedByUser: false, hasSession: true, attempts: 8 }), false);
});

test('v76 FFmpeg liveProgramArgs & outputArgs include corruption tolerance, overlay eof_action=repeat, and rtmp_live', () => {
  const prog = liveProgramArgs({ mimeType: 'video/mp4', width: 1280, height: 720, bitrateKbps: 2400, preset: 'ultrafast', fps: 24, graphicFps: 2 });
  assert.ok(prog.includes('-fflags'));
  assert.equal(prog[prog.indexOf('-fflags') + 1], '+genpts+discardcorrupt');
  assert.equal(prog[prog.indexOf('-thread_queue_size') + 1], '256');
  const fc = prog[prog.indexOf('-filter_complex') + 1];
  assert.match(fc, /overlay=shortest=1:format=auto:eof_action=repeat/);

  const ytOut = outputArgs({ id: 'youtube', url: 'rtmps://a.rtmps.youtube.com/live2/testkey' });
  assert.ok(ytOut.includes('-rtmp_live'));
  assert.equal(ytOut[ytOut.indexOf('-rtmp_live') + 1], 'live');

  // Local test file outputs do not receive rtmp_live flag
  const fileOut = outputArgs({ id: 'youtube', url: '/tmp/test.flv' });
  assert.equal(fileOut.includes('-rtmp_live'), false);
});

test('v76 client & server streaming resilience, RTMPS auto-retry, offline/online resume & v76 stamps are wired', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'relay', 'server.mjs'), 'utf8');
  const program = fs.readFileSync(path.join(ROOT, 'relay', 'lib', 'program.mjs'), 'utf8');
  const acc = fs.readFileSync(path.join(ROOT, 'relay', 'lib', 'live-accumulator.mjs'), 'utf8');
  const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');

  // Client non-stop streaming & recovery
  assert.match(app, /import \{ MAX_RECONNECT_ATTEMPTS, HEALTHY_STREAM_RESET_MS/);
  assert.match(app, /window\.addEventListener\('online'/);
  assert.match(app, /recoverOrAbort/);
  assert.match(app, /executeAutoRecovery/);
  assert.match(app, /stepDownResolution/);
  assert.match(app, /HEALTHY_STREAM_RESET_MS/);
  assert.match(sw, /'\.\/stream-resilience\.mjs'/);

  // Server zero-drop RTMPS retry, overlay stall phase-lock, busy accumulator guard & timeouts
  assert.match(server, /const MAX_OUTPUT_RETRIES = 3/);
  assert.match(server, /const spawnOutput =/);
  assert.match(server, /noteCameraInput\(\)/);
  assert.match(server, /isBusy: \(\) => Boolean\(active\)/);
  assert.match(server, /\+\+ws\.missedPongs >= 3/);
  assert.match(program, /noteCameraInput\(/);
  assert.match(acc, /this\.isBusy\?\.\(\)/);

  // All 4 build stamps synced at >= v76
  const htmlV = Number(html.match(/Build v(\d+)/)?.[1] || 0);
  const swV = Number(sw.match(/mk97-studio-v(\d+)/)?.[1] || 0);
  const srvV = Number(server.match(/build:\s*'v(\d+)'/)?.[1] || 0);
  const pagesV = Number(pages.match(/build:"v(\d+)"/)?.[1] || 0);
  assert.ok(htmlV >= 76, `Expected Build >= v76 in index.html, got ${htmlV}`);
  assert.equal(swV, htmlV);
  assert.equal(srvV, htmlV);
  assert.equal(pagesV, htmlV);
});
