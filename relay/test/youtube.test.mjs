import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { YouTubeService, broadcastDetails, youtubeConfig } from '../lib/youtube.mjs';
import { youtubeProvider, testGoogleEnv } from '../support/youtube-provider.mjs';
const origin = 'https://example.github.io', owner = 'owner', now = Date.parse('2026-10-29T19:00:00Z');
const details = { requestId: 'a-valid-request-id-123', title: 'Cricket test', description: 'Test fixture', privacy: 'unlisted', scheduledStartTime: '2026-10-29T20:00:00Z', madeForKids: false };
async function connected(extra = {}) {
  const mock = youtubeProvider(), service = new YouTubeService({ env: testGoogleEnv, now: () => now, fetchFn: mock.fetchFn, ...extra });
  const flow = service.start(owner, origin); await service.complete(owner, origin, { state: flow.state, code: 'one-use-code' }); return { service, ...mock };
}
test('OAuth config accepts a static HTTPS callback, rejects unsafe or incomplete credentials', () => {
  assert.equal(youtubeConfig(testGoogleEnv).configured, true); assert.equal(youtubeConfig({}).configured, false);
  for (const redirect of ['http://example.com/youtube-callback.html', 'https://u:p@example.com/youtube-callback.html', 'https://example.com/youtube-callback.html?return=evil', 'javascript:alert(1)']) assert.equal(youtubeConfig({ ...testGoogleEnv, YOUTUBE_REDIRECT_URI: redirect }).configured, false);
});
test('OAuth uses a one-use, expiring, session/origin-bound state and S256 PKCE', async () => {
  let clock = now; const m = youtubeProvider(), s = new YouTubeService({ env: testGoogleEnv, now: () => clock, fetchFn: m.fetchFn });
  assert.throws(() => s.start(owner, 'https://evil.test'), /origin/);
  const f = s.start(owner, origin), u = new URL(f.authorizationUrl); assert.equal(u.origin, 'https://accounts.google.com'); assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  const privateFlow = s.flows.get(f.state); assert.equal(u.searchParams.get('code_challenge'), createHash('sha256').update(privateFlow.verifier).digest('base64url')); assert.equal(JSON.stringify(f).includes(privateFlow.verifier), false);
  await assert.rejects(s.complete('other', origin, { state: f.state, code: 'code' }), /session/);
  await s.complete(owner, origin, { state: f.state, code: 'code' }); await assert.rejects(s.complete(owner, origin, { state: f.state, code: 'code' }), /state/);
  const expired = s.start(owner, origin); clock += 300001; await assert.rejects(s.complete(owner, origin, { state: expired.state, code: 'code' }), /expired/);
});
test('denied permissions consume state without calling token endpoint', async () => {
  const m = youtubeProvider(), s = new YouTubeService({ env: testGoogleEnv, fetchFn: m.fetchFn }), f = s.start(owner, origin);
  await assert.rejects(s.complete(owner, origin, { state: f.state, error: 'access_denied' }), /cancelled/); assert.equal(m.log.length, 0); assert.equal(s.flows.size, 0);
});
test('the required permission must be granted and no access token is exposed', async () => {
  const s = new YouTubeService({ env: testGoogleEnv, fetchFn: async () => new Response(JSON.stringify({ access_token: 'secret', scope: 'openid' })) }); const f = s.start(owner, origin);
  await assert.rejects(s.complete(owner, origin, { state: f.state, code: 'code' }), /permission/); assert.equal(s.status(owner).connected, false);
});
test('create-stream, create-broadcast and bind are idempotent and keep all secrets server side', async () => {
  const { service: s, log } = await connected(); const result = await s.prepare(owner, details), count = log.length;
  assert.equal(result.broadcast.keyReady, true); assert.equal(result.channel.title, 'Test cricket channel');
  assert.equal(result.busy, false); assert.equal(result.authorizing, false);
  for (const secret of ['private-api-stream-key', 'private-access-token', 'private-refresh-token', testGoogleEnv.GOOGLE_CLIENT_SECRET]) assert.equal(JSON.stringify(result).includes(secret), false);
  assert.match(s.destination(owner).url, /private-api-stream-key$/); assert.equal(s.destination('other'), null); assert.equal(s.status('other').broadcast, null);
  await s.prepare(owner, details); assert.equal(log.length, count);
  const request = log.find(x => x.url.includes('/liveBroadcasts?') && x.method === 'POST'), b = JSON.parse(request.body);
  assert.equal(b.status.selfDeclaredMadeForKids, false); assert.equal(b.contentDetails.enableAutoStart, false); assert.equal(b.contentDetails.enableAutoStop, false);
  const stream = JSON.parse(log.find(x => x.url.includes('/liveStreams?') && x.method === 'POST').body); assert.equal(stream.cdn.resolution, 'variable'); assert.equal(stream.cdn.frameRate, 'variable');
});
test('pending account authorization blocks a previous ingestion destination until cancellation', async () => {
  const { service: s } = await connected(); await s.prepare(owner, details); const previous = s.destination(owner).url;
  const f = s.start(owner, origin); assert.equal(s.status(owner).authorizing, true); assert.equal(s.destination(owner).configured, false);
  s.cancelAuth(owner); assert.equal(s.status(owner).authorizing, false); assert.equal(s.destination(owner).url, previous);
  await assert.rejects(s.complete(owner, origin, { state: f.state, code: 'late' }), /state/);
});
test('setup validates title, privacy, audience and schedule before making remote writes', () => {
  for (const v of [{ title: '' }, { title: '<bad>' }, { privacy: 'unknown' }, { madeForKids: undefined }, { scheduledStartTime: '2020-01-01' }, { description: 'a'.repeat(2001) }]) assert.throws(() => broadcastDetails({ ...details, ...v }, now));
});
test('definite partial setup failures retain progress and retry without duplicate stream creation', async () => {
  const { service: s, control, log } = await connected(); control.failResource = 'liveBroadcasts'; await assert.rejects(s.prepare(owner, details), /Enable live streaming/);
  assert.equal(s.status(owner).setup.stage, 'broadcast'); assert.equal(s.status(owner).setup.uncertain, false);
  control.failResource = ''; await s.prepare(owner, details);
  assert.equal(log.filter(x => x.url.includes('/liveStreams?') && x.method === 'POST').length, 1);
});
test('an ambiguous write is not retried automatically and provider error text cannot leak secrets', async () => {
  const { service: s, control, log } = await connected(); control.timeoutResource = 'liveBroadcasts'; await assert.rejects(s.prepare(owner, details), /could not be confirmed/);
  const count = log.length; await assert.rejects(s.prepare(owner, details), /previous Google write/); assert.equal(log.length, count); assert.equal(s.status(owner).setup.uncertain, true);
  assert.equal(JSON.stringify(s.status(owner)).includes('SECRET MUST NOT'), false);
});
test('preview/live require an active ingestion stream, and completion disables further upload', async () => {
  const { service: s, control } = await connected(); await s.prepare(owner, details); control.streamStatus = 'inactive'; await assert.rejects(s.transition(owner, 'live'), /active video stream/);
  control.streamStatus = 'active'; assert.equal((await s.transition(owner, 'testing')).broadcast.state, 'testing');
  assert.equal((await s.transition(owner, 'live')).broadcast.state, 'live'); assert.throws(() => s.resetSetup(owner), /End/);
  assert.equal((await s.transition(owner, 'complete')).broadcast.state, 'complete'); assert.equal(s.destination(owner).configured, false); assert.equal(s.status(owner).broadcast.keyReady, false);
});
test('refresh-token exchange is deduplicated and uses only the trusted token endpoint', async () => {
  const { service: s, control } = await connected(); const c = s.connections.get(owner); c.expires = 0; await Promise.all([s.access(c), s.access(c), s.access(c)]); assert.equal(control.refreshes, 1);
});
test('external binding changes invalidate the ingestion destination', async () => {
  const { service: s, control } = await connected(); await s.prepare(owner, details); control.binding = 'different_stream'; await assert.rejects(s.refresh(owner, true), /binding changed/); assert.equal(s.destination(owner).configured, false);
});
test('disconnect during an OAuth exchange cannot resurrect an account connection', async () => {
  const mock = youtubeProvider(); let release; const wait = new Promise(resolve => { release = resolve; });
  const s = new YouTubeService({ env: testGoogleEnv, fetchFn: async (...args) => { await wait; return mock.fetchFn(...args); } });
  const f = s.start(owner, origin), pending = s.complete(owner, origin, { state: f.state, code: 'code' }); s.forget(owner); release();
  await assert.rejects(pending, /cancelled/); assert.equal(s.status(owner).connected, false);
});
test('logout/session expiry forgets private grants, and explicit disconnect revokes Google permission', async () => {
  let valid = true; const { service: s, log } = await connected({ validSession: () => valid });
  assert.equal((await s.disconnect(owner)).revoked, true); assert.equal(s.status(owner).connected, false); assert.ok(log.some(x => x.url.endsWith('/revoke')));
  const m = await connected({ validSession: () => valid }); valid = false; m.service.prune(); assert.equal(m.service.status(owner).connected, false);
});
test('Render supplies the default callback, while an explicit Pages callback remains supported', () => {
  const render = youtubeConfig({ ...testGoogleEnv, RENDER_EXTERNAL_URL: 'https://mk97-test.onrender.com', YOUTUBE_REDIRECT_URI: '' });
  assert.equal(render.configured, true); assert.equal(render.redirectUri, 'https://mk97-test.onrender.com/youtube-callback.html'); assert.equal(render.callbackMode, 'server');
  const missing = youtubeConfig({ RENDER_EXTERNAL_URL: 'https://mk97-test.onrender.com' });
  assert.equal(missing.configured, false); assert.equal(missing.redirectUri, render.redirectUri); assert.match(missing.error, /client ID/);
  assert.equal(youtubeConfig(testGoogleEnv).callbackMode, 'browser');
  assert.equal(youtubeConfig({ ...testGoogleEnv, RENDER_EXTERNAL_URL: 'https://mk97-test.onrender.com' }).redirectUri, testGoogleEnv.YOUTUBE_REDIRECT_URI);
  assert.equal(youtubeConfig({ ...testGoogleEnv, PUBLIC_URL: 'https://evil.test/path', YOUTUBE_REDIRECT_URI: '' }).configured, false);
});
test('server callback completes without a popup opener, preserving the session owner and single-use state', async () => {
  const mock = youtubeProvider(), cloudOrigin = 'https://mk97-test.onrender.com';
  const s = new YouTubeService({ env: { ...testGoogleEnv, RENDER_EXTERNAL_URL: cloudOrigin, YOUTUBE_REDIRECT_URI: '' }, fetchFn: mock.fetchFn });
  const flow = s.start(owner, cloudOrigin); assert.equal(flow.callbackMode, 'server');
  const result = await s.callback({ state: flow.state, code: 'synthetic-once' });
  assert.equal(result.connected, true); assert.equal(result.authorization.state, flow.state); assert.equal(result.authorization.status, 'connected');
  assert.equal(s.status('different-owner').connected, false); assert.equal(s.status('different-owner').authorization, null);
  await assert.rejects(s.callback({ state: flow.state, code: 'synthetic-again' }), /expired/);
  for (const secret of ['private-access-token', 'private-refresh-token', testGoogleEnv.GOOGLE_CLIENT_SECRET]) assert.equal(JSON.stringify(result).includes(secret), false);
});
test('denied, cancelled, expired and foreign-origin callbacks cannot connect a cloud session', async () => {
  let valid = true, clock = now; const mock = youtubeProvider(), cloudOrigin = 'https://mk97-test.onrender.com';
  const s = new YouTubeService({ env: { ...testGoogleEnv, RENDER_EXTERNAL_URL: cloudOrigin, YOUTUBE_REDIRECT_URI: '' }, fetchFn: mock.fetchFn, now: () => clock, validSession: () => valid });
  assert.throws(() => s.start(owner, origin), /callback origin/);
  const denied = s.start(owner, cloudOrigin); await assert.rejects(s.callback({ state: denied.state, error: 'untrusted-provider-secret' }), /cancelled/);
  assert.equal(s.status(owner).authorization.status, 'failed'); assert.equal(JSON.stringify(s.status(owner)).includes('untrusted-provider-secret'), false);
  const cancelled = s.start(owner, cloudOrigin); s.cancelAuth(owner); await assert.rejects(s.callback({ state: cancelled.state, code: 'late' }), /expired/);
  const expired = s.start(owner, cloudOrigin); clock += 300001; await assert.rejects(s.callback({ state: expired.state, code: 'late' }), /expired/);
  const revoked = s.start(owner, cloudOrigin); valid = false; await assert.rejects(s.callback({ state: revoked.state, code: 'late' }), /expired/);
  assert.equal(s.status(owner).connected, false); assert.equal(mock.log.length, 0);
});
test('an incomplete stream creation response is repaired by reading the same stream, without another write', async () => {
  const mock = youtubeProvider();
  const { service: s } = await connected({ fetchFn: async (url, options) => {
    const response = await mock.fetchFn(url, options);
    return new URL(url).pathname.endsWith('/liveStreams') && options.method === 'POST' ? new Response(JSON.stringify({ id: 'stream_test' })) : response;
  } });
  const result = await s.prepare(owner, details); assert.equal(result.broadcast.keyReady, true);
  assert.equal(mock.log.filter(r => new URL(r.url).pathname.endsWith('/liveStreams') && r.method === 'POST').length, 1);
  assert.equal(mock.log.filter(r => new URL(r.url).pathname.endsWith('/liveStreams') && r.method === 'GET').length, 1);
});
test('missing encrypted endpoints can be retried using only reads until the same stream is ready', async () => {
  const mock = youtubeProvider(); let omit = true;
  const { service: s } = await connected({ fetchFn: async (url, options) => {
    const response = await mock.fetchFn(url, options);
    if (!omit || !new URL(url).pathname.endsWith('/liveStreams')) return response;
    const stream = { id: 'stream_test', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: 'fixture' } } };
    return new Response(JSON.stringify(options.method === 'POST' ? stream : { items: [stream] }));
  } });
  await assert.rejects(s.prepare(owner, details), /RTMPS endpoint/); assert.equal(s.status(owner).setup.stage, 'endpoint'); assert.equal(s.status(owner).setup.uncertain, false);
  omit = false; assert.equal((await s.prepare(owner, details)).broadcast.keyReady, true);
  assert.equal(mock.log.filter(r => new URL(r.url).pathname.endsWith('/liveStreams') && r.method === 'POST').length, 1);
});
test('concurrent Go live calls reserve the operation before stream-health checks', async () => {
  const mock = youtubeProvider(); let pause = false, release;
  const wait = new Promise(resolve => { release = resolve; });
  const { service: s } = await connected({ fetchFn: async (url, options) => {
    if (pause && options.method === 'GET') await wait;
    return mock.fetchFn(url, options);
  } });
  await s.prepare(owner, details); pause = true;
  const first = s.transition(owner, 'live'); await assert.rejects(s.transition(owner, 'live'), /Finish creating/);
  assert.throws(() => s.resetSetup(owner), /operation/); release();
  assert.equal((await first).broadcast.state, 'live'); assert.equal(s.status(owner).busy, false);
  assert.equal(mock.log.filter(r => new URL(r.url).pathname.endsWith('/transition')).length, 1);
});
test('intermediate YouTube transitions are not repeated and never leave the operation locked', async () => {
  const { service: s, control, log } = await connected(); await s.prepare(owner, details);
  control.broadcastState = 'liveStarting'; const result = await s.transition(owner, 'live');
  assert.equal(result.broadcast.state, 'liveStarting'); assert.equal(result.busy, false); assert.equal(log.filter(r => new URL(r.url).pathname.endsWith('/transition')).length, 0);
  await assert.rejects(s.transition(owner, 'testing'), /state change/); assert.equal(s.status(owner).busy, false);
});
test('a confirmed partial setup keeps its original details for a later retry', async () => {
  let clock = now; const { service: s, control } = await connected({ now: () => clock });
  control.failResource = 'liveBroadcasts'; await assert.rejects(s.prepare(owner, details), /Enable live/);
  const operation = s.status(owner).setup; assert.equal(operation.details.title, details.title);
  clock += 2 * 3600000; control.failResource = ''; assert.equal((await s.prepare(owner, details)).broadcast.keyReady, true);
});
test('saved YouTube setup checkpoints an uncertain write and cannot recreate it after a restart', async () => {
  let persisted;
  const mock=youtubeProvider(), s=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,now:()=>now,saveConnection:async(owner,value)=>{persisted=structuredClone(value);}});
  const flow=s.start(owner,origin);await s.complete(owner,origin,{state:flow.state,code:'fixture'});mock.control.timeoutResource='liveBroadcasts';
  await assert.rejects(s.prepare(owner,details),/could not be confirmed/);assert.equal(persisted.operation.uncertain,true);assert.equal(persisted.operation.stream.id,'stream_test');
  const restored=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,now:()=>now});assert.equal(restored.restorePrivate(owner,persisted),true);
  const count=mock.log.length;await assert.rejects(restored.prepare(owner,details),/previous Google write/);assert.equal(mock.log.length,count);
});
test('unavailable saved storage blocks a new YouTube write before sending it to Google', async () => {
  let blocked=false;const mock=youtubeProvider(),s=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,now:()=>now,saveConnection:async()=>{if(blocked)throw Object.assign(new Error('Saved storage unavailable'),{status:503});}});
  const flow=s.start(owner,origin);await s.complete(owner,origin,{state:flow.state,code:'fixture'});blocked=true;
  await assert.rejects(s.prepare(owner,details),/storage unavailable/);assert.equal(mock.log.filter(v=>v.method==='POST'&&v.url.includes('/liveStreams')).length,0);
});
test('restored YouTube destinations stay disabled until their event and stream binding are freshly checked', async () => {
  const {service:s,control}=await connected();await s.prepare(owner,details);const stored=s.exportPrivate(owner),mock=youtubeProvider();
  const restored=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,now:()=>now});assert.equal(restored.restorePrivate(owner,stored),true);assert.equal(restored.status(owner).broadcast.keyReady,false);assert.equal(restored.destination(owner).configured,false);
  await restored.refresh(owner,true);assert.equal(restored.destination(owner).configured,true);
  const other=new YouTubeService({env:{...testGoogleEnv,GOOGLE_CLIENT_ID:'different-client.apps.googleusercontent.com'},fetchFn:mock.fetchFn});assert.equal(other.restorePrivate(owner,stored),false);assert.equal(other.status(owner).connected,false);
});

test('a grant is not connected before durable saving succeeds and cancellation is rechecked before commit',async()=>{
 const mock=youtubeProvider();let release,waiting;const blocked=new Promise(resolve=>{waiting=resolve;});
 const s=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,now:()=>now,saveConnection:async(owner,value,guard)=>{waiting();await new Promise(resolve=>{release=resolve;});if(!guard())throw new Error('Device sign-in ended');throw new Error('Saved storage unavailable');}});
 const flow=s.start(owner,origin),pending=s.complete(owner,origin,{state:flow.state,code:'fixture'});await blocked;
 assert.equal(s.status(owner).connected,false);s.cancelAuth(owner);release();await assert.rejects(pending,/Device sign-in ended/);assert.equal(s.status(owner).connected,false);
 const failing=new YouTubeService({env:testGoogleEnv,fetchFn:mock.fetchFn,saveConnection:async()=>{throw new Error('Saved storage unavailable');}}),second=failing.start(owner,origin);
 await assert.rejects(failing.complete(owner,origin,{state:second.state,code:'fixture'}),/storage unavailable/);assert.equal(failing.status(owner).connected,false);
});

test('multi-channel 0-sub accounts switch channels cleanly, surface activation URLs, and auto-go-live on active stream', async () => {
  let clock = now;
  const mock = youtubeProvider();
  const s = new YouTubeService({
    env: testGoogleEnv,
    now: () => clock,
    fetchFn: async (url, opts) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/channels')) {
        return new Response(JSON.stringify({
          items: [
            { id: 'ch_main', snippet: { title: 'Main Channel' }, statistics: { subscriberCount: '5000' } },
            { id: 'ch_small', snippet: { title: 'Zero Sub Club' }, statistics: { subscriberCount: '12' } }
          ]
        }), { status: 200 });
      }
      return mock.fetchFn(url, opts);
    }
  });
  const flow = s.start(owner, origin);
  const authRes = await s.complete(owner, origin, { state: flow.state, code: 'ok' });
  assert.equal(authRes.channels.length, 2);
  assert.equal(authRes.channels[1].subscriberCount, 12);

  const switched = await s.selectChannel(owner, 'ch_small');
  assert.equal(switched.channel.id, 'ch_small');
  assert.equal(switched.channel.title, 'Zero Sub Club');
  await assert.rejects(s.selectChannel(owner, 'missing_ch'), /not available/);

  mock.control.failResource = 'liveBroadcasts';
  await assert.rejects(s.prepare(owner, { ...details, autoStart: true }), /0 subscribers allowed/);
  assert.equal(s.status(owner).verificationUrl, 'https://studio.youtube.com/channel/ch_small/livestreaming');

  mock.control.failResource = '';
  const ready = await s.prepare(owner, { ...details, autoStart: true });
  assert.equal(ready.autoStart, true);
  const broadcastReq = JSON.parse(mock.log.find(x => x.url.includes('/liveBroadcasts?') && x.method === 'POST').body);
  assert.equal(broadcastReq.contentDetails.enableAutoStart, true);
  assert.equal(broadcastReq.contentDetails.enableAutoStop, true);
  assert.equal(broadcastReq.contentDetails.enableEmbed, false);
  assert.equal(broadcastReq.contentDetails.monitorStream.enableMonitorStream, false);

  mock.control.streamStatus = 'active';
  clock += 10_000;
  const liveStatus = await s.maybeAutoGoLive(owner);
  assert.equal(liveStatus.broadcast.state, 'live');
  await assert.rejects(s.selectChannel(owner, 'ch_main'), /End the current/);
});

test('0-subscriber channels fall back automatically on embed/autoStart restrictions and reuse existing streams on stream limit', async () => {
  let streamPostAttempts = 0, broadcastPostAttempts = 0;
  const mock = youtubeProvider();
  const s = new YouTubeService({
    env: testGoogleEnv,
    now: () => now,
    fetchFn: async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/liveStreams') && opts.method === 'POST') {
        streamPostAttempts++;
        return new Response(JSON.stringify({ error: { errors: [{ reason: 'liveStreamLimitExceeded' }] } }), { status: 403 });
      }
      if (u.pathname.endsWith('/liveStreams') && (!opts.method || opts.method === 'GET') && u.searchParams.get('mine') === 'true') {
        return new Response(JSON.stringify({
          items: [{
            id: 'stream_test',
            cdn: { ingestionInfo: { rtmpsIngestionAddress: 'rtmps://a.rtmps.youtube.com/live2', streamName: 'reused-stream-key' } },
            status: { streamStatus: 'ready' }
          }]
        }), { status: 200 });
      }
      if (u.pathname.endsWith('/liveBroadcasts') && opts.method === 'POST') {
        broadcastPostAttempts++;
        const payload = JSON.parse(opts.body);
        if (payload.contentDetails?.enableAutoStart === true) {
          return new Response(JSON.stringify({ error: { errors: [{ reason: 'autoStartNotAllowed' }] } }), { status: 403 });
        }
      }
      return mock.fetchFn(url, opts);
    }
  });
  const flow = s.start(owner, origin);
  await s.complete(owner, origin, { state: flow.state, code: 'ok' });
  const ready = await s.prepare(owner, { ...details, autoStart: true });
  assert.equal(ready.broadcast.keyReady, true);
  assert.equal(ready.autoStart, true);
  assert.equal(streamPostAttempts, 1);
  assert.equal(broadcastPostAttempts, 2);
  assert.match(s.destination(owner).url, /reused-stream-key$/);
});
