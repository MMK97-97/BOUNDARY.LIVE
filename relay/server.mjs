import { SIZES, captureProfile, captureReady, programSize } from '../web/capture.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { ScoreService, scoreLines, validateIds, startScorePolling, isMatchResultPublished } from './lib/score.mjs';
import { ScoreStream } from './lib/score-stream.mjs';
import { CricClubsScraper } from './lib/cricclubs.mjs';
import { DESTINATIONS, destinationConfig, findFont, probeEncoder, outputArgs } from './lib/encoder.mjs';
import { constantTimeEquals, SessionStore } from './lib/security.mjs';
import { automationOptions } from './lib/events.mjs';
import { LiveProgram } from './lib/program.mjs';
import { YouTubeService } from './lib/youtube.mjs';
import { cloudConfig } from './lib/cloud.mjs';
import { SessionDestinations } from './lib/destinations.mjs';
import { configuredVault, storageError } from './lib/vault.mjs';
import { TrustedDevices, STUDIO_OWNER } from './lib/trusted-devices.mjs';
import { validatePreferences } from './lib/preferences.mjs';
import { StudioAccount } from './lib/studio-account.mjs';
import { discoverLeagueSchedule, parseLeagueScheduleInput, sortScheduleMatches } from '../web/cricclubs-schedule.mjs';
import { CricClubsLeagueScraper, leagueScheduleReference, parseCricClubsLeagueSchedule } from './lib/cricclubs-schedule-scraper.mjs';
import { validateLeague } from '../web/cricclubs-reference.mjs';
import { ServerLiveAccumulator, createConfiguredMatchStore } from './lib/live-accumulator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../web');
const port = Number(process.env.PORT || 8787), host = process.env.HOST || '127.0.0.1';
const token = process.env.RELAY_TOKEN || '';
if (token.length < 32 || token.includes('REPLACE_WITH')) {
  console.error('Run npm run setup first, or set a random RELAY_TOKEN of at least 32 characters in relay/.env.');
  process.exit(1);
}
const defaultOrigins = ['https://mmk97-97.github.io'];
const configuredOrigins = String(process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
const mergedOrigins = Array.from(new Set([...configuredOrigins, ...defaultOrigins])).join(',');
const { origins, publicOrigin } = cloudConfig({ ...process.env, ALLOWED_ORIGINS: mergedOrigins });
const auth = value => constantTimeEquals(value, token);
const sessions = new SessionStore();
let saved = { vault: null, configured: false, backend: null, message: 'Saved studio storage is not configured. See docs/SAVED_STUDIO.md.' };
try { saved = await configuredVault(process.env); } catch (e) { saved.message = e.message; }
const liveAccumulatorEnabled = process.env.LIVE_ACCUMULATOR_ENABLED !== 'false' && !process.env.SCORE_URL_TEMPLATE;
const matchStore = liveAccumulatorEnabled ? await createConfiguredMatchStore(process.env, saved.vault?.adapter?.pool || null) : null;
const liveAccumulator = liveAccumulatorEnabled ? new ServerLiveAccumulator({
  store: matchStore,
  clubs: String(process.env.LIVE_ACCUMULATOR_CLUBS || '300,1507,157').split(','),
  discoverIntervalMs: Number(process.env.LIVE_ACCUMULATOR_DISCOVER_MS) || 120_000,
  pollIntervalMs: Number(process.env.LIVE_ACCUMULATOR_POLL_MS) || 8_000
}) : null;
const devices = saved.vault ? new TrustedDevices({ vault: saved.vault, secure: Boolean(publicOrigin) }) : null;
const account = saved.vault ? new StudioAccount({vault:saved.vault}) : null;
const ownerOf = identity => identity.owner || identity.id;
const isSavedOwner = owner => Boolean(devices && owner === STUDIO_OWNER);
const validOwner = (owner, origin) => isSavedOwner(owner) ? Boolean(saved.vault.state && origins.has(origin)) : Boolean(sessions.get(owner, origin));
// Same-origin browser GETs can omit Origin. The explicit client-origin header
// keeps their bearer session bound to the same allowed origin as the POST that
// created it. A browser-supplied Origin always takes precedence and must agree.
const originOf = req => req.headers.origin || req.headers['x-mk97-origin'] || 'non-browser';
const allowedOrigin = req => (!req.headers.origin || origins.has(req.headers.origin)) &&
  (!req.headers['x-mk97-origin'] || origins.has(req.headers['x-mk97-origin'])) &&
  (!req.headers.origin || !req.headers['x-mk97-origin'] || req.headers.origin === req.headers['x-mk97-origin']);
const destinations = destinationConfig(process.env);
const youtube = new YouTubeService({ env: process.env, validSession: validOwner,
  validFlow: (id, origin) => { const session = sessions.get(id, origin); return Boolean(session && (!session.deviceId || devices?.valid(session.deviceId))); },
  saveConnection: async (owner, value, guard) => { if (isSavedOwner(owner)) await saved.vault.mutate(state => {
    if (guard && !guard()) throw Object.assign(new Error('Device sign-in ended before the connection could be saved.'), {status:401});
    state.profile.youtube = value;
  }); } });
const manualDestinations = new SessionDestinations({ validSession: validOwner });
const destinationFor = owner => {
  const configured = { ...destinations, ...manualDestinations.get(owner) };
  const ytAccount = youtube.destination(owner);
  return { ...configured, youtube: (ytAccount?.configured ? ytAccount : configured.youtube) || ytAccount };
};
const font = findFont(process.env.FONT_FILE), binary = process.env.FFMPEG_PATH || 'ffmpeg';
const encoder = probeEncoder(binary, font);
const scores = new ScoreService({ template: process.env.SCORE_URL_TEMPLATE, headerName: process.env.SCORE_HEADER_NAME,
  headerValue: process.env.SCORE_HEADER_VALUE, pollSeconds: process.env.SCORE_POLL_SECONDS,
  scorecardScraper: process.env.CRICCLUBS_SCORECARD_ENABLED === 'false' ? null : new CricClubsScraper(),
  scorecardClubId: process.env.CRICCLUBS_CLUB_ID || '300', scorecardLeague: process.env.CRICCLUBS_LEAGUE || 'FWCWL', liveAccumulator });
const leagueScraper = process.env.CRICCLUBS_SCORECARD_ENABLED === 'false' ? null : new CricClubsLeagueScraper();
let active = null;
const parsedAutoEndGrace = Number(process.env.MATCH_END_GRACE_MS);
const AUTO_END_DELAY_MS = process.env.MATCH_END_GRACE_MS !== undefined && Number.isFinite(parsedAutoEndGrace) ? Math.max(0, Math.min(120000, parsedAutoEndGrace)) : 20000;
const parsedIdleTimeout = Number(process.env.CAMERA_IDLE_TIMEOUT_MS);
const CAMERA_IDLE_TIMEOUT_MS = process.env.CAMERA_IDLE_TIMEOUT_MS !== undefined && Number.isFinite(parsedIdleTimeout) ? Math.max(15000, Math.min(180000, parsedIdleTimeout)) : 90000;
const scoreStream = new ScoreStream({ snapshot: () => scores.snapshot(), validSession: (id, origin) => {
  const session = sessions.get(id, origin); return Boolean(session && (!session.deviceId || devices?.valid(session.deviceId)));
} });
scores.subscribe(snapshot => { scoreStream.publish(snapshot); updateOverlay(); });
let sharedLoaded = false, sharedLoading = null, savedWarning = null;
async function hydrateSavedStudio(origin) {
  if (sharedLoaded) return;
  if (!sharedLoading) sharedLoading = (async () => {
    await saved.vault.ready(); const profile = saved.vault.snapshot().profile;
    try { manualDestinations.restorePrivate(STUDIO_OWNER, origin, profile.destinations); }
    catch { savedWarning = 'A saved destination needs to be entered again. Its stored configuration was not accepted.'; }
    try {
      if (youtube.restorePrivate(STUDIO_OWNER, profile.youtube)) { try { await youtube.refresh(STUDIO_OWNER, true); } catch (e) { if (e?.status === 401) { try { await youtube.disconnect(STUDIO_OWNER); } catch { youtube.forget(STUDIO_OWNER); } } } }
      else if (profile.youtube) savedWarning = 'The saved YouTube connection needs reconnecting because its Google client or website origin changed.';
    } catch { savedWarning = 'The saved YouTube setup needs to be reconnected. Review its existing event in YouTube Studio.'; }
    if (!scores.ids && profile.preferences?.match) { const match = profile.preferences.match; try { scores.select(match.clubId, match.matchId, match.league, { allowScheduled: true }); } catch {} }
    sharedLoaded = true;
  })().finally(() => { sharedLoading = null; });
  await sharedLoading;
}
function savedOriginAllowed(req) {
  const origin = originOf(req);
  return origins.has(origin);
}
async function requireSaved(req) {
  if (!devices) throw storageError(saved.message);
  if (!savedOriginAllowed(req)) throw Object.assign(new Error('Open the hosted MK97 app directly to use remembered devices. Its cookies stay on that website.'), { status: 403 });
  await saved.vault.ready();
}
async function savePreferences(owner, values) {
  if (!isSavedOwner(owner)) return;
  const next = validatePreferences(values);
  await saved.vault.mutate(state => { state.profile.preferences = { ...state.profile.preferences, ...next }; });
}
function revokeDeviceSessions(id) {
  for (const sessionId of sessions.revokeDevice(id)) {
    scoreStream.closeSession(sessionId); youtube.forgetBinding(sessionId);
    if (active?.sessionId === sessionId) finish(active, false);
  }
}
async function accountIdentity(req,res,proof) {
  for(const id of proof.revoked||[])revokeDeviceSessions(id);
  if(proof.clearTemporary||proof.revoked)for(const session of [...sessions.sessions.values()])if(!session.deviceId){
    youtube.forget(session.id);manualDestinations.forget(session.id);scoreStream.closeSession(session.id);sessions.revoke(session.id);
    if(active?.sessionId===session.id)finish(active,false);
  }
  const device=await devices.remember(req.accountDeviceName,req.headers.cookie,account.guard(proof),true);
  if(device.evictedDeviceId)revokeDeviceSessions(device.evictedDeviceId);
  const session=sessions.create(originOf(req),device);await hydrateSavedStudio(originOf(req));
  if(device.cookie)res.setHeader('Set-Cookie',device.cookie);
  return {sessionToken:session.id,expiresAt:session.expires,remembered:true,deviceExpiresAt:device.expires,deviceReplaced:Boolean(device.evictedDeviceId)};
}
const attempts = new Map();
const failures = new Map();
let globalFailures = { start: 0, count: 0 };
function evictIfFull(map, max = 1000) {
  if (map.size < max) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}
function authRateLimited(req) {
  const now = Date.now(), key = req.socket.remoteAddress || 'local', bucket = failures.get(key);
  if (bucket && now - bucket.start < 60000 && bucket.count > 8) return true;
  if (now - globalFailures.start < 60000 && globalFailures.count > 24) return true;
  return false;
}
function failedAuth(req) {
  const key = req.socket.remoteAddress || 'local', now = Date.now(), old = failures.get(key);
  evictIfFull(failures);
  const bucket = old && now - old.start < 60000 ? old : { start: now, count: 0 };
  bucket.count++; failures.set(key, bucket);
  if (now - globalFailures.start >= 60000) globalFailures = { start: now, count: 0 };
  globalFailures.count++;
  return bucket.count > 8 || globalFailures.count > 24;
}
function rateLimited(req) {
  const key = req.socket.remoteAddress || 'local', now = Date.now();
  evictIfFull(attempts);
  const old = attempts.get(key);
  const bucket = old && now - old.start < 60000 ? old : { start: now, count: 0 };
  bucket.count++; attempts.set(key, bucket);
  return bucket.count > 180;
}
function safeJsonParse(raw) {
  return JSON.parse(raw, (key, value) => (key === '__proto__' || key === 'constructor' || key === 'prototype') ? undefined : value);
}
const contentTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.md': 'text/plain' };
async function body(req, limit = 4096) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('Request too large.'); chunks.push(c); }
  return safeJsonParse(Buffer.concat(chunks).toString() || '{}');
}
function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache' });
  res.end(JSON.stringify(payload));
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), hid=(), accelerometer=(self), gyroscope=(self), magnetometer=(), ambient-light-sensor=(), interest-cohort=(), browsing-topics=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; frame-src 'none'; connect-src 'self' https: wss: http://localhost:8787 http://127.0.0.1:8787 ws://localhost:8787 ws://127.0.0.1:8787; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (!allowedOrigin(req)) return json(res, 403, { error: 'Origin not allowed. Add this website’s exact origin to ALLOWED_ORIGINS or configure PUBLIC_URL.' });
  if (req.headers.origin) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); res.setHeader('Vary', 'Origin'); }
  if (req.headers.origin && req.headers['access-control-request-private-network'] === 'true') res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-MK97-Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return json(res, 400, { error: 'Invalid URL.' }); }
  // Google redirects here without a relay bearer token. The one-use state, PKCE
  // verifier and live owner session are checked by YouTubeService. The popup
  // receives only a fixed result; the original tab reads its private status.
  if (req.method === 'GET' && url.pathname === '/youtube-callback.html' && youtube.config.callbackMode === 'server' &&
    (url.searchParams.has('state') || url.searchParams.has('code') || url.searchParams.has('error'))) {
    let result = 'failed';
    try {
      if (rateLimited(req)) throw new Error('Callback rate limited.');
      const state = url.searchParams.get('state'), code = url.searchParams.get('code'), denied = url.searchParams.get('error');
      if (url.searchParams.getAll('state').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state || '') ||
        url.searchParams.getAll('code').length > 1 || url.searchParams.getAll('error').length > 1 ||
        Boolean(code) === Boolean(denied) || code && code.length > 4096) throw new Error('Invalid callback.');
      await youtube.callback({ state, ...(denied ? { error: 'denied' } : { code }) }); result = 'connected';
    } catch { /* No provider errors, credentials or codes are rendered or redirected. */ }
    res.writeHead(303, { Location: '/youtube-callback.html?result=' + result, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (url.pathname === '/health') return json(res, 200, { ok: true, name: 'MK97 relay' });
  if (req.method === 'GET' && url.pathname === '/build.json') return json(res, 200, { name: 'MK97', version: '1.9.0', build: 'v76', commit: process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || 'v76' });
  if (req.method === 'GET' && url.pathname === '/api/public-config') return json(res, 200, {
    product: 'mk97', version: '1.9.0', sameOrigin: Boolean(publicOrigin), studioUrl: publicOrigin, mode: publicOrigin ? 'cloud' : 'self-hosted',
    privacy: { telemetry: false, analytics: false, tracking: false, mediaRetention: 'none' },
    savedStudio: { configured: saved.configured, backend: saved.backend, message: saved.message, rememberDays: 30 },
    liveAccumulator: { enabled: Boolean(liveAccumulator), backend: matchStore?.backend || null, clubs: liveAccumulator?.clubs || [] }
  });
  if (req.method === 'GET' && url.pathname === '/api/live-accumulator/status') {
    if (rateLimited(req)) return json(res, 429, { error: 'Too many requests. Try again in a minute.' });
    return json(res, 200, liveAccumulator ? liveAccumulator.status() : { enabled: false, running: false, backend: null, clubs: [], activeLiveWatches: [], storedMatches: 0, totalPolls: 0 });
  }
  if (req.method === 'GET' && url.pathname === '/api/score/accumulated') {
    if (rateLimited(req)) return json(res, 429, { error: 'Too many requests. Try again in a minute.' });
    try {
      const ids = validateIds(url.searchParams.get('clubId'), url.searchParams.get('matchId'));
      if (!liveAccumulator) return json(res, 200, { ok: true, enabled: false, found: false, record: null });
      if (url.searchParams.get('watch') === '1' && liveAccumulator.clubs.includes(ids.clubId)) {
        liveAccumulator.watchMatch({ clubId: ids.clubId, matchId: ids.matchId });
        liveAccumulator.pollWatchedOnce().catch(() => {});
      }
      const record = await liveAccumulator.getAccumulatedViewAsync(ids.clubId, ids.matchId);
      return json(res, 200, { ok: true, enabled: true, found: Boolean(record), record });
    } catch (e) { return json(res, 400, { error: e.message.slice(0, 200) }); }
  }
  if (url.pathname.startsWith('/api/')) {
    if (rateLimited(req)) return json(res, 429, { error: 'Too many requests. Try again in a minute.' });
    const bearer = req.headers.authorization?.replace(/^Bearer /, '');
    if(url.pathname==='/api/account/status'&&req.method==='GET') {
      try{await requireSaved(req);return json(res,200,account.status());}
      catch(e){return json(res,e.status||400,{error:e.message});}
    }
    if(req.method==='POST'&&['/api/account/login','/api/account/register','/api/account/recover'].includes(url.pathname)) {
      try {
        await requireSaved(req);
        if(authRateLimited(req))return json(res,429,{error:'Sign-in temporarily limited. Wait one minute.'});
        const value=await body(req,8192);
        if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(new Error('Send account details as a JSON object.'),{status:400});
        req.accountDeviceName=value.deviceName;
        let proof;
        if(url.pathname.endsWith('/login'))proof=await account.login(value.email,value.password);
        else {
          if(active)throw Object.assign(new Error('Stop the camera upload before creating or recovering the studio account.'),{status:409});
          const operator=sessions.get(bearer,originOf(req));
          const ownerSession=operator&&(!operator.deviceId||devices.valid(operator.deviceId));
          if(!auth(bearer)&&(!url.pathname.endsWith('/register')||!ownerSession))throw Object.assign(new Error('Use your studio token once to authorize account setup or recovery.'),{status:401});
          if(url.pathname.endsWith('/recover'))proof=await account.reset(value.email,value.password);
          else {
            const importProfile=operator&&ownerOf(operator)!==STUDIO_OWNER?{destinations:manualDestinations.exportPrivate(operator.id),youtube:youtube.exportPrivate(operator.id)}:null;
            proof=await account.register(value.email,value.password,importProfile);proof.clearTemporary=true;sharedLoaded=false;
          }
        }
        return json(res,200,await accountIdentity(req,res,proof));
      }catch(e){if(e.status===401)failedAuth(req);return json(res,e.status||400,{error:e.message});}
    }
    if (req.method === 'POST' && ['/api/device/restore', '/api/device/link'].includes(url.pathname)) {
      try {
        await requireSaved(req);
        if (authRateLimited(req)) return json(res, 429, { error: 'Device sign-in temporarily limited. Wait one minute.' });
        const value = await body(req);
        const device = url.pathname.endsWith('/link') ? await devices.link(value.code, value.deviceName) : await devices.authenticate(req.headers.cookie);
        if (!device) { res.setHeader('Set-Cookie', devices.clearCookie()); return json(res, 200, { remembered: false }); }
        const session = sessions.create(originOf(req), device); await hydrateSavedStudio(originOf(req));
        if (device.cookie) res.setHeader('Set-Cookie', device.cookie);
        return json(res, 200, { sessionToken: session.id, expiresAt: session.expires, remembered: true, deviceExpiresAt: device.expires });
      } catch (e) { if (e.status === 401) failedAuth(req); return json(res, e.status || 400, { error: e.message }); }
    }
    if (req.method === 'POST' && url.pathname === '/api/session') {
      if (authRateLimited(req)) return json(res, 429, { error: 'Authentication temporarily limited. Wait one minute.' });
      if (!auth(bearer)) return json(res, failedAuth(req) ? 429 : 401, { error: 'Relay token is incorrect.' });
      try {
        const value = await body(req);
        let device = null;
        if (value.remember === true) { await requireSaved(req); device = await devices.remember(value.deviceName, req.headers.cookie); }
        const session = sessions.create(originOf(req), device || {});
        if (device) { await hydrateSavedStudio(originOf(req)); if (device.cookie) res.setHeader('Set-Cookie', device.cookie); }
        return json(res, 201, { sessionToken: session.id, expiresAt: session.expires, remembered: Boolean(device), ...(device ? { deviceExpiresAt: device.expires } : {}) });
      } catch (e) { return json(res, e.status || 400, { error: e.message }); }
    }
    const authenticated = sessions.get(bearer, originOf(req));
    if (!authenticated || authenticated.deviceId && !devices?.valid(authenticated.deviceId)) return json(res, 401, { code: 'SESSION_REQUIRED', error: 'Session expired or device was signed out. Reconnect the studio.' });
    try {
      const owner = ownerOf(authenticated);
      if(req.method==='POST'&&url.pathname==='/api/account/password') {
        await requireSaved(req);if(!isSavedOwner(owner))throw Object.assign(new Error('Sign in to the saved studio first.'),{status:403});
        if(active)throw Object.assign(new Error('Stop the camera upload before changing your account password.'),{status:409});
        const value=await body(req,8192);
        if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(new Error('Send account details as a JSON object.'),{status:400});
        req.accountDeviceName=value.deviceName;
        const proof=await account.change(value.currentPassword,value.password);return json(res,200,await accountIdentity(req,res,proof));
      }
      if (req.method === 'GET' && url.pathname === '/api/devices') {
        if (!isSavedOwner(owner)) return json(res, 200, { remembered: false, devices: [] });
        return json(res, 200, devices.status(authenticated.deviceId));
      }
      if (req.method === 'POST' && url.pathname === '/api/devices/pair') {
        await requireSaved(req); if (!isSavedOwner(owner)) throw Object.assign(new Error('Connect with Remember this device enabled first.'), { status: 409 });
        return json(res, 201, await devices.pairing(authenticated.deviceId));
      }
      if (req.method === 'POST' && url.pathname === '/api/devices/revoke') {
        await requireSaved(req); if (!isSavedOwner(owner)) throw Object.assign(new Error('A remembered device is required.'), { status: 403 });
        const value = await body(req); await devices.remove(value.deviceId); revokeDeviceSessions(value.deviceId);
        if (value.deviceId === authenticated.deviceId) res.setHeader('Set-Cookie', devices.clearCookie());
        return json(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/preferences') {
        if (!isSavedOwner(owner)) throw Object.assign(new Error('Connect a saved studio to sync preferences.'), { status: 409 });
        await savePreferences(owner, await body(req)); return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/info') return json(res, 200, {
        name: 'MK97 relay', version: '1.9.0', encoder, busy: Boolean(active), ownUpload: active?.sessionId === authenticated.id, mode: publicOrigin ? 'cloud' : 'self-hosted', youtube: youtube.status(owner),
        savedStudio: { configured: saved.configured, remembered: isSavedOwner(owner), message: saved.message, warning: savedWarning,
          ...(isSavedOwner(owner) ? { device: devices.status(authenticated.deviceId), preferences: saved.vault.snapshot().profile.preferences,account:account.status(true) } : {}) },
        destinations: DESTINATIONS.map(id => ({ id, configured: destinationFor(owner)[id].configured, error: destinationFor(owner)[id].error,
          mode: id === 'youtube' && youtube.connections.has(owner) ? 'account' : manualDestinations.get(owner)[id] ? isSavedOwner(owner) ? 'saved' : 'session' : 'manual',
          resolution: id === 'instagram' ? (Number(process.env.INSTAGRAM_HEIGHT) === 1920 ? '1080 × 1920' : '720 × 1280') : '1920 × 1080' })),
        pollSeconds: scores.pollMs / 1000, scoreSource: process.env.SCORE_URL_TEMPLATE ? 'configured-feed' : 'cricclubs'
      });
      if (req.method === 'POST' && ['/api/destination', '/api/destination/clear'].includes(url.pathname)) {
        if (active?.owner === owner) return json(res, 409, { error: 'Stop this studio’s camera upload before changing destinations.' });
        const value = await body(req, 8192);
        if (value?.id === 'youtube' && youtube.connections.has(owner) && youtube.destination(owner)?.configured) {
          return json(res, 409, { error: 'Disconnect the YouTube account in YouTube live controls before setting a manual stream key.' });
        }
        if (value?.id === 'youtube' && youtube.connections.has(owner) && !youtube.destination(owner)?.configured) { try { await youtube.disconnect(owner); } catch { youtube.forget(owner); } }
        if (value?.id === 'youtube' && youtube.authorizing(owner)) {
          youtube.cancelAuth(owner);
        }
        let result;
        if (isSavedOwner(owner)) {
          const candidate = new SessionDestinations({validSession:()=>true});
          result = url.pathname.endsWith('/clear') ? candidate.clear(owner, value?.id) : candidate.set(owner, originOf(req), value);
          const record = candidate.exportPrivate(owner)[value.id];
          await saved.vault.mutate(state => { if(record) state.profile.destinations[value.id] = record; else delete state.profile.destinations[value.id]; });
          manualDestinations.forget(owner); manualDestinations.restorePrivate(owner, originOf(req), saved.vault.snapshot().profile.destinations);
        } else result = url.pathname.endsWith('/clear') ? manualDestinations.clear(owner, value?.id) : manualDestinations.set(owner, originOf(req), value);
        return json(res, 200, result);
      }
      if (url.pathname.startsWith('/api/youtube/')) {
        const stopEditing = () => { if (active?.owner === owner) throw Object.assign(new Error('Stop camera upload before changing the connected YouTube account or setup.'), { status: 409 }); };
        if (req.method === 'GET' && url.pathname === '/api/youtube/status') { try { return json(res, 200, await youtube.refresh(owner, url.searchParams.get('refresh') === '1')); } catch (e) { if (e?.status === 401 && (!active || active.owner !== owner)) { try { await youtube.disconnect(owner); } catch { youtube.forget(owner); } return json(res, 200, youtube.status(owner)); } throw e; } }
        if (req.method === 'POST' && url.pathname === '/api/youtube/auth/start') { stopEditing(); return json(res, 201, youtube.start(owner, originOf(req), authenticated.id)); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/auth/cancel') { stopEditing(); return json(res, 200, youtube.cancelAuth(owner)); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/auth/complete') { stopEditing(); return json(res, 200, await youtube.complete(owner, originOf(req), await body(req, 8192))); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/setup') { stopEditing(); return json(res, 201, await youtube.prepare(owner, await body(req, 16384))); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/channel') { stopEditing(); const value = await body(req); return json(res, 200, await youtube.selectChannel(owner, value.channelId)); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/reset') { stopEditing(); try { await youtube.refresh(owner, true); } catch (e) { if (e?.status !== 401) throw e; } const result = youtube.resetSetup(owner); await youtube.persist(owner); return json(res, 200, result); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/disconnect') { stopEditing(); return json(res, 200, await youtube.disconnect(owner)); }
        if (req.method === 'POST' && url.pathname === '/api/youtube/transition') {
          const value = await body(req), result = await youtube.transition(owner, value.state);
          if (value.state === 'complete' && active?.owner === owner) {
            const out = active.outputs.get('youtube');
            if (out) { out.failed = true; out.process.stdin.end(); const closeOutput = setTimeout(() => { if (out.process.exitCode === null) out.process.kill(); }, 2000); closeOutput.unref(); send(active.ws, { type: 'destination', id: 'youtube', state: 'ended', message: 'YouTube broadcast ended.' }); }
            if ([...active.outputs.values()].every(o => o.failed)) finish(active, true);
          }
          return json(res, 200, result);
        }
        return json(res, 404, { error: 'Unknown YouTube endpoint.' });
      }
      if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/api/league/schedule') {
        const input = req.method === 'POST' ? await body(req, 65536) : Object.fromEntries(url.searchParams.entries());
        const ids = validateIds(input.clubId || '300', '1');
        const league = validateLeague(input.league) || scores.leagues.get(ids.clubId) || 'FWCWL';
        const force = Boolean(input.force === true || input.force === '1' || input.refresh === '1');
        const result = await discoverLeagueSchedule({ clubId: ids.clubId, league, limit: Number(input.limit) || 30, fetchFn: fetch, force });
        const ref = leagueScheduleReference({ clubId: ids.clubId, league });
        let scheduleScrape = { state: 'disabled', leagueUrl: ref.fixturesUrl };
        if (leagueScraper) {
          try {
            const scraped = await leagueScraper.scrape(ref, { force });
            const merged = new Map();
            for (const m of scraped.matches) merged.set(`${m.clubId}:${m.matchId}`, m);
            for (const m of result.matches) {
              const k = `${m.clubId}:${m.matchId}`;
              const prev = merged.get(k);
              merged.set(k, prev ? { ...prev, ...m, date: m.date || prev.date || '', ground: m.ground || prev.ground || '', series: m.series || prev.series || '' } : m);
            }
            result.matches = sortScheduleMatches([...merged.values()]);
            scheduleScrape = { state: 'ok', count: scraped.counts.total, scheduledCount: scraped.counts.scheduled, leagueUrl: ref.fixturesUrl, scrapedAt: scraped.fetchedAt };
          } catch (err) {
            scheduleScrape = { state: err?.code === 'ACCESS_BLOCKED' || err?.code === 'ROBOTS_DENIED' ? 'blocked' : 'error', code: err?.code || 'SCRAPE_FAILED', message: err?.message || 'League schedule HTML could not be scraped.', leagueUrl: ref.fixturesUrl };
          }
        }
        return json(res, 200, { ...result, leagueUrl: ref.fixturesUrl, scheduleScrape });
      }
      if (req.method === 'POST' && url.pathname === '/api/league/schedule/import') {
        const input = await body(req, 2_097_152);
        const ids = validateIds(input.clubId || '300', '1');
        const league = validateLeague(input.league) || scores.leagues.get(ids.clubId) || 'FWCWL';
        const ref = leagueScheduleReference({ clubId: ids.clubId, league });
        const raw = String(input.html ?? input.text ?? '');
        let matches;
        try {
          matches = parseCricClubsLeagueSchedule(raw, ref).matches;
        } catch (err) {
          if (['ACCESS_BLOCKED', 'TOO_LARGE', 'WRONG_LEAGUE'].includes(err?.code)) throw err;
          matches = parseLeagueScheduleInput(raw, { clubId: ids.clubId, league });
        }
        const counts = { total: matches.length, live: matches.filter(m => m.status === 'live').length, scheduled: matches.filter(m => m.status === 'scheduled').length, complete: matches.filter(m => m.status === 'complete').length };
        return json(res, 200, { ok: true, clubId: ids.clubId, league, leagueUrl: ref.fixturesUrl, matches, counts });
      }
      if (req.method === 'GET' && url.pathname === '/api/score') return json(res, 200, scores.snapshot());
      if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/api/score/full-match') {
        const input = req.method === 'POST' ? await body(req, 65536).catch(() => ({})) : Object.fromEntries(url.searchParams.entries());
        const force = Boolean(input.force === true || input.force === '1' || req.method === 'POST');
        const includeHtml = input.includeHtml !== false && input.includeHtml !== '0';
        const result = await scores.scrapeFullMatch({ force, includeHtml }); updateOverlay();
        return json(res, 200, { ok: true, ...result });
      }
      if (req.method === 'POST' && url.pathname === '/api/score/scrape') {
        const result = await scores.scrapeScorecard({ force: true }); updateOverlay();
        return json(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/score/scorecard') {
        const result = scores.importScorecard(await body(req, 2_097_152)); updateOverlay();
        return json(res, 200, result);
      }
      if (req.method === 'GET' && url.pathname === '/api/score/stream') {
        if (url.searchParams.getAll('clubId').length !== 1 || url.searchParams.getAll('matchId').length !== 1) throw new Error('Provide one Club ID and Match ID.');
        scoreStream.open(req, res, authenticated.id, originOf(req), { clubId: url.searchParams.get('clubId'), matchId: url.searchParams.get('matchId') });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/graphics') return json(res, 200, active?.sessionId === authenticated.id && active.program ? active.program.snapshot() : { cards: null, current: null });
      if (req.method === 'POST' && url.pathname === '/api/network-test') {
        const started = Date.now();
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 262144) throw Object.assign(new Error('Network test payload exceeds 256 KB limit.'), { status: 413 });
        }
        return json(res, 200, { ok: true, bytes, serverMs: Math.max(0, Date.now() - started) });
      }
      if (req.method === 'POST' && url.pathname === '/api/ticket') return json(res, 201, { ticket: sessions.ticket(authenticated.id, originOf(req)) });
      if (req.method === 'POST' && url.pathname === '/api/logout') {
        if (authenticated.deviceId) { await devices.remove(authenticated.deviceId); res.setHeader('Set-Cookie', devices.clearCookie()); revokeDeviceSessions(authenticated.deviceId); }
        else { youtube.forget(owner); manualDestinations.forget(owner); }
        youtube.forgetBinding(authenticated.id);
        sessions.revoke(authenticated.id);
        scoreStream.closeSession(authenticated.id);
        if (active?.sessionId === authenticated.id) finish(active, false);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/live-accumulator/watch') {
        if (!liveAccumulator) return json(res, 503, { error: 'Server live scorecard accumulator is disabled on this relay.' });
        const input = await body(req, 8192);
        const watched = liveAccumulator.watchMatch({ clubId: input.clubId, matchId: input.matchId, league: input.league || '' });
        liveAccumulator.pollWatchedOnce().catch(() => {});
        return json(res, 200, { ...watched, status: liveAccumulator.status() });
      }
      if (req.method === 'POST' && url.pathname === '/api/match') {
        if (active && active.owner !== owner) return json(res, 409, { error: 'Another studio owns the active stream.' });
        const data = await body(req);
        if (active && (String(data.clubId) !== scores.ids?.clubId || String(data.matchId) !== scores.ids?.matchId || data.league != null && data.league !== scores.league)) return json(res, 409, { error: 'Stop the active camera upload before changing matches or leagues.' });
        scores.select(data.clubId, data.matchId, data.league, { allowScheduled: Boolean(data.allowScheduled), scheduleHint: data.scheduleHint });
        if (liveAccumulator && scores.ids) liveAccumulator.watchMatch({ ...scores.ids, league: scores.league || '' });
        await savePreferences(owner, { match: { ...scores.ids, ...(scores.league ? {league:scores.league} : {}) } });
        const result = await scores.refresh(); updateOverlay();
        return json(res, result.score ? 200 : 502, result);
      }
      return json(res, 404, { error: 'Unknown endpoint.' });
    } catch (e) { return json(res, Number.isInteger(e.status) && e.status >= 400 && e.status <= 599 ? e.status : 400, { error: e.message.slice(0, 240) }); }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed.' });
  try {
    const pathname = decodeURIComponent(url.pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': `${contentTypes[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`,
      'Cache-Control': url.pathname === '/youtube-callback.html' ? 'no-store' : 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch { json(res, 404, { error: 'Not found.' }); }
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024, perMessageDeflate: false });
server.headersTimeout = 15000; server.requestTimeout = 30000; server.maxHeadersCount = 128; server.maxConnections = 64;
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ingest' || !allowedOrigin(req) || rateLimited(req) || wss.clients.size >= 8) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
function send(ws, message) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); }
function writeText(dir, name, text) {
  // Same-directory rename keeps FFmpeg reloads atomic, including on Windows.
  const next = path.join(dir, name + '.next'); fs.writeFileSync(next, text, 'utf8'); fs.renameSync(next, path.join(dir, name));
}
function maybeAutoEnd(score) {
  const session = active;
  if (!session || !session.ready || session.ending || !session.autoEndOnResult || session.startedMatchComplete || session.autoEndCancelled || session.autoEndTriggered || session.autoEndTimer) return;
  if (!isMatchResultPublished(score)) return;
  session.autoEndTriggered = true;
  const result = score.result;
  const countdownSeconds = Math.max(0, Math.round(AUTO_END_DELAY_MS / 1000));
  if (session.program?.showOverlay) { try { session.program.cards('summary'); } catch {} }
  send(session.ws, {
    type: 'match_ended',
    result,
    countdownSeconds,
    delayMs: AUTO_END_DELAY_MS,
    message: countdownSeconds > 0
      ? `Match ended on CricClubs (${result}). Ending stream in ${countdownSeconds}s…`
      : `Match ended on CricClubs (${result}). Ending stream now…`
  });
  session.autoEndTimer = setTimeout(async () => {
    session.autoEndTimer = null;
    if (active !== session || session.ending || session.autoEndCancelled) return;
    session.stopReason = 'match_ended';
    session.stopResult = result;
    if (session.outputs.has('youtube') && youtube.connections.get(session.owner)?.ready) {
      const ytBroadcast = youtube.status(session.owner)?.broadcast;
      if (ytBroadcast && !['complete', 'revoked'].includes(ytBroadcast.state)) {
        try {
          await youtube.transition(session.owner, 'complete');
          send(session.ws, { type: 'destination', id: 'youtube', state: 'ended', message: 'YouTube broadcast ended automatically after match result.' });
        } catch {}
      }
    }
    if (active !== session || session.ending || session.autoEndCancelled) return;
    finish(session, true);
  }, AUTO_END_DELAY_MS);
  session.autoEndTimer.unref?.();
}
function updateOverlay() {
  if (!active || active.ending || !fs.existsSync(active.dir)) return false;
  const selected = active.match, current = scores.snapshot();
  const score = selected && selected.clubId === current.ids?.clubId && selected.matchId === current.ids?.matchId ? current.score : null;
  if (active.program) { active.program.setScore(score); maybeAutoEnd(score); return true; }
  const [main, detail] = scoreLines(score);
  try {
    writeText(active.dir, 'score-main.txt', main); writeText(active.dir, 'score-detail.txt', detail);
    if (active.overlayWarning) send(active.ws, { type: 'warning', message: 'Score overlay updates recovered.' });
    active.overlayWarning = false; maybeAutoEnd(score); return true;
  } catch {
    if (!active.overlayWarning) send(active.ws, { type: 'warning', message: 'Score overlay text could not be updated on the server. Last video overlay may be delayed; check server storage.' });
    active.overlayWarning = true; maybeAutoEnd(score); return false;
  }
}
function redactStreamUrls(text) {
  return String(text || '')
    .replace(/(rtmps?:\/\/[^\s'"]+\/)[^\s'"]+/gi, '$1[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/([?&](?:token|key|secret|code|password|access_token|refresh_token)=)[^&\s'"]+/gi, '$1[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
}
function friendlyFailure(stderr) {
  if (/401|403|Unauthorized|Server error|Authentication/i.test(stderr)) return 'Platform rejected the connection. Check the current server URL, key and live eligibility.';
  if (/Connection refused|Connection timed out|Network|resolve|timed out/i.test(stderr)) return 'Could not reach the platform. Check server connectivity and the platform address.';
  return 'Output stopped. Check the platform preview, current stream key and relay setup.';
}
function run(ws, message, identity) {
  if (active) throw new Error('Relay is already streaming. Stop the other session first.');
  if (!encoder.ready) throw new Error(encoder.error);
  if (!Array.isArray(message.destinations) || !message.destinations.length || message.destinations.length > 3) throw new Error('Select at least one destination.');
  const chosen = [...new Set(message.destinations)];
  const owner = ownerOf(identity), resolved = destinationFor(owner);
  if (chosen.some(id => !DESTINATIONS.includes(id) || !resolved[id].configured)) throw new Error('A selected destination has no valid live setup or stream key on the relay.');
  if (!/^video\/(webm|mp4)(;|$)/i.test(message.mimeType || '')) throw new Error('Unsupported browser recording container.');
  const width = Number(message.width), height = Number(message.height);
  if (!captureProfile({ width, height })) throw new Error('Use a camera providing at least 854 × 480 native pixels in either orientation.');
  if (!captureReady({ width, height }, message.resolution || '1080')) throw new Error(`The selected capture profile requires ${SIZES[message.resolution || '1080'] ? Object.values(SIZES[message.resolution || '1080']).join(' × ') + ' native pixels' : 'a supported native resolution'} in either orientation. Choose Auto or a supported resolution.`);
  if (message.framing != null && !['fit', 'fill'].includes(message.framing)) throw new Error('Choose Fit or Fill camera framing.');
  const selected = message.match ? validateIds(message.match.clubId, message.match.matchId) : null;
  if (selected) {
    if (selected.clubId !== scores.ids?.clubId || selected.matchId !== scores.ids?.matchId) throw new Error('The selected Match ID changed on the relay. Reload your match before streaming.');
  }
  if (message.overlay !== false && !selected) throw new Error('Reload your selected Match ID before starting the score overlay.');
  if (message.overlay !== false && !scores.snapshot().score) throw new Error('Connect a valid score feed, or turn off the score overlay before streaming.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-live-'));
  const initialScore = selected && selected.clubId === scores.ids?.clubId && selected.matchId === scores.ids?.matchId ? scores.snapshot().score : null;
  const session = { ws, dir, match: selected, sessionId: identity.id, owner, deviceId: identity.deviceId, main: null, outputs: new Map(), ending: false, ready: false, bytes: 0, windowBytes: 0, windowAt: Date.now(), lastInput: Date.now(), idleWarned: false, pausedSince: 0, pauseWarned: false, started: Date.now(), frames: 0, timer: null, autoEndOnResult: Boolean(selected) && message.automation?.autoEndOnResult !== false, startedMatchComplete: isMatchResultPublished(initialScore), autoEndTriggered: false, autoEndTimer: null, autoEndCancelled: false, stopReason: null, stopResult: '' };
  active = session;
  if (!updateOverlay()) {
    active = null; fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
    throw new Error('Could not prepare score overlay files. Check server temporary-folder access.');
  }
  const isCloud = Boolean(publicOrigin || process.env.RENDER || process.env.RENDER_EXTERNAL_URL);
  const coolMode = Boolean(message.coolMode);
  const fps = coolMode ? 24 : 30;
  const graphicFps = Math.max(1, Math.min(30, Number(process.env.GRAPHIC_FPS) || (isCloud ? 2 : 30)));
  const preset = process.env.ENCODER_PRESET || (isCloud ? 'ultrafast' : 'veryfast');
  const threads = Math.max(1, Math.min(4, Number(process.env.ENCODER_THREADS) || (isCloud ? 2 : 4)));
  const default1080 = Number(process.env.LANDSCAPE_VIDEO_KBPS) || (coolMode ? (isCloud ? 3000 : 3600) : 4800);
  const bitrate1080 = chosen.includes('facebook') ? Math.min(6000, default1080) : Math.max(2500, Math.min(14000, default1080));
  let mainError = '';
  const options = automationOptions(message.automation, process.env), outputHeight = Number(captureProfile({ width, height })), canvas = programSize({ width, height });
  const targetBitrate = outputHeight === 1080 ? bitrate1080 : outputHeight === 720 ? (coolMode ? (isCloud ? 2400 : 2800) : 3500) : (coolMode ? 1200 : 1500);
  let main;
  session.program = new LiveProgram({ binary, font, dir, mimeType: message.mimeType, options,
    bitrateKbps: targetBitrate, audioBitrateKbps: coolMode ? 96 : 128,
    width: canvas.width, height: canvas.height, fps, graphicFps, threads, filterThreads: 1,
    score: selected ? scores.snapshot().score : null, overlay: message.overlay !== false, overlayStyle: ['gold', 'shield', 'dual', 'cyan', 'classic'].includes(message.overlayStyle) ? message.overlayStyle : 'gold', ticker: String(message.ticker ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 72), stingers: message.automation?.stingers !== false, preset, framing: message.framing || 'fit' });
  main = session.program.encoder; session.main = main;
  session.program.on('failure', message => { send(ws, { type: 'error', message }); finish(session, false); });
  session.program.on('graphic', graphic => send(ws, { type: 'graphic', graphic }));
  main.stdin.on('error', () => {});
  const failOutput = (id, message) => {
    const out = session.outputs.get(id); if (!out || out.failed || session.ending) return;
    if (out.retryTimer) { clearTimeout(out.retryTimer); out.retryTimer = null; }
    if (out.healthyTimer) { clearTimeout(out.healthyTimer); out.healthyTimer = null; }
    out.failed = true; out.restarting = false;
    try { out.process?.kill(); } catch {}
    send(ws, { type: 'destination', id, state: 'failed', message });
    if ([...session.outputs.values()].every(o => o.failed)) {
      send(ws, { type: 'error', code: 'OUTPUT_DROPPED', recoverable: true, message: 'All destinations stopped. Reconnecting stream automatically…' });
      finish(session, false);
    }
  };
  const MAX_OUTPUT_RETRIES = 3;
  const OUTPUT_RETRY_DELAYS = [2000, 4000, 6000];
  const isPermanentPlatformError = stderr => /401|403|Unauthorized|Authentication|Invalid argument/i.test(stderr || '');
  const spawnOutput = (id, attempt = 0) => {
    if (session.ending) return;
    const prev = session.outputs.get(id);
    if (prev?.failed) return;
    const proc = spawn(binary, outputArgs(resolved[id], process.env), { cwd: dir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const out = { process: proc, failed: false, sending: false, restarting: false, retries: attempt, retryTimer: null, healthyTimer: null, error: '' };
    session.outputs.set(id, out);
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', c => {
      out.error = (out.error + c.toString()).slice(-3000);
      // Stream-copy writers can omit frame=. Positive output media time also
      // confirms progress, without falsely reporting a healthy copy as idle.
      if (!out.sending && /(?:frame=\s*[1-9]|out_time_(?:us|ms)=[1-9]\d*)/.test(out.error)) {
        out.sending = true;
        send(ws, { type: 'destination', id, state: 'sending', message: attempt > 0 ? 'Platform output reconnected and sending.' : 'Packets sent; confirm publication in the platform preview.' });
        out.healthyTimer = setTimeout(() => { if (!session.ending && session.outputs.get(id) === out) out.retries = 0; }, 60_000);
        out.healthyTimer.unref?.();
      }
    });
    proc.on('error', () => failOutput(id, 'Unable to start the platform relay process.'));
    proc.on('close', code => {
      if (out.healthyTimer) { clearTimeout(out.healthyTimer); out.healthyTimer = null; }
      if (session.ending || session.outputs.get(id) !== out || out.failed) return;
      if (out.error) console.error(`[MK97 output:${id}] exited ${code}:`, redactStreamUrls(out.error).slice(-500));
      const canRetry = out.retries < MAX_OUTPUT_RETRIES && !(out.retries === 0 && !out.sending && isPermanentPlatformError(out.error));
      if (canRetry) {
        const nextAttempt = out.retries + 1;
        const delayMs = OUTPUT_RETRY_DELAYS[out.retries] || 6000;
        out.restarting = true;
        out.sending = false;
        send(ws, { type: 'destination', id, state: 'connecting', message: `Platform link dipped — reconnecting output (${nextAttempt}/${MAX_OUTPUT_RETRIES})…` });
        out.retryTimer = setTimeout(() => {
          out.retryTimer = null;
          if (!session.ending && session.outputs.get(id) === out && !out.failed) spawnOutput(id, nextAttempt);
        }, delayMs);
        out.retryTimer.unref?.();
      } else {
        failOutput(id, friendlyFailure(out.error));
      }
    });
    send(ws, { type: 'destination', id, state: 'connecting', message: attempt > 0 ? `Reconnecting to platform (${attempt}/${MAX_OUTPUT_RETRIES})…` : 'Connecting to platform…' });
  };
  for (const id of chosen) spawnOutput(id, 0);
  // Encode the live landscape camera once. Independent writers isolate output failures.
  main.stdout.on('data', data => {
    for (const [id, out] of session.outputs) {
      if (out.failed || out.restarting || !out.process || out.process.stdin.destroyed) continue;
      if (out.process.stdin.writableLength > 16 * 1024 * 1024) {
        try { out.process.kill(); } catch {}
        continue;
      }
      out.process.stdin.write(data);
    }
  });
  main.stdout.on('end', () => { for (const out of session.outputs.values()) if (out.process && !out.process.stdin.destroyed) out.process.stdin.end(); });
  main.stderr.on('data', c => {
    mainError = (mainError + c.toString()).slice(-3000);
    const frames = [...c.toString().matchAll(/frame=(\d+)/g)].at(-1);
    if (frames) session.frames = Number(frames[1]);
  });
  main.on('error', () => { send(ws, { type: 'error', message: 'Could not launch FFmpeg.' }); finish(session, false); });
  main.on('close', code => {
    if (!session.ending) {
      if (mainError) console.error(`[MK97 main] exited ${code}:`, redactStreamUrls(mainError).slice(-500));
      send(ws, { type: 'error', code: 'ENCODER_RESTART', recoverable: true, message: code ? 'Cloud encoder interrupted — auto-recovering stream…' : 'Encoder ended unexpectedly — auto-recovering stream…' });
      finish(session, false);
    }
  });
  session.timer = setInterval(() => {
    if (ws.paused && session.pausedSince) {
      const pausedMs = Date.now() - session.pausedSince;
      if (pausedMs > 90000) { send(ws, { type: 'error', code: 'BACKPRESSURE', recoverable: true, message: 'Cloud encoder momentarily saturated. Auto-recovering stream in Cool HD mode…' }); finish(session, false); return; }
      if (pausedMs > 18000 && !session.pauseWarned) { session.pauseWarned = true; send(ws, { type: 'warning', message: 'Cloud encoder catching up on burst traffic — keeping broadcast live…' }); }
    } else if (session.pauseWarned) { session.pauseWarned = false; }
    const idleMs = Date.now() - session.lastInput;
    if (!ws.paused && idleMs > CAMERA_IDLE_TIMEOUT_MS) { send(ws, { type: 'error', code: 'CAMERA_IDLE', recoverable: true, message: `No camera data for ${Math.round(CAMERA_IDLE_TIMEOUT_MS / 1000)} seconds. Keep Mini Preview (PiP) active or return to MK97 to resume.` }); finish(session, false); return; }
    if (!ws.paused && !session.idleWarned && idleMs > 15000) { session.idleWarned = true; send(ws, { type: 'warning', message: 'Camera upload paused while minimized — waiting for video frames to resume…' }); }
    if (!sessions.sessions.has(session.sessionId) || session.deviceId && !devices?.valid(session.deviceId) || Date.now() - session.started > 8 * 3600_000) { send(ws, { type: 'error', message: 'Session expired. Reconnect the relay.' }); finish(session, false); return; }
    send(ws, { type: 'stats', bytes: session.bytes, frames: session.frames, elapsed: Math.floor((Date.now() - session.started) / 1000), graphics: session.program?.snapshot() });
  }, 2000);
  session.ready = true;
  scores.setLiveMode(true);
  send(ws, { type: 'ready', bitrateKbps: targetBitrate, program: Boolean(session.program), autoEndSupported: true, autoEndDelaySeconds: Math.round(AUTO_END_DELAY_MS / 1000), message: 'Relay is ready for camera data.' });
  return session;
}
function finish(session, graceful) {
  if (!session || session.ending) return;
  session.ending = true; clearInterval(session.timer); if (session.autoEndTimer) { clearTimeout(session.autoEndTimer); session.autoEndTimer = null; }
  if (session.program) session.program.stop(graceful);
  else if (graceful) session.main?.stdin.end();
  else session.main?.kill();
  for (const out of session.outputs.values()) {
    if (out.retryTimer) { clearTimeout(out.retryTimer); out.retryTimer = null; }
    if (out.healthyTimer) { clearTimeout(out.healthyTimer); out.healthyTimer = null; }
  }
  if (!graceful) for (const out of session.outputs.values()) try { out.process?.kill(); } catch {}
  let done = false;
  const clean = () => {
    if (done) return; done = true;
    if (session.program) session.program.stop(false); else session.main?.kill();
    for (const out of session.outputs.values()) {
      if (out.retryTimer) { clearTimeout(out.retryTimer); out.retryTimer = null; }
      if (out.healthyTimer) { clearTimeout(out.healthyTimer); out.healthyTimer = null; }
      try { out.process?.kill(); } catch {}
    }
    if (active === session) { active = null; scores.setLiveMode(false); }
    fs.rm(session.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
    send(session.ws, { type: 'stopped', ...(session.stopReason ? { reason: session.stopReason, result: session.stopResult } : {}) });
    if (session.ws.readyState === WebSocket.OPEN) session.ws.close(1000, 'Session stopped');
  };
  if (graceful) {
    const children = [session.main, ...[...session.outputs.values()].map(o => o.process)];
    let remaining = children.filter(p => p && p.exitCode === null && p.signalCode === null).length;
    for (const p of children) if (p && p.exitCode === null && p.signalCode === null) p.once('close', () => { if (--remaining <= 0) clean(); });
    if (!remaining) clean();
    const timeout = setTimeout(clean, 8000); timeout.unref();
  } else setTimeout(clean, 250).unref();
}
wss.on('connection', (ws, req) => {
  let session = null, authorized = false;
  const timeout = setTimeout(() => ws.close(1008, 'Authentication required'), 10000);
  ws.on('error', () => {});
  ws.on('message', (data, isBinary) => {
    ws.alive = true; ws.missedPongs = 0;
    try {
      if (!authorized) {
        if (isBinary || data.length > 4096) throw new Error('Authentication required.');
        const message = safeJsonParse(data.toString());
        const identity = sessions.consume(message.ticket, originOf(req));
        if (message.type !== 'start' || !identity || identity.deviceId && !devices?.valid(identity.deviceId)) throw new Error('Streaming ticket expired or invalid. Reconnect and try again.');
        clearTimeout(timeout); authorized = true;
        session = run(ws, message, identity); return;
      }
      if (isBinary) {
        if (!session || session.ending) return;
        if (Date.now() - session.windowAt > 10000) { session.windowAt = Date.now(); session.windowBytes = 0; }
        session.windowBytes += data.length;
        if (session.windowBytes > 48 * 1024 * 1024) throw new Error('Camera upload exceeded the allowed data rate.');
        session.lastInput = Date.now(); session.bytes += data.length;
        if (session.idleWarned) { session.idleWarned = false; send(ws, { type: 'warning', message: 'Camera upload resumed.' }); }
        session.program?.noteCameraInput();
        if (!session.main.stdin.destroyed && !session.main.stdin.write(data)) {
          if (!ws.paused) {
            ws.paused = true;
            session.pausedSince = Date.now();
            ws.pause();
            session.main.stdin.once('drain', () => {
              ws.paused = false;
              session.pausedSince = 0;
              session.lastInput = Date.now();
              ws.alive = true;
              ws.missedPongs = 0;
              if (ws.readyState === WebSocket.OPEN) ws.resume();
            });
          }
        }
      } else {
        if (data.length > 4096) throw new Error('Control message too large.');
        const message = safeJsonParse(data.toString());
        if (message.type === 'stop') finish(session, true);
        else if (message.type === 'ping') send(ws, { type: 'pong', at: message.at });
        else if (message.type === 'cancelAutoEnd' && session && !session.ending) {
          if (session.autoEndTimer) { clearTimeout(session.autoEndTimer); session.autoEndTimer = null; }
          session.autoEndCancelled = true;
          send(ws, { type: 'auto_end_cancelled', message: 'Auto-end cancelled. Broadcast will continue until you press Stop.' });
        }
        else if (session && !session.ending && session.program) {
          try {
            if (message.type === 'card') session.program.cards(message.kind);
            else if (message.type === 'banner' && typeof message.title === 'string') session.program.banner(message.title, message.subtitle);
            else if (message.type === 'overlay' && typeof message.enabled === 'boolean') session.program.showOverlay = message.enabled;
            else if (message.type === 'overlayStyle' && ['gold', 'shield', 'dual', 'cyan', 'classic'].includes(message.style)) session.program.renderer.style = message.style;
            else if (message.type === 'ticker' && typeof message.text === 'string') session.program.renderer.ticker = message.text.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 72);
            else if (message.type === 'stingers' && typeof message.enabled === 'boolean') session.program.stingers = message.enabled;
            else if (message.type === 'dismissGraphic') session.program.dismissGraphic();
            else throw new Error('Unknown broadcast control.');
          } catch (e) { send(ws, { type: 'warning', message: e.message.slice(0, 180) }); }
        }
      }
    } catch (e) { send(ws, { type: 'error', message: e.message.slice(0, 200) }); ws.close(1008, 'Request rejected'); }
  });
  ws.on('close', () => { clearTimeout(timeout); if (session && !session.ending) finish(session, false); });
});
const scoreTimer = setInterval(async () => {
  sessions.prune();
  youtube.prune();
  manualDestinations.prune();
  if (!active && !sessions.sessions.size) return;
  if (active?.outputs?.has('youtube')) youtube.maybeAutoGoLive(active.owner).catch(() => {});
  if (!scores.ids) return;
  updateOverlay();
}, 2000);
scoreTimer.unref();
const stopScorePolling = startScorePolling(scores, { enabled: () => Boolean(active || sessions.sessions.size) });
if (liveAccumulator) liveAccumulator.start({ initialDelayMs: 3_000, isBusy: () => Boolean(active) });
const heartbeat = setInterval(() => {
  scoreStream.heartbeat();
  for (const ws of wss.clients) {
    if (ws.paused) continue;
    if (ws.alive === false) {
      if (++ws.missedPongs >= 3) { ws.terminate(); continue; }
    } else {
      ws.missedPongs = 0;
    }
    ws.alive = false;
    try { ws.ping(); } catch {}
  }
}, 15000);
heartbeat.unref();
wss.on('connection', ws => { ws.alive = true; ws.missedPongs = 0; ws.paused = false; ws.on('pong', () => { ws.alive = true; ws.missedPongs = 0; }); });
server.listen(port, host, () => {
  console.log(`MK97 relay: http://${host}:${server.address().port}`);
  console.log(`Encoder: ${encoder.ready ? 'ready' : encoder.error}`);
  console.log(`Configured outputs: ${DESTINATIONS.filter(id => destinations[id].configured).join(', ') || 'none — edit relay/.env'}`);
  if (liveAccumulator) console.log(`Live scorecard accumulator: enabled (${matchStore?.backend || 'memory'}) watching clubs ${liveAccumulator.clubs.join(', ')}`);
});
function shutdown() {
  clearInterval(scoreTimer); clearInterval(heartbeat);
  stopScorePolling(); scoreStream.closeAll();
  liveAccumulator?.stop().catch(() => {});
  manualDestinations.owners.clear();
  saved.vault?.close().catch(() => {});
  if (active) finish(active, false);
  for (const ws of wss.clients) ws.close(1001, 'Relay shutting down');
  server.close(); setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
