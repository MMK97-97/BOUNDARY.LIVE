// 1-Click Match-Day & Match-Time Auto-Stream Orchestrator.
// Executes every setup step silently behind the scenes:
//   1. Validate match-day / live eligibility
//   2. Ensure cloud studio sign-in (or auto-resume right after login)
//   3. Load CricClubs match + enable live scoreboard overlay + sync cloud feed
//   4. Auto-select platform & prepare YouTube broadcast with autoStart enabled
//   5. Open Live Studio & rear camera automatically
//   6. Start streaming immediately if live, or arm Auto-Go-Live Standby until the match flips live!

import { matchStreamEligibility } from './score-data.mjs';

function matchLabel(card, score) {
  if (score?.batting && score?.bowling) return `${score.batting} vs ${score.bowling}`;
  if (card?.team1 && card?.team2) return `${card.team1} vs ${card.team2}`;
  if (card?.batting && card?.bowling) return `${card.batting} vs ${card.bowling}`;
  const id = score?.matchId || card?.matchId;
  return id ? `Match #${id}` : 'Selected match';
}

export function planOneClickStream({
  match = null,
  eligibility = null,
  signedIn = false,
  encoderReady = true,
  hasConfiguredDestination = false,
  youtubeConnected = false,
  now = new Date()
} = {}) {
  const elig = eligibility || matchStreamEligibility(match, { now });
  if (!elig.allowed) {
    return {
      action: 'blocked',
      reason: elig.reason || 'blocked',
      message: elig.message || 'This match cannot be streamed right now.',
      eligibility: elig
    };
  }
  const matchId = String(match?.matchId || '').trim();
  const fixtureOnly = Boolean(match?.fixtureOnly || (matchId && !/^[1-9]\d{0,11}$/.test(matchId)));
  if (fixtureOnly) {
    return {
      action: 'needs_match_id',
      reason: 'fixture_only',
      message: `Match day fixture (${matchLabel(match)}). Enter its CricClubs Match ID to stream in 1 click.`,
      eligibility: elig
    };
  }
  if (!signedIn) {
    return {
      action: 'needs_auth',
      reason: 'auth_required',
      message: `Sign in once — ${matchLabel(match)} will launch automatically.`,
      eligibility: elig
    };
  }
  if (!encoderReady) {
    return {
      action: 'encoder_unavailable',
      reason: 'encoder_not_ready',
      message: 'Cloud studio video encoder is currently offline. Check Stream Setup.',
      eligibility: elig
    };
  }
  if (!hasConfiguredDestination && !youtubeConnected) {
    return {
      action: 'needs_destination',
      reason: 'destination_required',
      message: 'Connect YouTube or a stream key once — your broadcast will start automatically.',
      eligibility: elig
    };
  }
  const status = String(match?.status || '').toLowerCase();
  const liveNow = status === 'live' || status === 'break';
  return {
    action: liveNow ? 'go_live_now' : 'arm_when_live',
    reason: liveNow ? 'match_live' : 'waiting_for_live',
    message: liveNow
      ? `Starting 1-click live broadcast for ${matchLabel(match)}…`
      : `Armed for ${matchLabel(match)}${elig.matchTime ? ` (${elig.matchTime})` : ''} — going live automatically as soon as the match starts.`,
    eligibility: elig
  };
}

export function createOneClickOrchestrator({
  state,
  restoreSession = async () => false,
  loadMatch = async () => null,
  syncOverlayFeed = async () => {},
  ensureYouTubeReady = async () => false,
  selectDefaultDestination = () => null,
  hasConfiguredDestination = () => false,
  openStudio = () => {},
  closeDrawer = () => {},
  openCamera = async () => false,
  startStream = async () => false,
  openAuth = () => {},
  openDestinations = () => {},
  openMatchSetup = () => {},
  notice = () => {},
  onStateChange = () => {}
} = {}) {
  let runId = 0;
  let running = false;
  let phase = 'idle'; // 'idle' | 'preparing' | 'armed'
  let title = '';
  let detail = '';
  let armed = null;
  let pending = null;

  const isStale = id => id !== runId;

  function emit() {
    onStateChange({
      running,
      phase,
      title,
      detail,
      armed: armed ? { ...armed } : null,
      pending: pending ? { ...pending } : null
    });
  }

  function setProgress(nextTitle, nextDetail) {
    phase = 'preparing';
    title = nextTitle;
    detail = nextDetail;
    emit();
  }

  function clearStatus({ keepPending = false } = {}) {
    running = false;
    phase = 'idle';
    title = '';
    detail = '';
    armed = null;
    if (!keepPending) pending = null;
    emit();
  }

  function cancel({ silent = false } = {}) {
    const wasActive = running || phase !== 'idle' || Boolean(armed) || Boolean(pending);
    runId += 1;
    clearStatus({ keepPending: false });
    if (wasActive && !silent) notice('1-click auto-stream cancelled.', 'info');
    return wasActive;
  }

  async function launch(cardOrMatch, { forceStartNow = false, now = new Date() } = {}) {
    if (!cardOrMatch || typeof cardOrMatch !== 'object') {
      return { status: 'blocked', reason: 'missing_match' };
    }
    const raw = cardOrMatch.raw || cardOrMatch;
    const clubId = String(cardOrMatch.clubId || raw.clubId || '').trim();
    const matchId = String(cardOrMatch.matchId || raw.matchId || '').trim();
    const label = matchLabel(cardOrMatch, null);
    const sameLoaded = Boolean(state.score && String(state.score.clubId) === clubId && String(state.score.matchId) === matchId);

    // 1. Validate eligibility before touching camera or cloud
    const initialElig = matchStreamEligibility(sameLoaded ? state.score : raw, { now });
    if (!initialElig.allowed) {
      notice(initialElig.message, 'error');
      return { status: 'blocked', reason: initialElig.reason, eligibility: initialElig };
    }
    if (cardOrMatch.fixtureOnly || (matchId && !/^[1-9]\d{0,11}$/.test(matchId))) {
      notice(`Match day fixture (${label}). Enter its live CricClubs Match ID to stream in 1 click.`, 'info');
      openMatchSetup();
      return { status: 'needs_match_id' };
    }

    // Prevent clobbering an active broadcast of a different match
    if (state.live || state.starting || state.stopping) {
      if (sameLoaded) {
        openStudio();
        notice(`Already streaming ${label}.`, 'info');
        return { status: 'already_live' };
      }
      notice('Stop the active broadcast before switching to another match.', 'error');
      return { status: 'busy' };
    }

    const myRun = ++runId;
    running = true;
    armed = null;
    pending = null;
    setProgress(`1-Click Stream · ${label}`, 'Checking cloud studio session…');

    try {
      // 2. Ensure cloud studio session (try silent saved-device restore first)
      if (!state.session) {
        try { await restoreSession(); } catch {}
        if (isStale(myRun)) return { status: 'cancelled' };
      }
      if (!state.session) {
        pending = { card: cardOrMatch, clubId, matchId, label, forceStartNow };
        running = false;
        phase = 'idle';
        title = '';
        detail = '';
        emit();
        openAuth(pending);
        notice(`Sign in once — ${label} will start automatically.`, 'info');
        return { status: 'needs_auth' };
      }

      if (state.info?.encoder && !state.info.encoder.ready) {
        clearStatus();
        notice(state.info.encoder.error || 'Cloud studio encoder is not ready.', 'error');
        return { status: 'encoder_unavailable' };
      }

      // 3. Load match & verify freshly fetched status
      if (!sameLoaded || !state.score) {
        setProgress(`1-Click Stream · ${label}`, 'Loading live CricClubs match data…');
        await loadMatch(matchId, clubId, { allowScheduled: true, fromSchedule: true, scheduleHint: raw });
        if (isStale(myRun)) return { status: 'cancelled' };
      }

      const activeScore = state.score;
      const freshLabel = matchLabel(cardOrMatch, activeScore);
      const freshElig = matchStreamEligibility(activeScore || raw, { now });
      if (!freshElig.allowed) {
        clearStatus();
        notice(freshElig.message, 'error');
        return { status: 'blocked', reason: freshElig.reason, eligibility: freshElig };
      }

      // 4. Enable live scoreboard overlay & sync to cloud relay behind the scenes
      setProgress(`1-Click Stream · ${freshLabel}`, 'Syncing live scoreboard overlay to cloud studio…');
      await syncOverlayFeed(activeScore);
      if (isStale(myRun)) return { status: 'cancelled' };

      // 5. Silently prepare YouTube Live (autoStart: true) or select configured destination
      setProgress(`1-Click Stream · ${freshLabel}`, 'Preparing broadcast destination behind the scenes…');
      const ytConnected = Boolean(state.info?.youtube?.connected);
      if (ytConnected) {
        try {
          await ensureYouTubeReady(activeScore);
        } catch (err) {
          if (isStale(myRun)) return { status: 'cancelled' };
          // Fall through if another destination is configured; otherwise surface clearly
          if (!hasConfiguredDestination()) {
            clearStatus();
            notice(err?.message || 'Could not prepare YouTube Live setup automatically.', 'error');
            openDestinations();
            return { status: 'destination_error' };
          }
        }
        if (isStale(myRun)) return { status: 'cancelled' };
      }

      const chosenDest = selectDefaultDestination();
      if (!chosenDest && !hasConfiguredDestination()) {
        pending = { card: cardOrMatch, clubId, matchId, label: freshLabel, forceStartNow };
        running = false;
        phase = 'idle';
        title = '';
        detail = '';
        emit();
        openDestinations(pending);
        notice('Connect YouTube or a stream key once — then 1-click stream launches automatically.', 'info');
        return { status: 'needs_destination' };
      }

      // 6. Open Live Studio & rear broadcast camera automatically
      setProgress(`1-Click Stream · ${freshLabel}`, 'Opening studio & rear HD camera…');
      closeDrawer();
      openStudio();
      if (!state.stream || !state.camera) {
        await openCamera();
        if (isStale(myRun)) return { status: 'cancelled' };
      }
      if (!state.stream || !state.camera) {
        clearStatus();
        notice('Allow camera access to finish 1-click live streaming.', 'error');
        return { status: 'camera_required' };
      }

      // 7. Go live immediately if match is LIVE (or forced); otherwise ARM auto-go-live standby!
      const liveNow = forceStartNow || activeScore?.status === 'live' || activeScore?.status === 'break';
      if (liveNow) {
        setProgress(`Going Live · ${freshLabel}`, 'Connecting HD encoder & publishing broadcast…');
        running = false;
        phase = 'idle';
        title = '';
        detail = '';
        armed = null;
        emit();
        await startStream();
        return { status: 'started' };
      }

      // Match is scheduled on match day — arm automatic go-live as soon as CricClubs goes live!
      running = false;
      phase = 'armed';
      armed = {
        clubId: String(activeScore?.clubId || clubId),
        matchId: String(activeScore?.matchId || matchId),
        label: freshLabel,
        matchTime: freshElig.matchTime || '',
        scheduledAtMs: freshElig.scheduledAtMs ?? null,
        armedAt: Date.now()
      };
      title = `⚡ Auto-Stream Armed · ${freshLabel}`;
      detail = armed.matchTime
        ? `Match time ${armed.matchTime} · Camera & broadcast ready — going live automatically as soon as the match starts.`
        : 'Camera & broadcast ready — going live automatically as soon as CricClubs live scoring starts.';
      emit();
      notice(`1-Click Auto-Stream armed for ${freshLabel}. Broadcast starts automatically as soon as the match goes live!`, 'success');
      return { status: 'armed', armed: { ...armed } };
    } catch (err) {
      if (isStale(myRun)) return { status: 'cancelled' };
      clearStatus();
      notice(err?.message || '1-click stream could not start. Check your connection and try again.', 'error');
      return { status: 'error', error: err };
    }
  }

  async function handleScoreUpdate(score) {
    if (!armed || !score || running || state.live || state.starting || state.stopping) return false;
    if (String(score.clubId) !== armed.clubId || String(score.matchId) !== armed.matchId) return false;

    const status = String(score.status || '').toLowerCase();
    if (status === 'complete') {
      const label = armed.label;
      clearStatus();
      notice(`${label} is marked complete — auto-stream disarmed.`, 'info');
      return false;
    }
    if (status === 'live' || status === 'break') {
      const target = { ...armed };
      notice(`⚡ ${target.label} is LIVE! Starting broadcast automatically…`, 'success');
      await launch({ clubId: target.clubId, matchId: target.matchId, batting: score.batting, bowling: score.bowling, status: score.status }, { forceStartNow: true });
      return true;
    }
    return false;
  }

  async function startArmedNow() {
    if (!armed || running) return false;
    const target = { ...armed };
    return launch({ clubId: target.clubId, matchId: target.matchId }, { forceStartNow: true });
  }

  async function resumePending() {
    if (!pending || running) return false;
    const next = pending;
    pending = null;
    emit();
    return launch(next.card, { forceStartNow: Boolean(next.forceStartNow) });
  }

  return {
    launch,
    handleScoreUpdate,
    startArmedNow,
    resumePending,
    cancel,
    getState() {
      return {
        running,
        phase,
        title,
        detail,
        armed: armed ? { ...armed } : null,
        pending: pending ? { ...pending } : null
      };
    }
  };
}
