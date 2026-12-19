import { calculateEquation, graphicSvg } from './score-graphic.mjs';
import { matchStreamEligibility } from './score-data.mjs';
const $ = id => document.getElementById(id);
export function installHome({ state, ui, loadMatch, notice, onView = () => {} }) {
  let deckPreviewKey = '';
  function openStudio(panel) {
    if (!panel) ui.closeDrawer();
    $('home').hidden = true; $('studio').hidden = false; document.body.classList.remove('at-home');
    onView('studio'); $('openCamera').focus(); if (panel) ui.panel(panel);
  }
  function home() {
    if (state.live || state.starting || state.stopping) { notice('Keep the camera studio open during upload. Use the side tools for score, stats and stream controls.'); return; }
    ui.closeDrawer(); $('home').hidden = false; $('studio').hidden = true; document.body.classList.add('at-home'); onView('home');
    ($('home').dataset.cbPage === 'studio' ? $('enterStudio') : $('homeMenuButton'))?.focus();
  }
  $('enterStudio').addEventListener('click', () => openStudio());
  $('studioDeckLaunch')?.addEventListener('click', () => openStudio());
  $('homeHeroGoStudio')?.addEventListener('click', () => openStudio());
  $('studioDeckThemeDots')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-deck-theme]');
    if (!btn) return;
    const nextTheme = btn.dataset.deckTheme;
    state.overlayStyle = nextTheme;
    if ($('overlayStyleSelect')) {
      $('overlayStyleSelect').value = nextTheme;
      $('overlayStyleSelect').dispatchEvent(new Event('change'));
    }
    deckPreviewKey = '';
    update();
  });
  $('backButton').addEventListener('click', home);
  for (const button of document.querySelectorAll('[data-home-panel]')) button.addEventListener('click', () => {
    openStudio(button.dataset.homePanel);
    if (button.dataset.homeTab) document.querySelector(`#scoreTabs [data-score-tab="${button.dataset.homeTab}"]`)?.click();
  });
  async function load(input, club) {
    try { const result = await loadMatch(input, club); $('homeMatchInput').value = result.score.matchId; $('homeClubInput').value = result.score.clubId; }
    catch (error) { notice(error.message, 'error'); }
  }
  $('homeMatchForm').addEventListener('submit', e => { e.preventDefault(); load($('homeMatchInput').value, $('homeClubInput').value); });
  $('homeExample').addEventListener('click', () => { $('homeMatchInput').value = '986'; $('homeClubInput').value = '300'; load('986', '300'); });
  $('homeMatchInput').value = $('matchInput').value; $('homeClubInput').value = $('clubInput').value || '300';
  function update() {
    const s = state.score, busy = state.scoreLoading || state.live || state.starting || state.stopping;
    for (const id of ['homeMatchInput', 'homeClubInput', 'homeLeaguePreset', 'homeLoad', 'homeExample']) $(id).disabled = Boolean(busy);
    $('homeLoad').textContent = state.scoreLoading ? 'Fetching source…' : 'Fetch match';
    $('homeMatchState').textContent = state.scoreLoading ? 'Fetching CricClubs' : s ? s.stale ? 'Score delayed' : s.status === 'scheduled' ? 'Match scheduled' : s.status === 'complete' ? 'Match complete' : 'Source connected' : state.scoreError ? 'Fetch failed' : 'No match loaded';
    $('homeMatchState').className = 'home-status' + (s && !s.stale ? ' ready' : '');
    $('homeMatchTitle').textContent = s ? (s.status === 'scheduled' ? `${s.batting} vs ${s.bowling} · Scheduled` : `${s.batting} ${s.runs}/${s.wickets} · ${s.overs} overs`) : 'Bring your match into the picture.';
    $('homeMatchDetail').textContent = s ? (s.status === 'scheduled' ? ([s.stats?.date, s.ground, s.series].filter(Boolean).join(' · ') || 'Waiting for CricClubs live scoring to start') : (s.teams?.map(t => `${t.name} ${t.runs}/${t.wickets} (${t.overs})`).join(' · ') || `v ${s.bowling}`)) : state.scoreError || 'Enter your Match ID (or scorecard URL) to scrape live match data.';
    $('homeMatchResult').textContent = s ? [s.result || s.stats?.scoreNeededText || s.stats?.toss || s.series || '', s.stats?.date ? `Date: ${s.stats.date}` : ''].filter(Boolean).join(' · ') : '';
    $('homeSource').textContent = s ? `${s.source} · Club ${s.clubId} / Match ${s.matchId} · ${state.scoreTransport === 'relay' ? 'relay feed' : 'direct feed'} · ${s.stale ? 'last verified' : 'fetched'} ${new Date(s.fetchedAt).toLocaleTimeString()}` : 'Scorecard, commentary and stats from your selected match appear here.';
    if ($('homeMatchHero')) {
      $('homeMatchHero').hidden = !s;
      if (s) {
        const eq = calculateEquation(s);
        const badge = $('homeHeroStatus');
        if (badge) {
          badge.textContent = s.stale ? '◷ DELAYED' : s.status === 'complete' ? '✓ FINAL' : s.status === 'scheduled' ? '◷ SCHEDULED' : '● LIVE MATCH';
          badge.className = 'home-hero-badge ' + (s.status === 'complete' ? 'complete' : s.status === 'scheduled' ? 'scheduled' : 'live');
        }
        if ($('homeHeroSeries')) $('homeHeroSeries').textContent = [s.series, s.ground].filter(Boolean).join(' · ') || `Club ${s.clubId} · Match #${s.matchId}`;
        if ($('homeHeroScore')) $('homeHeroScore').textContent = eq.isScheduled ? `${s.batting} vs ${s.bowling}` : `${s.batting} ${s.runs}/${s.wickets} (${s.overs} ov)`;
        if ($('homeHeroDetail')) {
          $('homeHeroDetail').textContent = eq.isScheduled
            ? (s.stats?.date || s.detail || 'Scheduled · Auto-switches to live when scoring begins')
            : (s.result || (eq.isChasing && eq.runsNeeded != null ? `Need ${eq.runsNeeded} off ${eq.ballsLeft}b · Target ${eq.target} · CRR ${eq.crr}` : `v ${s.bowling} · CRR ${eq.crr} · Proj ${eq.projected}`));
        }
        if ($('homeHeroGoStudio')) {
          const elig = matchStreamEligibility(s);
          $('homeHeroGoStudio').hidden = !elig.allowed;
        }
        if ($('homeHeroBalls')) {
          const frag = document.createDocumentFragment();
          for (const raw of (s.balls || []).slice(-6)) {
            const b = String(raw);
            const chip = document.createElement('span');
            chip.className = 'hero-ball' + (b === '4' ? ' four' : b === '6' ? ' six' : /w/i.test(b) && !/wd/i.test(b) ? ' wicket' : '');
            chip.textContent = b === '.' ? '0' : b;
            frag.append(chip);
          }
          $('homeHeroBalls').replaceChildren(frag);
        }
      }
    }
    const cloudReady = Boolean(state.session && state.info?.encoder?.ready);
    $('homeRelayState').textContent = state.session ? state.info?.encoder.ready ? 'Relay connected' : 'Encoder needs attention' : 'Connect your cloud studio';
    const ready = state.info?.destinations?.filter(d => d.configured).map(d => d.id) || [];
    $('homePlatformState').textContent = ready.length ? `Ready: ${ready.join(', ')}` : 'Choose your destinations';
    $('homeCameraState').textContent = state.camera ? `${state.camera.width} × ${state.camera.height} · camera ready` : `${state.captureResolution === 'auto' ? 'Auto' : state.captureResolution + 'p'} target · camera off`;
    $('homeConnection').textContent = state.live ? 'Sending video' : state.session ? 'Relay online' : 'Studio offline';
    $('homeConnection').classList.toggle('online', Boolean(state.session));
    $('homeConnection').classList.toggle('live', Boolean(state.live));
    const matchElig = s ? matchStreamEligibility(s) : null;
    const matchStreamable = Boolean(s && !s.stale && matchElig?.allowed);
    if ($('studioDeckHero')) {
      $('studioDeckHero').classList.toggle('is-live', Boolean(state.live));
      $('studioDeckHero').classList.toggle('is-ready', Boolean(cloudReady && ready.length && (!s || matchStreamable)));
    }
    if ($('studioDeckBadge')) {
      $('studioDeckBadge').replaceChildren();
      const led = document.createElement('i');
      const badgeLabel = state.live ? 'ON AIR · LIVE' : cloudReady && ready.length && (!s || matchStreamable) ? 'READY TO STREAM' : state.session ? 'CLOUD CONNECTED' : 'STANDBY';
      $('studioDeckBadge').append(led, document.createTextNode(badgeLabel));
      $('studioDeckBadge').className = 'studio-deck-badge' + (state.live ? ' is-live' : cloudReady ? ' is-ready' : '');
    }
    if ($('studioDeckHeadline')) {
      $('studioDeckHeadline').textContent = s
        ? (s.status === 'scheduled' ? `${s.batting} vs ${s.bowling}` : `${s.batting} ${s.runs}/${s.wickets} · ${s.overs} ov`)
        : 'Your Live Broadcast Studio';
    }
    if ($('studioDeckSub')) {
      $('studioDeckSub').textContent = s
        ? ([s.series || `Club ${s.clubId}`, `Match #${s.matchId}`, s.status === 'live' ? 'Live scoring synced' : s.status === 'complete' ? 'Completed · Scorecard only (select a live match to stream)' : (s.stats?.date || 'Scheduled match')].filter(Boolean).join(' · '))
        : 'Connect cloud, pick a match & stream in 1080p HD with automatic live cricket graphics.';
    }
    if ($('studioDeckLaunch')) {
      const previewOnly = Boolean(s && !matchStreamable && !state.live);
      $('studioDeckLaunch').classList.toggle('is-preview', previewOnly);
      const span = $('studioDeckLaunch').querySelector('span');
      if (span) span.textContent = state.live ? 'Return to On-Air Studio →' : previewOnly ? 'Open Camera Preview →' : 'Launch Live Studio →';
    }
    const sysPairs = [
      ['deckSysCloud', cloudReady],
      ['deckSysMatch', matchStreamable],
      ['deckSysPlatform', ready.length > 0],
      ['deckSysCamera', Boolean(state.camera)]
    ];
    for (const [id, ok] of sysPairs) $(id)?.classList.toggle('ready', ok);
    $('telemPodRelay')?.classList.toggle('ready', cloudReady);
    $('telemPodPlatform')?.classList.toggle('ready', ready.length > 0);
    $('telemPodCamera')?.classList.toggle('ready', Boolean(state.camera));
    if ($('studioDeckPreview') && $('studioDeckPreviewImg')) {
      const showPreview = Boolean(s && !(state.coolMode && state.live));
      $('studioDeckPreview').hidden = !showPreview;
      if (showPreview) {
        const theme = state.overlayStyle || 'gold';
        const ticker = state.overlayTicker || '';
        for (const btn of document.querySelectorAll('#studioDeckThemeDots [data-deck-theme]')) {
          btn.classList.toggle('active', btn.dataset.deckTheme === theme);
        }
        const key = `${s.clubId}:${s.matchId}:${s.runs}:${s.wickets}:${s.overs}:${s.status}:${theme}:${ticker}`;
        if (key !== deckPreviewKey) {
          deckPreviewKey = key;
          const svg = graphicSvg(s, null, true, '', { width: 1920, height: 1080 }, theme, ticker)
            .replace('height="1080" viewBox="0 0 1920 1080"', 'height="236" viewBox="0 844 1920 236"');
          $('studioDeckPreviewImg').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        }
      }
    }
  }
  update();
  return { update, openStudio, home };
}
