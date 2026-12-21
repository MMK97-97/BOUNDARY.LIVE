import { installInterface } from './interface.mjs';
import { openNativeCamera, captureProfile, programSize, effectiveVideoSettings, detectViewportPortrait, shouldReopenCameraForOrientation, SIZES } from './capture.mjs';
import { PROFILES, effectiveBitrate, cloudIngestBitrate, thermalAdaptiveBitrate, captureReady, parseMatch, relayOrigin, chooseMime, supportedMimes, clampZoom, duration, preflight } from './core.mjs';
import { installStudio } from './studio.mjs';
import { installYouTube } from './youtube.mjs';
import { createFeed, fetchPublicSchedule } from './feed.mjs';
import { parseLeagueScheduleInput, sortScheduleMatches, filterScheduleMatches, leagueFixturesUrl, refreshLiveScheduleItems } from './cricclubs-schedule.mjs';
import { subscribeRelayScores } from './score-live.mjs';
import { installHome } from './home.mjs';
import { installCricbuzzHub } from './cricbuzz-hub.mjs';
import { installStreamSetup } from './stream-setup.mjs';
import { CRICCLUBS_LEAGUES, knownLeague } from './cricclubs-reference.mjs';
import { installMatchSelection } from './match-setup.mjs';
import { installSavedStudio } from './saved-studio.mjs';
import { installStudioAccount } from './studio-account.mjs';
import { calculateEquation } from './score-graphic.mjs';
import { isMatchResultPublished, matchStreamEligibility } from './score-data.mjs';
import { createBackgroundKeeper } from './background-stream.mjs';
import { GimbalStabilizer, STABILIZER_MODES, PICTURE_PROFILES, normalizeStabilizerMode, normalizePictureProfile, applyHardwareExposure, applyTapFocus, requestMotionSensorPermission } from './stabilizer.mjs';
import { BroadcastAudioProcessor, AUDIO_PRESETS, normalizeAudioPreset, clampMicGain } from './audio-studio.mjs';
import { BroadcastMoments } from './moments.mjs';
import { runNetworkProbe } from './network-probe.mjs';
import { LocalClipRecorder, RECORDING_PROFILES, normalizeRecordingQuality } from './local-recorder.mjs';
import { ThermalGuardian, THERMAL_STATES, recommendedThermalActions } from './thermal-guardian.mjs';
import { createNotificationStore, formatRelativeTime, buildLiveMatchAlerts } from './notifications.mjs';
import { createOneClickOrchestrator } from './one-click-stream.mjs';
import { parseBrowserScorecard, enrichBrowserScore, exportScoreAsMatchJson } from './scorecard-import.mjs';
import { createMatchAccumulator } from './match-accumulator.mjs';
import { parseAppRoute } from './match-router.mjs';
import { MAX_RECONNECT_ATTEMPTS, HEALTHY_STREAM_RESET_MS, nextReconnectDelay, classifyStreamDrop, canAutoRecover } from './stream-resilience.mjs';
let ui = null;
let youtubeUI = null;
let homeUI = null;
let cricbuzzUI = null;
let setupUI = null;
let matchUI = null;
let savedUI = null;
let accountUI = null;
let interfaceUI = null;
let oneClick = null;
let audioCtx = null, audioAnalyser = null, audioSource = null, audioTimer = null, audioBuf = null;
const $ = id => document.getElementById(id);
const DESTS = ['youtube', 'facebook', 'instagram'];
const state = { stream: null, rawStream: null, camera: null, zoom: null, recorder: null, socket: null, session: null,
  relay: '', info: null, score: null, pollTimer: null, polling: false, live: false, starting: false, stopping: false,
  cameraBusy: false, connecting: false, micMuted: false, previewOff: false, startedAt: 0, uploaded: 0, lastBytes: 0,
  lastStat: 0, lastServerMessage: 0, heartbeat: null, wake: null, sessionExpiry: 0, closedByUser: false,
  captureResolution: '1080', graphics: { cards: null, current: null }, overlayStyle: 'gold', overlayTicker: '',
  rttMs: null, uploadMbps: 0, batteryLevel: null, batteryCharging: false, torchSupported: false, torchOn: false,
  coolMode: false, autoDim: false, backgroundStream: true, pipActive: false, resumedAt: 0, facingMode: 'environment', localRecording: false, recQuality: 'high', thermalShield: true, thermalState: THERMAL_STATES.cool, thermalWarned: false, networkProbe: null, networkTesting: false, gimbalMode: 'hardware', pictureProfile: 'natural', audioPreset: 'wind', micGain: 1, exposureCap: null, exposureEv: 0, directorDockOpen: true, autoReconnect: true, reconnectAttempts: 0, reconnectTimer: null, healthyStreamTimer: null, pendingRecovery: null, waitingForOnline: false, orientationLock: 'auto', gimbalTelemetry: { mode: 'hardware', active: false, zeroCopy: true, horizonActive: false, rollDeg: 0 }, autoEndOnResult: true, relayAutoEndSupported: false, startedMatchComplete: false, autoEndCancelled: false, autoEndDeadline: 0, autoEndCountdownTimer: null, clientAutoEndTimer: null, autoEndStoppedResult: '', scheduleLoading: false, scheduleMatches: [], scheduleClubId: '', scheduleLeague: '', scheduleNote: '', scheduleScrape: null, scheduleFilter: 'all', scheduleQuery: '', leagueLiveCounts: {}, cachedLeagueMatches: {} };
// Remove the obsolete build's browser-stored platform key; new credentials stay in relay memory.
try { localStorage.removeItem('boundary.ytKey'); } catch {}
const saved = key => { try { return localStorage.getItem(`mk97.${key}`) || ''; } catch { return ''; } };
const save = (key, value) => { try { localStorage.setItem(`mk97.${key}`, value); } catch {} };
$('relayUrl').value = saved('relay'); $('clubInput').value = saved('club') || '300';
if (saved('match')) $('matchInput').value = saved('match');
state.overlayStyle = saved('overlayStyle') || 'gold';
state.overlayTicker = saved('ticker') || '';
state.coolMode = saved('coolMode') === '1';
state.autoDim = saved('autoDim') === '1';
state.backgroundStream = saved('backgroundStream') !== '0';
state.gimbalMode = normalizeStabilizerMode(saved('gimbalMode') || 'hardware');
state.recQuality = normalizeRecordingQuality(saved('recQuality') || 'high');
state.thermalShield = saved('thermalShield') !== '0';
state.pictureProfile = normalizePictureProfile(saved('pictureProfile') || 'natural');
state.audioPreset = normalizeAudioPreset(saved('audioPreset') || 'wind');
state.micGain = clampMicGain(saved('micGain') || 1);
state.autoReconnect = saved('autoReconnect') !== '0';
state.directorDockOpen = saved('directorDockOpen') !== '0';
state.orientationLock = ['auto', 'landscape', 'portrait'].includes(saved('orientationLock')) ? saved('orientationLock') : 'auto';
state.autoEndOnResult = saved('autoEndOnResult') !== '0';
if ($('coolModeToggle')) $('coolModeToggle').checked = state.coolMode;
if ($('autoDimBattery')) $('autoDimBattery').checked = state.autoDim;
if ($('backgroundStreamToggle')) $('backgroundStreamToggle').checked = state.backgroundStream;
if ($('autoReconnectToggle')) $('autoReconnectToggle').checked = state.autoReconnect;
if ($('gimbalModeSelect')) $('gimbalModeSelect').value = state.gimbalMode;
if ($('recQualitySelect')) $('recQualitySelect').value = state.recQuality;
if ($('thermalShieldToggle')) $('thermalShieldToggle').checked = state.thermalShield;
if ($('pictureProfileSelect')) $('pictureProfileSelect').value = state.pictureProfile;
if ($('audioPresetSelect')) $('audioPresetSelect').value = state.audioPreset;
if ($('micGainSlider')) $('micGainSlider').value = String(state.micGain);
if ($('micGainValue')) $('micGainValue').textContent = `${Math.round(state.micGain * 100)}%`;
if ($('orientationSelect')) $('orientationSelect').value = state.orientationLock;
if ($('autoEndOnResult')) $('autoEndOnResult').checked = state.autoEndOnResult;
const audioStudio = new BroadcastAudioProcessor({ preset: state.audioPreset, gain: state.micGain });
const moments = new BroadcastMoments();
function tapHaptic(pattern = 18) {
  try { if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern); } catch {}
}
let recTickTimer = null;
function updateRecBadge() {
  const active = Boolean(localRecorder.recording);
  state.localRecording = active;
  if ($('recBadge')) {
    $('recBadge').hidden = !active;
    if (active) {
      const s = localRecorder.elapsedSeconds();
      const mm = String(Math.floor(s / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      const mb = (localRecorder.bytes / 1048576).toFixed(1);
      const tag = localRecorder.resolutionLabel ? ` ${localRecorder.resolutionLabel}` : '';
      $('recBadge').textContent = `● REC${tag} ${mm}:${ss}${localRecorder.bytes > 0 ? ` · ${mb} MB` : ''}`;
    }
  }
}
const localRecorder = new LocalClipRecorder({
  onStateChange: snap => {
    state.localRecording = snap.recording;
    clearInterval(recTickTimer);
    recTickTimer = snap.recording ? setInterval(updateRecBadge, 1000) : null;
    updateRecBadge();
    syncAudioMeterState();
    updateControls();
  },
  onSaved: ({ filename, bytes, durationSeconds, resolutionLabel }) => {
    const mb = (bytes / 1048576).toFixed(1);
    notice(`Saved ${resolutionLabel || 'HD'} local backup (${filename} · ${mb} MB · ${durationSeconds}s). Zero cloud retention.`, 'success');
  },
  onError: msg => notice(msg, 'error')
});
function renderMoments() {
  const list = moments.list();
  if ($('momentsCount')) $('momentsCount').textContent = `${list.length} moment${list.length === 1 ? '' : 's'}`;
  if ($('copyMomentsBtn')) $('copyMomentsBtn').disabled = list.length === 0;
  if ($('clearMomentsBtn')) $('clearMomentsBtn').disabled = list.length === 0;
  const root = $('momentsList');
  if (!root) return;
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'helper';
    empty.textContent = 'Start streaming to automatically timestamp 4s, 6s, wickets, milestones and ★ Mark highlights.';
    root.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const m of list) {
    const row = document.createElement('div');
    row.className = 'moment-row';
    const ts = document.createElement('code');
    ts.textContent = m.timestamp;
    const text = document.createElement('span');
    text.textContent = m.label;
    if (m.scoreline) {
      const sub = document.createElement('small');
      sub.textContent = m.scoreline;
      text.append(sub);
    }
    row.append(ts, text);
    frag.append(row);
  }
  root.replaceChildren(frag);
}
const rawVideoTrack = () => state.rawStream?.getVideoTracks?.()[0] || state.stream?.getVideoTracks?.()[0] || null;
function renderGimbalHud(t = state.gimbalTelemetry) {
  state.gimbalTelemetry = t;
  const active = Boolean(state.stream && state.gimbalMode !== 'off' && t?.active);
  if ($('gimbalHud')) {
    $('gimbalHud').hidden = !active;
    if (active) {
      $('gimbalHud').textContent = state.gimbalMode === 'pro'
        ? `⚖ GIMBAL · ${t.horizonActive ? `HORIZON ${t.rollDeg >= 0 ? '+' : ''}${t.rollDeg.toFixed(1)}°` : 'PRO EIS'}`
        : state.gimbalMode === 'hardware'
          ? '⚖ OIS · COOL'
          : '⚖ GIMBAL EIS';
    }
  }
  if ($('horizonGuide')) {
    const showHorizon = Boolean(active && state.gimbalMode === 'pro' && !state.previewOff);
    $('horizonGuide').hidden = !showHorizon;
    if (showHorizon) {
      const deg = Number(t.rollDeg) || 0;
      $('horizonGuide').classList.toggle('level', Math.abs(deg) <= 1.5);
      const bar = $('horizonGuide').querySelector('span');
      if (bar) bar.style.transform = `rotate(${(-deg).toFixed(1)}deg)`;
    }
  }
}
function renderThermalState(t = state.thermalState) {
  state.thermalState = t || THERMAL_STATES.cool;
  const id = state.thermalState.id || 'cool';
  const zeroCopy = Boolean(!stabilizer.running);
  const actions = recommendedThermalActions({
    thermalState: state.thermalState,
    live: Boolean(state.live || state.starting),
    localRecording: Boolean(state.localRecording),
    stabilizerRunning: Boolean(stabilizer.running),
    previewOff: Boolean(state.previewOff),
    autoDim: Boolean(state.autoDim),
    thermalShield: Boolean(state.thermalShield)
  });
  if ($('thermalHud')) {
    $('thermalHud').hidden = !state.stream;
    $('thermalHud').textContent = state.thermalState.label;
    $('thermalHud').className = 'thermal-hud' + (id === 'warm' || id === 'hot' ? ' ' + id : '');
  }
  if ($('thermalBadge')) {
    $('thermalBadge').textContent = state.thermalState.label;
    $('thermalBadge').className = 'status-chip ' + (id === 'cool' || id === 'optimal' ? 'ready' : id);
  }
  if ($('thermalDetail')) {
    $('thermalDetail').textContent = id === 'hot'
      ? 'Device warming detected. Thermal Shield stripped UI GPU load & throttled wakeups — tap Cool Down Now to darken OLED screen while HD capture continues.'
      : id === 'warm'
        ? 'Phone warming slightly. Thermal Shield is capping dual-encode heat & UI GPU effects — Hardware OIS (Zero Heat) and OLED Blackout keep temperatures low.'
        : zeroCopy
          ? 'Zero-copy hardware camera path · 30fps sensor cap · Hardware H.264 ASIC active. GPU blur & glow stay off during streaming and local recording.'
          : 'Software EIS canvas active. Switch stabilization to Hardware OIS · Zero Heat if broadcasting or recording long matches in direct sun.';
  }
  document.body.classList.toggle('thermal-cool', actions.stripGpuEffects);
  if (actions.autoPausePreview && state.stream && !state.previewOff) {
    state.thermalWarned = true;
    togglePreview(true);
    notice('Phone running hot — Thermal Shield paused the local monitor to cool OLED & GPU immediately. HD upload/recording continues at full quality.', 'warning');
  } else if (actions.suggestDropSoftwareEis && !state.thermalWarned && !state.cameraBusy) {
    state.thermalWarned = true;
    setGimbalMode('hardware').catch(() => {});
    notice('Phone warming up — Thermal Shield switched stabilization to Hardware OIS (Zero Heat) to preserve HD clarity while cooling down.', 'warning');
  } else if ((state.live || state.localRecording) && state.thermalShield && id === 'hot' && !state.thermalWarned) {
    state.thermalWarned = true;
    notice('Phone warming up — Thermal Shield minimized UI GPU load. Tap Cool Down Now to darken display and cool fast.', 'warning');
  }
}
const thermalGuardian = new ThermalGuardian({ onChange: renderThermalState });
function syncThermalConfig() {
  thermalGuardian.setConfig({
    enabled: state.thermalShield,
    hardwarePassthrough: !stabilizer.running,
    coolMode: state.coolMode,
    previewPaused: Boolean(state.previewOff),
    batteryLevel: state.batteryLevel,
    charging: state.batteryCharging
  });
}
const stabilizer = new GimbalStabilizer({
  mode: state.gimbalMode,
  pictureProfile: state.pictureProfile,
  onTelemetry: renderGimbalHud,
  onDimensionsChange: () => syncCameraDimensions($('cameraVideo'))
});
const bgKeeper = createBackgroundKeeper({
  videoEl: $('cameraVideo'),
  onTick: () => runStreamHeartbeat(),
  onPiPChange: active => { state.pipActive = Boolean(active); updateControls(); },
  getMetadata: () => ({
    title: state.score ? `${state.score.batting} ${state.score.runs}/${state.score.wickets} (${state.score.overs} ov)` : 'MK97 Cricket Live Broadcast',
    artist: state.score ? `${state.score.batting} vs ${state.score.bowling} · MK97 Live` : 'MK97 Live Studio · On Air',
    album: 'Live Broadcast Active',
    artwork: [{ src: new URL('./assets/icon-192.png', location.href).href, sizes: '192x192', type: 'image/png' }]
  })
});
bgKeeper.setEnabled(state.backgroundStream);
let noticeTimer = null;
const notifications = createNotificationStore();
function renderNotifications() {
  const badge = $('notificationsBadge');
  const summary = $('notifUnreadSummary');
  const liveStrip = $('notifLiveStrip');
  const listEl = $('notificationsList');
  const unread = notifications.unreadCount();
  const items = notifications.list();
  const liveAlerts = buildLiveMatchAlerts(state.scheduleMatches, state.score);
  if (badge) {
    const count = unread || (liveAlerts.length && !$('notificationsPanel')?.dataset?.seenLive ? liveAlerts.length : 0);
    badge.hidden = count === 0;
    badge.textContent = count > 9 ? '9+' : String(count);
    badge.classList.toggle('has-live', liveAlerts.length > 0);
  }
  if ($('notifMarkRead')) $('notifMarkRead').disabled = unread === 0;
  if ($('notifClear')) $('notifClear').disabled = items.length === 0;
  if (summary) {
    summary.textContent = unread
      ? `${unread} unread alert${unread === 1 ? '' : 's'}${liveAlerts.length ? ` · ${liveAlerts.length} live` : ''}`
      : liveAlerts.length
        ? `${liveAlerts.length} live match${liveAlerts.length === 1 ? '' : 'es'} in progress`
        : 'All caught up · Live alerts & studio feed';
  }
  if (liveStrip) {
    liveStrip.hidden = liveAlerts.length === 0;
    if (liveAlerts.length) {
      const frag = document.createDocumentFragment();
      for (const a of liveAlerts) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'notif-live-chip';
        const dot = document.createElement('i');
        const copy = document.createElement('span');
        const strong = document.createElement('strong');
        strong.textContent = a.title;
        const small = document.createElement('small');
        small.textContent = a.detail;
        copy.append(strong, small);
        const go = document.createElement('b');
        go.textContent = 'Open ›';
        btn.append(dot, copy, go);
        btn.addEventListener('click', async () => {
          interfaceUI?.closePopovers?.();
          try {
            await loadSelectedMatch(a.matchId, a.clubId, a.raw ? { allowScheduled: true, fromSchedule: true, scheduleHint: a.raw } : {});
            cricbuzzUI?.setTab?.('live');
            cricbuzzUI?.setPage?.('match');
          } catch (err) {
            notice(err?.message || 'Could not open live match.', 'error');
          }
        });
        frag.append(btn);
      }
      liveStrip.replaceChildren(frag);
    }
  }
  if (!listEl) return;
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'notif-empty';
    const title = document.createElement('strong');
    title.textContent = 'All caught up';
    const desc = document.createElement('p');
    desc.textContent = 'Live match alerts, boundary milestones, camera notices, and cloud studio updates appear here.';
    const chips = document.createElement('div');
    chips.className = 'notif-status-chips';
    const c1 = document.createElement('span');
    c1.textContent = state.session ? '● Cloud Connected' : '○ Studio Offline';
    const c2 = document.createElement('span');
    c2.textContent = state.score ? `Match #${state.score.matchId}` : 'No Match Selected';
    chips.append(c1, c2);
    empty.append(title, desc, chips);
    listEl.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  const now = Date.now();
  for (const item of items) {
    const row = document.createElement('div');
    row.className = `notif-item tone-${item.tone}${item.read ? '' : ' is-unread'}`;
    const dot = document.createElement('span');
    dot.className = 'notif-tone-dot';
    dot.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'notif-item-body';
    const top = document.createElement('div');
    top.className = 'notif-item-top';
    const ttl = document.createElement('strong');
    ttl.textContent = item.title;
    const time = document.createElement('time');
    time.textContent = formatRelativeTime(item.createdAt, now);
    top.append(ttl, time);
    const msg = document.createElement('p');
    msg.textContent = item.message;
    body.append(top, msg);
    row.append(dot, body);
    frag.append(row);
  }
  listEl.replaceChildren(frag);
}
$('notificationsButton')?.addEventListener('click', () => {
  const panel = $('notificationsPanel');
  if (!panel) return;
  const open = panel.hidden;
  interfaceUI?.closePopovers?.();
  if (open) {
    panel.dataset.seenLive = '1';
    notifications.syncLiveMatches(state.scheduleMatches, state.score);
    renderNotifications();
    panel.hidden = false;
    $('notificationsButton').setAttribute('aria-expanded', 'true');
    if ($('homeOverlayScrim')) $('homeOverlayScrim').hidden = false;
    notifications.markAllRead();
    setTimeout(() => {
      if ($('notificationsBadge')) $('notificationsBadge').hidden = true;
    }, 300);
  }
});
$('notifMarkRead')?.addEventListener('click', () => {
  notifications.markAllRead();
  renderNotifications();
});
const openHeaderStatus = () => {
  if (state.live) homeUI?.openStudio?.();
  else if (state.session) cricbuzzUI?.setPage?.('studio');
  else ui?.panel?.('settings');
};
$('cbHeaderLivePill')?.addEventListener('click', openHeaderStatus);
$('cbHeaderLivePill')?.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openHeaderStatus(); }
});
$('notifClear')?.addEventListener('click', () => {
  notifications.clear();
  renderNotifications();
});

function shouldShowNoticeBanner(type = 'info') {
  return type === 'error' || type === 'warning';
}
function notice(message, type = 'info') {
  clearTimeout(noticeTimer); noticeTimer = null;
  const text = String(message || '').trim();
  // Quiet-luxury UX: routine completed actions update the UI inline without popping up distracting banners.
  if (!text || !shouldShowNoticeBanner(type)) {
    $('notice').textContent = '';
    $('notice').className = 'notice';
    $('notice').hidden = true;
    $('dismissNotice').hidden = true;
    return;
  }
  $('notice').textContent = text;
  $('notice').className = `notice ${type}`;
  $('notice').hidden = false;
  $('dismissNotice').hidden = false;
  notifications.push({ message: text, tone: type });
  renderNotifications();
  if (type === 'warning') {
    noticeTimer = setTimeout(() => { $('notice').hidden = true; $('dismissNotice').hidden = true; }, 5000);
  }
}
function updateTelemetryHud() {
  const parts = [];
  let signalState = '';
  if (state.live) {
    const weak = (state.rttMs != null && state.rttMs > 450) || (state.uploadMbps > 0 && state.uploadMbps < 0.6);
    const fair = !weak && state.rttMs != null && state.rttMs > 220;
    signalState = weak ? 'warning' : 'good';
    parts.push(weak ? '● Weak' : fair ? '● Fair' : '● Strong');
    parts.push(`${state.uploadMbps.toFixed(1)} Mbps`);
    if (state.uploaded > 0) parts.push(`${(state.uploaded / 1048576).toFixed(1)} MB`);
  }
  if (state.live && state.rttMs != null) parts.push(`${state.rttMs} ms`);
  if (state.stream && state.audioPreset !== 'raw') parts.push(state.audioPreset === 'commentary' ? '🎙 Voice' : '🎙 Wind-Cut');
  if (state.coolMode) parts.push('Cool 24fps');
  if (state.batteryLevel != null) parts.push(`🔋 ${Math.round(state.batteryLevel * 100)}%${state.batteryCharging ? '⚡' : ''}`);
  if ($('telemetryHud')) {
    $('telemetryHud').textContent = parts.join(' · ');
    $('telemetryHud').hidden = parts.length === 0;
    $('telemetryHud').className = 'telemetry-hud' + (signalState ? ' ' + signalState : '');
  }
  if ($('dimTelemetry')) $('dimTelemetry').textContent = parts.length ? parts.join('  ·  ') : 'Upload active';
}
function health(id, text, kind = '') { $(id + 'Health').textContent = text; $(id + 'Dot').className = 'health-dot ' + kind; }
function currentDestinations() { return DESTS.filter(id => $('dest-' + id).checked && state.info?.destinations.find(d => d.id === id)?.configured); }
function issue() {
  if (state.session && $('overlayToggle').checked && state.score && state.scoreTransport !== 'relay') return 'Load this match on the relay, or turn off the score overlay.';
  return preflight({ connected: Boolean(state.session), encoderReady: state.info?.encoder.ready,
    camera: state.camera, destinations: currentDestinations(), overlay: $('overlayToggle').checked, score: state.score, resolution: state.captureResolution });
}
function updateControls() {
  const locked = state.live || state.starting || state.stopping;
  const matchElig = state.score ? matchStreamEligibility(state.score) : { allowed: true, reason: 'none', message: '' };
  $('goLive').disabled = locked || state.cameraBusy || state.scoreLoading || state.connecting || Boolean(state.destinationBusy) || Boolean(state.youtubeBusy) || !matchElig.allowed;
  $('goLive').setAttribute('aria-label', !matchElig.allowed ? matchElig.message : issue() ? 'Set up stream before starting' : 'Start camera upload');
  $('goLive').hidden = state.live || state.stopping || !matchElig.allowed;
  if ($('transportHint') && !state.live && !state.stopping) {
    $('transportHint').textContent = !matchElig.allowed
      ? (state.score?.status === 'complete' ? 'Completed match · Scorecard only' : (matchElig.label || 'Streams open on match day'))
      : 'One camera. One upload.';
  }
  $('stopLive').hidden = !(state.live || state.stopping);
  $('stopLive').disabled = state.stopping;
  $('stopLive').textContent = state.stopping ? 'Stopping…' : '■ Stop stream';
  for (const id of ['qualitySelect', 'overlayToggle', 'relayUrl', 'relayToken', 'connectRelay', 'disconnectRelay', 'matchInput', 'clubInput', 'loadMatch']) $(id).disabled = locked || Boolean(state.destinationBusy);
  $('connectRelay').disabled = locked || state.connecting || Boolean(state.destinationBusy);
  $('overlayToggle').disabled = locked && (!state.live || !state.programEnabled);
  for (const id of ['autoMilestones', 'autoCards', 'autoStingers', 'autoEndOnResult']) if ($(id)) $(id).disabled = locked;
  if ($('torchToggle')) {
    $('torchToggle').disabled = !state.stream || !state.torchSupported;
    $('torchToggle').setAttribute('aria-pressed', String(state.torchOn));
    $('torchToggle').textContent = state.torchSupported ? (state.torchOn ? '🔦 Torch on' : '🔦 Torch off') : '🔦 Torch unavailable';
  }
  updateTelemetryHud();
  if ($('coolModeToggle')) $('coolModeToggle').disabled = locked || state.cameraBusy;
  if ($('coolPresetBtn')) $('coolPresetBtn').disabled = locked || state.cameraBusy;
  if ($('allowScheduledToggle')) $('allowScheduledToggle').disabled = locked || Boolean(state.scoreLoading);
  document.body.classList.toggle('eco-streaming', Boolean(state.coolMode && (state.live || state.starting)));
  $('loadMatch').disabled = locked || Boolean(state.scoreLoading);
  $('cameraSelect').disabled = locked || !state.stream || state.cameraBusy;
  $('openCamera').disabled = state.cameraBusy || locked;
  $('closeCamera').disabled = !state.stream || locked || state.cameraBusy;
  $('micToggle').disabled = !state.stream?.getAudioTracks().length;
  $('previewToggle').disabled = !state.stream;
  $('dimScreen').disabled = !state.live;
  const pipAvailable = Boolean(state.stream && bgKeeper.isPiPSupported());
  if ($('pipButton')) {
    $('pipButton').disabled = !state.stream;
    $('pipButton').setAttribute('aria-pressed', String(state.pipActive));
    $('pipButton').classList.toggle('active', state.pipActive);
  }
  if ($('openPipBtn')) {
    $('openPipBtn').disabled = !state.stream;
    $('openPipBtn').textContent = state.pipActive ? 'Close mini preview (PiP)' : (pipAvailable ? 'Float mini preview (PiP)' : 'Mini preview (PiP unavailable)');
  }
  if ($('gimbalModeSelect')) $('gimbalModeSelect').disabled = locked || state.cameraBusy;
  const flipLocked = locked || state.cameraBusy;
  if ($('flipCameraBtn')) {
    $('flipCameraBtn').disabled = flipLocked;
    $('flipCameraBtn').classList.toggle('active', state.facingMode === 'user');
    $('flipCameraBtn').setAttribute('aria-label', state.facingMode === 'user' ? 'Front camera active · Tap to switch to Rear' : 'Rear camera active · Tap to switch to Front');
  }
  if ($('flipCameraPanelBtn')) {
    $('flipCameraPanelBtn').disabled = flipLocked;
    $('flipCameraPanelBtn').textContent = state.facingMode === 'user' ? '⇄ Switch to Rear Pitch Cam' : '⇄ Switch to Front Cam';
  }
  const canRec = Boolean(state.stream && localRecorder.isSupported());
  if ($('recordClipBtn')) {
    $('recordClipBtn').disabled = !canRec && !state.localRecording;
    $('recordClipBtn').classList.toggle('recording', state.localRecording);
    $('recordClipBtn').setAttribute('aria-pressed', String(state.localRecording));
    $('recordClipBtn').setAttribute('aria-label', state.localRecording ? 'Stop and save local backup clip' : 'Record local HD backup to device');
  }
  if ($('recordClipPanelBtn')) {
    $('recordClipPanelBtn').disabled = !canRec && !state.localRecording;
    $('recordClipPanelBtn').setAttribute('aria-pressed', String(state.localRecording));
    $('recordClipPanelBtn').textContent = state.localRecording ? '■ Stop & Save Local Backup' : '● Record Local HD Backup';
  }
  if ($('broadcastProfiles')) {
    for (const btn of $('broadcastProfiles').querySelectorAll('button[data-broadcast-profile]')) {
      btn.disabled = locked || state.cameraBusy;
      const p = btn.dataset.broadcastProfile;
      const activeProfile = (p === 'pro1080' && state.captureResolution === '1080' && !state.coolMode)
        || (p === 'match720' && state.captureResolution === '720' && !state.coolMode)
        || (p === 'cool720' && state.captureResolution === '720' && state.coolMode)
        || (p === 'low480' && state.captureResolution === '480');
      btn.classList.toggle('active', activeProfile);
      btn.setAttribute('aria-pressed', String(activeProfile));
    }
  }
  if ($('runNetworkTest')) {
    $('runNetworkTest').disabled = locked || state.networkTesting;
    $('runNetworkTest').textContent = state.networkTesting ? 'Testing uplink…' : '⚡ Test Live Uplink';
  }
  if ($('applyNetworkRec')) {
    $('applyNetworkRec').disabled = locked || state.cameraBusy || !state.networkProbe;
  }
  if ($('gimbalButton')) {
    $('gimbalButton').disabled = locked || state.cameraBusy;
    const isOn = state.gimbalMode !== 'off';
    $('gimbalButton').setAttribute('aria-pressed', String(isOn));
    $('gimbalButton').setAttribute('aria-label', `Gimbal stabilization: ${STABILIZER_MODES[state.gimbalMode]?.label || 'Off'}`);
    $('gimbalButton').classList.toggle('active', state.gimbalMode === 'hardware' || state.gimbalMode === 'smooth');
    $('gimbalButton').classList.toggle('pro', state.gimbalMode === 'pro');
  }
  if ($('gimbalStatus')) {
    $('gimbalStatus').textContent = state.gimbalMode === 'hardware'
      ? 'Hardware OIS active (Zero Heat): uses the camera sensor’s built-in stabilizer with 0% canvas crop — sharpest clarity and coolest phone.'
      : state.gimbalMode === 'pro'
        ? 'Pro Gimbal active: smooths handheld shake (10% margin) + levels horizon tilt with gyroscope.'
        : state.gimbalMode === 'smooth'
          ? 'Software Gimbal EIS active: half-rate motion smoothing for handheld shooting.'
          : 'Off: streams raw native camera sensor directly with zero processing overhead.';
  }
  if ($('recQualitySelect')) $('recQualitySelect').disabled = state.localRecording;
  if ($('thermalCoolBtn')) {
    const canCool = Boolean(state.live || state.localRecording);
    $('thermalCoolBtn').disabled = !canCool;
    $('thermalCoolBtn').textContent = state.live
      ? '❄ Cool Down Now (OLED Blackout Mode)'
      : state.localRecording
        ? (state.previewOff ? '◉ Resume Camera Monitor' : '❄ Cool Down Now (Pause Monitor · Keep Recording)')
        : '❄ Cool Down Now (OLED Blackout Mode)';
  }
  if ($('orientationSelect')) $('orientationSelect').disabled = locked || state.cameraBusy;
  if ($('pictureProfileSelect')) $('pictureProfileSelect').disabled = (locked && !stabilizer.running) || state.cameraBusy;
  if ($('audioPresetSelect')) $('audioPresetSelect').disabled = (locked && !audioStudio.active) || state.cameraBusy;
  if ($('micGainSlider')) $('micGainSlider').disabled = locked && !audioStudio.active;
  if ($('exposureSlider')) $('exposureSlider').disabled = !state.stream || !state.exposureCap;
  if ($('directorToggle')) {
    $('directorToggle').hidden = !state.live;
    $('directorToggle').setAttribute('aria-pressed', String(state.directorDockOpen));
    $('directorToggle').classList.toggle('active', state.directorDockOpen);
  }
  if ($('directorDock')) {
    $('directorDock').hidden = !state.live || !state.directorDockOpen;
    for (const id of ['quickFour', 'quickSix', 'quickWicket', 'quickBat', 'quickBowl', 'quickSummary']) {
      if ($(id)) $(id).disabled = !state.live || !state.programEnabled;
    }
    if ($('markMomentBtn')) $('markMomentBtn').disabled = !state.live;
  }
  if ($('readinessStrip')) {
    $('readinessStrip').hidden = Boolean(state.live || state.starting || state.stopping);
    const cloudOk = Boolean(state.session && state.info?.encoder?.ready);
    const matchOk = (!state.score || matchElig.allowed) && (!$('overlayToggle')?.checked || Boolean(state.score));
    const destOk = currentDestinations().length > 0;
    const camOk = Boolean(state.stream && state.camera && captureReady(state.camera, state.captureResolution));
    const setPill = (id, ok, label) => {
      const el = $(id);
      if (!el) return;
      el.classList.toggle('ready', ok);
      el.replaceChildren(document.createElement('i'), document.createTextNode(ok ? `${label} ✓` : label));
    };
    setPill('readyCloud', cloudOk, 'Cloud');
    setPill('readyMatch', matchOk, !matchElig.allowed ? (state.score?.status === 'complete' ? 'Final · View only' : 'Not Match Day') : 'Match');
    setPill('readyDest', destOk, 'Platform');
    setPill('readyCamera', camOk, 'Camera');
  }
  if ($('orientationButton')) {
    const isLocked = state.orientationLock !== 'auto';
    $('orientationButton').disabled = locked || state.cameraBusy;
    $('orientationButton').setAttribute('aria-pressed', String(isLocked));
    $('orientationButton').setAttribute('aria-label', `Orientation: ${state.orientationLock === 'landscape' ? 'Landscape locked' : state.orientationLock === 'portrait' ? 'Portrait locked' : 'Auto rotate'}`);
    $('orientationButton').classList.toggle('active', isLocked);
  }
  renderGimbalHud();
  renderThermalState();
  for (const id of DESTS) $('dest-' + id).disabled = locked || !state.info?.destinations.find(d => d.id === id)?.configured;
  $('startHint').textContent = state.live ? 'Camera upload active. Background keep-alive is on — tap Mini PiP on phones before switching apps.'
    : state.stopping ? 'Finishing the current stream…' : state.starting ? 'Connecting and preparing the encoder…' : issue() || 'Ready. Check your platform previews after starting.';
  $('streamState').replaceChildren();
  const dot = document.createElement('i'); $('streamState').append(dot, document.createTextNode(state.live ? ' SENDING' : state.starting ? ' CONNECTING' : state.stopping ? ' STOPPING' : ' STANDBY'));
  $('streamState').classList.toggle('sending', state.live);
  $('broadcastLabel').textContent = state.live ? 'CAMERA UPLOAD ACTIVE' : 'READY WHEN YOU ARE';
  ui?.update();
  youtubeUI?.update();
  homeUI?.update();
  cricbuzzUI?.update();
  setupUI?.update();
  matchUI?.update();
  savedUI?.update();
  accountUI?.update();
  interfaceUI?.update();
}
async function api(path, options = {}, authToken = state.session) {
  const deviceRequest = ['/api/device/restore', '/api/device/link','/api/account/status','/api/account/login','/api/account/register','/api/account/recover'].includes(path);
  if (!state.relay || !authToken && !deviceRequest) throw new Error('Connect the relay first.');
  let response;
  const { timeoutMs = 20000, ...requestOptions } = options;
  try {
    response = await fetch(state.relay + path, { ...requestOptions, cache: 'no-store', credentials: state.relay === location.origin ? 'same-origin' : 'omit',
      redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(Math.max(1000, Math.min(60000, timeoutMs))),
      headers: { 'Content-Type': 'application/json', ...(authToken ? {Authorization: `Bearer ${authToken}`} : {}), 'X-MK97-Origin': location.origin, ...(options.headers || {}) } });
  } catch { throw new Error('Relay unreachable. Check its HTTPS address, internet connection and ALLOWED_ORIGINS setting.'); }
  let data; try { data = await response.json(); } catch { throw new Error('The address did not return a MK97 relay response.'); }
  if (!response.ok) {
    const error = new Error(data.error || 'Relay request failed.'); error.payload = data; error.status = response.status; throw error;
  }
  return data;
}
function renderRelay() {
  youtubeUI?.accept(state.info?.youtube || null);
  savedUI?.accept(state.info);
  accountUI?.accept(state.info);
  const connected = Boolean(state.session);
  const cloudVersion = state.info?.version;
  $('relayVersion').textContent = connected ? `Cloud reader ${cloudVersion || 'unknown version'} · MK97 website 1.9.0${cloudVersion !== '1.9.0' ? ' · Deploy v1.9.0 to Render to use the matching update.' : ''}` : '';
  $('relayForm').hidden = connected; $('relayConnected').hidden = !connected;
  $('connectionBadge').replaceChildren(); const i = document.createElement('i');
  $('connectionBadge').append(i, document.createTextNode(connected ? ' Secure relay connected' : ' Relay disconnected'));
  $('connectionBadge').classList.toggle('connected', connected);
  $('relayState').textContent = connected ? 'Connected' : 'Offline'; $('relayState').classList.toggle('good', connected);
  for (const id of DESTS) {
    const d = state.info?.destinations.find(x => x.id === id);
    if (!state.live) $(id + 'Status').textContent = d?.configured ? d.mode === 'account' ? 'YouTube account setup ready' : d.mode === 'saved' ? 'Saved studio key · ready' : d.mode === 'session' ? 'Temporary session key · ready' : 'Server key configured · ready' : d?.error || 'Add a stream key or connect an account';
    $(id + 'Status').className = 'destination-status' + (d?.configured ? ' good' : '');
    $(id + 'Resolution').textContent = id === 'instagram' ? (d?.resolution?.startsWith('1080') ? '1080p · portrait (check acceptance)' : '720p · portrait compatibility') : '1080p · landscape';
    if (!d?.configured) $('dest-' + id).checked = false;
  }
  updateControls();
}
async function connectIdentity(identity, quiet = false) {
  const previousSession=state.session,info=await api('/api/info',{},identity.sessionToken);if(state.session!==previousSession)return;
  if (info.name !== 'MK97 relay' || !Array.isArray(info.destinations)) throw new Error('Incompatible relay response.');
  state.session = identity.sessionToken; state.sessionExpiry = identity.expiresAt;const session=state.session;
  state.info = info; save('relay', state.relay); $('relayUrl').value = state.relay;
  $('relayExpiry').textContent = identity.remembered ? 'Remembered until ' + new Date(identity.deviceExpiresAt).toLocaleDateString() :
    'Session expires ' + new Date(identity.expiresAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  const preferences = info.savedStudio?.preferences || {};
  if (!state.camera && !state.live && ['auto','1080','720','480'].includes(preferences.resolution)) state.captureResolution = preferences.resolution;
  if (['balanced','detail'].includes(preferences.quality)) $('qualitySelect').value = preferences.quality;
  for (const [key,id] of [['overlay','overlayToggle'],['milestones','autoMilestones'],['cards','autoCards']]) if (typeof preferences[key] === 'boolean') $(id).checked = preferences[key];
  if (typeof preferences.watchUrl === 'string') $('watchUrl').value = preferences.watchUrl;
  for (const id of DESTS) $('dest-' + id).checked = Boolean(info.destinations.find(d=>d.id===id)?.configured && preferences.destinations?.includes(id));
  if (!Array.isArray(preferences.destinations)) { const first = info.destinations.find(d=>d.configured); if (first) $('dest-'+first.id).checked = true; }
  renderRelay(); savedUI?.synced();
  if (!quiet) notice(info.encoder.ready ? identity.remembered ? 'Studio connected and remembered on this device.' : 'Studio connected for this session.' : info.encoder.error, info.encoder.ready ? 'success' : 'error');
  else if ($('notice').classList.contains('error')) notice('');
  refreshLeagueSchedule({ clubId: $('clubInput').value || '300' });
  if (!feed.ids && preferences.match) {
    try { const ref = preferences.match; if (ref.league) save('league.' + ref.clubId, ref.league); await loadSelectedMatch(ref.matchId, ref.clubId); } catch (e) { if (session === state.session) notice(e.message,'error'); }
  } else await feed.changeSource();
  if (session === state.session && oneClick?.getState().pending) {
    setTimeout(() => { if (session === state.session) oneClick.resumePending(); }, 180);
  }
}
$('relayForm').addEventListener('submit', async event => {
  event.preventDefault(); if (state.live || state.starting || state.connecting) return;
  const remember = $('rememberDevice').checked && !$('rememberDevice').disabled;
  state.connecting = true; updateControls(); let master = $('relayToken').value.trim();
  try {
    state.relay = relayOrigin($('relayUrl').value.trim());
    const identity = await api('/api/session', {method:'POST', body:JSON.stringify({remember,deviceName:$('deviceName').value}), timeoutMs:60000}, master);
    await connectIdentity(identity);
  } catch (error) {
    state.session = null; state.info = null; notice(error.message, 'error');
  } finally { state.connecting = false; master = ''; $('relayToken').value = ''; renderRelay(); }
});
async function clearConnection() {
  state.session = null; state.info = null; state.score = null; renderScore(null); renderRelay(); await feed.changeSource();
}
function wipeBrowserStorage(includeRelay = true) {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('mk97.') || k.startsWith('boundary.'))) keys.push(k);
    }
    for (const k of keys) if (includeRelay || k !== 'mk97.relay') localStorage.removeItem(k);
  } catch {}
  try { sessionStorage.clear(); } catch {}
  for (const id of ['accountPassword', 'relayToken', 'ytKeyInput', 'destinationKey']) if ($(id)) $(id).value = '';
  if (includeRelay) {
    for (const id of ['accountEmail', 'watchUrl']) if ($(id)) $(id).value = '';
  }
}
async function disconnect() {
  if (state.live || state.starting || state.connecting) return;
  try { if (state.session) await api('/api/logout', {method:'POST',body:'{}'}); }
  catch (e) { notice('Sign-out could not be confirmed. ' + e.message,'error'); return; }
  wipeBrowserStorage(false);
  await clearConnection(); notice('This device is signed out and local session traces cleared. Saved studio connections remain available to your other linked devices.');
}
$('disconnectRelay').addEventListener('click', disconnect);
$('clearLocalData')?.addEventListener('click', async () => {
  if (state.live || state.starting || state.stopping) return notice('Stop the active stream before clearing browser data.', 'error');
  wipeBrowserStorage(true);
  state.autoEndOnResult = true;
  if ($('autoEndOnResult')) $('autoEndOnResult').checked = true;
  state.backgroundStream = true;
  if ($('backgroundStreamToggle')) $('backgroundStreamToggle').checked = true;
  bgKeeper.setEnabled(true);
  state.gimbalMode = 'hardware';
  if ($('gimbalModeSelect')) $('gimbalModeSelect').value = 'hardware';
  stabilizer.setMode('hardware');
  state.recQuality = 'high';
  if ($('recQualitySelect')) $('recQualitySelect').value = 'high';
  state.thermalShield = true;
  if ($('thermalShieldToggle')) $('thermalShieldToggle').checked = true;
  state.orientationLock = 'auto';
  if ($('orientationSelect')) $('orientationSelect').value = 'auto';
  state.pictureProfile = 'natural';
  if ($('pictureProfileSelect')) $('pictureProfileSelect').value = 'natural';
  stabilizer.setPictureProfile('natural');
  state.audioPreset = 'wind';
  state.micGain = 1;
  if ($('audioPresetSelect')) $('audioPresetSelect').value = 'wind';
  if ($('micGainSlider')) $('micGainSlider').value = '1';
  if ($('micGainValue')) $('micGainValue').textContent = '100%';
  audioStudio.setPreset('wind'); audioStudio.setGain(1);
  state.autoReconnect = true;
  if ($('autoReconnectToggle')) $('autoReconnectToggle').checked = true;
  moments.clear(); renderMoments();
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  } catch {}
  notice('All local browser preferences and caches cleared. MK97 collects zero tracking or personal data.', 'success');
});
const matchAccumulator = createMatchAccumulator();
const completedMatchCache = new Map();
function cacheCompletedScore(s) {
  if (!s?.clubId || !s?.matchId || s.status !== 'complete') return;
  const key = `${s.clubId}:${s.matchId}`;
  if (completedMatchCache.has(key)) completedMatchCache.delete(key);
  completedMatchCache.set(key, s);
  while (completedMatchCache.size > 30) completedMatchCache.delete(completedMatchCache.keys().next().value);
}
function renderScore(result) {
  const prevStatus = state.score?.status, prevMatch = state.score ? `${state.score.clubId}:${state.score.matchId}` : '';
  const rawScore = result?.score || null;
  const s = rawScore ? matchAccumulator.record(rawScore) : null;
  if (s?.status === 'complete') cacheCompletedScore(s);
  state.score = s; state.scoreError = result?.error || ''; state.scoreTransport = result?.transport || state.scoreTransport || '';
  $('scoreOverlay').hidden = !s || !$('overlayToggle').checked;
  if (!s) {
    ui?.score(null);
    $('seriesTitle').textContent = 'MK97 · Cricket studio';
    $('groundTitle').textContent = result?.ids ? `Match ${result.ids.matchId} · Club ${result.ids.clubId} · awaiting source` : 'Load your CricClubs match';
    $('matchTitle').textContent = 'Waiting for your scorecard';
    $('matchStatus').textContent = result?.error || 'Paste your scorecard URL or load the Match ID.';
    health('score', result?.error ? 'Score feed unavailable' : 'Score not connected', result?.error ? 'bad' : '');
    updateControls(); return;
  }
  const sameMatch = prevMatch === `${s.clubId}:${s.matchId}`;
  if (sameMatch && prevStatus === 'scheduled' && s.status === 'live') {
    notice(`Match ${s.matchId} is now LIVE on CricClubs! (${s.batting} ${s.runs}/${s.wickets})`, 'success');
    if (state.session && !s.cards?.complete && s.scorecard?.state !== 'complete' && s.scorecard?.state !== 'blocked') {
      api('/api/score/full-match', { method: 'POST', body: JSON.stringify({ force: false, includeHtml: true }) }).then(scraped => {
        if (scraped?.score && state.score?.matchId === scraped.score.matchId && state.score?.clubId === scraped.score.clubId) {
          renderScore({ ...result, ...scraped, transport: 'relay' });
        }
      }).catch(() => {});
    }
  }
  youtubeUI?.syncFromMatch?.(s);
  const delayed = s.stale || Date.now() - s.fetchedAt > 30000;
  const eq = calculateEquation(s);
  $('overlayTeam').textContent = s.batting || '—';
  $('overlayRuns').textContent = eq.isScheduled ? 'VS' : `${s.runs}/${s.wickets}`;
  $('overlayOvers').textContent = eq.isScheduled ? (s.stats?.date || 'Scheduled') : `${s.overs} ov`;
  $('overlayRate').textContent = eq.isScheduled ? `Match ${s.matchId}` : eq.crr ? `CRR ${eq.crr}` : '';
  if ($('battingLogo')) $('battingLogo').textContent = (s.batting || 'CC').slice(0, 3).toUpperCase();
  if ($('bowlingLogo')) $('bowlingLogo').textContent = (s.bowling || 'CC').slice(0, 3).toUpperCase();
  if (eq.isScheduled) {
    $('overlayStatus').textContent = delayed ? 'SCORE DELAYED' : 'MATCH SCHEDULED';
    $('requiredRate').textContent = 'SCHEDULED';
    $('requiredRate').hidden = false;
    $('overlayDetail').textContent = s.detail || s.stats?.date || 'Waiting for CricClubs live scoring';
    $('oppositionTeam').textContent = s.bowling || 'OPPOSITION';
  } else if (eq.isChasing) {
    $('overlayStatus').textContent = delayed ? 'SCORE DELAYED' : eq.isComplete ? 'MATCH COMPLETE' : s.superOver ? 'SUPER OVER' : '2ND INNINGS · CHASE';
    $('requiredRate').textContent = eq.rrr ? `RRR ${eq.rrr}` : (eq.target ? `TARGET ${eq.target}` : 'RRR —');
    $('requiredRate').hidden = false;
    $('overlayDetail').textContent = eq.isComplete ? (s.result || 'MATCH COMPLETE') : eq.runsNeeded !== null ? (eq.runsNeeded === 0 ? 'SCORES LEVEL' : `NEED ${eq.runsNeeded} RUNS FROM ${eq.ballsLeft}b`) : (s.detail || `TARGET ${eq.target || '—'}`);
    $('oppositionTeam').textContent = eq.oppTeam ? `${eq.oppTeam.code || eq.oppTeam.name} ${eq.oppTeam.runs}/${eq.oppTeam.wickets}` : (s.bowling ? `v ${s.bowling}` : 'OPPOSITION');
  } else {
    $('overlayStatus').textContent = delayed ? 'SCORE DELAYED' : eq.isComplete ? 'MATCH COMPLETE' : s.superOver ? 'SUPER OVER' : '1ST INNINGS · BATTING FIRST';
    $('requiredRate').textContent = `PROJ ${eq.projected}`;
    $('requiredRate').hidden = false;
    $('overlayDetail').textContent = eq.isComplete ? (s.result || 'MATCH COMPLETE') : `1ST INNINGS · PROJ ${eq.projected} (${eq.maxOvers} OV)`;
    $('oppositionTeam').textContent = s.bowling ? `${s.bowling} (YET TO BAT)` : 'YET TO BAT';
  }
  const b0 = s.batters?.[0];
  if ($('batter1Name')) $('batter1Name').textContent = b0 ? b0.name.slice(0, 18) : '—';
  if ($('batter1Runs')) $('batter1Runs').textContent = b0 ? `${b0.runs || 0} (${b0.balls || 0})` : '—';
  const b1 = s.batters?.[1];
  if ($('batter2Name')) $('batter2Name').textContent = b1 ? b1.name.slice(0, 18) : '—';
  if ($('batter2Runs')) $('batter2Runs').textContent = b1 ? `${b1.runs || 0} (${b1.balls || 0})` : '—';
  const bw = s.bowler || s.bowlers?.[0];
  if ($('bowlerName')) $('bowlerName').textContent = bw ? bw.name.slice(0, 18) : '—';
  if ($('bowlerFigures')) $('bowlerFigures').textContent = bw ? `${bw.wickets ?? 0}/${bw.runs ?? 0} (${bw.overs ?? 0} ov)` : '—';
  $('scoreOverlay').classList.toggle('delayed', delayed);
  $('matchTitle').textContent = eq.isScheduled ? `${s.batting} vs ${s.bowling} · Scheduled` : `${s.batting} ${s.runs}/${s.wickets} · ${s.overs} ov`;
  const teams = s.teams?.map(t => `${t.code} ${t.runs}/${t.wickets} (${t.overs})`).join(' · ');
  $('matchStatus').textContent = result?.error || (eq.isScheduled ? ([s.stats?.date, s.ground, 'Waiting for live scoring (polls every 3s)'].filter(Boolean).join(' · ')) : teams) || `${s.source} · Match ${s.matchId} · ${s.status === 'complete' ? 'Completed' : 'Feed connected'}`;
  $('scoreFreshness').textContent = `${delayed ? 'Last successful fetch' : 'Fetched'} ${new Date(s.fetchedAt).toLocaleTimeString()} · ${result.delivery === 'push' ? 'live relay link · source checks' : 'refresh'} every ${result.pollSeconds || (eq.isScheduled ? 3 : 5)}s${s.partialView ? ' · limited CricClubs view' : ''}`;
  $('dimScore').textContent = eq.isScheduled ? `${s.batting} vs ${s.bowling} · Scheduled` : `${s.batting} ${s.runs}/${s.wickets} (${s.overs})${delayed ? ' · delayed' : ''}`;
  ui?.score(s);
  health('score', delayed ? 'Score delayed' : eq.isScheduled ? 'Match scheduled · auto-live' : s.status === 'complete' ? 'Match complete' : 'Score connected', delayed ? 'warning' : 'good');
  if (state.live) bgKeeper.updateMediaSession();
  if (state.live && !state.stopping && !state.relayAutoEndSupported && !state.startedMatchComplete && !state.autoEndCancelled && !state.clientAutoEndTimer && Boolean($('autoEndOnResult')?.checked ?? true) && isMatchResultPublished(s)) {
    const resultText = s.result;
    const delayMs = 20000;
    if (state.programEnabled && $('overlayToggle')?.checked) { try { sendControl({ type: 'card', kind: 'summary' }); } catch {} }
    showAutoEndCountdown(resultText, delayMs);
    notice(`Match ended on CricClubs (${resultText}). Ending stream in 20s…`, 'warning');
    state.clientAutoEndTimer = setTimeout(async () => {
      state.clientAutoEndTimer = null;
      if (!state.live || state.stopping || state.autoEndCancelled) return;
      state.autoEndStoppedResult = resultText;
      const ytState = state.info?.youtube?.broadcast?.state;
      if ($('dest-youtube')?.checked && state.info?.youtube?.connected && ytState && !['complete', 'revoked'].includes(ytState)) {
        try { await api('/api/youtube/transition', { method: 'POST', body: JSON.stringify({ state: 'complete' }) }); } catch {}
      }
      if (state.live && !state.stopping && !state.autoEndCancelled) {
        stopStream();
      }
    }, delayMs);
  }
  updateControls();
  renderScheduleLists();
  oneClick?.handleScoreUpdate?.(s);
}
const feed = createFeed({
  onUpdate: result => { renderScore(result); if (result?.status === 401) notice('Relay session expired. Disconnect and reconnect in Settings.', 'error'); },
  getRelay: () => state.session ? { session: state.session, request: api,
    subscribe: (ids, callbacks) => subscribeRelayScores({ relay: state.relay, session: state.session, origin: location.origin, ids, ...callbacks }) } : null,
  visible: () => document.visibilityState === 'visible' || state.live
});
async function pollScore() {
  if (!feed.ids && state.score?.matchId && state.score?.clubId) {
    return loadSelectedMatch(state.score.matchId, state.score.clubId, { force: true, fromSchedule: true });
  }
  return feed.refresh();
}
let lastScheduleRenderSig = '';
function renderScheduleLists() {
  const all = state.scheduleMatches || [];
  notifications.syncLiveMatches(all, state.score);
  renderNotifications();
  const list = filterScheduleMatches(all, { filter: state.scheduleFilter, query: state.scheduleQuery });
  const activeKey = state.score ? `${state.score.clubId}:${state.score.matchId}` : '';
  const clubVal = state.scheduleClubId || $('clubInput').value || '300';
  const renderSig = JSON.stringify([state.scheduleLoading, state.scheduleNote, state.scheduleFilter, state.scheduleQuery, activeKey, clubVal, list.map(m => `${m.clubId}:${m.matchId}:${m.status}:${m.t1Score || ''}:${m.t2Score || ''}:${m.result || ''}`)]);
  if (renderSig === lastScheduleRenderSig) return;
  lastScheduleRenderSig = renderSig;
  const statusText = state.scheduleLoading
    ? `Scanning Club ${$('clubInput').value || '300'} schedule on CricClubs…`
    : all.length
      ? `${list.length} of ${all.length} match${all.length === 1 ? '' : 'es'} shown for Club ${clubVal}. Tap any match to load.`
      : (state.scheduleNote || 'No recent matches discovered automatically. Enter a Match ID above or paste CricClubs schedule text.');
  for (const statusId of ['homeScheduleStatus', 'matchScheduleStatus']) {
    if ($(statusId)) $(statusId).textContent = statusText;
  }
  if ($('homeOpenLeagueFixtures')) {
    const lPath = state.scheduleLeague || knownLeague(clubVal)?.league || 'FWCWL';
    try {
      $('homeOpenLeagueFixtures').href = leagueFixturesUrl(clubVal, lPath);
      const lName = clubVal === '1507' ? 'TPL' : (knownLeague(clubVal)?.label || lPath);
      $('homeOpenLeagueFixtures').textContent = `Open ${lName} on CricClubs ↗`;
    } catch {}
  }
  if ($('homeScrapeLeagueSchedule')) {
    $('homeScrapeLeagueSchedule').disabled = Boolean(state.scheduleLoading || state.live || state.starting);
  }
  for (const filterBoxId of ['homeScheduleFilters', 'matchScheduleFilters']) {
    const box = $(filterBoxId);
    if (!box) continue;
    for (const pill of box.querySelectorAll('[data-schedule-filter]')) {
      pill.setAttribute('aria-pressed', String(pill.dataset.scheduleFilter === (state.scheduleFilter || 'all')));
    }
  }
  for (const rootId of ['homeScheduleList', 'matchScheduleList']) {
    const root = $(rootId);
    if (!root) continue;
    if (all.length && !list.length) {
      const empty = document.createElement('p');
      empty.className = 'helper';
      empty.textContent = 'No matches match this filter. Try "All" or clear search.';
      root.replaceChildren(empty);
      continue;
    }
    const frag = document.createDocumentFragment();
    for (const m of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `schedule-card status-${m.status || 'scheduled'}` + (activeKey === `${m.clubId}:${m.matchId}` ? ' active' : '');
      const head = document.createElement('div');
      head.className = 'schedule-card-head';
      const badge = document.createElement('span');
      badge.className = 'schedule-badge ' + (m.status || 'scheduled');
      badge.textContent = m.status === 'live' ? '● LIVE' : m.status === 'complete' ? '✓ FINAL' : '◷ SCHEDULED';
      const idSpan = document.createElement('span');
      idSpan.textContent = `Match #${m.matchId}`;
      head.append(badge, idSpan);
      const teams = document.createElement('div');
      teams.className = 'schedule-teams';
      teams.textContent = `${m.team1 || 'Team A'} vs ${m.team2 || 'Team B'}`;
      const meta = document.createElement('div');
      meta.className = 'schedule-meta';
      const elig = matchStreamEligibility(m);
      const streamTag = m.status === 'complete' ? 'Scorecard only' : (!elig.allowed ? `🔒 ${elig.label || 'Match day only'}` : '');
      const scoreSummary = [m.t1Score ? `${m.t1Code || 'T1'} ${m.t1Score}` : '', m.t2Score ? `${m.t2Code || 'T2'} ${m.t2Score}` : ''].filter(Boolean).join(' · ');
      meta.textContent = [scoreSummary, m.date, m.ground, m.result, streamTag, m.series].filter(Boolean).join(' · ') || `${m.league || 'CricClubs'} · Club ${m.clubId}`;
      btn.append(head, teams, meta);
      btn.addEventListener('click', async () => {
        if (m.fixtureOnly || !/^[1-9]\d{0,11}$/.test(String(m.matchId))) {
          const elig = matchStreamEligibility(m);
          notice(elig.allowed ? `Match day fixture (${m.team1} vs ${m.team2}). Enter its live CricClubs Match ID above.` : elig.message, 'info');
          return;
        }
        if (state.live || state.starting || state.stopping || state.scoreLoading) {
          notice('Stop the current broadcast before switching matches.', 'error');
          return;
        }
        try {
          if (m.league) save('league.' + m.clubId, m.league);
          const loaded = await loadSelectedMatch(m.matchId, m.clubId, { allowScheduled: true, fromSchedule: true, scheduleHint: m });
          notice(`Loaded ${m.team1} vs ${m.team2} (Match ${m.matchId})${loaded?.score?.status === 'scheduled' ? ' · waiting for live start' : ''}.`, 'success');
        } catch (err) {
          notice(err.message, 'error');
        }
      });
      frag.append(btn);
    }
    root.replaceChildren(frag);
  }
  cricbuzzUI?.update();
}

function readSavedCustomSchedule(clubId) {
  try {
    const raw = saved('schedule.' + clubId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(m => m && m.clubId && m.matchId) : [];
  } catch { return []; }
}
function saveCustomSchedule(clubId, items) {
  try {
    const cleanItems = (Array.isArray(items) ? items : []).filter(m => m && String(m.clubId) === String(clubId) && m.matchId).slice(0, 60);
    save('schedule.' + clubId, JSON.stringify(cleanItems));
  } catch {}
}
function mergeLeagueMatches(discovered, customItems) {
  const byKey = new Map();
  for (const item of customItems || []) {
    if (item?.clubId && item?.matchId) byKey.set(`${item.clubId}:${item.matchId}`, item);
  }
  for (const item of discovered || []) {
    if (!item?.clubId || !item?.matchId) continue;
    const key = `${item.clubId}:${item.matchId}`;
    const prev = byKey.get(key);
    byKey.set(key, prev ? { ...prev, ...item, date: item.date || prev.date || '', ground: item.ground || prev.ground || '' } : item);
  }
  return sortScheduleMatches([...byKey.values()]);
}

const leagueScheduleMemCache = new Map();
const SCHED_CACHE_TTL_MS = 10 * 60 * 1000;
function readCachedSchedule(clubId) {
  const mem = leagueScheduleMemCache.get(String(clubId));
  if (mem && Array.isArray(mem.matches) && mem.matches.length) return mem;
  try {
    const raw = sessionStorage.getItem(`mk97.schedCache.v1.${clubId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.matches) && parsed.matches.length && (Date.now() - Number(parsed.at || 0)) < 60 * 60 * 1000) {
      leagueScheduleMemCache.set(String(clubId), parsed);
      return parsed;
    }
  } catch {}
  return null;
}
function writeCachedSchedule(clubId, league, matches) {
  const cleanList = Array.isArray(matches) ? matches.slice(0, 60) : [];
  const entry = { clubId: String(clubId), league: String(league || ''), at: Date.now(), matches: cleanList };
  leagueScheduleMemCache.set(String(clubId), entry);
  state.cachedLeagueMatches[String(clubId)] = cleanList;
  state.leagueLiveCounts[String(clubId)] = cleanList.filter(m => m?.status === 'live').length;
  try { sessionStorage.setItem(`mk97.schedCache.v1.${clubId}`, JSON.stringify(entry)); } catch {}
}

let scheduleEpoch = 0;
async function refreshLeagueSchedule({ clubId = $('clubInput').value, league = '', force = false, scrape = false } = {}) {
  const club = String(clubId || '').trim();
  if (!/^[1-9][0-9]{0,11}$/.test(club)) return;
  const resolvedLeague = league || saved('league.' + club) || knownLeague(club)?.league || 'FWCWL';
  const gen = ++scheduleEpoch;
  const switchingClub = state.scheduleClubId && state.scheduleClubId !== club;
  const cached = !scrape ? readCachedSchedule(club) : null;
  const hasWarmCache = Boolean(cached?.matches?.length);
  state.scheduleClubId = club;
  state.scheduleLeague = resolvedLeague;
  if (hasWarmCache) {
    state.scheduleMatches = mergeLeagueMatches(cached.matches, readSavedCustomSchedule(club));
    state.cachedLeagueMatches[club] = state.scheduleMatches;
    state.leagueLiveCounts[club] = state.scheduleMatches.filter(m => m?.status === 'live').length;
    state.scheduleScrape = null;
  } else if (switchingClub) {
    state.scheduleMatches = readSavedCustomSchedule(club);
    state.scheduleScrape = null;
  }
  state.scheduleLoading = !hasWarmCache || force || scrape;
  state.scheduleNote = '';
  renderScheduleLists();
  matchUI?.update();
  if (hasWarmCache && !force && !scrape && (Date.now() - Number(cached.at || 0)) < SCHED_CACHE_TTL_MS) {
    // Warm cache is fresh — quietly verify in background without blocking or flashing skeletons
    fetchPublicSchedule({ clubId: club, league: resolvedLeague, limit: 30, force: false }).then(res => {
      if (gen !== scheduleEpoch || !Array.isArray(res?.matches)) return;
      const merged = mergeLeagueMatches(res.matches, readSavedCustomSchedule(club));
      writeCachedSchedule(club, res.league || resolvedLeague, merged);
      state.scheduleMatches = merged;
      renderScheduleLists();
      matchUI?.update();
    }).catch(() => {});
    prewarmOtherLeagues(club);
    return;
  }
  try {
    const res = state.session
      ? await api('/api/league/schedule', { method: 'POST', body: JSON.stringify({ clubId: club, league: resolvedLeague, limit: 30, force, scrape }), timeoutMs: 25000 })
      : await fetchPublicSchedule({ clubId: club, league: resolvedLeague, limit: 30, force });
    if (gen !== scheduleEpoch) return;
    state.scheduleClubId = res.clubId || club;
    state.scheduleLeague = res.league || resolvedLeague;
    state.scheduleScrape = res.scheduleScrape || (scrape && !state.session
      ? { state: 'error', message: `Connect your cloud studio in Stream Setup to run server-side ${resolvedLeague} schedule scraping, or open CricClubs in your browser and import the fixtures HTML.` }
      : null);
    state.scheduleMatches = mergeLeagueMatches(res.matches || [], readSavedCustomSchedule(state.scheduleClubId));
    writeCachedSchedule(state.scheduleClubId, state.scheduleLeague, state.scheduleMatches);
    state.scheduleNote = state.scheduleMatches.length ? '' : 'No active matches returned for this club. Enter a Match ID manually or paste schedule text.';
    if (scrape) {
      if (state.scheduleScrape?.state === 'ok') {
        notice(`Scraped ${state.scheduleScrape.count} fixtures from ${resolvedLeague} on CricClubs.`, 'success');
      } else if (state.scheduleScrape?.state === 'blocked') {
        notice(`CricClubs blocked automated HTML scraping (HTTP 403). Open ${resolvedLeague} on CricClubs and import/paste the schedule instead.`, 'info');
      } else if (!state.session) {
        notice(`Connect your cloud studio to scrape ${resolvedLeague} HTML, or tap "Open on CricClubs ↗" and import the schedule directly.`, 'info');
      }
    }
  } catch (err) {
    if (gen !== scheduleEpoch) return;
    state.scheduleClubId = club;
    state.scheduleLeague = resolvedLeague;
    state.scheduleMatches = readSavedCustomSchedule(club);
    state.scheduleNote = err?.message || 'Could not scan CricClubs schedule directly. Enter a Match ID above or paste your schedule.';
  } finally {
    if (gen === scheduleEpoch) {
      state.scheduleLoading = false;
      renderScheduleLists();
      matchUI?.update();
      prewarmOtherLeagues(club);
    }
  }
}

let lastPrewarmAt = 0;
let prewarmRunning = false;
async function prewarmOtherLeagues(activeClubId) {
  if (prewarmRunning || state.live || state.starting) return;
  if (Date.now() - lastPrewarmAt < 180_000) return;
  prewarmRunning = true;
  lastPrewarmAt = Date.now();
  try {
    for (const lg of CRICCLUBS_LEAGUES) {
      const cid = String(lg.clubId);
      if (cid === String(activeClubId)) continue;
      const warm = readCachedSchedule(cid);
      if (warm && (Date.now() - Number(warm.at || 0)) < 120_000) {
        state.cachedLeagueMatches[cid] = warm.matches;
        state.leagueLiveCounts[cid] = warm.matches.filter(m => m?.status === 'live').length;
        cricbuzzUI?.update?.();
        continue;
      }
      try {
        const res = await fetchPublicSchedule({ clubId: cid, league: lg.league, limit: 12, force: false });
        if (Array.isArray(res?.matches) && res.matches.length) {
          const merged = mergeLeagueMatches(res.matches, readSavedCustomSchedule(cid));
          writeCachedSchedule(cid, res.league || lg.league, merged);
          cricbuzzUI?.update?.();
        }
      } catch {}
    }
  } finally {
    prewarmRunning = false;
  }
}

let liveTickerBusy = false;
async function tickLiveScheduleCards() {
  if (liveTickerBusy || state.live || state.starting || state.scheduleLoading) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const activeClub = String(state.scheduleClubId || '');
  const liveItems = (state.scheduleMatches || []).filter(m => m?.status === 'live');
  if (!activeClub || !liveItems.length) return;
  liveTickerBusy = true;
  try {
    const fresh = await refreshLiveScheduleItems(liveItems);
    if (!fresh.length || String(state.scheduleClubId) !== activeClub) return;
    const byKey = new Map((state.scheduleMatches || []).map(m => [`${m.clubId}:${m.matchId}`, m]));
    let changed = false;
    for (const item of fresh) {
      const k = `${item.clubId}:${item.matchId}`;
      const prev = byKey.get(k);
      if (!prev || prev.status !== item.status || prev.t1Score !== item.t1Score || prev.t2Score !== item.t2Score || prev.result !== item.result) {
        byKey.set(k, prev ? { ...prev, ...item, date: item.date || prev.date || '', ground: item.ground || prev.ground || '' } : item);
        changed = true;
      }
    }
    if (changed) {
      state.scheduleMatches = sortScheduleMatches([...byKey.values()]);
      writeCachedSchedule(activeClub, state.scheduleLeague, state.scheduleMatches);
      renderScheduleLists();
    }
  } catch {} finally {
    liveTickerBusy = false;
  }
}
if (typeof setInterval === 'function') {
  setInterval(() => { tickLiveScheduleCards().catch(() => {}); }, 20_000);
  // Continuously sync Render's accumulated bowlers, dismissed batters, ball-by-ball & squads while watching a live match
  setInterval(() => {
    if (state.live || state.starting || (typeof document !== 'undefined' && document.hidden)) return;
    const s = state.score;
    if (!s?.clubId || !s?.matchId || s.status !== 'live' || s.cards?.complete) return;
    fetchServerAccumulated(s.clubId, s.matchId, { watch: true }).then(serverRec => {
      if (serverRec && state.score?.matchId === s.matchId && state.score?.clubId === s.clubId) {
        const merged = matchAccumulator.mergeServerRecord(state.score, serverRec);
        if (merged) renderScore({ score: merged, transport: state.scoreTransport || 'direct' });
      }
    }).catch(() => {});
  }, 25_000);
}

async function importLeagueScheduleText(rawText) {
  const club = state.scheduleClubId || $('clubInput').value.trim() || '300';
  const league = saved('league.' + club) || knownLeague(club)?.league || 'FWCWL';
  let parsed;
  if (state.session) {
    try {
      const resp = await api('/api/league/schedule/import', {
        method: 'POST',
        body: JSON.stringify({ clubId: club, league, html: rawText }),
        timeoutMs: 20000
      });
      parsed = resp.matches || [];
    } catch (err) {
      if (err?.status === 400 && /verification|Club \d+|2 MB/i.test(err?.message || '')) throw err;
      parsed = parseLeagueScheduleInput(rawText, { clubId: club, league });
    }
  } else {
    parsed = parseLeagueScheduleInput(rawText, { clubId: club, league });
  }
  if (!parsed?.length) throw new Error('No fixtures were found in the imported schedule.');
  const byClub = new Map();
  for (const item of parsed) {
    if (!byClub.has(item.clubId)) byClub.set(item.clubId, readSavedCustomSchedule(item.clubId));
    const existingCustom = byClub.get(item.clubId);
    const map = new Map(existingCustom.map(m => [`${m.clubId}:${m.matchId}`, m]));
    map.set(`${item.clubId}:${item.matchId}`, item);
    byClub.set(item.clubId, [...map.values()]);
  }
  for (const [cid, list] of byClub) saveCustomSchedule(cid, list);
  state.scheduleClubId = club;
  state.scheduleLeague = league;
  state.scheduleMatches = mergeLeagueMatches(state.scheduleMatches || [], readSavedCustomSchedule(club));
  state.scheduleNote = '';
  if ($('homeSchedulePasteBox')) $('homeSchedulePasteBox').hidden = true;
  renderScheduleLists();
  notice(`Imported ${parsed.length} fixture${parsed.length === 1 ? '' : 's'} for ${league}.`, 'success');
}

$('homePasteSchedule')?.addEventListener('click', () => {
  if ($('homeSchedulePasteBox')) {
    const nextHidden = !$('homeSchedulePasteBox').hidden;
    $('homeSchedulePasteBox').hidden = nextHidden;
    if (!nextHidden) $('homeSchedulePasteText')?.focus();
  }
});
for (const filterBoxId of ['homeScheduleFilters', 'matchScheduleFilters']) {
  $(filterBoxId)?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-schedule-filter]');
    if (!btn) return;
    state.scheduleFilter = btn.dataset.scheduleFilter || 'all';
    renderScheduleLists();
  });
}
$('homeScheduleSearch')?.addEventListener('input', event => {
  state.scheduleQuery = event.target.value || '';
  renderScheduleLists();
});

$('homeSchedulePasteApply')?.addEventListener('click', async () => {
  try {
    await importLeagueScheduleText($('homeSchedulePasteText')?.value || '');
  } catch (err) {
    notice(err.message, 'error');
  }
});
$('homeScrapeLeagueSchedule')?.addEventListener('click', () => {
  refreshLeagueSchedule({ clubId: state.scheduleClubId || $('clubInput').value || '300', force: true, scrape: true });
});
$('homeScheduleImportFile')?.addEventListener('click', () => {
  $('homeScheduleFileInput')?.click();
});
$('homeScheduleFileInput')?.addEventListener('change', async event => {
  const file = event.target?.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 2_000_000) return notice('Saved schedule HTML file exceeds the 2 MB limit.', 'error');
  try {
    const text = await file.text();
    await importLeagueScheduleText(text);
  } catch (err) {
    notice(err?.message || 'Could not parse the saved schedule file.', 'error');
  }
});

const DEFAULT_CLOUD_RELAY = 'https://boundary-live.onrender.com';
function accumulatorOrigin() {
  if (state.relay) return state.relay;
  const savedRelay = saved('relay');
  if (savedRelay) {
    try { return relayOrigin(savedRelay); } catch {}
  }
  if (typeof location !== 'undefined' && /^https?:$/i.test(location.protocol) && !/\.github\.io$/i.test(location.hostname)) {
    return location.origin;
  }
  return DEFAULT_CLOUD_RELAY;
}
let accumulatedAbort = null;
async function fetchServerAccumulated(clubId, matchId, { watch = false } = {}) {
  try {
    accumulatedAbort?.abort?.();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    accumulatedAbort = ctrl;
    const base = accumulatorOrigin();
    if (!base) return null;
    const url = `${base}/api/score/accumulated?clubId=${encodeURIComponent(clubId)}&matchId=${encodeURIComponent(matchId)}${watch ? '&watch=1' : ''}`;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), watch ? 9000 : 4500) : null;
    try {
      const res = await fetch(url, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.ok && data.found && data.record ? data.record : null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch { return null; }
}

async function loadSelectedMatch(input, club, opts = {}) {
  if (state.live || state.starting || state.stopping || state.scoreLoading) throw new Error('Stop the current upload before changing matches.');
  const rawInput = String(input || '').trim();
  const isUrl = /^https?:/i.test(rawInput);
  let ids = parseMatch(rawInput, club, saved('league.' + club) || knownLeague(club)?.league);
  state.scoreLoading = true; state.graphics.cards = null;
  const league = opts.scheduleHint?.league || ids.league || knownLeague(ids.clubId)?.league;
  if (league) { ids = { ...ids, league }; save('league.' + ids.clubId, league); }
  const allowScheduled = opts.allowScheduled ?? Boolean($('allowScheduledToggle')?.checked ?? true);
  const hint = opts.scheduleHint || state.scheduleMatches?.find(m => m.clubId === ids.clubId && m.matchId === ids.matchId) || null;
  matchUI?.accept(ids);
  save('club', ids.clubId); save('match', ids.matchId); updateControls();
  const cachedComplete = !opts.force ? completedMatchCache.get(`${ids.clubId}:${ids.matchId}`) : null;
  if (cachedComplete) {
    try {
      feed.stop?.();
      renderScore({ score: cachedComplete, transport: state.scoreTransport || 'direct' });
      if (!cachedComplete.cards?.complete) {
        fetchServerAccumulated(ids.clubId, ids.matchId, { watch: false }).then(serverRec => {
          if (serverRec && state.score?.matchId === ids.matchId && state.score?.clubId === ids.clubId) {
            const merged = matchAccumulator.mergeServerRecord(state.score, serverRec);
            if (merged) renderScore({ score: merged, transport: state.scoreTransport || 'direct' });
          }
        }).catch(() => {});
      }
      notice('');
      return { score: cachedComplete, transport: state.scoreTransport || 'direct', cached: true };
    } finally {
      state.scoreLoading = false;
      updateControls();
    }
  }
  try {
    const useScheduledDirect = Boolean(opts.fromSchedule || isUrl || hint);
    let result = await feed.select(ids, useScheduledDirect && (allowScheduled || hint) ? { allowScheduled, ...(hint ? { scheduleHint: hint } : {}) } : null);
    if (!result?.score && !isUrl && !opts.fromSchedule) {
      for (const candidate of CRICCLUBS_LEAGUES) {
        if (candidate.clubId === ids.clubId) continue;
        const altIds = { clubId: candidate.clubId, matchId: ids.matchId, league: candidate.league };
        const altResult = await feed.select(altIds);
        if (altResult?.score) {
          ids = altIds;
          result = altResult;
          matchUI?.accept(ids);
          save('league.' + ids.clubId, ids.league);
          save('club', ids.clubId); save('match', ids.matchId);
          break;
        }
      }
      if (!result?.score) {
        if (allowScheduled) {
          result = await feed.select(ids, { allowScheduled: true, ...(hint ? { scheduleHint: hint } : {}) });
        } else {
          await feed.select(ids);
        }
      }
    }
    if (!result?.score) throw new Error(result?.error || 'No score data was returned.');
    // Always sync Render's accumulated scorecard, ball-by-ball & squads (works even without studio sign-in!)
    if (!result.score.cards?.complete) {
      fetchServerAccumulated(ids.clubId, ids.matchId, { watch: result.score.status !== 'complete' }).then(serverRec => {
        if (serverRec && state.score?.matchId === ids.matchId && state.score?.clubId === ids.clubId) {
          const merged = matchAccumulator.mergeServerRecord(state.score, serverRec);
          if (merged) renderScore({ ...result, score: merged, transport: state.scoreTransport || result.transport });
        }
      }).catch(() => {});
    }
    // When connected to Render cloud studio, register live or upcoming matches for server-side ball-by-ball recording
    if (state.session && result.score.status !== 'complete') {
      api('/api/live-accumulator/watch', {
        method: 'POST',
        body: JSON.stringify({ clubId: ids.clubId, matchId: ids.matchId, league: ids.league || '' })
      }).catch(() => {});
    }
    if (result.score.status !== 'scheduled' && state.session && !result.score.cards?.complete && result.score.scorecard?.state !== 'complete' && result.score.scorecard?.state !== 'blocked') {
      api('/api/score/full-match', { method: 'POST', body: JSON.stringify({ force: false, includeHtml: true }) }).then(scraped => {
        if (scraped?.score && state.score?.matchId === scraped.score.matchId && state.score?.clubId === scraped.score.clubId) {
          renderScore({ ...result, ...scraped, transport: 'relay' });
        }
      }).catch(() => {});
    }
    notice(''); return result;
  } finally { state.scoreLoading = false; updateControls(); }
}
$('matchForm').addEventListener('submit', async event => {
  event.preventDefault();
  try { await loadSelectedMatch($('matchInput').value, $('clubInput').value); }
  catch (error) { $('leagueDetails').open = true; notice(error.message, 'error'); }
});
$('overlayToggle').addEventListener('change', () => { $('scoreOverlay').hidden = !state.score || !$('overlayToggle').checked; if (state.live) sendControl({ type: 'overlay', enabled: $('overlayToggle').checked }); updateControls(); });
function sendControl(message) { if (!state.live || state.socket?.readyState !== WebSocket.OPEN) { notice('Start streaming to use on-air controls.'); return false; } state.socket.send(JSON.stringify(message)); return true; }

async function rebuildMediaPipeline() {
  if (!state.rawStream) return null;
  const targetFps = state.coolMode ? 24 : 30;
  audioStudio.setPreset(state.audioPreset);
  audioStudio.setGain(state.micGain);
  const processedAudio = audioStudio.attach(state.rawStream.getAudioTracks());
  audioStudio.setMuted(state.micMuted);
  stabilizer.setMode(state.gimbalMode);
  stabilizer.setPictureProfile(state.pictureProfile);
  const activeStream = await stabilizer.attach(state.rawStream, { fps: targetFps, audioTracks: processedAudio });
  state.stream = activeStream;
  syncThermalConfig();
  return activeStream;
}
function setupExposure(track) {
  const cap = track?.getCapabilities?.()?.exposureCompensation;
  const supported = Boolean(cap && Number.isFinite(cap.min) && Number.isFinite(cap.max) && cap.max > cap.min);
  state.exposureCap = supported ? cap : null;
  if ($('exposureSlider')) {
    $('exposureSlider').disabled = !supported;
    if (supported) {
      $('exposureSlider').min = String(cap.min);
      $('exposureSlider').max = String(cap.max);
      $('exposureSlider').step = String(cap.step || 0.2);
      const current = Number(track.getSettings?.().exposureCompensation) || 0;
      state.exposureEv = current;
      $('exposureSlider').value = String(current);
      if ($('exposureValue')) $('exposureValue').textContent = `${current >= 0 ? '+' : ''}${current.toFixed(1)} EV`;
    } else {
      state.exposureEv = 0;
      $('exposureSlider').value = '0';
      if ($('exposureValue')) $('exposureValue').textContent = track ? 'Auto (hardware)' : 'Auto';
    }
  }
}
let lastOrientationAttemptKey = '';
function syncCameraDimensions(videoEl = $('cameraVideo')) {
  const track = rawVideoTrack();
  if (!track) return false;
  const merged = effectiveVideoSettings(track.getSettings?.(), videoEl);
  if (!(merged.width > 0 && merged.height > 0)) return false;
  const prevW = Number(state.camera?.width) || 0;
  const prevH = Number(state.camera?.height) || 0;
  const changed = merged.width !== prevW || merged.height !== prevH;
  state.camera = merged;
  if (changed || !$('cameraSpec')?.textContent) {
    const targetFps = state.coolMode ? 24 : 30;
    if ($('cameraSpec')) {
      $('cameraSpec').textContent = `${merged.width} × ${merged.height} · ${Math.round(merged.frameRate || targetFps)} fps${state.coolMode ? ' · Cool' : ''}${state.gimbalMode !== 'off' ? ' · Gimbal' : ''}`;
    }
    const prof = captureProfile(merged);
    if (prof) health('video', `${prof}p camera ready${state.gimbalMode !== 'off' ? ' · stabilized' : ''}`, 'good');
    ui?.frameMonitor?.();
    updateControls();
  }
  return changed;
}
$('cameraVideo')?.addEventListener('loadedmetadata', () => syncCameraDimensions($('cameraVideo')));
$('cameraVideo')?.addEventListener('resize', () => syncCameraDimensions($('cameraVideo')));

async function openCamera(deviceId = '') {
  if (state.cameraBusy || state.live || state.starting) return;
  state.cameraBusy = true; updateControls(); closeCamera(false);
  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera access needs HTTPS. Open your hosted MK97 app in a current browser.');
    chooseMime(window.MediaRecorder);
    const wantPortrait = state.orientationLock === 'portrait' ? true : state.orientationLock === 'landscape' ? false : detectViewportPortrait(window);
    const targetFps = state.coolMode ? 24 : 30;
    const contentHint = $('qualitySelect')?.value === 'detail' ? 'detail' : 'motion';
    let openedStream;
    let fellBackAuto = false;
    try {
      openedStream = await openNativeCamera(navigator.mediaDevices, state.captureResolution, deviceId, wantPortrait, { frameRate: targetFps, facingMode: state.facingMode, contentHint });
    } catch (err) {
      if (err?.name === 'OverconstrainedError' && state.captureResolution !== 'auto') {
        openedStream = await openNativeCamera(navigator.mediaDevices, 'auto', deviceId, wantPortrait, { frameRate: targetFps, facingMode: state.facingMode, contentHint });
        const actual = captureProfile(openedStream.getVideoTracks()[0]?.getSettings());
        state.captureResolution = actual || 'auto';
        fellBackAuto = true;
      } else {
        throw err;
      }
    }
    state.rawStream = openedStream;
    const track = openedStream.getVideoTracks()[0];
    state.camera = track.getSettings();
    track.addEventListener('ended', () => {
      if (state.rawStream !== openedStream) return;
      const wasActive = Boolean(state.live || state.starting);
      closeCamera();
      if (wasActive) {
        const plan = classifyStreamDrop({ reason: 'camera_ended', message: 'Camera was disconnected by the browser or device.' });
        cleanupStream();
        if (shouldAutoReconnect({ allowNoCamera: true })) {
          scheduleAutoReconnect(plan);
        } else {
          notice('Camera was disconnected by the browser or device. Reopen it and start a new stream.', 'error');
        }
      } else {
        notice('Camera was closed by the browser or another app. Tap Open camera to resume.', 'warning');
      }
    });
    const activeStream = await rebuildMediaPipeline();
    ui?.resetMonitor(); $('cameraVideo').removeAttribute('src'); $('cameraVideo').srcObject = activeStream; $('cameraVideo').hidden = false;
    await $('cameraVideo').play().catch(() => {});
    syncCameraDimensions($('cameraVideo'));
    state.previewOff = false; $('previewHidden').hidden = true; $('previewToggle').setAttribute('aria-pressed', 'false');
    $('previewToggle').textContent = '◐ Hide preview'; $('cameraPlaceholder').hidden = true;
    const caps = track.getCapabilities?.() || {};
    state.torchSupported = Boolean(caps.torch); state.torchOn = false;
    $('cameraSpec').textContent = `${state.camera.width} × ${state.camera.height} · ${Math.round(state.camera.frameRate || targetFps)} fps${state.coolMode ? ' · Cool' : ''}${state.gimbalMode !== 'off' ? ' · Gimbal' : ''}`;
    health('video', `${captureProfile(state.camera)}p camera ready${state.gimbalMode !== 'off' ? ' · stabilized' : ''}`, 'good'); setupZoom(track); setupExposure(track);
    state.thermalWarned = false;
    syncThermalConfig();
    thermalGuardian.start();
    wakeLock(true);
    ui?.frameMonitor?.();
    await listCameras().catch(() => {});
    notice(fellBackAuto
      ? `Camera opened at ${captureProfile(state.camera) || 'auto'}p (best resolution supported by this lens).`
      : `Camera ready${state.gimbalMode !== 'off' ? ` with ${STABILIZER_MODES[state.gimbalMode].label}` : ''}. Keep the full pitch in frame.`, 'success');
  } catch (error) {
    closeCamera(false);
    const messages = { NotAllowedError: 'Camera or microphone permission was denied. Allow both in your browser settings, then try again.',
      NotFoundError: 'No camera or microphone was found.', NotReadableError: 'Camera is in use by another app. Close that app and try again.',
      OverconstrainedError: 'This camera cannot supply the selected native resolution. Try another rear camera, or choose Auto before streaming.' };
    notice(messages[error.name] || error.message, 'error');
  } finally { state.cameraBusy = false; updateControls(); }
}
function closeCamera(update = true) {
  if (state.live || state.starting) return;
  if (localRecorder.recording) localRecorder.stop();
  thermalGuardian.stop();
  cancelAutoReconnect();
  stabilizer.detach();
  audioStudio.detach();
  if (state.rawStream) for (const track of state.rawStream.getTracks()) track.stop();
  if (state.stream && state.stream !== state.rawStream) for (const track of state.stream.getTracks()) track.stop();
  stopAudioMeter();
  if (!state.live && state.wake) { state.wake.release().catch(() => {}); state.wake = null; }
  state.rawStream = null; state.stream = null; state.camera = null; state.zoom = null; state.exposureCap = null; state.torchSupported = false; state.torchOn = false; lastOrientationAttemptKey = '';
  ui?.resetMonitor();
  $('cameraVideo').srcObject = null; $('cameraVideo').hidden = true; $('cameraPlaceholder').hidden = false; $('previewHidden').hidden = true;
  $('cameraSpec').textContent = `${state.captureResolution === 'auto' ? 'Auto' : state.captureResolution + 'p'} target · ${state.coolMode ? '24 fps (Cool)' : '30 fps'}`; health('video', 'Camera off');
  setupZoom(null); setupExposure(null); if (update) updateControls();
}
async function listCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices(); $('cameraSelect').replaceChildren();
  devices.filter(d => d.kind === 'videoinput').forEach((d, i) => {
    const option = document.createElement('option'); option.value = d.deviceId; option.textContent = d.label || `Camera ${i + 1}`;
    option.selected = d.deviceId === state.camera?.deviceId; $('cameraSelect').append(option);
  });
}
function setupZoom(track) {
  const z = track?.getCapabilities?.().zoom;
  state.zoom = z && Number.isFinite(z.max) && z.max > z.min ? z : null;
  const available = Boolean(state.zoom);
  for (const id of ['zoomSlider', 'zoomMinus', 'zoomPlus']) $(id).disabled = !available;
  for (const button of $('zoomPresets').querySelectorAll('button')) {
    const n = Number(button.dataset.zoom); button.disabled = !available || n < z.min || n > z.max;
  }
  if (available) {
    $('zoomSlider').min = z.min; $('zoomSlider').max = z.max; $('zoomSlider').step = z.step || .1;
    displayZoom(track.getSettings().zoom ?? z.min);
    $('zoomHelp').textContent = 'Uses the camera’s native zoom control. Some phones still apply digital zoom internally; 1080p output cannot guarantee lossless magnification. For best detail, select an optical telephoto lens before streaming.';
    $('zoomType').textContent = 'Native camera zoom';
  } else {
    displayZoom(1); $('zoomType').textContent = 'Zoom unavailable';
    $('zoomHelp').textContent = track ? 'This browser does not expose camera zoom. Choose a rear telephoto camera from the camera menu if available. No software crop is applied.'
      : 'Open the camera to check zoom support. Optical quality depends on your phone; no software crop or upscaling is applied.';
  }
}
function displayZoom(value) {
  $('zoomSlider').value = value; $('zoomValue').textContent = `${Number(value).toFixed(1)}×`;
  for (const button of $('zoomPresets').querySelectorAll('button')) button.classList.toggle('active', Math.abs(Number(button.dataset.zoom) - value) < .06);
}
let pendingZoom = null, zoomApplying = false;
async function zoom(value) {
  if (!state.zoom || !state.stream) return;
  pendingZoom = clampZoom(value, state.zoom);
  if (zoomApplying) return; zoomApplying = true;
  try {
    while (pendingZoom !== null && state.zoom && state.stream) {
      const next = pendingZoom; pendingZoom = null;
      const track = rawVideoTrack();
      if (!track) break;
      await track.applyConstraints({ advanced: [{ zoom: next }] });
      state.camera = track.getSettings(); displayZoom(state.camera.zoom ?? next);
      if (!captureReady(state.camera, state.captureResolution) && !state.live) {
        throw new Error('Zoom changed capture resolution. Reopen the camera.');
      }
    }
  } catch (error) { pendingZoom = null; notice('Zoom could not be applied: ' + error.message, 'error'); }
  finally { zoomApplying = false; updateControls(); }
}
$('openCamera').addEventListener('click', () => openCamera());
$('readyCamera')?.addEventListener('click', () => { if (!state.stream) openCamera(); else ui?.panel('advanced', 'cameraSettingsPanel'); });
$('closeCamera').addEventListener('click', () => closeCamera());
$('cameraSelect').addEventListener('change', event => openCamera(event.target.value));
$('zoomPresets').addEventListener('click', event => { const button = event.target.closest('button[data-zoom]'); if (button && !button.disabled) zoom(button.dataset.zoom); });
$('zoomSlider').addEventListener('input', event => zoom(event.target.value));
$('zoomMinus').addEventListener('click', () => zoom(Number($('zoomSlider').value) - Math.max(.1, state.zoom?.step || .1)));
$('zoomPlus').addEventListener('click', () => zoom(Number($('zoomSlider').value) + Math.max(.1, state.zoom?.step || .1)));
const pinch = new Map(); let pinchBase = null;
$('viewfinder').addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && state.zoom && state.stream) { pinch.set(e.pointerId, [e.clientX, e.clientY]); if (pinch.size === 2) { const [a, b] = [...pinch.values()]; pinchBase = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: Number($('zoomSlider').value) }; } } });
$('viewfinder').addEventListener('pointermove', e => { if (!pinch.has(e.pointerId)) return; pinch.set(e.pointerId, [e.clientX, e.clientY]); if (pinch.size === 2 && pinchBase?.distance) { e.preventDefault(); const [a, b] = [...pinch.values()]; zoom(pinchBase.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinchBase.distance); } });
for (const event of ['pointerup', 'pointercancel', 'pointerleave']) $('viewfinder').addEventListener(event, e => { pinch.delete(e.pointerId); if (pinch.size < 2) pinchBase = null; });
$('micToggle').addEventListener('click', () => {
  state.micMuted = !state.micMuted;
  audioStudio.setMuted(state.micMuted);
  for (const track of state.stream?.getAudioTracks() || []) track.enabled = !state.micMuted;
  $('micToggle').setAttribute('aria-pressed', String(state.micMuted)); $('micToggle').textContent = state.micMuted ? '◖× Mic muted' : '◖)) Mic on';
  syncAudioMeterState();
});
$('torchToggle')?.addEventListener('click', async () => {
  const track = rawVideoTrack();
  if (!track || !state.torchSupported) return;
  const next = !state.torchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: next }] });
    state.torchOn = next;
    updateControls();
  } catch (e) { notice('Torch unavailable on this camera: ' + e.message, 'error'); }
});
function stopAudioMeter() {
  clearInterval(audioTimer); audioTimer = null;
  try { audioSource?.disconnect(); } catch {}
  try { audioCtx?.close(); } catch {}
  audioCtx = null; audioAnalyser = null; audioSource = null; audioBuf = null;
  if ($('audioMeterFill')) $('audioMeterFill').style.width = '0%';
  if ($('audioPeakLabel')) $('audioPeakLabel').textContent = state.micMuted ? 'Mic muted' : 'Mic idle';
}
function syncAudioMeterState() {
  if (!audioCtx || !audioAnalyser) {
    if ($('audioMeterFill')) $('audioMeterFill').style.width = '0%';
    if ($('audioPeakLabel')) $('audioPeakLabel').textContent = state.micMuted ? 'Mic muted' : 'Mic idle';
    return;
  }
  const shouldPause = state.micMuted || document.hidden || state.previewOff || state.localRecording;
  if (shouldPause) {
    if (audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
    if ($('audioMeterFill')) $('audioMeterFill').style.width = '0%';
    if ($('audioPeakLabel')) $('audioPeakLabel').textContent = state.micMuted ? 'Mic muted' : state.localRecording ? 'Recording HD (Cool saver)' : 'Paused (Cool saver)';
  } else if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}
function startAudioMeter(stream) {
  stopAudioMeter();
  if (!stream?.getAudioTracks?.().length || state.live || state.starting) return;
  const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!Ctx) return;
  try {
    try { audioCtx = new Ctx({ latencyHint: 'playback' }); }
    catch { audioCtx = new Ctx(); }
    audioAnalyser = audioCtx.createAnalyser();
    audioAnalyser.fftSize = 256;
    const audioOnly = new MediaStream([stream.getAudioTracks()[0]]);
    audioSource = audioCtx.createMediaStreamSource(audioOnly);
    audioSource.connect(audioAnalyser);
    audioBuf = new Uint8Array(audioAnalyser.frequencyBinCount);
    audioTimer = setInterval(() => {
      if (!audioAnalyser || state.micMuted || document.hidden || state.live || state.previewOff || state.localRecording) return;
      audioAnalyser.getByteTimeDomainData(audioBuf);
      let peak = 0;
      for (let i = 0; i < audioBuf.length; i++) {
        const amp = Math.abs(audioBuf[i] - 128) / 128;
        if (amp > peak) peak = amp;
      }
      const pct = Math.min(100, Math.round(peak * 140));
      if ($('audioMeterFill')) $('audioMeterFill').style.width = `${pct}%`;
      if ($('audioPeakLabel')) $('audioPeakLabel').textContent = pct >= 92 ? 'CLIPPING' : pct > 55 ? 'Strong signal' : pct > 8 ? 'Active' : 'Quiet';
    }, 120);
    syncAudioMeterState();
  } catch { stopAudioMeter(); }
}
$('gridToggle').addEventListener('click', () => { $('framingGuide').hidden = !$('framingGuide').hidden; $('gridToggle').setAttribute('aria-pressed', String(!$('framingGuide').hidden)); });
function togglePreview(off) {
  state.previewOff = off; $('previewHidden').hidden = !off; $('previewToggle').setAttribute('aria-pressed', String(off));
  $('previewToggle').textContent = off ? '◉ Show preview' : '◐ Hide preview';
  if (off) { $('cameraVideo').pause(); $('cameraVideo').hidden = true; }
  else {
    if (state.stream) { $('cameraVideo').hidden = false; $('cameraVideo').play().catch(() => notice('Tap Show preview again to resume the preview.')); }
    if (state.coolMode && state.score) ui?.score(state.score);
  }
  syncThermalConfig();
  syncAudioMeterState();
  ui?.update();
}
$('previewToggle').addEventListener('click', () => togglePreview(!state.previewOff)); $('showPreview').addEventListener('click', () => togglePreview(false));
for (const id of DESTS) $('dest-' + id).addEventListener('change', updateControls);
$('qualitySelect').addEventListener('change', updateControls);
async function wakeLock(silent = false) {
  if (!navigator.wakeLock || document.visibilityState !== 'visible') return;
  try { if (!state.wake) { state.wake = await navigator.wakeLock.request('screen'); state.wake.addEventListener('release', () => { state.wake = null; }); } }
  catch { if (!silent) notice('Screen wake lock is unavailable. Keep the phone unlocked and this page visible.'); }
}
function clearAutoEnd() {
  clearInterval(state.autoEndCountdownTimer); state.autoEndCountdownTimer = null;
  clearTimeout(state.clientAutoEndTimer); state.clientAutoEndTimer = null;
  state.autoEndDeadline = 0;
  if ($('autoEndBanner')) $('autoEndBanner').hidden = true;
}
function showAutoEndCountdown(resultText, delayMs) {
  clearInterval(state.autoEndCountdownTimer); state.autoEndCountdownTimer = null;
  state.autoEndDeadline = Date.now() + Math.max(0, Number(delayMs) || 0);
  exitBattery();
  const renderTick = () => {
    const left = Math.max(0, Math.ceil((state.autoEndDeadline - Date.now()) / 1000));
    if ($('autoEndTitle')) $('autoEndTitle').textContent = 'Match ended on CricClubs';
    if ($('autoEndText')) $('autoEndText').textContent = `${resultText} · Ending stream in ${left}s…`;
    if ($('autoEndBanner')) $('autoEndBanner').hidden = false;
    if (left <= 0) { clearInterval(state.autoEndCountdownTimer); state.autoEndCountdownTimer = null; }
  };
  renderTick();
  state.autoEndCountdownTimer = setInterval(renderTick, 500);
}
function runStreamHeartbeat() {
  const ws = state.socket;
  if (!state.live || !ws || ws.readyState !== WebSocket.OPEN) return;
  const hidden = typeof document !== 'undefined' && document.hidden;
  const recentlyResumed = Date.now() - state.resumedAt < 20000;
  const timeoutMs = hidden || recentlyResumed ? 95000 : 55000;
  if (Date.now() - state.lastServerMessage > timeoutMs) {
    return recoverOrAbort({ reason: 'heartbeat_timeout', code: 'HEARTBEAT_TIMEOUT', message: 'Relay stopped responding. Check your network and start a new session.' });
  }
  if (rawVideoTrack()?.readyState !== 'live') {
    return recoverOrAbort({ reason: 'camera_ended', message: 'Camera capture stopped. Reopen the camera.' }, { allowNoCamera: true });
  }
  if (hidden && stabilizer.running) stabilizer.pumpFrame();
  if (ws.bufferedAmount < 4 * 1024 * 1024) {
    try { ws.send(JSON.stringify({ type: 'ping', at: Date.now() })); } catch {}
  }
}
function cleanupStream() {
  clearAutoEnd();
  clearTimeout(state.healthyStreamTimer); state.healthyStreamTimer = null;
  bgKeeper.stop({ closePiP: true });
  state.startedMatchComplete = false; state.relayAutoEndSupported = false; state.autoEndCancelled = false; state.autoEndStoppedResult = ''; state.resumedAt = 0;
  ui?.graphic(null); state.graphics = { cards: null, current: null }; ui?.graphics(state.graphics);
  clearInterval(state.heartbeat); state.heartbeat = null; clearTimeout(autoDimTimer); autoDimTimer = null;
  if (state.recorder) {
    state.recorder.ondataavailable = null; state.recorder.onerror = null; state.recorder.onstop = null;
    if (state.recorder.state !== 'inactive') { try { state.recorder.stop(); } catch {} }
  }
  state.recorder = null; state.live = false; state.starting = false; state.stopping = false;
  if (state.socket) { const ws = state.socket; state.socket = null; if (ws.readyState < WebSocket.CLOSING) ws.close(1000, 'Camera upload ended'); }
  if (state.wake) { state.wake.release().catch(() => {}); state.wake = null; }
  state.rttMs = null; state.uploadMbps = 0;
  exitBattery(); $('stopConfirm').hidden = true; health('upload', 'Upload idle'); updateControls();
}
function abortStream(message) { cleanupStream(); notice(message, 'error'); }
function recoverOrAbort(dropInfo, { allowNoCamera = false } = {}) {
  const wasActive = Boolean(state.live || state.starting);
  const plan = classifyStreamDrop(dropInfo);
  cleanupStream();
  if (wasActive && plan.canRecover && shouldAutoReconnect({ allowNoCamera: allowNoCamera || plan.reopenCamera, allowOffline: plan.waitForOnline })) {
    scheduleAutoReconnect(plan);
    return true;
  }
  notice(dropInfo?.message || plan.userMessage || 'Stream ended unexpectedly.', 'error');
  return false;
}
function createLiveRecorder(stream, bitrate, coolMode, highClarityAudio = false) {
  const mimes = supportedMimes(window.MediaRecorder);
  const audioBits = coolMode ? 96_000 : highClarityAudio ? 160_000 : 128_000;
  const safeBitrate = Math.min(bitrate, 4_500_000);
  let lastErr = null;
  for (const mimeType of mimes) {
    for (const opts of [
      { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: audioBits },
      { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: 128_000 },
      { mimeType, videoBitsPerSecond: bitrate },
      { mimeType, videoBitsPerSecond: safeBitrate, audioBitsPerSecond: 128_000 },
      { mimeType, videoBitsPerSecond: safeBitrate },
      { mimeType }
    ]) {
      try {
        const recorder = new MediaRecorder(stream, opts);
        return { recorder, mimeType: recorder.mimeType || mimeType };
      } catch (e) { lastErr = e; }
    }
  }
  throw lastErr || new Error('This browser could not initialize live video encoding.');
}
async function startStream() {
  if (state.starting || state.live || state.stopping || state.destinationBusy || state.youtubeBusy) return;
  if (oneClick?.getState().phase === 'armed') oneClick.cancel({ silent: true });
  if (state.score) {
    const elig = matchStreamEligibility(state.score);
    if (!elig.allowed) {
      $('startHint').textContent = elig.message;
      notice(elig.message, 'error');
      ui?.panel('match');
      return;
    }
  }
  // Refresh real track settings and adapt resolution if sensor reported a valid lower profile.
  const liveTrack = rawVideoTrack();
  if (liveTrack && liveTrack.readyState === 'live') {
    state.camera = effectiveVideoSettings(liveTrack.getSettings(), $('cameraVideo'));
    if (state.captureResolution !== 'auto' && !captureReady(state.camera, state.captureResolution)) {
      const actualProfile = captureProfile(state.camera);
      if (actualProfile) state.captureResolution = actualProfile;
    }
  } else if (state.stream || state.rawStream) {
    closeCamera(true);
  }
  // Behind-the-scenes: if YouTube OAuth is connected without a ready broadcast, auto-create one silently.
  if (state.session && state.info?.youtube?.connected && !state.info?.youtube?.broadcast?.keyReady) {
    try {
      notice('Preparing YouTube Live broadcast behind the scenes…', 'info');
      await youtubeUI?.ensureBroadcastReady?.(state.score);
    } catch {}
  }
  // Auto-select a configured destination (preferring YouTube) if none is checked yet.
  if (state.session && !currentDestinations().length && state.info?.destinations?.length) {
    const readyDest = state.info.destinations.find(d => d.id === 'youtube' && d.configured) || state.info.destinations.find(d => d.configured);
    if (readyDest) {
      $('dest-' + readyDest.id).checked = true;
      updateControls();
    }
  }
  // Auto-sync a directly loaded match to the relay before preflight blocks start.
  if (state.session && $('overlayToggle').checked && state.score && state.scoreTransport !== 'relay') {
    try {
      notice('Syncing match to cloud studio before starting stream…', 'info');
      await feed.changeSource();
    } catch {}
  }
  // Behind-the-scenes: if only camera is missing, open rear camera automatically and continue in 1 click!
  if (state.session && state.info?.encoder?.ready && currentDestinations().length && (!state.stream || !state.camera)) {
    await openCamera();
  }
  const problem = issue();
  if (problem) {
    $('startHint').textContent = problem;
    notice(problem, 'error');
    if (!state.session || !state.info?.encoder?.ready) ui?.panel('settings');
    else if (!state.stream || !state.camera) ui?.panel('advanced', 'cameraSettingsPanel');
    else if (!currentDestinations().length) ui?.panel('quality', 'destinationPanel');
    else if ($('overlayToggle').checked && !state.score) ui?.panel('match');
    else ui?.panel('settings');
    return;
  }
  // Release WebAudio analyser before MediaRecorder claims the audio track.
  stopAudioMeter();
  cancelAutoReconnect();
  audioStudio.resume();
  // Prime silent keep-alive audio inside the user click gesture so autoplay policy allows background survival.
  bgKeeper.primeAudio();
  const capture = { ...state.camera };
  state.programCanvas = programSize(capture);
  state.startedMatchComplete = isMatchResultPublished(state.score);
  state.relayAutoEndSupported = false;
  state.autoEndCancelled = false;
  state.autoEndStoppedResult = '';
  clearAutoEnd();
  state.starting = true; state.closedByUser = false; updateControls();
  notice('Connecting to cloud studio and starting live encoder…', 'info');
  let ws;
  try {
    const nativeProfile = captureProfile(capture);
    const isCloudRelay = state.info?.mode === 'cloud' || /\.onrender\.com$/i.test(new URL(state.relay).hostname);
    const baseBitrate = cloudIngestBitrate($('qualitySelect').value, nativeProfile, Boolean(state.coolMode), isCloudRelay);
    const bitrate = state.thermalShield
      ? thermalAdaptiveBitrate({ baseBitrate, thermalLevel: state.thermalState?.level || 0, localRecording: Boolean(localRecorder.recording) })
      : baseBitrate;
    const highClarityAudio = $('qualitySelect').value === 'detail' && !state.coolMode && (state.thermalState?.level || 0) < 2;
    const { recorder, mimeType } = createLiveRecorder(state.stream, bitrate, Boolean(state.coolMode), highClarityAudio);
    state.recorder = recorder;
    const { ticket } = await api('/api/ticket', { method: 'POST', body: '{}', timeoutMs: 30000 });
    if (!state.starting) return;
    const address = new URL('/ingest', state.relay); address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(address); state.socket = ws; ws.binaryType = 'arraybuffer';
    let ready = false;
    const readyTimer = setTimeout(() => {
      if (state.socket === ws && !ready) {
        recoverOrAbort({ reason: 'ready_timeout', message: 'Relay did not become ready within 30 seconds. Check your cloud studio status and try again.' });
      }
    }, 30000);
    ws.onopen = () => {
      if (state.socket !== ws) return;
      ws.send(JSON.stringify({ type: 'start', ticket, destinations: currentDestinations(), mimeType: recorder.mimeType || mimeType,
        width: capture.width, height: capture.height, resolution: state.captureResolution, coolMode: Boolean(state.coolMode), framing: state.framing || 'fit', overlay: $('overlayToggle').checked, overlayStyle: state.overlayStyle || 'gold', ticker: state.overlayTicker || '',
        match: state.score ? { clubId: state.score.clubId, matchId: state.score.matchId } : null,
        automation: { milestones: $('autoMilestones').checked, cards: $('autoCards').checked, stingers: Boolean($('autoStingers')?.checked ?? true), autoEndOnResult: Boolean($('autoEndOnResult')?.checked ?? true) } }));
    };
    let bufferWarnedAt = 0;
    recorder.ondataavailable = event => {
      if (!event.data.size || state.socket !== ws) return;
      if (ws.readyState !== WebSocket.OPEN) {
        recoverOrAbort({ reason: 'ws_not_open', message: 'Upload connection was lost. Start a new stream after reconnecting.' });
        return;
      }
      const queued = ws.bufferedAmount + event.data.size;
      if (queued > 24 * 1024 * 1024) {
        recoverOrAbort({
          reason: 'upload_congested',
          code: 'BACKPRESSURE',
          recoverable: true,
          message: 'Upload cannot keep up with the selected quality. Improve your connection or choose 720p Cool Mode, then restart.'
        });
        return;
      }
      if (queued > 8 * 1024 * 1024 && Date.now() - bufferWarnedAt > 15000) {
        bufferWarnedAt = Date.now();
        notice('Mobile signal dipped briefly — buffering live HD frames…', 'warning');
      }
      ws.send(event.data); state.uploaded += event.data.size;
    };
    recorder.onerror = e => recoverOrAbort({ reason: 'recorder_error', message: `Camera encoding failed${e?.error?.message ? ': ' + e.error.message : ''}. Reopen the camera or try another browser.` });
    recorder.onstop = () => {
      if (state.stopping && state.socket === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
      else if (state.live && state.socket === ws) recoverOrAbort({ reason: 'recorder_stopped', message: 'Camera encoding ended unexpectedly. Reopen the camera and start again.' });
    };
    ws.onmessage = event => {
      if (state.socket !== ws) return;
      let message; try { message = JSON.parse(event.data); } catch { return abortStream('Relay sent an invalid control message.'); }
      state.lastServerMessage = Date.now();
      if (message.type === 'ready') {
        state.programEnabled = message.program;
        state.relayAutoEndSupported = Boolean(message.autoEndSupported);
        if (ready) return; ready = true; clearTimeout(readyTimer);
        try { recorder.start(1000); } catch (e) { return abortStream(`This browser could not start live encoding${e?.message ? ' (' + e.message + ')' : ''}. Reopen the camera and try again.`); }
        state.startedAt = Date.now(); state.uploaded = 0; state.lastBytes = 0; state.lastStat = Date.now(); state.live = true; state.starting = false;
        state.waitingForOnline = false; state.pendingRecovery = null;
        clearTimeout(state.healthyStreamTimer);
        state.healthyStreamTimer = setTimeout(() => {
          if (state.live && state.socket === ws) state.reconnectAttempts = 0;
        }, HEALTHY_STREAM_RESET_MS);
        if (!moments.startedAt) {
          const startLabel = state.score ? `${state.score.batting} vs ${state.score.bowling} · Stream Start` : 'Broadcast Start';
          moments.start(state.startedAt, startLabel);
          renderMoments();
        }
        wakeLock(true); bgKeeper.start({ intervalMs: 4000 }); updateControls(); resetAutoDimTimer(); ui?.closeDrawer(); notice('Camera upload started. Background keep-alive is active — confirm Go Live in your platform’s preview.', 'success');
      } else if (message.type === 'error') {
        recoverOrAbort({ code: message.code, message: message.message, recoverable: message.recoverable });
      }
      else if (message.type === 'warning') notice(message.message);
      else if (message.type === 'graphic') {
        ui?.graphic(message.graphic);
        if (state.live && message.graphic?.type && ['four', 'six', 'wicket', 'team', 'player', 'summary', 'banner'].includes(message.graphic.type)) {
          moments.record({ kind: message.graphic.type, score: state.score });
          renderMoments();
        }
      }
      else if (message.type === 'match_ended') {
        const resultText = message.result || state.score?.result || 'Result published';
        const delayMs = typeof message.delayMs === 'number' ? message.delayMs : (Number(message.countdownSeconds) || 20) * 1000;
        showAutoEndCountdown(resultText, delayMs);
        notice(message.message || `Match ended on CricClubs (${resultText}). Ending stream shortly…`, 'warning');
      } else if (message.type === 'auto_end_cancelled') {
        state.autoEndCancelled = true;
        clearAutoEnd();
        notice(message.message || 'Auto-end cancelled. Broadcast will continue until you press Stop.', 'info');
      } else if (message.type === 'stopped') {
        const autoEnded = message.reason === 'match_ended' || Boolean(state.autoEndStoppedResult);
        const resultText = message.result || state.autoEndStoppedResult || state.score?.result || '';
        cleanupStream();
        if (autoEnded) {
          notice(`Match ended on CricClubs${resultText ? ` (${resultText})` : ''}. Stream ended automatically.`, 'success');
          refreshInfo().catch(() => {});
        } else {
          notice('Stream ended. Check that the broadcast has ended on each platform.');
        }
      }
      else if (message.type === 'destination' && DESTS.includes(message.id)) {
        $(message.id + 'Status').textContent = message.message;
        $(message.id + 'Status').className = `destination-status ${message.state === 'failed' ? 'bad' : message.state === 'sending' ? 'good' : ''}`;
        if (message.state === 'failed') notice(`${message.id}: ${message.message}`, 'error');
      } else if (message.type === 'pong') {
        if (typeof message.at === 'number') state.rttMs = Math.max(0, Date.now() - message.at);
        updateTelemetryHud();
      } else if (message.type === 'stats') {
        if (message.graphics) { state.graphics = message.graphics; ui?.graphics(state.graphics); }
        const now = Date.now(), elapsed = (now - state.lastStat) / 1000;
        const mbps = elapsed > 0 ? Math.max(0, (message.bytes - state.lastBytes) * 8 / elapsed / 1e6) : 0;
        state.lastBytes = message.bytes; state.lastStat = now; state.uploadMbps = mbps;
        health('upload', `${mbps.toFixed(1)} Mbps${message.frames > 0 ? ' · encoding' : ' · buffering'}`, message.frames > 0 ? 'good' : 'warning');
        updateTelemetryHud();
      }
    };
    ws.onerror = () => {
      if (state.socket !== ws) return;
      recoverOrAbort({ reason: 'ws_error', message: 'Secure upload connection failed. Check the relay address and allowed origin.' });
    };
    ws.onclose = () => {
      clearTimeout(readyTimer);
      if (state.socket === ws) {
        const expected = state.stopping;
        const autoResult = state.autoEndStoppedResult;
        cleanupStream();
        if (autoResult) {
          cancelAutoReconnect();
          notice(`Match ended on CricClubs (${autoResult}). Stream ended automatically.`, 'success');
          refreshInfo().catch(() => {});
        } else if (expected || state.closedByUser) {
          cancelAutoReconnect();
          notice('Camera upload stopped. Confirm the broadcast ended on each platform.', 'info');
        } else if (shouldAutoReconnect({ allowOffline: true })) {
          scheduleAutoReconnect(classifyStreamDrop({ reason: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'ws_close' }));
        } else {
          notice('Upload disconnected. Check the network and start a new stream.', 'error');
        }
      }
    };
  } catch (error) {
    if (!ws || state.socket === ws) {
      recoverOrAbort({ reason: 'ws_error', message: error?.message || 'Could not start stream.' });
    }
  }
}
function cancelAutoReconnect() {
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  clearTimeout(state.healthyStreamTimer);
  state.healthyStreamTimer = null;
  state.reconnectAttempts = 0;
  state.waitingForOnline = false;
  state.pendingRecovery = null;
  if ($('reconnectBanner')) $('reconnectBanner').hidden = true;
}
function shouldAutoReconnect({ allowNoCamera = false, allowOffline = false } = {}) {
  const cameraOk = allowNoCamera || Boolean(state.rawStream && rawVideoTrack()?.readyState === 'live');
  const onlineOk = allowOffline || typeof navigator === 'undefined' || navigator.onLine !== false;
  return Boolean(
    cameraOk &&
    onlineOk &&
    canAutoRecover({
      autoReconnect: state.autoReconnect,
      closedByUser: state.closedByUser,
      autoEndStopped: Boolean(state.autoEndStoppedResult),
      hasSession: Boolean(state.session),
      hasSavedStudio: Boolean(saved('relay') || state.relay),
      attempts: state.reconnectAttempts,
      maxAttempts: MAX_RECONNECT_ATTEMPTS
    })
  );
}
async function executeAutoRecovery(plan = {}) {
  state.reconnectTimer = null;
  if (state.live || state.starting || state.closedByUser) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    state.waitingForOnline = true;
    state.pendingRecovery = plan;
    if ($('reconnectTitle')) $('reconnectTitle').textContent = 'Waiting for internet connection…';
    if ($('reconnectText')) $('reconnectText').textContent = 'Broadcast will resume automatically as soon as mobile data or Wi-Fi returns.';
    if ($('reconnectBanner')) $('reconnectBanner').hidden = false;
    return;
  }
  const needsCamReopen = Boolean(plan.reopenCamera || plan.stepDownResolution || !state.rawStream || rawVideoTrack()?.readyState !== 'live');
  if (needsCamReopen && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    state.pendingRecovery = { ...plan, reopenCamera: true };
    if ($('reconnectTitle')) $('reconnectTitle').textContent = 'Paused in background — return to resume';
    if ($('reconnectText')) $('reconnectText').textContent = 'Tap back into MK97 and live broadcast will resume automatically.';
    if ($('reconnectBanner')) $('reconnectBanner').hidden = false;
    return;
  }
  if ($('reconnectBanner')) $('reconnectBanner').hidden = true;
  state.pendingRecovery = null;
  state.waitingForOnline = false;
  if (plan.refreshSession) state.session = '';
  if (!state.session) {
    try { await savedUI?.restore?.(); } catch {}
  }
  if (!state.session) {
    if (shouldAutoReconnect({ allowNoCamera: true, allowOffline: true })) {
      scheduleAutoReconnect({ ...plan, userMessage: 'Restoring cloud studio session — retrying…' });
    } else {
      notice('Cloud session expired. Sign in to resume streaming.', 'error');
    }
    return;
  }
  if (plan.stepDownResolution && state.captureResolution === '1080') {
    state.captureResolution = '720';
    for (const b of document.querySelectorAll('#resolutionOptions [data-resolution]')) {
      b.classList.toggle('active', b.dataset.resolution === '720');
      b.setAttribute('aria-pressed', String(b.dataset.resolution === '720'));
    }
    try { await openCamera(state.camera?.deviceId || ''); } catch {}
  } else if (needsCamReopen) {
    try { await openCamera(state.camera?.deviceId || ''); } catch {}
  }
  if (!state.live && !state.starting && !state.closedByUser) {
    if (state.rawStream && rawVideoTrack()?.readyState === 'live') {
      startStream();
    } else if (shouldAutoReconnect({ allowNoCamera: true, allowOffline: true })) {
      scheduleAutoReconnect({ ...plan, reopenCamera: true, userMessage: 'Waiting for camera to become available — retrying…' });
    } else {
      notice('Camera could not reopen automatically. Tap Start camera and Go live to resume.', 'error');
    }
  }
}
function scheduleAutoReconnect({ adaptCool = false, stepDownResolution = false, reopenCamera = false, waitForOnline = false, refreshSession = false, reason = '', userMessage = '' } = {}) {
  const plan = { adaptCool, stepDownResolution, reopenCamera, waitForOnline, refreshSession };
  if (adaptCool && !state.coolMode) {
    state.coolMode = true;
    save('coolMode', '1');
    if ($('coolModeToggle')) $('coolModeToggle').checked = true;
    syncThermalConfig();
  }
  if (waitForOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    state.waitingForOnline = true;
    state.pendingRecovery = plan;
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    if ($('reconnectTitle')) $('reconnectTitle').textContent = 'Waiting for internet connection…';
    if ($('reconnectText')) $('reconnectText').textContent = userMessage || reason || 'Signal lost — resuming automatically when internet returns…';
    if ($('reconnectBanner')) $('reconnectBanner').hidden = false;
    notice(userMessage || reason || 'Signal lost — will resume automatically when internet returns.', 'warning');
    return;
  }
  const delayMs = nextReconnectDelay(state.reconnectAttempts);
  const attempt = state.reconnectAttempts + 1;
  state.reconnectAttempts = attempt;
  state.pendingRecovery = plan;
  const label = userMessage || reason || `Signal dipped briefly. Resuming live HD in ${Math.round(delayMs / 1000)}s…`;
  if ($('reconnectTitle')) $('reconnectTitle').textContent = `Auto-recovering broadcast (${attempt}/${MAX_RECONNECT_ATTEMPTS})…`;
  if ($('reconnectText')) $('reconnectText').textContent = label;
  if ($('reconnectBanner')) $('reconnectBanner').hidden = false;
  notice(label, 'warning');
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = setTimeout(() => { executeAutoRecovery(plan); }, delayMs);
}
function stopStream() {
  cancelAutoReconnect();
  if (!state.live || state.stopping) return;
  clearAutoEnd();
  state.closedByUser = true;
  state.stopping = true; state.live = false; $('stopConfirm').hidden = true; updateControls();
  try {
    if (state.recorder?.state !== 'inactive') state.recorder.stop();
    else state.socket?.send(JSON.stringify({ type: 'stop' }));
  } catch { cleanupStream(); }
  const ws = state.socket;
  setTimeout(() => { if (state.socket === ws && state.stopping) { cleanupStream(); notice('Upload stopped. Confirm broadcast status in each platform.'); } }, 10000);
}
$('goLive').addEventListener('click', () => { tapHaptic([24, 30, 24]); startStream(); });
$('stopLive').addEventListener('click', () => { tapHaptic(30); $('stopConfirm').hidden = false; $('confirmStop').focus(); });
$('confirmStop').addEventListener('click', () => { tapHaptic([35, 35, 35]); stopStream(); }); $('cancelStop').addEventListener('click', () => { $('stopConfirm').hidden = true; $('stopLive').focus(); });
$('autoEndOnResult')?.addEventListener('change', () => {
  state.autoEndOnResult = Boolean($('autoEndOnResult').checked);
  save('autoEndOnResult', state.autoEndOnResult ? '1' : '0');
  updateControls();
});
$('cancelAutoEnd')?.addEventListener('click', () => {
  state.autoEndCancelled = true;
  clearAutoEnd();
  if (state.live && state.relayAutoEndSupported && state.socket?.readyState === WebSocket.OPEN) {
    sendControl({ type: 'cancelAutoEnd' });
  }
  notice('Auto-end cancelled. Broadcast will continue until you press Stop.', 'info');
});
let autoDimTimer = null;
function openBatteryScreen() {
  if (!state.live) return;
  clearTimeout(autoDimTimer); autoDimTimer = null;
  ui?.closeDrawer();
  togglePreview(true); $('batteryScreen').hidden = false; document.querySelector('main').inert = true; document.querySelector('header').inert = true;
  $('exitBattery').focus(); wakeLock();
}
function resetAutoDimTimer() {
  clearTimeout(autoDimTimer); autoDimTimer = null;
  if (!state.live || !state.autoDim || !$('batteryScreen').hidden) return;
  autoDimTimer = setTimeout(() => {
    if (state.live && state.autoDim && $('batteryScreen').hidden) openBatteryScreen();
  }, 45000);
}
function exitBattery() {
  const wasOpen = !$('batteryScreen').hidden; $('batteryScreen').hidden = true; document.querySelector('main').inert = false; document.querySelector('header').inert = false;
  if (wasOpen && state.stream) { togglePreview(false); $('dimScreen').focus(); }
  resetAutoDimTimer();
}
$('dimScreen').addEventListener('click', openBatteryScreen);
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { if (state.live && state.autoDim && $('batteryScreen').hidden) resetAutoDimTimer(); }, { passive: true });
async function setCoolMode(enabled) {
  state.coolMode = Boolean(enabled);
  save('coolMode', state.coolMode ? '1' : '0');
  if ($('coolModeToggle')) $('coolModeToggle').checked = state.coolMode;
  syncThermalConfig();
  updateControls();
  if (state.stream && !state.live && !state.starting && !state.stopping) await openCamera(state.camera?.deviceId || '');
  else notice(state.coolMode ? 'Cool & Battery Saver enabled (24 fps, hardware codec & lower heat).' : 'Standard 30 fps capture restored.', 'info');
}
$('coolModeToggle')?.addEventListener('change', () => setCoolMode($('coolModeToggle').checked));
$('coolPresetBtn')?.addEventListener('click', async () => {
  if (state.live || state.starting || state.stopping || state.cameraBusy) return;
  state.captureResolution = '720';
  $('qualitySelect').value = 'balanced';
  state.autoDim = true; save('autoDim', '1');
  if ($('autoDimBattery')) $('autoDimBattery').checked = true;
  await setCoolMode(true);
  notice('720p Cool Stream Preset applied (24 fps · 2.0 Mbps · auto OLED dim).', 'success');
});
$('autoDimBattery')?.addEventListener('change', () => {
  state.autoDim = Boolean($('autoDimBattery').checked);
  save('autoDim', state.autoDim ? '1' : '0');
  resetAutoDimTimer();
});
$('backgroundStreamToggle')?.addEventListener('change', () => {
  state.backgroundStream = Boolean($('backgroundStreamToggle').checked);
  save('backgroundStream', state.backgroundStream ? '1' : '0');
  bgKeeper.setEnabled(state.backgroundStream);
  updateControls();
});
async function togglePiP() {
  if (!state.stream) return notice('Open the camera first to float the mini preview.', 'info');
  if (!bgKeeper.isPiPSupported()) {
    return notice('Picture-in-Picture is unavailable in this browser. Desktop browsers keep streaming when minimized; on phones use Battery screen.', 'info');
  }
  if (bgKeeper.isPiPActive()) {
    await bgKeeper.exitPiP();
    return;
  }
  if (state.previewOff) togglePreview(false);
  const ok = await bgKeeper.enterPiP();
  if (ok) notice('Mini preview active — you can minimize MK97 or switch apps while streaming continues.', 'success');
  else notice('Could not float mini preview. Ensure the camera preview is playing and try again.', 'warning');
}
$('pipButton')?.addEventListener('click', togglePiP);
$('openPipBtn')?.addEventListener('click', togglePiP);
$('cancelReconnect')?.addEventListener('click', () => {
  state.closedByUser = true;
  cancelAutoReconnect();
  notice('Auto-reconnect cancelled.', 'info');
});
$('autoReconnectToggle')?.addEventListener('change', () => {
  state.autoReconnect = Boolean($('autoReconnectToggle').checked);
  save('autoReconnect', state.autoReconnect ? '1' : '0');
  if (!state.autoReconnect) cancelAutoReconnect();
});
$('directorToggle')?.addEventListener('click', () => {
  state.directorDockOpen = !state.directorDockOpen;
  save('directorDockOpen', state.directorDockOpen ? '1' : '0');
  updateControls();
});
const quickCards = [['quickFour', 'four', 'FOUR!'], ['quickSix', 'six', 'MAXIMUM SIX!'], ['quickWicket', 'wicket', 'WICKET!'], ['quickBat', 'batting', 'Batting Card'], ['quickBowl', 'bowling', 'Bowling Card'], ['quickSummary', 'summary', 'Match Summary']];
for (const [id, kind, label] of quickCards) {
  $(id)?.addEventListener('click', () => {
    tapHaptic(kind === 'wicket' ? [22, 24, 22] : 16);
    if (sendControl({ type: 'card', kind })) {
      if (['four', 'six', 'wicket', 'summary'].includes(kind)) {
        moments.record({ kind, label, score: state.score });
        renderMoments();
      }
    }
  });
}
$('markMomentBtn')?.addEventListener('click', () => {
  if (!state.live) return;
  tapHaptic(20);
  const entry = moments.record({ kind: 'highlight', label: '★ Highlight Moment', score: state.score });
  renderMoments();
  if (entry) notice(`Highlight bookmarked at ${Math.floor(entry.offsetSeconds / 60)}:${String(entry.offsetSeconds % 60).padStart(2, '0')}. Copy chapters from Share.`, 'success');
});
$('dismissGraphicBtn')?.addEventListener('click', () => {
  if (!state.live) return;
  tapHaptic(14);
  sendControl({ type: 'dismissGraphic' });
});
async function flipCameraLens() {
  if (state.live || state.starting || state.stopping || state.cameraBusy) return;
  tapHaptic(16);
  state.facingMode = state.facingMode === 'user' ? 'environment' : 'user';
  updateControls();
  if (state.stream) {
    await openCamera('');
  } else {
    notice(state.facingMode === 'user' ? 'Front camera selected. Tap Open camera to preview.' : 'Rear pitch camera selected. Tap Open camera to preview.', 'info');
  }
}
$('flipCameraBtn')?.addEventListener('click', flipCameraLens);
$('flipCameraPanelBtn')?.addEventListener('click', flipCameraLens);
function toggleLocalRecording() {
  tapHaptic(24);
  if (localRecorder.recording) {
    localRecorder.stop();
    return;
  }
  if (!state.stream) return notice('Open the camera first to record a local HD backup.', 'info');
  try {
    const label = state.score ? `${state.score.batting}-vs-${state.score.bowling}` : 'Cricket-Studio';
    const settings = rawVideoTrack()?.getSettings?.() || state.camera || {};
    const w = Number(settings.width) || 1920;
    const h = Number(settings.height) || 1080;
    const shortSide = Math.min(w, h);
    localRecorder.start(state.stream, {
      matchLabel: label,
      quality: state.recQuality,
      width: w,
      height: h,
      resolutionHeight: shortSide,
      concurrentStream: Boolean(state.live || state.starting),
      thermalLevel: state.thermalShield ? (state.thermalState?.level || 0) : 0
    });
    syncAudioMeterState();
    const prof = RECORDING_PROFILES[state.recQuality]?.label || 'Broadcast HD';
    const resTag = localRecorder.resolutionLabel || 'HD';
    const mbpsTag = localRecorder.appliedBitrate ? `${(localRecorder.appliedBitrate / 1e6).toFixed(1)} Mbps` : '';
    const heatTag = localRecorder.dualSafe ? ' · Dual-Safe Cool HD' : ' · Hardware H.264 ASIC';
    notice(
      shortSide < 680
        ? `Local recording started at 480p (${prof}). Switch camera to 720p or 1080p before opening camera for HD recording.`
        : `Recording ${resTag}${mbpsTag ? ` @ ${mbpsTag}` : ''}${heatTag} — saved directly to your device Downloads.`,
      shortSide < 680 ? 'warning' : 'success'
    );
  } catch (err) {
    notice(err?.message || 'Could not start local recording.', 'error');
  }
}
$('recordClipBtn')?.addEventListener('click', toggleLocalRecording);
$('recordClipPanelBtn')?.addEventListener('click', toggleLocalRecording);
async function applyBroadcastProfile(profileId) {
  if (state.live || state.starting || state.stopping || state.cameraBusy) return;
  tapHaptic(18);
  const profiles = {
    pro1080: { res: '1080', quality: 'balanced', cool: false, dim: false, gimbal: 'hardware', audio: 'wind', text: 'Pro 1080p Broadcast applied (1080p · 30fps · Hardware OIS Zero-Heat · Wind-Cut).' },
    match720: { res: '720', quality: 'balanced', cool: false, dim: false, gimbal: 'hardware', audio: 'wind', text: 'Match 720p Balanced applied (720p · 30fps · Hardware OIS Zero-Heat · reliable 4G/5G).' },
    cool720: { res: '720', quality: 'balanced', cool: true, dim: true, gimbal: 'hardware', audio: 'wind', text: 'Hot Phone Cool Preset applied (720p · 24fps · Zero-Heat OIS · auto OLED dim).' },
    low480: { res: '480', quality: 'balanced', cool: true, dim: false, gimbal: 'hardware', audio: 'wind', text: 'Weak Signal 480p Safe Mode applied (480p · 24fps · Zero-Heat OIS · minimal bandwidth).' }
  };
  const p = profiles[profileId];
  if (!p) return;
  state.captureResolution = p.res;
  $('qualitySelect').value = p.quality;
  state.autoDim = p.dim; save('autoDim', p.dim ? '1' : '0');
  if ($('autoDimBattery')) $('autoDimBattery').checked = p.dim;
  state.gimbalMode = p.gimbal; save('gimbalMode', p.gimbal);
  if ($('gimbalModeSelect')) $('gimbalModeSelect').value = p.gimbal;
  stabilizer.setMode(p.gimbal);
  state.audioPreset = p.audio; save('audioPreset', p.audio);
  if ($('audioPresetSelect')) $('audioPresetSelect').value = p.audio;
  audioStudio.setPreset(p.audio);
  await setCoolMode(p.cool);
  notice(p.text, 'success');
}
$('broadcastProfiles')?.addEventListener('click', e => {
  const btn = e.target.closest('button[data-broadcast-profile]');
  if (btn && !btn.disabled) applyBroadcastProfile(btn.dataset.broadcastProfile);
});
$('runNetworkTest')?.addEventListener('click', async () => {
  if (state.live || state.starting || state.networkTesting) return;
  const targetRelay = state.relay || $('relayUrl')?.value?.trim() || (location.protocol.startsWith('http') ? location.origin : '');
  if (!targetRelay) return notice('Enter or connect your cloud studio address first.', 'error');
  tapHaptic(16);
  state.networkTesting = true;
  if ($('networkGradeBadge')) { $('networkGradeBadge').textContent = 'Testing…'; $('networkGradeBadge').className = 'status-chip'; }
  if ($('networkTestResult')) $('networkTestResult').textContent = 'Measuring live RTT & uplink bandwidth to your cloud studio…';
  updateControls();
  try {
    const result = await runNetworkProbe({
      relayUrl: relayOrigin(targetRelay),
      sessionToken: state.session || '',
      origin: location.origin
    });
    state.networkProbe = result;
    state.rttMs = result.rttMs;
    if ($('networkGradeBadge')) {
      $('networkGradeBadge').textContent = result.label;
      $('networkGradeBadge').className = 'status-chip ' + (result.grade === 'excellent' || result.grade === 'good' ? 'ready' : result.grade === 'poor' ? 'bad' : '');
    }
    if ($('networkTestResult')) {
      const speedTxt = result.uploadMbps != null ? `${result.uploadMbps} Mbps upload · ` : '';
      $('networkTestResult').textContent = `${speedTxt}${result.rttMs} ms ping — ${result.summary}`;
    }
    if ($('applyNetworkRec')) {
      $('applyNetworkRec').hidden = false;
      $('applyNetworkRec').textContent = `Apply ${result.recommendedResolution}p${result.recommendCoolMode ? ' Cool' : ''} Recommended`;
    }
    notice(`Uplink test complete: ${result.uploadMbps != null ? result.uploadMbps + ' Mbps · ' : ''}${result.rttMs} ms (${result.label}).`, result.grade === 'poor' ? 'warning' : 'success');
  } catch (err) {
    if ($('networkGradeBadge')) { $('networkGradeBadge').textContent = 'Unavailable'; $('networkGradeBadge').className = 'status-chip'; }
    if ($('networkTestResult')) $('networkTestResult').textContent = err?.message || 'Could not reach cloud studio for uplink test.';
    notice(err?.message || 'Could not complete uplink speed test.', 'error');
  } finally {
    state.networkTesting = false;
    updateControls();
  }
});
$('applyNetworkRec')?.addEventListener('click', async () => {
  const probe = state.networkProbe;
  if (!probe || state.live || state.starting || state.stopping || state.cameraBusy) return;
  const profileId = probe.recommendedResolution === '1080' ? 'pro1080'
    : probe.recommendedResolution === '480' ? 'low480'
      : probe.recommendCoolMode ? 'cool720' : 'match720';
  await applyBroadcastProfile(profileId);
});
$('copyMomentsBtn')?.addEventListener('click', async () => {
  const title = state.score ? `${state.score.batting} vs ${state.score.bowling}${state.score.series ? ' · ' + state.score.series : ''}` : 'MK97 Live Broadcast';
  const text = moments.toYouTubeChapters({ title });
  if (!text) return notice('No highlight timestamps recorded yet.', 'info');
  try {
    await navigator.clipboard.writeText(text);
    notice('YouTube highlight chapters copied! Paste straight into your YouTube description.', 'success');
  } catch { notice('Could not access clipboard.', 'error'); }
});
$('clearMomentsBtn')?.addEventListener('click', () => {
  moments.clear();
  if (state.live && state.startedAt) moments.start(state.startedAt);
  renderMoments();
  notice('Highlight chapter list cleared.', 'info');
});
$('pictureProfileSelect')?.addEventListener('change', async () => {
  const next = normalizePictureProfile($('pictureProfileSelect').value);
  state.pictureProfile = next;
  save('pictureProfile', next);
  stabilizer.setPictureProfile(next);
  if (state.rawStream && !state.live && !state.starting && !state.stopping) {
    const activeStream = await rebuildMediaPipeline();
    $('cameraVideo').srcObject = activeStream;
    if (!state.previewOff) await $('cameraVideo').play().catch(() => {});
  }
  updateControls();
  notice(`Picture look: ${PICTURE_PROFILES[next].label}.`, 'info');
});
$('exposureSlider')?.addEventListener('input', async () => {
  const track = rawVideoTrack();
  if (!track || !state.exposureCap) return;
  const res = await applyHardwareExposure(track, Number($('exposureSlider').value));
  if (res.supported) {
    state.exposureEv = res.value;
    if ($('exposureValue')) $('exposureValue').textContent = `${res.value >= 0 ? '+' : ''}${res.value.toFixed(1)} EV`;
  }
});
$('audioPresetSelect')?.addEventListener('change', async () => {
  const next = normalizeAudioPreset($('audioPresetSelect').value);
  state.audioPreset = next;
  save('audioPreset', next);
  audioStudio.setPreset(next);
  if (state.rawStream && !state.live && !state.starting && !state.stopping) {
    const activeStream = await rebuildMediaPipeline();
    $('cameraVideo').srcObject = activeStream;
    if (!state.previewOff) await $('cameraVideo').play().catch(() => {});
  }
  updateControls();
  notice(`Broadcast audio: ${AUDIO_PRESETS[next].label}.`, 'info');
});
$('micGainSlider')?.addEventListener('input', async () => {
  const next = clampMicGain($('micGainSlider').value);
  state.micGain = next;
  save('micGain', String(next));
  if ($('micGainValue')) $('micGainValue').textContent = `${Math.round(next * 100)}%`;
  audioStudio.setGain(next);
  if (state.rawStream && !audioStudio.active && Math.abs(next - 1) > 0.01 && !state.live && !state.starting && !state.stopping) {
    const activeStream = await rebuildMediaPipeline();
    $('cameraVideo').srcObject = activeStream;
    if (!state.previewOff) await $('cameraVideo').play().catch(() => {});
  }
});
let focusReticleTimer = null;
$('viewfinder')?.addEventListener('click', async e => {
  if (!state.stream || state.previewOff) return;
  if (e.target.closest('button, input, select, a, .zoom-tools, .monitor-source, .director-dock')) return;
  const rect = $('viewfinder').getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return;
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const reticle = $('focusReticle');
  if (reticle) {
    clearTimeout(focusReticleTimer);
    reticle.hidden = true;
    reticle.style.left = `${x}px`;
    reticle.style.top = `${y}px`;
    void reticle.offsetWidth;
    reticle.hidden = false;
    focusReticleTimer = setTimeout(() => { reticle.hidden = true; }, 800);
  }
  await applyTapFocus(rawVideoTrack(), x / rect.width, y / rect.height);
});
async function setGimbalMode(mode) {
  if (state.live || state.starting || state.stopping || state.cameraBusy) return;
  const next = normalizeStabilizerMode(mode);
  if (next === 'pro') {
    await requestMotionSensorPermission();
  }
  state.gimbalMode = next;
  save('gimbalMode', next);
  if ($('gimbalModeSelect')) $('gimbalModeSelect').value = next;
  stabilizer.setMode(next);
  if (state.rawStream) {
    const targetFps = state.coolMode ? 24 : 30;
    const activeStream = await rebuildMediaPipeline();
    $('cameraVideo').srcObject = activeStream;
    if (!state.previewOff) await $('cameraVideo').play().catch(() => {});
    const track = rawVideoTrack();
    if (track) {
      state.camera = track.getSettings();
      $('cameraSpec').textContent = `${state.camera.width} × ${state.camera.height} · ${Math.round(state.camera.frameRate || targetFps)} fps${state.coolMode ? ' · Cool' : ''}${next !== 'off' ? ' · Gimbal' : ''}`;
      health('video', `${captureProfile(state.camera)}p camera ready${next !== 'off' ? ' · stabilized' : ''}`, 'good');
    }
  }
  updateControls();
  notice(`Gimbal stabilization: ${STABILIZER_MODES[next].label}.`, next === 'off' ? 'info' : 'success');
}
$('gimbalModeSelect')?.addEventListener('change', () => setGimbalMode($('gimbalModeSelect').value));
$('gimbalButton')?.addEventListener('click', () => {
  const order = ['hardware', 'smooth', 'pro', 'off'];
  const next = order[(order.indexOf(state.gimbalMode) + 1) % order.length];
  setGimbalMode(next);
});
$('recQualitySelect')?.addEventListener('change', () => {
  state.recQuality = normalizeRecordingQuality($('recQualitySelect').value);
  save('recQuality', state.recQuality);
  updateControls();
  notice(`Local recording clarity: ${RECORDING_PROFILES[state.recQuality].label}.`, 'info');
});
$('thermalShieldToggle')?.addEventListener('change', () => {
  state.thermalShield = Boolean($('thermalShieldToggle').checked);
  save('thermalShield', state.thermalShield ? '1' : '0');
  syncThermalConfig();
  updateControls();
});
$('thermalCoolBtn')?.addEventListener('click', () => {
  if (state.live) {
    openBatteryScreen();
    return;
  }
  if (state.localRecording) {
    const nextOff = !state.previewOff;
    togglePreview(nextOff);
    updateControls();
    notice(
      nextOff
        ? 'Camera monitor paused to cut OLED & GPU heat — local HD recording continues at full quality.'
        : 'Camera monitor resumed.',
      'info'
    );
    return;
  }
  notice('Start streaming or local recording first to engage zero-heat screen cooling.', 'info');
});
async function setOrientationMode(mode) {
  if (state.live || state.starting || state.stopping || state.cameraBusy) return;
  const next = ['auto', 'landscape', 'portrait'].includes(mode) ? mode : 'auto';
  state.orientationLock = next;
  lastOrientationAttemptKey = '';
  save('orientationLock', next);
  if ($('orientationSelect')) $('orientationSelect').value = next;
  const lockRes = await ui?.applyOrientationLock?.(next);
  updateControls();
  if (state.rawStream) {
    syncCameraDimensions($('cameraVideo'));
    const screenPortrait = detectViewportPortrait(window);
    const decision = shouldReopenCameraForOrientation({
      orientationLock: next,
      screenPortrait,
      camWidth: state.camera?.width,
      camHeight: state.camera?.height,
      lastAttemptKey: ''
    });
    if (decision.reopen) {
      lastOrientationAttemptKey = decision.key;
      await openCamera(state.camera?.deviceId || '');
    }
  }
  ui?.frameMonitor?.();
  notice(
    next === 'landscape'
      ? (lockRes?.locked ? 'Landscape (16:9) orientation locked.' : 'Landscape (16:9) broadcast preferred. Rotate phone horizontally or tap Fullscreen to lock.')
      : next === 'portrait'
        ? (lockRes?.locked ? 'Portrait (9:16) orientation locked.' : 'Portrait (9:16) broadcast preferred. Hold phone vertically or tap Fullscreen to lock.')
        : 'Screen orientation set to Auto rotate.',
    'info'
  );
}
$('orientationSelect')?.addEventListener('change', () => setOrientationMode($('orientationSelect').value));
$('orientationButton')?.addEventListener('click', () => {
  setOrientationMode(state.orientationLock === 'landscape' ? 'auto' : 'landscape');
});
let orientationTimer = null;
let lastKnownViewportPortrait = detectViewportPortrait(window);
function handleDeviceOrientationChange() {
  clearTimeout(orientationTimer);
  ui?.frameMonitor?.();
  // Wait briefly so iOS Safari / Android Chrome finish native camera rotation & viewport reflow first.
  orientationTimer = setTimeout(async () => {
    ui?.frameMonitor?.();
    const screenPortrait = detectViewportPortrait(window);
    const orientationFlipped = screenPortrait !== lastKnownViewportPortrait;
    lastKnownViewportPortrait = screenPortrait;
    if (orientationFlipped) lastOrientationAttemptKey = '';
    if (!state.rawStream) {
      updateControls();
      return;
    }
    const track = rawVideoTrack();
    if (!track) return;
    syncCameraDimensions($('cameraVideo'));
    if (state.live || state.starting || state.stopping) {
      if (orientationFlipped && state.programCanvas) {
        const canvasPortrait = state.programCanvas.height > state.programCanvas.width;
        if (canvasPortrait !== screenPortrait) {
          notice(`Live broadcast is locked to ${canvasPortrait ? 'portrait (9:16)' : 'landscape (16:9)'}. Rotate back to fill the viewfinder.`, 'info');
        }
      }
      updateControls();
      return;
    }
    if (state.cameraBusy) return;
    const decision = shouldReopenCameraForOrientation({
      orientationLock: state.orientationLock,
      screenPortrait,
      camWidth: state.camera?.width,
      camHeight: state.camera?.height,
      lastAttemptKey: lastOrientationAttemptKey
    });
    if (decision.reopen) {
      // First try non-destructive applyConstraints so rotation stays seamless with zero black flash.
      const profile = captureProfile(state.camera) || (SIZES[state.captureResolution] ? state.captureResolution : '1080');
      const target = SIZES[profile] || SIZES['1080'];
      const wantW = decision.wantPortrait ? target.height : target.width;
      const wantH = decision.wantPortrait ? target.width : target.height;
      try {
        if (typeof track.applyConstraints === 'function') {
          await track.applyConstraints({ width: { ideal: wantW }, height: { ideal: wantH } });
          await new Promise(resolve => setTimeout(resolve, 220));
          syncCameraDimensions($('cameraVideo'));
        }
      } catch {}
      const after = shouldReopenCameraForOrientation({
        orientationLock: state.orientationLock,
        screenPortrait: detectViewportPortrait(window),
        camWidth: state.camera?.width,
        camHeight: state.camera?.height,
        lastAttemptKey: lastOrientationAttemptKey
      });
      if (after.reopen && !state.live && !state.starting && !state.stopping && !state.cameraBusy && state.rawStream) {
        lastOrientationAttemptKey = after.key;
        await openCamera(state.camera?.deviceId || '');
        return;
      }
    }
    updateControls();
  }, 380);
}
window.addEventListener('orientationchange', handleDeviceOrientationChange);
screen.orientation?.addEventListener?.('change', handleDeviceOrientationChange);
window.addEventListener('resize', () => {
  const nowPortrait = detectViewportPortrait(window);
  if (nowPortrait !== lastKnownViewportPortrait) handleDeviceOrientationChange();
});
$('exitBattery').addEventListener('click', exitBattery);
$('batteryScreen').addEventListener('click', e => { if (e.target.id === 'batteryScreen') exitBattery(); });
$('batteryScreen').addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); $('exitBattery').focus(); } if (e.key === 'Escape') exitBattery(); });
setInterval(() => {
  if (!state.live && !state.stopping) return;
  const time = duration((Date.now() - state.startedAt) / 1000); $('timer').textContent = time; $('dimTimer').textContent = time;
  if (state.score && !state.score.stale && Date.now() - state.score.fetchedAt > 30000) renderScore({ score: { ...state.score, stale: true }, error: 'Score feed delayed.' });
}, 1000);
document.addEventListener('visibilitychange', () => {
  feed.visibilityChanged();
  syncAudioMeterState();
  if (stabilizer.running) stabilizer.scheduleNextFrame();
  if (document.visibilityState === 'visible') {
    if (state.pendingRecovery && !state.live && !state.starting && !state.closedByUser && !state.waitingForOnline) {
      const pendingPlan = state.pendingRecovery;
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = setTimeout(() => { executeAutoRecovery(pendingPlan); }, 600);
    }
    if (state.live) {
      state.resumedAt = Date.now();
      wakeLock(true);
      audioStudio.resume();
      bgKeeper.resumeMedia();
      if (!state.previewOff && state.stream && $('cameraVideo').paused) {
        $('cameraVideo').play().catch(() => {});
      }
      if (state.recorder?.state === 'recording') {
        try { state.recorder.requestData(); } catch {}
      }
      if (state.socket?.readyState === WebSocket.OPEN) {
        try { state.socket.send(JSON.stringify({ type: 'ping', at: Date.now() })); } catch {}
      }
    }
  } else if (state.live) {
    bgKeeper.resumeMedia();
    if (state.backgroundStream && !bgKeeper.isPiPActive() && bgKeeper.isPiPSupported()) {
      bgKeeper.enterPiP().catch(() => {});
    }
  }
});
window.addEventListener('offline', () => {
  if (state.live || state.starting) {
    recoverOrAbort({ reason: 'offline', code: 'OFFLINE', message: 'Internet connection lost.' }, { allowNoCamera: true });
  }
});
window.addEventListener('online', () => {
  if (state.waitingForOnline && !state.live && !state.starting && !state.closedByUser) {
    const plan = state.pendingRecovery || {};
    state.waitingForOnline = false;
    clearTimeout(state.reconnectTimer);
    if ($('reconnectTitle')) $('reconnectTitle').textContent = 'Internet restored — resuming live…';
    if ($('reconnectText')) $('reconnectText').textContent = 'Reconnecting broadcast automatically…';
    state.reconnectTimer = setTimeout(() => { executeAutoRecovery(plan); }, 1200);
  }
});
window.addEventListener('beforeunload', event => { if (state.live || state.starting || state.stopping) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', event => {
  if (event.persisted) {
    if (!state.live && !state.starting) { feed.pause(); closeCamera(); }
    return;
  }
  feed.stop();
  if (state.live || state.starting) cleanupStream();
  if (!state.live && !state.starting) closeCamera();
});
window.addEventListener('pageshow', event => { if (event.persisted && feed.ids) feed.visibilityChanged(); });
function toggleGuide(show) { $('guide').hidden = !show; $('guideToggle').setAttribute('aria-expanded', String(show)); if (show) $('guide').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
$('guideToggle').addEventListener('click', () => toggleGuide($('guide').hidden)); $('closeGuide').addEventListener('click', () => toggleGuide(false));
ui = installStudio({ state, api, notice, sendControl, openCamera, updateControls, togglePreview,
  onPanel: name => {
    interfaceUI?.opened(name);
    if (name === 'advanced' && state.stream && !state.live && !state.starting) startAudioMeter(state.stream);
    else stopAudioMeter();
  },
  onClosePanel: () => { stopAudioMeter(); interfaceUI?.closed(); },
  onBackPanel: () => interfaceUI?.back(),
  onScoreUpdate: next => renderScore({ score: next, transport: state.session ? 'relay' : 'direct' }) });
async function refreshInfo() {
  const owner = state.session, next = await api('/api/info');
  if (owner === state.session) { state.info = next; renderRelay(); }
}
youtubeUI = installYouTube({ state, api, notice, refreshInfo, updateControls, closePanel: () => homeUI.openStudio() });
homeUI = installHome({ state, ui, loadMatch: loadSelectedMatch, notice, openCamera, onView: view => interfaceUI?.viewChanged(view) });
function renderOneClickState(oc) {
  const active = Boolean(oc && (oc.running || oc.phase === 'preparing' || oc.phase === 'armed'));
  const isArmed = oc?.phase === 'armed';
  if ($('homeOneClickBar')) {
    $('homeOneClickBar').hidden = !(oc && oc.phase === 'preparing');
    if ($('homeOneClickTitle')) $('homeOneClickTitle').textContent = oc?.title || 'Preparing 1-Click Broadcast…';
    if ($('homeOneClickText')) $('homeOneClickText').textContent = oc?.detail || 'Setting up match, scoreboard & platform behind the scenes';
  }
  if ($('autoStreamBanner')) {
    $('autoStreamBanner').hidden = !active;
    $('autoStreamBanner').classList.toggle('is-armed', Boolean(isArmed));
    if ($('autoStreamTitle')) $('autoStreamTitle').textContent = oc?.title || 'Preparing 1-Click Broadcast…';
    if ($('autoStreamText')) $('autoStreamText').textContent = oc?.detail || '';
    if ($('autoStreamStartNow')) $('autoStreamStartNow').hidden = !isArmed;
  }
  if ($('authPendingNotice')) {
    const pendingLabel = oc?.pending?.label || '';
    $('authPendingNotice').hidden = !pendingLabel;
    $('authPendingNotice').textContent = pendingLabel ? `⚡ Sign in once — ${pendingLabel} will launch automatically` : '';
  }
}
oneClick = createOneClickOrchestrator({
  state,
  restoreSession: () => savedUI?.restore?.(),
  loadMatch: (matchId, clubId, opts) => loadSelectedMatch(matchId, clubId, opts),
  syncOverlayFeed: async () => {
    if ($('overlayToggle')) $('overlayToggle').checked = true;
    if (state.session && state.scoreTransport !== 'relay') {
      try { await feed.changeSource(); } catch {}
    }
  },
  ensureYouTubeReady: score => youtubeUI?.ensureBroadcastReady?.(score),
  selectDefaultDestination: () => {
    const existing = currentDestinations();
    if (existing.length) return existing[0];
    const readyDest = state.info?.destinations?.find(d => d.id === 'youtube' && d.configured)
      || state.info?.destinations?.find(d => d.configured);
    if (readyDest && $('dest-' + readyDest.id)) {
      $('dest-' + readyDest.id).checked = true;
      updateControls();
      return readyDest.id;
    }
    return null;
  },
  hasConfiguredDestination: () => Boolean(state.info?.destinations?.some(d => d.configured)),
  openStudio: () => homeUI?.openStudio?.(),
  closeDrawer: () => ui?.closeDrawer?.(),
  openCamera: () => openCamera(),
  startStream: () => startStream(),
  openAuth: () => interfaceUI?.navigate?.('auth'),
  openDestinations: () => ui?.panel?.('settings', 'streamSetupPlatforms'),
  openMatchSetup: () => ui?.panel?.('match'),
  notice,
  onStateChange: renderOneClickState
});
$('homeOneClickCancel')?.addEventListener('click', () => oneClick.cancel());
$('autoStreamCancel')?.addEventListener('click', () => oneClick.cancel());
$('autoStreamStartNow')?.addEventListener('click', () => oneClick.startArmedNow());
cricbuzzUI = installCricbuzzHub({
  state,
  ui,
  openStudio: () => homeUI.openStudio(),
  oneClickStream: card => oneClick.launch(card),
  loadMatch: loadSelectedMatch,
  refreshScore: () => pollScore(),
  selectLeague: clubId => {
    const league = knownLeague(clubId)?.league || saved('league.' + clubId) || 'FWCWL';
    const known = knownLeague(clubId);
    if ($('clubInput')) $('clubInput').value = clubId;
    if ($('homeClubInput')) $('homeClubInput').value = clubId;
    if ($('leaguePreset')) $('leaguePreset').value = known ? clubId : 'custom';
    if ($('homeLeaguePreset')) $('homeLeaguePreset').value = known ? clubId : 'custom';
    const summary = $('leagueDetails')?.querySelector?.('summary');
    if (summary) summary.textContent = `${known?.label || league} · Club ${clubId}`;
    state.scheduleFilter = 'all';
    refreshLeagueSchedule({ clubId, league, force: false });
  },
  refreshSchedule: opts => refreshLeagueSchedule({ clubId: state.scheduleClubId || $('clubInput').value || '300', ...opts }),
  scrapeSchedule: () => refreshLeagueSchedule({ clubId: state.scheduleClubId || $('clubInput').value || '300', force: true, scrape: true }),
  scrapeFullMatch: async scoreObj => {
    const s = scoreObj || state.score;
    if (!s) { notice('Load a match first.', 'error'); return { blocked: false }; }
    // 1. Always check MK97 Cloud Store first (public endpoint — works even without studio sign-in)
    const serverRec = await fetchServerAccumulated(s.clubId, s.matchId).catch(() => null);
    if (serverRec) {
      const merged = matchAccumulator.mergeServerRecord(s, serverRec);
      if (merged) {
        renderScore({ score: merged, transport: state.scoreTransport || 'direct' });
        const batCount = (merged.inningsCards || []).reduce((n, c) => n + (c.batting?.length || 0), 0);
        const bowlCount = (merged.inningsCards || []).reduce((n, c) => n + (c.bowlers?.length || 0), 0);
        const allComplete = (merged.inningsCards || []).length > 0 && merged.inningsCards.every(c => c.complete || c.bowlingReconciled);
        if (allComplete) {
          notice(`Complete scorecard synced from MK97 Cloud (${merged.inningsCards.length} innings · ${batCount} batters · ${bowlCount} bowlers).`, 'success');
          return { blocked: false, synced: true };
        }
      }
    }
    if (!state.session) {
      notice('CricClubs gates historical 11-player HTML behind Cloudflare. Open CricClubs ↗, copy the scorecard, and tap "📋 Paste Full Card" below to load & save all 11 players.', 'info');
      return { blocked: true };
    }
    try {
      const res = await api('/api/score/full-match', { method: 'POST', body: JSON.stringify({ force: true, includeHtml: true }) });
      if (res?.score) {
        renderScore({ score: res.score, transport: 'relay' });
      }
      const htmlStatus = res?.match?.sources?.scorecardHtml?.status;
      if (res?.match?.coverage?.complete) {
        notice(`Full match scraped (${res.match.coverage.innings} innings · ${res.match.coverage.battingRows} batters · ${res.match.coverage.bowlingRows} bowlers).`, 'success');
        return { blocked: false, match: res.match };
      }
      if (htmlStatus === 'blocked') {
        notice('CricClubs blocked automated cloud HTML scraping (Cloudflare HTTP 403). Open CricClubs ↗, copy the scorecard, and tap "📋 Paste Full Card" — it saves permanently for everyone!', 'info');
        return { blocked: true, match: res.match };
      }
      notice('Match data refreshed from CricClubs.', 'info');
      return { blocked: false, match: res?.match };
    } catch (err) {
      notice(err?.message || 'Could not sync full scorecard from cloud studio.', 'error');
      return { blocked: true };
    }
  },
  importMatchData: async (rawText, scoreObj) => {
    const s = scoreObj || state.score;
    if (!s) { notice('Load a match first before importing scorecard data.', 'error'); return false; }
    try {
      const league = knownLeague(s.clubId)?.league || saved('league.' + s.clubId) || 'FWCWL';
      const doc = parseBrowserScorecard(rawText, { clubId: s.clubId, matchId: s.matchId, league });
      let nextScore = enrichBrowserScore(s, doc);
      if (state.session) {
        try {
          const res = await api('/api/score/scorecard', { method: 'POST', body: JSON.stringify({ document: doc, league }) });
          if (res?.score) nextScore = res.score;
        } catch {}
      }
      completedMatchCache.delete(`${s.clubId}:${s.matchId}`);
      renderScore({ score: nextScore, transport: state.session ? 'relay' : 'direct' });
      const batters = (doc.inningsCards || []).reduce((n, c) => n + (c.batting?.length || 0), 0);
      const bowlers = (doc.inningsCards || []).reduce((n, c) => n + (c.bowlers?.length || 0), 0);
      const squadCount = (doc.squads || []).reduce((n, sq) => n + (sq.players?.length || 0), 0);
      notice(`Loaded complete data (${doc.inningsCards.length} innings · ${batters} batters · ${bowlers} bowlers · ${squadCount} squad players).`, 'success');
      return true;
    } catch (err) {
      notice(err?.message || 'Could not parse match HTML/JSON.', 'error');
      return false;
    }
  },
  exportMatchJson: (scoreObj, league) => {
    const s = scoreObj || state.score;
    if (!s) { notice('Load a match first before exporting JSON.', 'error'); return; }
    try {
      const doc = exportScoreAsMatchJson(s, league || knownLeague(s.clubId)?.league || 'FWCWL');
      const blob = new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MK97-Match-${s.clubId}-${s.matchId}.json`;
      a.rel = 'noopener';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 10000);
      notice(`Downloaded MK97-Match-${s.clubId}-${s.matchId}.json`, 'success');
    } catch (err) {
      notice(err?.message || 'Could not export match JSON.', 'error');
    }
  },
  openPasteSchedule: () => {
    ui?.panel('match');
    if ($('homeSchedulePasteBox')) {
      $('homeSchedulePasteBox').hidden = false;
      $('homeSchedulePasteText')?.focus();
    }
  },
  notice
});
setupUI = installStreamSetup({ state, api, ui, updateControls, openCamera: () => { homeUI.openStudio(); return openCamera(); }, returnToStudio: () => homeUI.openStudio(), refreshInfo });
matchUI = installMatchSelection({ state, onLeagueSelected: ({ clubId, league }) => refreshLeagueSchedule({ clubId, league }), onRefreshSchedule: () => refreshLeagueSchedule({ force: true }) });
accountUI=installStudioAccount({state,api,notice,updateControls,connectIdentity});
savedUI = installSavedStudio({state,api,notice,updateControls,connectIdentity,clearConnection,refreshInfo,onConfig:(config,eligible)=>accountUI.configure(config,eligible)});
interfaceUI = installInterface({ state, ui, home: homeUI, notice });
renderRelay(); updateControls();
renderScheduleLists();
renderMoments();
renderNotifications();
document.documentElement.dataset.ready = 'true';
savedUI.discover();
// Multi-league live radar: quietly detect live matches across FWCWL, TPL & TCL via cloud accumulator status
(async () => {
  try {
    const base = accumulatorOrigin();
    if (!base) return;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
    try {
      const res = await fetch(`${base}/api/live-accumulator/status`, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (!res.ok) return;
      const data = await res.json();
      const watches = Array.isArray(data?.activeLiveWatches) ? data.activeLiveWatches : [];
      if (watches.length) {
        const counts = {};
        for (const w of watches) {
          const cid = String(w?.clubId || '').trim();
          if (cid) counts[cid] = (counts[cid] || 0) + 1;
        }
        for (const [cid, cnt] of Object.entries(counts)) {
          state.leagueLiveCounts[cid] = Math.max(Number(state.leagueLiveCounts[cid] || 0), cnt);
        }
        cricbuzzUI?.update?.();
      }
    } finally {
      if (t) clearTimeout(t);
    }
  } catch {}
})();
const initialRoute = typeof location !== 'undefined' ? parseAppRoute(location) : { explicit: false };
if (initialRoute.explicit && initialRoute.page === 'match' && initialRoute.clubId && initialRoute.matchId) {
  homeUI.home();
  if ($('clubInput')) $('clubInput').value = initialRoute.clubId;
  if ($('homeClubInput')) $('homeClubInput').value = initialRoute.clubId;
  refreshLeagueSchedule({ clubId: initialRoute.clubId });
  cricbuzzUI?.openDeepLinkMatch?.(initialRoute.clubId, initialRoute.matchId, initialRoute.tab);
} else if (initialRoute.explicit && (initialRoute.page === 'matches' || initialRoute.page === 'studio')) {
  homeUI.home();
  refreshLeagueSchedule({ clubId: $('clubInput').value || '300' });
  cricbuzzUI?.setPage?.(initialRoute.page, { skipHistory: true });
} else {
  refreshLeagueSchedule({ clubId: $('clubInput').value || '300' });
}

if (typeof navigator !== 'undefined' && navigator.getBattery) {
  navigator.getBattery().then(b => {
    const chk = () => {
      state.batteryLevel = b.level; state.batteryCharging = b.charging;
      syncThermalConfig();
      updateTelemetryHud();
      if (b.level <= 0.20 && !b.charging && state.live) notice(`Battery low (${Math.round(b.level * 100)}%). Tap 'Battery screen' to save power.`, 'warning');
    };
    chk();
    b.addEventListener('levelchange', chk); b.addEventListener('chargingchange', chk);
  }).catch(() => {});
}

const canAutoReload = () => !state.stream && !state.live && !state.starting && !state.stopping && !state.cameraBusy;
let refreshing = false, pendingAppReload = false;
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!canAutoReload()) { pendingAppReload = true; return; }
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      reg.update().catch(() => {});
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (newWorker) {
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              if (!canAutoReload()) {
                pendingAppReload = true;
                notice('App update ready. It will apply after you close the camera.', 'info');
                return;
              }
              notice('MK97 App updated to latest version! Reloading…', 'good');
              setTimeout(() => { if (canAutoReload()) window.location.reload(); else pendingAppReload = true; }, 600);
            }
          });
        }
      });
    }).catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && canAutoReload()) {
      navigator.serviceWorker.getRegistration().then(reg => reg?.update().catch(() => {}));
    }
  });
}

async function triggerAppUpdate() {
  notice('Checking for updates…', 'info');
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    }
    await fetch('./build.json?t=' + Date.now(), { cache: 'no-store' });
    notice('MK97 App updated! Reloading to latest build…', 'good');
    setTimeout(() => {
      window.location.href = window.location.origin + window.location.pathname + '?v=' + Date.now();
    }, 700);
  } catch {
    window.location.reload();
  }
}

let currentCommit = '';
async function checkBuildVersion() {
  if (typeof document !== 'undefined' && document.hidden) return;
  try {
    const res = await fetch('./build.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!currentCommit) {
      currentCommit = data.commit || '';
      return;
    }
    if (data.commit && currentCommit && data.commit !== currentCommit) {
      if (!canAutoReload()) {
        pendingAppReload = true;
        return;
      }
      notice('New MK97 update available! Reloading…', 'good');
      setTimeout(() => { if (canAutoReload()) triggerAppUpdate(); else pendingAppReload = true; }, 1000);
    }
  } catch {}
}
if (typeof window !== 'undefined') {
  checkBuildVersion();
  setInterval(checkBuildVersion, 45000);
}

let deferredInstallPrompt = null;
function isStandaloneApp() {
  return Boolean(
    (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches) ||
    (typeof navigator !== 'undefined' && navigator.standalone === true)
  );
}
function syncInstallButtons() {
  const installed = isStandaloneApp();
  const ready = Boolean(deferredInstallPrompt);
  const label = installed ? 'Check for App Updates ↻' : ready ? 'Install MK97 App Now' : 'Download MK97 App';
  $('installAppAuthLabel').textContent = installed ? 'Update App' : ready ? 'Install App' : 'Get App';
  $('installAppHomeLabel').textContent = installed ? 'Check for App Updates (Latest Build) ↻' : ready ? 'Install MK97 App (1-Tap Install)' : 'Download MK97 App (Phone & Desktop)';
  $('installAppMenuLabel').textContent = label;
  $('installAppStudio').textContent = label;
  $('installAppAuth').hidden = false;
  $('installAppHome').hidden = true;
}
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  syncInstallButtons();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  $('installAppModal').hidden = true;
  syncInstallButtons();
  notice('MK97 Cricket Studio installed! Launch it anytime from your home screen.', 'good');
});
async function triggerInstallApp() {
  $('homeMenu').hidden = true;
  $('homeMenuButton').setAttribute('aria-expanded', 'false');
  $('studioMenu').hidden = true;
  $('moreButton').setAttribute('aria-expanded', 'false');
  if (isStandaloneApp()) {
    await triggerAppUpdate();
    return;
  }
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        deferredInstallPrompt = null;
        syncInstallButtons();
      }
      return;
    } catch {}
  }
  $('installAppModal').hidden = false;
  $('closeInstallModal').focus();
}
for (const id of ['installAppAuth', 'installAppHome', 'installAppMenu', 'installAppStudio']) {
  $(id)?.addEventListener('click', triggerInstallApp);
}
$('closeInstallModal')?.addEventListener('click', () => { $('installAppModal').hidden = true; });
$('installAppModal')?.addEventListener('keydown', e => { if (e.key === 'Escape') $('installAppModal').hidden = true; });
syncInstallButtons();
