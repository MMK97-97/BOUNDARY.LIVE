import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseMatchTime, parseMatchDateTime, matchStreamEligibility } from '../../web/score-data.mjs';
import { planOneClickStream, createOneClickOrchestrator } from '../../web/one-click-stream.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('parseMatchTime & parseMatchDateTime parse 12-hour and 24-hour match start times', () => {
  assert.deepEqual(parseMatchTime('12/16/2026 09:00 AM'), { hours: 9, minutes: 0, display: '9:00 AM' });
  assert.deepEqual(parseMatchTime('Dec 16, 2026 · 2:30 pm'), { hours: 14, minutes: 30, display: '2:30 PM' });
  assert.deepEqual(parseMatchTime('2026-12-16 14:45'), { hours: 14, minutes: 45, display: '2:45 PM' });
  assert.deepEqual(parseMatchTime('Today 12:00 AM'), { hours: 0, minutes: 0, display: '12:00 AM' });
  assert.equal(parseMatchTime('12/16/2026'), null);

  const ref = new Date(2026, 11, 16, 8, 45, 0);
  const dt = parseMatchDateTime('12/16/2026 09:00 AM', ref);
  assert.equal(dt.iso, '2026-12-16');
  assert.equal(dt.time.display, '9:00 AM');
  assert.equal(dt.displayWithTime, 'Dec 16, 2026 · 9:00 AM');
  assert.equal(dt.timestampMs, new Date(2026, 11, 16, 9, 0, 0).getTime());
});

test('matchStreamEligibility distinguishes match-day waiting, match-time ready, live, future, and complete', () => {
  const morningRef = new Date(2026, 11, 16, 8, 45, 0); // 8:45 AM Dec 16, 2026

  const soonToday = matchStreamEligibility({ status: 'scheduled', date: '12/16/2026 09:00 AM' }, { now: morningRef });
  assert.equal(soonToday.allowed, true);
  assert.equal(soonToday.reason, 'match_day');
  assert.equal(soonToday.timeState, 'match_time_live');
  assert.equal(soonToday.matchTime, '9:00 AM');
  assert.equal(soonToday.startsInMinutes, 15);
  assert.equal(soonToday.ctaLabel, '⚡ 1-Click Stream');

  const laterToday = matchStreamEligibility({ status: 'scheduled', date: '12/16/2026 2:30 PM' }, { now: morningRef });
  assert.equal(laterToday.allowed, true);
  assert.equal(laterToday.reason, 'match_day');
  assert.equal(laterToday.timeState, 'match_day_waiting');
  assert.equal(laterToday.ctaLabel, '⚡ Auto-Stream 2:30 PM');

  const futureDay = matchStreamEligibility({ status: 'scheduled', date: '12/20/2026 09:00 AM' }, { now: morningRef });
  assert.equal(futureDay.allowed, false);
  assert.equal(futureDay.reason, 'not_match_day');
  assert.match(futureDay.message, /Dec 20, 2026 · 9:00 AM/);

  const liveMatch = matchStreamEligibility({ status: 'live', date: '12/16/2026 09:00 AM' }, { now: morningRef });
  assert.equal(liveMatch.allowed, true);
  assert.equal(liveMatch.timeState, 'live');
  assert.equal(liveMatch.ctaLabel, '⚡ Stream Live');

  const doneMatch = matchStreamEligibility({ status: 'complete', result: 'Floridians won by 5 wickets' }, { now: morningRef });
  assert.equal(doneMatch.allowed, false);
  assert.equal(doneMatch.timeState, 'complete');
  assert.equal(doneMatch.ctaLabel, '');
});

test('planOneClickStream selects the exact workflow action across live, match-day, auth, and blocked states', () => {
  const now = new Date(2026, 11, 16, 9, 0, 0);
  assert.equal(planOneClickStream({ match: { status: 'complete', result: 'Won by 10 runs' }, signedIn: true, hasConfiguredDestination: true, now }).action, 'blocked');
  assert.equal(planOneClickStream({ match: { status: 'live', matchId: '986', clubId: '300' }, signedIn: false, now }).action, 'needs_auth');
  assert.equal(planOneClickStream({ match: { status: 'live', matchId: '986', clubId: '300' }, signedIn: true, hasConfiguredDestination: false, youtubeConnected: false, now }).action, 'needs_destination');
  assert.equal(planOneClickStream({ match: { status: 'live', matchId: '986', clubId: '300' }, signedIn: true, hasConfiguredDestination: true, now }).action, 'go_live_now');
  assert.equal(planOneClickStream({ match: { status: 'scheduled', date: '12/16/2026 09:00 AM', matchId: '987', clubId: '300' }, signedIn: true, youtubeConnected: true, now }).action, 'arm_when_live');
});

test('createOneClickOrchestrator runs full behind-the-scenes pipeline for a live match in 1 click', async () => {
  const steps = [];
  const state = {
    session: 'tok',
    info: { encoder: { ready: true }, youtube: { connected: true }, destinations: [{ id: 'youtube', configured: true }] },
    score: null,
    stream: null,
    camera: null,
    live: false,
    starting: false,
    stopping: false
  };
  const oc = createOneClickOrchestrator({
    state,
    loadMatch: async (matchId, clubId) => {
      steps.push(`load:${clubId}:${matchId}`);
      state.score = { clubId, matchId, batting: 'Tampa Kings', bowling: 'Bay Warriors', status: 'live' };
      return { score: state.score };
    },
    syncOverlayFeed: async () => { steps.push('syncOverlay'); },
    ensureYouTubeReady: async () => { steps.push('ensureYouTube'); return true; },
    selectDefaultDestination: () => { steps.push('selectDest'); return 'youtube'; },
    hasConfiguredDestination: () => true,
    openStudio: () => { steps.push('openStudio'); },
    closeDrawer: () => { steps.push('closeDrawer'); },
    openCamera: async () => {
      steps.push('openCamera');
      state.stream = { id: 'cam' };
      state.camera = { width: 1920, height: 1080 };
      return true;
    },
    startStream: async () => { steps.push('startStream'); state.live = true; return true; },
    notice: () => {}
  });

  const res = await oc.launch({ clubId: '1507', matchId: '4421', team1: 'Tampa Kings', team2: 'Bay Warriors', status: 'live' });
  assert.equal(res.status, 'started');
  assert.deepEqual(steps, ['load:1507:4421', 'syncOverlay', 'ensureYouTube', 'selectDest', 'closeDrawer', 'openStudio', 'openCamera', 'startStream']);
});

test('createOneClickOrchestrator arms match-day scheduled match and auto-starts the instant it goes live', async () => {
  const now = new Date(2026, 11, 16, 8, 50, 0);
  const steps = [];
  const state = {
    session: 'tok',
    info: { encoder: { ready: true }, youtube: { connected: true }, destinations: [{ id: 'youtube', configured: true }] },
    score: null,
    stream: null,
    camera: null,
    live: false,
    starting: false,
    stopping: false
  };
  const oc = createOneClickOrchestrator({
    state,
    loadMatch: async (matchId, clubId) => {
      steps.push(`load:${clubId}:${matchId}`);
      state.score = { clubId, matchId, batting: 'Tampa Kings', bowling: 'Bay Warriors', status: 'scheduled', stats: { date: '12/16/2026 09:00 AM' } };
      return { score: state.score };
    },
    syncOverlayFeed: async () => { steps.push('syncOverlay'); },
    ensureYouTubeReady: async () => { steps.push('ensureYouTube'); return true; },
    selectDefaultDestination: () => 'youtube',
    hasConfiguredDestination: () => true,
    openStudio: () => { steps.push('openStudio'); },
    closeDrawer: () => {},
    openCamera: async () => {
      steps.push('openCamera');
      state.stream = { id: 'cam' };
      state.camera = { width: 1920, height: 1080 };
      return true;
    },
    startStream: async () => { steps.push('startStream'); state.live = true; return true; },
    notice: () => {}
  });

  const armedRes = await oc.launch({ clubId: '1507', matchId: '4422', team1: 'Tampa Kings', team2: 'Bay Warriors', status: 'scheduled', date: '12/16/2026 09:00 AM' }, { now });
  assert.equal(armedRes.status, 'armed');
  assert.equal(oc.getState().phase, 'armed');
  assert.ok(!steps.includes('startStream'), 'Does not start stream while still scheduled');

  // Match goes LIVE on CricClubs!
  state.score = { ...state.score, status: 'live', runs: '1', wickets: '0', overs: '0.1' };
  const triggered = await oc.handleScoreUpdate(state.score);
  assert.equal(triggered, true);
  assert.ok(steps.includes('startStream'), 'Auto-starts stream immediately when match status flips live');
  assert.equal(oc.getState().phase, 'idle');
});

test('createOneClickOrchestrator redirects cleanly to sign-in when signed out and auto-resumes after login', async () => {
  let authOpened = false;
  let started = false;
  const state = {
    session: null,
    info: null,
    score: null,
    stream: { id: 'cam' },
    camera: { width: 1920, height: 1080 },
    live: false,
    starting: false,
    stopping: false
  };
  const oc = createOneClickOrchestrator({
    state,
    restoreSession: async () => false,
    loadMatch: async (matchId, clubId) => {
      state.score = { clubId, matchId, batting: 'Team A', bowling: 'Team B', status: 'live' };
      return { score: state.score };
    },
    syncOverlayFeed: async () => {},
    ensureYouTubeReady: async () => true,
    selectDefaultDestination: () => 'youtube',
    hasConfiguredDestination: () => true,
    openStudio: () => {},
    openAuth: () => { authOpened = true; },
    startStream: async () => { started = true; return true; },
    notice: () => {}
  });

  const first = await oc.launch({ clubId: '300', matchId: '986', team1: 'Team A', team2: 'Team B', status: 'live' });
  assert.equal(first.status, 'needs_auth');
  assert.equal(authOpened, true);
  assert.equal(oc.getState().pending?.matchId, '986');

  // User signs in -> resumePending auto-launches!
  state.session = 'live-session';
  state.info = { encoder: { ready: true }, youtube: { connected: true }, destinations: [{ id: 'youtube', configured: true }] };
  const resumed = await oc.resumePending();
  assert.equal(resumed.status, 'started');
  assert.equal(started, true);
});

test('v58 clean Sign-In page & 1-click auto-stream markup and CSS are wired cleanly', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web', 'design-system.css'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');

  assert.ok(html.includes('id="authPendingNotice"'), 'Auth screen shows pending 1-click resume notice when applicable');
  assert.ok(html.includes('class="auth-footer-links"'), 'Clean compact auth footer row present');
  assert.ok(html.includes('id="homeOneClickBar"'), 'Behind-the-scenes 1-click progress bar present on Home');
  assert.ok(html.includes('id="autoStreamBanner"'), 'Studio armed auto-stream banner present');
  assert.ok(html.includes('id="autoStreamStartNow"'), 'Go Live Now override button present');
  assert.match(html, /Build v(5[8-9]|[6-9]\d|\d{3,})/);

  assert.ok(css.includes('.design-v19 .auth-screen:not(.token-mode) #legacyConnectionDetails'), 'Legacy token accordion hidden on clean account sign-in');
  assert.ok(css.includes('.design-v19 .auth-screen:not([hidden])'), 'Sign-In page vertically centered cleanly');
  assert.ok(css.includes('.design-v19 .oneclick-bar'), '1-click background progress bar styled');
  assert.ok(css.includes('.design-v19 .auto-stream-banner'), 'Studio auto-stream banner styled');
  assert.ok(css.includes('.design-v19 .cb-stream-btn.is-live-oneclick'), 'Luminous live 1-click CTA styled');
  assert.ok(sw.includes('./one-click-stream.mjs'), 'Service worker precaches one-click-stream.mjs');
});
