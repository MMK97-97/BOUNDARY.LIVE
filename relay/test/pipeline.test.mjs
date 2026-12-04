import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { findFont, probeEncoder } from '../lib/encoder.mjs';
const available = process.platform !== 'win32' && probeEncoder('ffmpeg', findFont()).ready;
for (const [width, height] of [[1920,1080],[1080,1920]]) test(`${width} × ${height} real WebSocket upload fans out to two FFmpeg writers and stops cleanly without external broadcasting`, { skip: !available, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-pipeline-'));
  let relay, ws;
  try {
    const clip = path.join(dir, 'camera.mp4');
    const generated = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=0x19523b:s=${width}x${height}:r=30`,
      '-f', 'lavfi', '-i', 'sine=sample_rate=44100', '-t', '5', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast',
      '-g', '30', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', clip], { timeout: 15000 });
    assert.equal(generated.status, 0, generated.stderr?.toString());
    // This temporary test wrapper redirects only the test's fake RTMPS targets
    // to local files. It is not a runtime option in the application.
    const wrapper = path.join(dir, 'ffmpeg-test-wrapper.mjs');
    fs.writeFileSync(wrapper, `#!${process.execPath}\nimport {spawn} from 'node:child_process';\nimport path from 'node:path';\nconst args=process.argv.slice(2);\nconst last=args.at(-1)||'';\nif(last.startsWith('rtmps://')) {\n if(!process.env.BOUNDARY_TEST_DIR) process.exit(90);\n const name=last.includes('youtube.com')?'youtube.flv':'facebook.flv';\n args[args.length-1]=path.join(process.env.BOUNDARY_TEST_DIR,name);\n}\nconst stdio=['inherit','inherit','inherit']; if(args.includes('pipe:3'))stdio.push(3); if(args.includes('pipe:4'))stdio.push(4); const p=spawn('ffmpeg',args,{stdio});\np.on('error',()=>process.exit(91));\np.on('exit',code=>process.exit(code??1));\nprocess.on('SIGTERM',()=>p.kill());\n`, { mode: 0o700 });
    const googleMock = path.join(dir, 'google-test-provider.mjs');
    const selectedMatch = { clubId: '300', matchId: '987' };
    const testScore = { schema: 'mk97.score.v1', ...selectedMatch, batting: 'Dynamic XI', bowling: 'Another XI', runs: 63, wickets: 2, overs: '10.2', status: 'live' };
    fs.writeFileSync(googleMock, `import {youtubeProvider} from ${JSON.stringify(new URL('../support/youtube-provider.mjs', import.meta.url).href)};\nconst mock=youtubeProvider(), native=globalThis.fetch, score=${JSON.stringify(testScore)}; globalThis.fetch=(url,options)=>new URL(url).hostname==='score.example.test'?Promise.resolve(new Response(JSON.stringify(score))):['oauth2.googleapis.com','www.googleapis.com'].includes(new URL(url).hostname)?mock.fetchFn(url,options):native(url,options);\n`);
    const origin = 'https://example.github.io', token = 'pipeline-test-secret-longer-than-32-characters';
    relay = spawn(process.execPath, ['--import', googleMock, fileURLToPath(new URL('../server.mjs', import.meta.url))], { env: {
      ...process.env, PORT: '0', HOST: '127.0.0.1', RELAY_TOKEN: token, ALLOWED_ORIGINS: origin,
      FFMPEG_PATH: wrapper, BOUNDARY_TEST_DIR: dir,
      SCORE_URL_TEMPLATE: 'https://score.example.test/{clubId}/{matchId}',
      YOUTUBE_SERVER: '', YOUTUBE_KEY: '', GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'test-client-secret-not-real', YOUTUBE_REDIRECT_URI: origin + '/youtube-callback.html',
      FACEBOOK_SERVER: 'rtmps://live-api-s.facebook.com/rtmp', FACEBOOK_KEY: 'local-test-only', INSTAGRAM_KEY: '', INSTAGRAM_SERVER: ''
    }, stdio: ['ignore', 'pipe', 'pipe'] });
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Startup timeout')), 10000);
      relay.stdout.on('data', c => { const m = c.toString().match(/MK97 relay: (http:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    });
    const call = async (route, credential, value = {}) => {
      const r = await fetch(base + route, { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
      assert.ok(r.ok); return r.json();
    };
    const { sessionToken } = await call('/api/session', token);
    const loaded = await call('/api/match', sessionToken, selectedMatch); assert.equal(loaded.score.matchId, '987'); assert.equal(loaded.score.batting, 'Dynamic XI');
    const flow = await call('/api/youtube/auth/start', sessionToken);
    await call('/api/youtube/auth/complete', sessionToken, { state: flow.state, code: 'test-authorization-code' });
    const setup = await call('/api/youtube/setup', sessionToken, { requestId: 'pipeline-setup-request-123', title: 'Cricket test', privacy: 'unlisted', description: 'Local pipeline test', madeForKids: false, scheduledStartTime: new Date(Date.now() + 300000).toISOString() });
    assert.equal(setup.broadcast.keyReady, true); assert.equal(JSON.stringify(setup).includes('private-api-stream-key'), false);
    const { ticket } = await call('/api/ticket', sessionToken);
    ws = new WebSocket(base.replace('http:', 'ws:') + '/ingest', { origin });
    const errors = [], sending = new Set(); let lastStats = null;
    await new Promise((resolve, reject) => {
      // Allow shared CI machines time to encode/export the local test video.
      // Production ingest and shutdown deadlines are unchanged.
      const timer = setTimeout(() => reject(new Error('Pipeline did not stop')), 30000);
      ws.on('error', reject);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'start', ticket, width, height, mimeType: 'video/mp4', overlay: true, match: selectedMatch, destinations: ['youtube', 'facebook'] })));
      ws.on('message', async data => {
        const m = JSON.parse(data.toString());
        if (m.type === 'stats') lastStats = m;
        if (m.type === 'destination' && m.state === 'sending') sending.add(m.id);
        if (m.type === 'error') errors.push(m.message);
        if (m.type === 'ready') {
          try {
            const change = await fetch(base + '/api/match', { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ clubId: '300', matchId: '988' }) });
            assert.equal(change.status, 409, 'A live upload must keep its selected match identity');
            const bytes = fs.readFileSync(clip);
            for (let i = 0; i < bytes.length; i += 16000) ws.send(bytes.subarray(i, i + 16000));
            const authHeaders = { Origin: origin, Authorization: `Bearer ${sessionToken}` };
            const snapshot = await (await fetch(base + '/api/graphics', { headers: authHeaders })).json();
            assert.equal(snapshot.bufferSeconds, undefined); assert.equal(snapshot.clips, undefined);
            const edit = await fetch(base + '/api/destination', { method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({id:'facebook',server:'rtmps://live-api-s.facebook.com/rtmp',key:'fixture'}) });
            assert.equal(edit.status,409,'Active camera destination must remain fixed');
            for (let i = 0; i < 100 && sending.size < 2; i++) await new Promise(resolve => setTimeout(resolve, 50));
            assert.equal(sending.size, 2, 'Both real writers must send video before simulating YouTube live status: ' + JSON.stringify(lastStats));
            await call('/api/youtube/transition', sessionToken, { state: 'testing' });
            await call('/api/youtube/transition', sessionToken, { state: 'live' });
            await call('/api/youtube/transition', sessionToken, { state: 'complete' });
            const stillRunning = await fetch(base + '/api/info', { headers: authHeaders }); assert.equal((await stillRunning.json()).busy, true, 'Facebook keeps streaming after YouTube ends');
            ws.send(JSON.stringify({ type: 'stop' }));
          } catch (e) { clearTimeout(timer); reject(e); }
        }
        if (m.type === 'stopped') { clearTimeout(timer); resolve(); }
      });
    });
    assert.deepEqual(errors, []);
    for (const name of ['youtube.flv', 'facebook.flv']) {
      const p = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path.join(dir, name)], { timeout: 5000, encoding: 'utf8' });
      assert.equal(p.status, 0, p.stderr); const streams = JSON.parse(p.stdout).streams;
      assert.equal(streams[0].width, width); assert.equal(streams[0].height, height);
      assert.ok(streams.some(s => s.codec_name === 'aac'));
      const pixel = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, name), '-vf', `crop=2:2:80:${height > width ? height - 210 : 910},scale=1:1`, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { timeout: 5000 });
      assert.equal(pixel.status, 0, pixel.stderr?.toString()); assert.ok(pixel.stdout[2] > 125 && pixel.stdout[0] < 80, 'The selected-match score graphic must be burned into both platform outputs');
    }
    const r = await fetch(base + '/api/info', { headers: { Origin: origin, Authorization: `Bearer ${sessionToken}` } });
    assert.equal((await r.json()).busy, false);
  } finally {
    ws?.terminate();
    if (relay && relay.exitCode === null) { relay.kill(); await new Promise(resolve => relay.once('exit', resolve)); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auto-ends stream and completes YouTube broadcast once CricClubs publishes final result, supports cancel and skips already-complete matches', { skip: !available, timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-autoend-'));
  let relay, ws;
  try {
    const clip = path.join(dir, 'camera.mp4');
    const generated = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x19523b:s=1280x720:r=30',
      '-f', 'lavfi', '-i', 'sine=sample_rate=44100', '-t', '25', '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast',
      '-g', '30', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', clip], { timeout: 25000 });
    assert.equal(generated.status, 0, generated.stderr?.toString());
    const wrapper = path.join(dir, 'ffmpeg-test-wrapper.mjs');
    fs.writeFileSync(wrapper, `#!${process.execPath}\nimport {spawn} from 'node:child_process';\nimport path from 'node:path';\nconst args=process.argv.slice(2);\nconst last=args.at(-1)||'';\nif(last.startsWith('rtmps://')) {\n if(!process.env.BOUNDARY_TEST_DIR) process.exit(90);\n args[args.length-1]=path.join(process.env.BOUNDARY_TEST_DIR,\`youtube-\${process.pid}.flv\`);\n args.unshift('-y');\n}\nconst stdio=['inherit','inherit','inherit']; if(args.includes('pipe:3'))stdio.push(3); if(args.includes('pipe:4'))stdio.push(4); const p=spawn('ffmpeg',args,{stdio});\np.on('error',()=>process.exit(91));\np.on('exit',code=>process.exit(code??1));\nprocess.on('SIGTERM',()=>p.kill());\n`, { mode: 0o700 });
    const scoreFile = path.join(dir, 'score.json');
    let selectedMatch = { clubId: '300', matchId: '1010' };
    const writeScore = extra => fs.writeFileSync(scoreFile, JSON.stringify({
      schema: 'mk97.score.v1', ...selectedMatch, batting: 'Dynamic XI', bowling: 'Another XI',
      runs: 142, wickets: 4, overs: '18.2', status: 'live', result: '', ...extra
    }));
    writeScore();
    const googleMock = path.join(dir, 'google-autoend-provider.mjs');
    fs.writeFileSync(googleMock, `import fs from 'node:fs';\nimport {youtubeProvider} from ${JSON.stringify(new URL('../support/youtube-provider.mjs', import.meta.url).href)};\nconst mock=youtubeProvider(), native=globalThis.fetch;\nglobalThis.fetch=(url,options)=>{\n  const h=new URL(url).hostname;\n  if(h==='score.example.test') return Promise.resolve(new Response(fs.readFileSync(${JSON.stringify(scoreFile)},'utf8')));\n  if(['oauth2.googleapis.com','www.googleapis.com'].includes(h)) return mock.fetchFn(url,options);\n  return native(url,options);\n};\n`);
    const origin = 'https://example.github.io', token = 'autoend-test-secret-longer-than-thirty-two-characters';
    relay = spawn(process.execPath, ['--import', googleMock, fileURLToPath(new URL('../server.mjs', import.meta.url))], { env: {
      ...process.env, PORT: '0', HOST: '127.0.0.1', RELAY_TOKEN: token, ALLOWED_ORIGINS: origin,
      FFMPEG_PATH: wrapper, BOUNDARY_TEST_DIR: dir, MATCH_END_GRACE_MS: '1200',
      SCORE_URL_TEMPLATE: 'https://score.example.test/{clubId}/{matchId}',
      YOUTUBE_SERVER: '', YOUTUBE_KEY: '', GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'test-client-secret-not-real', YOUTUBE_REDIRECT_URI: origin + '/youtube-callback.html',
      FACEBOOK_SERVER: '', FACEBOOK_KEY: '', INSTAGRAM_KEY: '', INSTAGRAM_SERVER: ''
    }, stdio: ['ignore', 'pipe', 'pipe'] });
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Startup timeout')), 10000);
      relay.stdout.on('data', c => { const m = c.toString().match(/MK97 relay: (http:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    });
    const call = async (route, credential, value = {}) => {
      const r = await fetch(base + route, { method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
      assert.ok(r.ok, `${route} failed with ${r.status}`); return r.json();
    };
    const info = async credential => (await fetch(base + '/api/info', { headers: { Origin: origin, Authorization: `Bearer ${credential}` } })).json();
    const { sessionToken } = await call('/api/session', token);
    await call('/api/match', sessionToken, selectedMatch);
    const flow = await call('/api/youtube/auth/start', sessionToken);
    await call('/api/youtube/auth/complete', sessionToken, { state: flow.state, code: 'test-authorization-code' });
    await call('/api/youtube/setup', sessionToken, { requestId: 'autoend-setup-request-001', title: 'Auto-end test', privacy: 'unlisted', description: '', madeForKids: false, scheduledStartTime: new Date(Date.now() + 300000).toISOString() });
    const bytes = fs.readFileSync(clip);
    const openSession = async () => {
      const { ticket } = await call('/api/ticket', sessionToken);
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/ingest', { origin });
      ws = socket;
      const msgs = [];
      let feedTimer = null;
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('ready timeout')), 15000);
        socket.on('error', reject);
        socket.on('open', () => socket.send(JSON.stringify({ type: 'start', ticket, width: 1280, height: 720, resolution: '720', mimeType: 'video/mp4', overlay: true, match: selectedMatch, destinations: ['youtube'], automation: { autoEndOnResult: true } })));
        socket.on('message', raw => {
          const m = JSON.parse(raw.toString());
          msgs.push(m);
          if (m.type === 'ready') {
            assert.equal(m.autoEndSupported, true);
            clearTimeout(t);
            let offset = 0;
            const firstChunk = Math.min(bytes.length, 131072);
            const step = Math.max(4096, Math.ceil(Math.max(0, bytes.length - firstChunk) / 50));
            const push = (size = step) => {
              if (socket.readyState !== WebSocket.OPEN) return;
              const end = Math.min(bytes.length, offset + size);
              if (offset < end) { socket.send(bytes.subarray(offset, end)); offset = end; }
            };
            push(firstChunk);
            feedTimer = setInterval(() => push(step), 350);
            resolve();
          }
        });
        socket.on('close', () => clearInterval(feedTimer));
      });
      const waitFor = (pred, ms = 20000) => new Promise((resolve, reject) => {
        const hit = msgs.find(pred); if (hit) return resolve(hit);
        const timer = setTimeout(() => reject(new Error('Timeout waiting for WS message; got: ' + JSON.stringify(msgs.map(m => m.type)))), ms);
        const onMsg = raw => { const m = JSON.parse(raw.toString()); if (pred(m)) { clearTimeout(timer); socket.off('message', onMsg); resolve(m); } };
        socket.on('message', onMsg);
      });
      return { socket, msgs, waitFor, stopFeed: () => clearInterval(feedTimer) };
    };

    // 1. Cancel path: live -> complete with result -> operator cancels -> stays live until manual stop.
    const s1 = await openSession();
    writeScore({ status: 'complete', result: 'Dynamic XI won by 5 wickets' });
    const ended1 = await s1.waitFor(m => m.type === 'match_ended', 12000);
    assert.equal(ended1.result, 'Dynamic XI won by 5 wickets');
    s1.socket.send(JSON.stringify({ type: 'cancelAutoEnd' }));
    await s1.waitFor(m => m.type === 'auto_end_cancelled', 5000);
    await new Promise(r => setTimeout(r, 1800));
    assert.equal((await info(sessionToken)).busy, true, 'Cancelled auto-end must keep broadcast running');
    s1.stopFeed();
    s1.socket.send(JSON.stringify({ type: 'stop' }));
    const stopped1 = await s1.waitFor(m => m.type === 'stopped', 15000);
    assert.equal(stopped1.reason, undefined);

    // 2. Already-complete guard: starting when result is already published must NOT auto-end.
    const s2 = await openSession();
    await new Promise(r => setTimeout(r, 2000));
    assert.equal(s2.msgs.some(m => m.type === 'match_ended'), false, 'Stream started on already-complete match must not auto-end');
    assert.equal((await info(sessionToken)).busy, true);
    s2.stopFeed();
    s2.socket.send(JSON.stringify({ type: 'stop' }));
    await s2.waitFor(m => m.type === 'stopped', 15000);

    // 3. Full auto-end path: live -> complete without result (waits) -> result published -> auto-completes YouTube & stops stream.
    selectedMatch = { clubId: '300', matchId: '1011' };
    writeScore({ status: 'live', result: '' });
    const reloaded = await call('/api/match', sessionToken, selectedMatch);
    assert.equal(reloaded.score.status, 'live');
    const s3 = await openSession();
    await s3.waitFor(m => m.type === 'destination' && m.id === 'youtube' && m.state === 'sending', 15000);
    await call('/api/youtube/transition', sessionToken, { state: 'testing' });
    await call('/api/youtube/transition', sessionToken, { state: 'live' });
    writeScore({ status: 'complete', result: '' });
    await new Promise(r => setTimeout(r, 5800));
    assert.equal(s3.msgs.some(m => m.type === 'match_ended'), false, 'Must wait until CricClubs publishes the result text');
    writeScore({ status: 'complete', result: 'Dynamic XI won by 6 wickets' });
    const ended3 = await s3.waitFor(m => m.type === 'match_ended', 12000);
    assert.equal(ended3.result, 'Dynamic XI won by 6 wickets');
    const stopped3 = await s3.waitFor(m => m.type === 'stopped', 15000);
    s3.stopFeed();
    assert.equal(stopped3.reason, 'match_ended');
    assert.equal(stopped3.result, 'Dynamic XI won by 6 wickets');
    const finalInfo = await info(sessionToken);
    assert.equal(finalInfo.busy, false);
    assert.equal(finalInfo.youtube.broadcast.state, 'complete');
  } finally {
    ws?.terminate();
    if (relay && relay.exitCode === null) { relay.kill(); await new Promise(resolve => relay.once('exit', resolve)); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
