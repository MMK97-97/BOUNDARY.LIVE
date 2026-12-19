import { programRect, programSize, captureProfile, detectViewportPortrait } from './capture.mjs';
import { graphicSvg, calculateEquation, parseOversToBalls } from './score-graphic.mjs';
import { knownLeague } from './cricclubs-reference.mjs';
import { parseBrowserScorecard, enrichBrowserScore } from './scorecard-import.mjs';
const $ = id => document.getElementById(id);
const label = { match: 'Match Setup', streamSettings: 'Stream Settings', graphics: 'Live Score Graphics', quality: 'Quality & Destinations', advanced: 'Camera, Audio & Advanced', youtubecreate: 'Create Live Setup', events: 'My Event & Live Controls', settings: 'Stream Setup', score: 'Score & commentary', stats: 'Match statistics', share: 'Share broadcast', youtube: 'YouTube live setup' };
const el = (tag, content, className) => { const n = document.createElement(tag); if (content != null) n.textContent = String(content); if (className) n.className = className; return n; };
const icon = id => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS(svg.namespaceURI, 'use'); use.setAttribute('href', '#i-' + id); svg.append(use); return svg; };
const safeWatch = value => { const u = new URL(value); if (u.protocol !== 'https:' || u.username || u.password || !['youtube.com', 'youtu.be', 'facebook.com', 'fb.watch', 'instagram.com'].some(h => u.hostname === h || u.hostname.endsWith('.' + h))) throw new Error('Enter your public YouTube, Facebook or Instagram watch URL.'); return u.href; };
const computedCellValue = (p, key) => {
  const val = p?.[key];
  if (val !== '' && val != null) return val;
  if (key === 'strikeRate' && /^\d+$/.test(String(p?.runs)) && /^[1-9]\d*$/.test(String(p?.balls))) {
    return ((Number(p.runs) * 100) / Number(p.balls)).toFixed(2);
  }
  if (key === 'economy' && /^\d+$/.test(String(p?.runs)) && /^\d+(?:\.[0-5])?$/.test(String(p?.overs))) {
    const balls = parseOversToBalls(p.overs);
    if (balls > 0) return ((Number(p.runs) * 6) / balls).toFixed(2);
  }
  return '—';
};
const formatTossClean = raw => {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.replace(/\b(WON THE TOSS AND ELECTED TO (?:BAT|BOWL|FIELD))\b/g, m => m.toLowerCase());
};
export function installStudio({ state, api, notice, sendControl, openCamera, updateControls, togglePreview, onPanel = () => {}, onClosePanel = () => {}, onBackPanel, onScoreUpdate = null }) {
  let lastFocus = null, lastGraphic = null, lastScoreSig = '', lastFrameKey = '', lastStatsSig = '', lastPreviewOff = null, lastMicMuted = null, activeDrawer = null, frameRaf = 0;
  let scoreTab = 'batting', statsTab = 'overview';
  let monitorCanvas = programSize(state.camera);
  let observedMatchKey = '', importedScorecard = null, importPanelOpen = false, scrapingScorecard = false;
  const observedInnings = new Map();
  function currentLeague(s = state.score) {
    if (!s?.clubId) return 'FWCWL';
    try {
      const saved = localStorage.getItem('mk97.league.' + s.clubId);
      if (saved && /^[A-Za-z0-9_-]{1,80}$/.test(saved)) return saved;
    } catch {}
    return knownLeague(s.clubId)?.league || 'FWCWL';
  }
  function scorecardUrl(s = state.score) {
    if (!s?.clubId || !s?.matchId) return '';
    return `https://cricclubs.com/${encodeURIComponent(currentLeague(s))}/viewScorecard.do?matchId=${encodeURIComponent(s.matchId)}&clubId=${encodeURIComponent(s.clubId)}`;
  }
  function recordObserved(s) {
    if (!s?.clubId || !s?.matchId) return;
    const matchKey = `${s.clubId}:${s.matchId}`;
    if (matchKey !== observedMatchKey) {
      observedMatchKey = matchKey;
      observedInnings.clear();
      if (importedScorecard && (`${importedScorecard.clubId}:${importedScorecard.matchId}` !== matchKey)) importedScorecard = null;
    }
    if (importedScorecard && !s.cards?.complete) {
      const enriched = enrichBrowserScore(s, importedScorecard);
      Object.assign(s, enriched);
    }
    const pKey = p => String(p?.id || p?.name || '').trim().toLowerCase();
    const ensure = id => {
      let entry = observedInnings.get(id);
      if (!entry) { entry = { batters: new Map(), bowlers: new Map(), fow: [] }; observedInnings.set(id, entry); }
      return entry;
    };
    const active = ensure(s.innings || '1');
    for (const p of [...(s.cards?.batting || []), ...(s.batters || [])]) {
      const k = pKey(p); if (k) active.batters.set(k, { ...active.batters.get(k), ...p });
    }
    if (s.lastOut && Number(s.wickets) > 0 && pKey(s.lastOut)) {
      const k = pKey(s.lastOut);
      active.batters.set(k, { ...active.batters.get(k), ...s.lastOut, status: s.lastOut.status || 'out' });
    }
    for (const b of [...(s.cards?.bowling || []), ...(s.bowler ? [s.bowler] : [])]) {
      const k = pKey(b); if (k) active.bowlers.set(k, { ...active.bowlers.get(k), ...b });
    }
    if (s.stats?.fow && !active.fow.includes(s.stats.fow)) active.fow.push(s.stats.fow);
    for (const card of s.inningsCards || []) {
      const cEntry = ensure(card.id);
      for (const p of card.batting || []) { const k = pKey(p); if (k) cEntry.batters.set(k, { ...cEntry.batters.get(k), ...p }); }
      for (const b of card.bowlers || []) { const k = pKey(b); if (k) cEntry.bowlers.set(k, { ...cEntry.bowlers.get(k), ...b }); }
      for (const f of card.fallOfWickets || []) if (f && !cEntry.fow.includes(f)) cEntry.fow.push(f);
    }
  }
  async function handleScrapeFullScorecard() {
    const s = state.score;
    if (!s) { notice('Load a CricClubs match first.', 'error'); return; }
    if (!state.session) {
      importPanelOpen = true;
      tables();
      notice('Open the CricClubs scorecard link or import its saved HTML/JSON below, or connect the cloud studio.', 'info');
      return;
    }
    scrapingScorecard = true; tables();
    try {
      const result = await api('/api/score/scrape', { method: 'POST', body: '{}' });
      if (result?.score) {
        state.score = result.score;
        score(state.score);
        if (result.score.scorecard?.state === 'complete') {
          notice('Full scorecard scraped and reconciled!', 'success');
        } else if (result.score.scorecard?.state === 'blocked') {
          importPanelOpen = true; tables();
          notice('CricClubs blocked automated cloud access (HTTP 403). Open the scorecard in your browser and paste/import its HTML below.', 'info');
        } else {
          notice(result.score.scorecard?.message || 'Scorecard checked.', 'info');
        }
      }
    } catch (e) {
      importPanelOpen = true;
      notice(e.message || 'Could not scrape full scorecard from relay.', 'error');
    } finally {
      scrapingScorecard = false; tables();
    }
  }
  async function handleImportScorecardText(rawText) {
    const s = state.score;
    if (!s) { notice('Load a CricClubs match first before importing its scorecard.', 'error'); return; }
    try {
      const league = currentLeague(s);
      const doc = parseBrowserScorecard(rawText, { clubId: s.clubId, matchId: s.matchId, league });
      importedScorecard = doc;
      state.score = enrichBrowserScore(s, doc);
      if (state.session) {
        try {
          const result = await api('/api/score/scorecard', { method: 'POST', body: JSON.stringify({ document: doc, league }) });
          if (result?.score) state.score = result.score;
        } catch {}
      }
      importPanelOpen = false;
      if (typeof onScoreUpdate === 'function') onScoreUpdate(state.score);
      else { score(state.score); updateControls(); }
      const totalPlayers = (doc.inningsCards || []).reduce((n, c) => n + (c.batting?.length || 0), 0);
      notice(`Full scorecard loaded (${doc.inningsCards.length} innings, ${totalPlayers} batting entries).`, 'success');
    } catch (e) {
      notice(e.message || 'Could not parse scorecard HTML/JSON.', 'error');
    }
  }
  function drawScore(s = state.score) {
    if (!s) { lastScoreSig = ''; $('scoreGraphic').removeAttribute('src'); return; }
    if (state.coolMode && state.previewOff) return;
    const style = state.overlayStyle || 'gold', ticker = state.overlayTicker || '';
    const { fetchedAt, error, commentary, ...compact } = s;
    const sig = JSON.stringify([compact, monitorCanvas.width, monitorCanvas.height, style, ticker]);
    if (sig === lastScoreSig) return;
    lastScoreSig = sig;
    $('scoreGraphic').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(graphicSvg(s, null, true, '', monitorCanvas, style, ticker));
  }
  function syncViewportMetrics() {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const innerH = typeof window !== 'undefined' ? Number(window.innerHeight) || 0 : 0;
    const vvH = Number(vv?.height) || 0;
    const isDesktop = typeof window !== 'undefined' && (Number(window.innerWidth) || 0) >= 900;
    const vh = Math.round(isDesktop ? (innerH || vvH) : (vvH || innerH));
    if (vh > 0) {
      document.documentElement.style.setProperty('--app-vh', `${vh}px`);
    }
    const isPortrait = detectViewportPortrait(typeof window !== 'undefined' ? window : globalThis);
    document.documentElement.dataset.orientation = isPortrait ? 'portrait' : 'landscape';
  }
  function frameMonitor() {
    syncViewportMetrics();
    const canvas = (state.live || state.starting || state.stopping) && state.programCanvas || programSize(state.camera), changed = canvas.width !== monitorCanvas.width || canvas.height !== monitorCanvas.height;
    monitorCanvas = canvas;
    const box = $('viewfinder');
    const bw = box.clientWidth, bh = box.clientHeight;
    if (!(bw > 0 && bh > 0)) {
      if (changed) { lastScoreSig = ''; drawScore(); }
      return;
    }
    const frameKey = `${bw}x${bh}:${canvas.width}x${canvas.height}`;
    if (!changed && frameKey === lastFrameKey) return;
    lastFrameKey = frameKey;
    const rect = programRect(bw, bh, canvas.width, canvas.height), surface = $('programSurface');
    document.documentElement.style.setProperty('--studio-notice-top', `${Math.max(8, box.getBoundingClientRect().top + 10)}px`);
    surface.style.width = `${rect.width}px`; surface.style.height = `${rect.height}px`;
    surface.style.setProperty('--program-unit', `${rect.width / 1920}px`);
    if (changed) { lastScoreSig = ''; drawScore(); }
  }
  const scheduleFrame = () => {
    syncViewportMetrics();
    if (frameRaf) return;
    frameRaf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => { frameRaf = 0; frameMonitor(); })
      : (frameMonitor(), 0);
  };
  let settleTimers = [];
  const settleFrame = () => {
    for (const id of settleTimers) clearTimeout(id);
    settleTimers = [];
    scheduleFrame();
    for (const delay of [120, 320, 650]) {
      settleTimers.push(setTimeout(scheduleFrame, delay));
    }
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(scheduleFrame).observe($('viewfinder'));
  window.addEventListener('resize', settleFrame);
  window.addEventListener('orientationchange', settleFrame);
  screen.orientation?.addEventListener?.('change', settleFrame);
  window.visualViewport?.addEventListener?.('resize', scheduleFrame);
  window.addEventListener('pageshow', settleFrame);
  frameMonitor();
  function tabs(root, attribute, changed) {
    const buttons = [...$(root).querySelectorAll('button')];
    for (const [i, b] of buttons.entries()) {
      b.tabIndex = i ? -1 : 0;
      b.addEventListener('click', () => { for (const x of buttons) { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; } changed(b.dataset[attribute]); });
      b.addEventListener('keydown', e => { const next = e.key === 'ArrowRight' ? (i + 1) % buttons.length : e.key === 'ArrowLeft' ? (i + buttons.length - 1) % buttons.length : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : null; if (next !== null) { e.preventDefault(); buttons[next].click(); buttons[next].focus(); } });
    }
  }
  tabs('scoreTabs', 'scoreTab', value => { scoreTab = value; tables(); });
  tabs('statsTabs', 'statTab', value => { statsTab = value; tables(); });
  if ($('overlayStyleSelect')) {
    try {
      const savedTheme = localStorage.getItem('mk97.overlayStyle') || 'gold';
      state.overlayStyle = savedTheme;
      $('overlayStyleSelect').value = savedTheme;
    } catch {}
    $('overlayStyleSelect').addEventListener('change', () => {
      state.overlayStyle = $('overlayStyleSelect').value;
      try { localStorage.setItem('mk97.overlayStyle', state.overlayStyle); } catch {}
      lastScoreSig = '';
      drawScore();
      if (state.live) sendControl({ type: 'overlayStyle', style: state.overlayStyle });
      updateControls();
    });
  }
  const applyTicker = raw => {
    const cleanText = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 72);
    state.overlayTicker = cleanText;
    if ($('overlayTickerInput')) $('overlayTickerInput').value = cleanText;
    try { localStorage.setItem('mk97.ticker', cleanText); } catch {}
    lastScoreSig = '';
    drawScore();
    if (state.live) sendControl({ type: 'ticker', text: cleanText });
    updateControls();
    notice(cleanText ? `Broadcast bug updated: ${cleanText}` : 'Broadcast bug cleared.', 'info');
  };
  if ($('overlayTickerInput')) {
    $('overlayTickerInput').value = state.overlayTicker || '';
    $('applyTickerBtn')?.addEventListener('click', () => applyTicker($('overlayTickerInput').value));
    $('clearTickerBtn')?.addEventListener('click', () => applyTicker(''));
    $('overlayTickerInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyTicker($('overlayTickerInput').value); } });
    $('tickerPresets')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-ticker-preset]');
      if (btn) applyTicker(btn.dataset.tickerPreset);
    });
  }
  $('autoStingers')?.addEventListener('change', () => {
    if (state.live) sendControl({ type: 'stingers', enabled: $('autoStingers').checked });
  });
  document.body.append($('notice'), $('dismissNotice'));
  try { $('watchUrl').value = localStorage.getItem('boundary.watch') || ''; } catch {}
  function closeMenu() { $('studioMenu').hidden = true; $('moreButton').setAttribute('aria-expanded', 'false'); }
  $('moreButton').addEventListener('click', () => { const open = $('studioMenu').hidden; $('studioMenu').hidden = !open; $('moreButton').setAttribute('aria-expanded', String(open)); if (open) $('studioMenu').querySelector('button:not(:disabled)')?.focus(); });
  document.addEventListener('click', e => { if (!e.target.closest('#studioMenu, #moreButton')) closeMenu(); });
  $('studioMenu').addEventListener('keydown', e => {
    const buttons = [...$('studioMenu').querySelectorAll('button:not(:disabled)')]; const index = buttons.indexOf(document.activeElement);
    if (e.key === 'Escape') { closeMenu(); $('moreButton').focus(); }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length; buttons[next]?.focus(); }
  });
  $('monitorInfo').addEventListener('click', () => { panel('stats'); });
  function closeDrawer() { activeDrawer = null; document.body.append($('notice'), $('dismissNotice')); $('drawer').hidden = true; $('drawerScrim').hidden = true; $('studio').inert = false; onClosePanel(); lastFocus?.focus(); }
  function panel(name, target) {
    if (!Object.hasOwn(label, name)) return;
    activeDrawer = name;
    const focus = document.activeElement;
    if (!$('drawer').contains(focus)) lastFocus = $('studioMenu').contains(focus) ? $('moreButton') : focus;
    closeMenu();
    onPanel(name);
    $('drawerFeedback').append($('notice'), $('dismissNotice'));
    for (const p of document.querySelectorAll('[data-drawer]')) p.hidden = p.dataset.drawer !== name;
    $('drawerTitle').textContent = label[name]; $('drawer').hidden = false; $('drawerScrim').hidden = false; $('studio').inert = true;
    $('closeDrawer').focus(); $('drawer').scrollTop = 0;
    if (name === 'stats' || name === 'score') { tables(); if (name === 'stats') graphics(state.graphics, true); }
    if (target && $(target)) {
      let ancestor = $(target).parentElement;
      while (ancestor && ancestor !== $('drawer')) {
        if (ancestor.tagName === 'DETAILS') ancestor.open = true;
        ancestor = ancestor.parentElement;
      }
      if (!['destinationPanel', 'cameraSettingsPanel'].includes(target) && !$(target).hidden) $(target).scrollIntoView({ block: 'start' });
    }
  }
  for (const b of document.querySelectorAll('[data-panel]')) b.addEventListener('click', () => panel(b.dataset.panel, b.dataset.panelTarget));
  $('settingsButton').addEventListener('click', () => panel('streamSettings'));
  $('quickSetup').addEventListener('click', () => panel('settings'));
  $('viewersButton').addEventListener('click', () => panel('stats'));
  $('closeDrawer').addEventListener('click', closeDrawer); $('drawerScrim').addEventListener('click', closeDrawer);
  $('drawerBack').addEventListener('click', () => onBackPanel ? onBackPanel() : closeDrawer());
  $('drawer').addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'Tab') {
      const nodes = [...$('drawer').querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary')].filter(n => n.getClientRects().length);
      if (!nodes.length) return;
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0].focus(); }
    }
  });
  $('dismissNotice').addEventListener('click', () => notice(''));
  $('fitButton').addEventListener('click', () => {
    if (state.live || state.starting || state.stopping) return;
    const fill = $('studio').classList.toggle('fit-fill'); state.framing = fill ? 'fill' : 'fit';
    $('fitButton').querySelector('small').textContent = fill ? 'Fill' : 'Fit'; $('fitButton').setAttribute('aria-pressed', String(fill)); $('fitButton').setAttribute('aria-label', 'Camera framing: ' + (fill ? 'Fill' : 'Fit'));
    notice(fill ? 'Fill crops the camera to the broadcast frame. Portrait capture may lose detail when enlarged. Use Fit to keep the full camera image.' : 'Fit keeps the full camera image in the broadcast frame.');
  });
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  let immersiveFullscreen = false;
  function syncFullscreenUi() {
    const active = Boolean(fsElement()) || immersiveFullscreen;
    document.body.classList.toggle('studio-fullscreen', active);
    document.body.classList.toggle('theater', active);
    if (!active) document.body.classList.remove('fs-controls-hidden');
    for (const id of ['fullscreenTop', 'fullscreenBottom']) {
      if ($(id)) {
        $(id).setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
        $(id).setAttribute('aria-pressed', String(active));
        $(id).classList.toggle('active', active);
      }
    }
    if ($('fullscreenTop')) $('fullscreenTop').textContent = active ? 'Exit fullscreen' : 'Enter fullscreen';
    settleFrame();
  }
  async function applyOrientationLock(mode) {
    try {
      if (!screen.orientation) return { locked: false, reason: 'unsupported' };
      if (mode === 'landscape' && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock('landscape');
        return { locked: true, reason: 'landscape' };
      }
      if (mode === 'portrait' && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock('portrait');
        return { locked: true, reason: 'portrait' };
      }
      if (mode === 'auto' && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
        return { locked: false, reason: 'unlocked' };
      }
    } catch {}
    return { locked: false, reason: 'requires-fullscreen' };
  }
  async function exitFullscreenMode() {
    immersiveFullscreen = false;
    try {
      if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch {}
    syncFullscreenUi();
  }
  async function fullscreen() {
    const active = Boolean(fsElement()) || immersiveFullscreen;
    if (active) { await exitFullscreenMode(); return; }
    immersiveFullscreen = true;
    syncFullscreenUi();
    try {
      const root = document.documentElement;
      if (root.requestFullscreen) {
        await root.requestFullscreen({ navigationUI: 'hide' }).catch(() => root.requestFullscreen());
      } else if (root.webkitRequestFullscreen) {
        root.webkitRequestFullscreen();
      }
    } catch {}
    if (state.orientationLock && state.orientationLock !== 'auto') {
      await applyOrientationLock(state.orientationLock);
    }
    syncFullscreenUi();
  }
  $('fullscreenTop').addEventListener('click', () => { closeMenu(); fullscreen(); });
  $('fullscreenBottom').addEventListener('click', fullscreen);
  $('backButton')?.addEventListener('click', () => { if (immersiveFullscreen || fsElement()) exitFullscreenMode(); });
  $('viewfinder')?.addEventListener('click', e => {
    if (!document.body.classList.contains('studio-fullscreen')) return;
    if (e.target.closest('button, input, select, a, .zoom-tools, .monitor-source')) return;
    document.body.classList.toggle('fs-controls-hidden');
  });
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(ev, () => {
      if (!fsElement()) immersiveFullscreen = false;
      syncFullscreenUi();
    });
  }
  $('resolutionOptions').addEventListener('click', async e => {
    const b = e.target.closest('button[data-resolution]'); if (!b || b.disabled) return;
    state.captureResolution = b.dataset.resolution; updateControls();
    if (state.stream) await openCamera(state.camera?.deviceId || '');
    else notice(`${state.captureResolution === 'auto' ? 'Auto will try 1080p, then 720p/480p if unsupported' : state.captureResolution + 'p capture selected'}. Open the camera to check support.`);
  });
  function resetMonitor() { lastGraphic = null; graphic(null); $('cameraVideo').muted = true; }
  $('jumpLive').addEventListener('click', () => { if (state.stream) togglePreview(false); else openCamera(); });
  $('showBatting').addEventListener('click', () => sendControl({ type: 'card', kind: 'batting' }));
  $('showBowling').addEventListener('click', () => sendControl({ type: 'card', kind: 'bowling' }));
  $('showSummary')?.addEventListener('click', () => sendControl({ type: 'card', kind: 'summary' }));
  $('triggerFour')?.addEventListener('click', () => sendControl({ type: 'card', kind: 'four' }));
  $('triggerSix')?.addEventListener('click', () => sendControl({ type: 'card', kind: 'six' }));
  $('triggerWicket')?.addEventListener('click', () => sendControl({ type: 'card', kind: 'wicket' }));
  const sendBanner = raw => {
    const clean = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 48);
    if (!clean) return notice('Enter a breaking announcement text first.', 'info');
    if (sendControl({ type: 'banner', title: clean, subtitle: state.score?.series || '' })) {
      if ($('bannerInput')) $('bannerInput').value = '';
      notice(`Banner on air (4s): ${clean}`, 'success');
    }
  };
  $('sendBannerBtn')?.addEventListener('click', () => sendBanner($('bannerInput')?.value));
  $('bannerInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendBanner($('bannerInput').value); } });
  $('bannerPresets')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-banner-preset]');
    if (btn && !btn.disabled) sendBanner(btn.dataset.bannerPreset);
  });
  $('volumeButton').addEventListener('click', () => { if (!$('micToggle').disabled) $('micToggle').click(); });
  async function watch() { const url = safeWatch($('watchUrl').value.trim()); try { localStorage.setItem('boundary.watch', url); } catch {} return url; }
  const flashCopyBtn = btn => {
    if (!btn) return;
    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    btn.textContent = '✓ Copied';
    btn.classList.add('is-confirmed');
    clearTimeout(btn._confirmTimer);
    btn._confirmTimer = setTimeout(() => { btn.textContent = orig; btn.classList.remove('is-confirmed'); }, 1500);
  };
  $('copyWatch').addEventListener('click', async () => { try { const url = await watch(); await navigator.clipboard.writeText(url); flashCopyBtn($('copyWatch')); } catch (e) { $('watchUrl').focus(); $('watchUrl').select(); notice(e.message || 'Copy the selected public link manually.', 'error'); } });
  $('shareWatch').addEventListener('click', async () => { try { const url = await watch(); if (navigator.share) await navigator.share({ title: state.score?.series || 'Live cricket', url }); else { await navigator.clipboard.writeText(url); flashCopyBtn($('shareWatch')); } } catch (e) { if (e.name !== 'AbortError') notice(e.message, 'error'); } });
  $('copyScoreSummary')?.addEventListener('click', async () => {
    const s = state.score;
    if (!s) return notice('Load a match first to copy its live score summary.', 'error');
    const eq = calculateEquation(s);
    const headline = eq.isScheduled ? `${s.batting} vs ${s.bowling} · Scheduled` : `${s.batting} ${s.runs}/${s.wickets} (${s.overs} ov) vs ${s.bowling}`;
    const tail = s.result || eq.centerEquation || '';
    let watchUrl = '';
    try { watchUrl = safeWatch($('watchUrl').value.trim()); } catch {}
    const text = [headline, tail, s.series || '', watchUrl ? `Watch Live: ${watchUrl}` : ''].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      flashCopyBtn($('copyScoreSummary'));
    } catch { notice('Could not access clipboard.', 'error'); }
  });
  $('castButton').addEventListener('click', async () => {
    try { const v = $('cameraVideo'); if (v.webkitShowPlaybackTargetPicker) { v.webkitShowPlaybackTargetPicker(); return; } if (v.remote?.prompt) { await v.remote.prompt(); return; } throw new Error(); }
    catch { panel('share'); notice('This browser cannot cast the local camera source. Open your public broadcast in its platform player and use that player’s Cast or AirPlay control.'); }
  });
  $('inningsSelect').addEventListener('change', tables);
  function table(title, rows, columns) {
    const section = el('div'); section.append(el('p', title, 'card-caption'));
    if (!rows?.length) { section.append(el('p', 'Player rows are not supplied for this innings by the public live ticker. Tap "Open CricClubs ↗", copy the scorecard, then tap "📋 Paste Scorecard" or "Import HTML / JSON" above to load all 11 players.', 'helper')); return section; }
    const t = el('table', null, 'data-table'), head = el('tr'); for (const [name] of columns) head.append(el('th', name)); const thead = el('thead'); thead.append(head); t.append(thead);
    const body = el('tbody'); for (const p of rows) { const row = el('tr'); for (const [, key] of columns) { const cell = el('td', computedCellValue(p, key)); if (key === 'name' && p.status) cell.append(el('small', p.status, 'dismissal')); row.append(cell); } body.append(row); } t.append(body); section.append(t); return section;
  }
  function renderScorecardTools(root, s) {
    if (!s) return;
    const bar = el('div', null, 'scorecard-actions-grid');
    const scrapeBtn = el('button', scrapingScorecard ? 'Scraping…' : 'Scrape scorecard', 'secondary');
    scrapeBtn.type = 'button'; scrapeBtn.disabled = scrapingScorecard;
    scrapeBtn.addEventListener('click', handleScrapeFullScorecard);

    const pasteBtn = el('button', '📋 Paste Scorecard', 'secondary');
    pasteBtn.type = 'button';
    pasteBtn.title = 'Paste copied scorecard text or HTML from clipboard';
    pasteBtn.addEventListener('click', async () => {
      try {
        if (navigator.clipboard?.readText) {
          const clip = await navigator.clipboard.readText();
          if (clip && clip.trim()) {
            await handleImportScorecardText(clip.trim());
            return;
          }
        }
      } catch {}
      importPanelOpen = true; tables();
      notice('Paste your copied CricClubs scorecard text or HTML into the box below and click Load.', 'info');
    });

    const importBtn = el('button', importPanelOpen ? 'Hide import' : 'Import HTML / JSON', 'secondary');
    importBtn.type = 'button';
    importBtn.addEventListener('click', () => { importPanelOpen = !importPanelOpen; tables(); });

    bar.append(scrapeBtn, pasteBtn, importBtn);
    const url = scorecardUrl(s);
    if (url) {
      const openLink = el('a', 'Open CricClubs ↗', 'button-link secondary');
      openLink.href = url; openLink.target = '_blank'; openLink.rel = 'noopener noreferrer';
      bar.append(openLink);
    }
    root.append(bar);

    if (s.scorecard?.state === 'blocked' && !importPanelOpen) {
      const hint = el('div', null, 'scorecard-blocked-hint');
      hint.append(el('strong', '⚡ CricClubs cloud check (HTTP 403)'));
      hint.append(el('p', 'Tap "Open CricClubs ↗", copy the scorecard text on that page, and tap "📋 Paste Scorecard" to load all batters, bowlers and fall of wickets.', 'helper'));
      root.append(hint);
    }
    if (importPanelOpen) {
      const box = el('div', null, 'panel');
      box.append(el('p', 'Import Full Scorecard (HTML or JSON)', 'card-caption'));
      box.append(el('p', 'If CricClubs blocks cloud requests with a Cloudflare check, open the CricClubs scorecard in your browser, save or copy the page HTML (or run npm run scrape), and load it here to populate all innings tables.', 'helper'));
      const fileInput = el('input'); fileInput.type = 'file'; fileInput.accept = '.html,.htm,.json,.txt,text/html,application/json,text/plain';
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files?.[0]; if (!f) return;
        const text = await f.text();
        await handleImportScorecardText(text);
      });
      const area = el('textarea'); area.rows = 4; area.placeholder = 'Or paste the full viewScorecard.do HTML source or mk97.cricclubs.scorecard.v1 JSON here…';
      const applyBtn = el('button', 'Load full scorecard', 'primary full'); applyBtn.type = 'button';
      applyBtn.addEventListener('click', () => handleImportScorecardText(area.value));
      box.append(fileInput, area, applyBtn);
      root.append(box);
    }
  }
  function tables() {
    const s = state.score, select = $('inningsSelect');
    if (s) recordObserved(s);
    if (s && activeDrawer !== 'score' && activeDrawer !== 'stats') return;
    const selection = select.value || 'current', options = s?.inningsCards || [];
    const key = options.map(c => `${c.id}:${c.team}:${c.runs}:${c.wickets}`).join('|');
    if (select.dataset.key !== key) {
      select.dataset.key = key; select.replaceChildren();
      const first = el('option', 'Current innings'); first.value = 'current'; select.append(first);
      for (const c of options) { const option = el('option', `${c.team} · ${c.runs}/${c.wickets} (${c.overs})`); option.value = c.id; select.append(option); }
      select.value = options.some(c => c.id === selection) ? selection : 'current';
    }
    const selected = options.find(c => c.id === select.value), current = !selected || selected.id === s?.innings;
    const available = [...(s?.batters || [])]; if (s?.lastOut && Number(s?.wickets) > 0 && !available.some(p => p.id && p.id === s.lastOut.id || p.name === s.lastOut.name)) available.push(s.lastOut);
    const targetId = selected?.id || s?.innings || '1';
    const obs = observedInnings.get(targetId);
    const obsBatters = obs?.batters?.size ? [...obs.batters.values()] : (current ? available : []);
    const obsBowlers = obs?.bowlers?.size ? [...obs.bowlers.values()] : (current && s?.bowler ? [s.bowler] : []);
    const batting = selected?.batting?.length ? selected.batting : current && s?.cards?.batting?.length ? s.cards.batting : obsBatters;
    const bowling = selected?.bowlers?.length ? selected.bowlers : current && s?.cards?.bowling?.length ? s.cards.bowling : obsBowlers;
    const detail = selected || options.find(c => c.id === s?.innings);
    const root = $('scoreTables'); root.replaceChildren();
    if (s) {
      const summaryCard = el('div', null, 'panel match-summary-card');
      const teamsSummary = el('div', null, 'match-teams-strip');
      const t1 = s.inningsCards?.[0];
      const t2 = s.inningsCards?.[1];
      const t1Text = t1 ? `${t1.team}: ${t1.runs}/${t1.wickets} (${t1.overs} ov${t1.runRate ? ', RR ' + t1.runRate : ''})` : '';
      const t2Text = t2 ? `${t2.team}: ${t2.runs}/${t2.wickets} (${t2.overs} ov${t2.runRate ? ', RR ' + t2.runRate : ''})` : '';
      if (t1Text || t2Text) {
        teamsSummary.append(el('strong', [t1Text, t2Text].filter(Boolean).join('  ·  ')));
      } else if (s.batting && s.bowling) {
        teamsSummary.append(el('strong', `${s.batting} ${s.runs}/${s.wickets} (${s.overs} ov) vs ${s.bowling}`));
      }
      summaryCard.append(teamsSummary);
      const metaItems = [
        s.result ? `Result: ${s.result}` : null,
        s.stats?.toss ? `Toss: ${formatTossClean(s.stats.toss)}` : null,
        s.stats?.playerOfMatch ? `MoM: ${s.stats.playerOfMatch}` : null,
        s.ground || s.stats?.date ? `Venue: ${[s.ground, s.stats?.date].filter(Boolean).join(' · ')}` : null,
        s.targetEquation ? `Equation: ${s.targetEquation}` : null
      ].filter(Boolean);
      if (metaItems.length) {
        summaryCard.append(el('p', metaItems.join('  |  '), 'helper'));
      }
      root.append(summaryCard);
    }
    renderScorecardTools(root, s);
    if (s && detail) {
      const isComplete = Boolean(detail.complete || (current && s.cards?.complete));
      const summaryLine = `${detail.team || s.batting}: ${detail.runs ?? s.runs}/${detail.wickets ?? s.wickets} (${detail.overs ?? s.overs} ov)${detail.runRate ? ` · RR ${detail.runRate}` : ''}${detail.extras?.total ? ` · Extras ${detail.extras.total}` : ''} · ${isComplete ? 'Complete Scorecard' : 'Live Session Records'}`;
      root.append(el('p', summaryLine, 'helper'));
    }
    if (scoreTab === 'batting') {
      root.append(table(`BATTING${selected ? ' · ' + selected.team : s?.batting ? ' · ' + s.batting : ''}`, batting, [['Batter', 'name'], ['R', 'runs'], ['B', 'balls'], ['4s', 'fours'], ['6s', 'sixes'], ['SR', 'strikeRate']]));
      if (current && s?.stats?.partnership) {
        const p = s.stats.partnership;
        root.append(el('p', `Current partnership: ${p.runs} runs (${p.balls} balls)`, 'helper'));
      }
      if (current && s?.lastOut && Number(s?.wickets) > 0) {
        root.append(el('p', `Last out: ${s.lastOut.name} ${s.lastOut.runs}(${s.lastOut.balls})${s.lastOut.status ? ' · ' + s.lastOut.status : ''}`, 'helper'));
      }
    } else if (scoreTab === 'bowling') {
      root.append(table(`BOWLING${selected ? ' · ' + selected.bowling : s?.bowling ? ' · ' + s.bowling : ''}`, bowling, [['Bowler', 'name'], ['O', 'overs'], ['M', 'maidens'], ['R', 'runs'], ['W', 'wickets'], ['Econ', 'economy']]));
      if (current && s?.stats?.dots && s.stats.dots !== '0') root.append(el('p', `Current spell dot balls: ${s.stats.dots}`, 'helper'));
    } else {
      if (s?.balls?.length) {
        root.append(el('p', 'RECENT DELIVERIES', 'card-caption'));
        const strip = el('div', null, 'balls');
        for (const b of s.balls) strip.append(el('span', b === '.' ? '0' : b, `ball ${b === '4' ? 'four' : b === '6' ? 'six' : b.toUpperCase().includes('W') && !b.toLowerCase().includes('wd') ? 'wicket' : ''}`));
        root.append(strip);
      }
      root.append(el('p', 'SOURCE COMMENTARY', 'card-caption'));
      for (const row of [...(s?.commentary || [])].reverse()) { const item = el('article', null, 'commentary-row'); if (row.over) item.append(el('strong', row.over)); item.append(el('p', row.text)); root.append(item); }
      if (!s?.commentary?.length) root.append(el('p', 'Commentary is not supplied by this CricClubs feed. No ball commentary is generated from score changes.', 'source-empty'));
    }
    if (scoreTab === 'batting' && (detail || obs)) {
      if (detail?.extras?.text) root.append(el('p', detail.extras.text, 'helper'));
      if (detail?.didNotBat?.length) root.append(el('p', 'Did not bat: ' + detail.didNotBat.join(', '), 'helper'));
      const fowList = detail?.fallOfWickets?.length ? detail.fallOfWickets : obs?.fow || [];
      for (const text of fowList) root.append(el('p', 'Fall of wickets: ' + text, 'helper'));
    }
    $('sourceNote').textContent = s ? `${s.source} · Club ${s.clubId} / Match ${s.matchId} · ${selected?.complete || current && s.cards?.complete ? 'Complete card supplied or source tables reconciled.' : 'Supplied records only; full innings card not confirmed.'} ${s.scorecard?.message || (s.source === 'CricClubs' ? state.session ? 'Full scorecard data is not available from the relay.' : 'Connect the relay or import HTML/JSON for full scorecard reading.' : '')} Commentary lists source text for the match.` : 'Load a match to see source data.';
    const stats = $('statsTables'); stats.replaceChildren();
    if (!s) return stats.append(el('p', 'Load a match to see source statistics.', 'source-empty'));
    const teams = s.teams?.length ? s.teams : [{ code: s.batting, name: s.batting, runs: s.runs, wickets: s.wickets, overs: s.overs, runRate: s.runRate }];
    if (statsTab === 'overview') {
      const eq = calculateEquation(s);
      const metricItems = [[s.runs, 'Runs'], [s.wickets, 'Wickets'], [s.overs, 'Overs'], [s.runRate || eq.crr.toFixed(2), 'CRR']];
      if (eq.isChasing) {
        metricItems.push([eq.target, 'Target']);
        if (eq.runsNeeded != null) metricItems.push([eq.runsNeeded, 'Need']);
        if (eq.ballsLeft != null) metricItems.push([eq.ballsLeft, 'Balls left']);
        if (eq.rrr) metricItems.push([eq.rrr, 'RRR']);
      } else {
        metricItems.push([eq.projected, 'Projected']);
        if (s.totalOvers && Number(s.totalOvers) > 0) metricItems.push([s.totalOvers, 'Max overs']);
      }
      if (s.stats?.isDls || Number(s.stats?.parScore) > 0) metricItems.push([s.stats.parScore || '—', 'DLS Par']);
      const metrics = el('div', null, 'source-metrics');
      for (const [value, caption] of metricItems) { const m = el('div'); m.append(el('strong', value), el('span', caption)); metrics.append(m); }
      stats.append(metrics);
      if (!eq.isScheduled) {
        const runsNum = Number(s.runs) || 0;
        const goal = eq.isChasing ? Math.max(1, Number(eq.target) || 1) : Math.max(1, Number(eq.projected) || Math.max(runsNum, 1));
        const pct = Math.max(0, Math.min(100, Math.round((runsNum / goal) * 100)));
        const rrrNum = Number(eq.rrr), crrNum = Number(eq.crr);
        const pressure = eq.isComplete ? { label: 'Match Complete', tone: 'good' }
          : eq.isChasing && Number.isFinite(rrrNum) && rrrNum > 0
            ? (rrrNum <= crrNum * 0.9 ? { label: 'Batting in Control', tone: 'good' }
              : rrrNum <= 10.5 ? { label: 'Tight Chase', tone: 'warning' }
                : { label: 'High Pressure', tone: 'bad' })
            : { label: `Projected ${eq.projected}`, tone: '' };
        const card = el('div', null, 'momentum-card');
        const head = el('div', null, 'momentum-head');
        head.append(el('strong', eq.isChasing ? `Chase Progress (${pct}%)` : `1st Innings Pace (${pct}%)`), el('span', pressure.label, `momentum-badge ${pressure.tone}`.trim()));
        const track = el('div', null, 'momentum-track');
        const fill = el('div', null, 'momentum-fill');
        fill.style.width = `${pct}%`;
        track.append(fill);
        const sub = el('p', eq.isChasing && eq.runsNeeded != null
          ? `${runsNum} of ${goal} runs · Need ${eq.runsNeeded} off ${eq.ballsLeft ?? '—'} balls${eq.rrr ? ` · RRR ${eq.rrr}` : ''}`
          : `${runsNum} runs in ${s.overs} ov · Current RR ${s.runRate || eq.crr.toFixed(2)} · Projected ${eq.projected}`, 'momentum-sub');
        card.append(head, track, sub);
        stats.append(card);
      }
      stats.append(table('TEAMS', teams, [['Team', 'name'], ['R', 'runs'], ['W', 'wickets'], ['O', 'overs'], ['RR', 'runRate']]));
      const infoLines = [
        s.series ? 'Series: ' + s.series : '',
        s.ground ? 'Venue: ' + s.ground : '',
        s.stats?.date ? 'Date: ' + s.stats.date : '',
        s.stats?.matchType ? 'Format: ' + s.stats.matchType : '',
        s.stats?.toss || (s.stats?.tossWon ? 'Toss won by: ' + s.stats.tossWon : ''),
        s.stats?.oppositeTeamSummary || '',
        s.result || s.stats?.scoreNeededText || '',
        s.stats?.playerOfMatch ? 'Player of the match: ' + s.stats.playerOfMatch : '',
        s.stats?.umpires ? 'Umpires: ' + s.stats.umpires : '',
        s.stats?.scorer ? 'Scorer: ' + s.stats.scorer : ''
      ];
      for (const value of infoLines) if (value) stats.append(el('p', value, 'helper'));
    } else if (statsTab === 'partnership') {
      const p = s.stats?.partnership;
      if (p) stats.append(el('p', `${p.runs} runs · ${p.balls} balls`, 'partnership-total'), table('SOURCE PARTNERSHIP CONTRIBUTIONS', p.batters, [['Batter', 'name'], ['R', 'runs'], ['B', 'balls']]));
      else stats.append(el('p', 'Partnership statistics are not supplied by this feed.', 'source-empty'));
      if (s.batters?.length) stats.append(table('ACTIVE BATTERS AT CREASE', s.batters, [['Batter', 'name'], ['R', 'runs'], ['B', 'balls'], ['4s', 'fours'], ['6s', 'sixes'], ['SR', 'strikeRate']]));
    } else {
      const key = statsTab === 'runs' ? 'runs' : 'wickets', max = Math.max(key === 'wickets' ? 10 : 1, ...teams.map(t => Number(t[key]) || 0));
      for (const team of teams) { const line = el('div', null, 'source-bar'); line.append(el('span', team.name), el('strong', team[key])); const meter = el('meter'); meter.min = 0; meter.max = max; meter.value = Number(team[key]); meter.setAttribute('aria-label', `${team.name} ${key}`); line.append(meter); stats.append(line); }
      stats.append(table(key === 'runs' ? 'AVAILABLE BATTERS' : 'AVAILABLE BOWLERS', key === 'runs' ? batting : bowling, key === 'runs' ? [['Batter', 'name'], ['R', 'runs'], ['B', 'balls'], ['4s', 'fours'], ['6s', 'sixes'], ['SR', 'strikeRate']] : [['Bowler', 'name'], ['O', 'overs'], ['M', 'maidens'], ['R', 'runs'], ['W', 'wickets'], ['Econ', 'economy']]));
    }
    stats.append(el('p', 'Values come from the selected source match. Missing players or statistics are not estimated.', 'helper'));
  }
  function graphics(a, force = false) {
    if (!force && activeDrawer !== 'stats') return;
    const rows = [
      ['Capture', state.camera ? `${state.camera.width} × ${state.camera.height}` : 'Camera off'],
      ['Camera frame rate', state.camera?.frameRate ? `${Math.round(state.camera.frameRate)} fps` : '—'],
      ['Gimbal stabilization', state.gimbalMode === 'hardware' ? 'Hardware OIS (Zero Heat)' : state.gimbalMode === 'pro' ? 'Pro EIS + Horizon Lock' : state.gimbalMode === 'smooth' ? 'Software EIS' : 'Off'],
      ['Thermal guardian', state.thermalState?.badge || 'Cool · Hardware passthrough'],
      ['Picture look', state.pictureProfile === 'vivid' ? 'Cricket Vivid' : state.pictureProfile === 'dusk' ? 'Dusk / Floodlights' : 'Natural'],
      ['Audio filter', state.audioPreset === 'commentary' ? 'Commentary Voice Boost' : state.audioPreset === 'wind' ? 'Outdoor Wind-Cut' : 'Raw ground audio'],
      ['Recording clarity', state.recQuality === 'master' ? 'Studio Master · 16 Mbps' : state.recQuality === 'compact' ? 'Cool & Compact · 5.5 Mbps' : 'Broadcast HD · 10 Mbps'],
      ['Orientation', state.orientationLock === 'landscape' ? 'Landscape locked' : state.orientationLock === 'portrait' ? 'Portrait locked' : 'Auto rotate'],
      ['Relay latency (RTT)', state.rttMs != null ? `${state.rttMs} ms` : state.networkProbe?.rttMs != null ? `${state.networkProbe.rttMs} ms (tested)` : '—'],
      ['Uplink test', state.networkProbe?.uploadMbps != null ? `${state.networkProbe.uploadMbps} Mbps (${state.networkProbe.label})` : 'Not tested'],
      ['Local backup REC', state.localRecording ? 'Recording to device' : 'Off'],
      ['Power profile', state.coolMode ? 'Cool Mode · 24 fps' : 'Standard · 30 fps'],
      ['Device battery', state.batteryLevel != null ? `${Math.round(state.batteryLevel * 100)}%${state.batteryCharging ? ' (charging)' : ''}` : '—'],
      ['On-air graphic', a?.current?.type || 'Live camera'],
      ['Cloud studio', state.session ? 'Connected' : 'Disconnected'],
      ['Viewer count', 'Check platform analytics']
    ];
    const sig = rows.map(r => r[1]).join('|');
    if (!force && sig === lastStatsSig) return;
    lastStatsSig = sig;
    const stats = $('sessionStats'), frag = document.createDocumentFragment();
    for (const [k, v] of rows) frag.append(el('dt', k), el('dd', v));
    stats.replaceChildren(frag);
  }
  function score(s) {
    if (!s) { $('scoreGraphic').removeAttribute('src'); tables(); return; }
    recordObserved(s);
    drawScore(s);
    $('seriesTitle').textContent = s.series || `CricClubs · Match ${s.matchId}`; $('groundTitle').textContent = `${s.ground || 'Club ' + s.clubId} · Match ${s.matchId}`;
    $('oppositionTeam').textContent = s.teams?.find(t => t.code === s.bowling || t.name === s.bowling)?.name || s.bowling;
    $('battingLogo').textContent = s.batting.slice(0, 4); $('bowlingLogo').textContent = s.bowling.slice(0, 4);
    const eq = calculateEquation(s);
    $('requiredRate').textContent = eq.isScheduled ? 'SCHEDULED' : eq.isChasing ? 'RRR ' + (eq.rrr || '—') : 'PROJ ' + eq.projected;
    $('overlayDetail').textContent = eq.isScheduled ? (s.detail || s.stats?.date || 'Scheduled · waiting for CricClubs') : s.result || (eq.isChasing && eq.runsNeeded != null ? `Need ${eq.runsNeeded} off ${eq.ballsLeft}b · Target ${eq.target}` : s.detail || '1st Innings · Batting First');
    for (const [n, p] of [[1, s.batters?.[0]], [2, s.batters?.[1]]]) { $(`batter${n}Name`).textContent = p?.name || '—'; $(`batter${n}Runs`).textContent = p ? `${p.runs} (${p.balls})` : '—'; }
    $('bowlerName').textContent = s.bowler?.name || '—'; $('bowlerFigures').textContent = s.bowler ? `${s.bowler.wickets}-${s.bowler.runs} (${s.bowler.overs})` : '—';
    $('overBalls').replaceChildren(); for (const b of (s.balls || [])) $('overBalls').append(el('span', b === '.' ? '0' : b, `ball ${b === '4' ? 'four' : b === '6' ? 'six' : b.toUpperCase().includes('W') && !b.toLowerCase().includes('wd') ? 'wicket' : ''}`));
    tables();
  }
  function graphic(g) {
    lastGraphic = g;
    $('programGraphic').hidden = !g; $('studio').classList.toggle('graphic-active', Boolean(g));
    if (g?.png && /^[A-Za-z0-9+/=]+$/.test(g.png) && g.png.length < 2_000_000) $('programGraphic').src = 'data:image/png;base64,' + g.png;
    else if (!g) $('programGraphic').removeAttribute('src');
    $('onAirAction').textContent = g
      ? (g.overBreak ? `${g.type.toUpperCase()} CARD · CLOSES ON NEXT BOWLER` : `${g.type.toUpperCase()} ON AIR · ${g.duration}s`)
      : 'Local camera monitor';
    if ($('dismissGraphicBtn')) $('dismissGraphicBtn').hidden = !g;
  }
  function update() {
    const locked = state.live || state.starting || state.stopping;
    $('fitButton').disabled = locked; $('fitButton').setAttribute('aria-label', 'Camera framing: ' + (state.framing === 'fill' ? 'Fill' : 'Fit'));
    frameMonitor();
    if (!state.camera) $('cameraSpec').textContent = `${state.captureResolution === 'auto' ? 'Auto' : state.captureResolution + 'p'} target · ${state.coolMode ? '24 fps (Cool)' : '30 fps'}`;
    for (const id of ['youtube', 'facebook']) $(id + 'Resolution').textContent = `${state.camera?.height ? captureProfile(state.camera) + 'p' : state.captureResolution === 'auto' ? 'Auto' : state.captureResolution + 'p'} · ${state.camera?.height > state.camera?.width ? 'portrait' : 'landscape'}`;
    for (const b of $('resolutionOptions').querySelectorAll('button')) { b.disabled = locked || state.cameraBusy; b.classList.toggle('selected', b.dataset.resolution === state.captureResolution); b.setAttribute('aria-pressed', String(b.dataset.resolution === state.captureResolution)); }
    for (const id of ['showBatting', 'showBowling', 'showSummary', 'triggerFour', 'triggerSix', 'triggerWicket', 'sendBannerBtn']) if ($(id)) $(id).disabled = !state.live || !state.programEnabled;
    if ($('bannerPresets')) for (const btn of $('bannerPresets').querySelectorAll('button[data-banner-preset]')) btn.disabled = !state.live || !state.programEnabled;
    if (lastPreviewOff !== state.previewOff) {
      lastPreviewOff = state.previewOff;
      $('previewToggle').replaceChildren(icon(state.previewOff ? 'play' : 'pause'), el('span', state.previewOff ? 'Resume local monitor' : 'Pause local monitor'));
      $('previewToggle').setAttribute('aria-label', state.previewOff ? 'Resume local monitor' : 'Pause local monitor · broadcast continues');
    }
    $('studio').classList.toggle('camera-open', Boolean(state.stream));
    $('studio').classList.toggle('is-streaming', Boolean(state.live));
    const pill = $('standbyMatchPill');
    if (pill) {
      const s = state.score;
      if (s?.batting && s?.bowling) {
        pill.hidden = false;
        const isLive = s.status === 'live' || s.status === 'break';
        const isDone = s.status === 'complete';
        pill.className = 'standby-match-pill' + (isLive ? ' is-live' : isDone ? ' is-final' : ' is-scheduled');
        pill.textContent = isLive
          ? `● LIVE · ${s.batting} ${s.runs}/${s.wickets} (${s.overs} ov) v ${s.bowling}`
          : isDone
            ? `✓ FINAL · ${s.result || `${s.batting} vs ${s.bowling}`}`
            : `⚡ MATCH DAY · ${s.batting} vs ${s.bowling}${s.stats?.date ? ` · ${s.stats.date}` : ''}`;
      } else {
        pill.hidden = true;
        pill.textContent = '';
      }
    }
    const strip = $('readinessStrip');
    if (strip) {
      const allReady = ['readyCloud', 'readyMatch', 'readyDest', 'readyCamera'].every(id => $(id)?.classList.contains('ready'));
      strip.classList.toggle('all-ready', allReady);
    }
    $('volumeButton').disabled = !state.stream?.getAudioTracks().length;
    if (lastMicMuted !== state.micMuted) {
      lastMicMuted = state.micMuted;
      $('volumeButton').replaceChildren(icon(state.micMuted ? 'volume-off' : 'volume'));
      $('volumeButton').setAttribute('aria-label', state.micMuted ? 'Unmute live microphone' : 'Mute live microphone');
      $('volumeButton').setAttribute('aria-pressed', String(state.micMuted));
    }
    $('transportHint').textContent = state.live ? state.micMuted ? 'Microphone muted' : 'Sending live camera' : 'One camera. One upload.';
    graphics(state.graphics);
  }
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || !$('drawer').hidden || $('studio').hidden) return;
    if (e.key === 'Escape' && (immersiveFullscreen || fsElement())) { e.preventDefault(); exitFullscreenMode(); return; }
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName || '')) return;
    const k = e.key.toLowerCase();
    if (k === 'm' && !$('micToggle').disabled) { e.preventDefault(); $('micToggle').click(); }
    else if (k === 'g') { e.preventDefault(); panel('graphics'); }
    else if (k === 'f') { e.preventDefault(); fullscreen(); }
    else if (k === 'b' && state.live && !$('dimScreen').disabled) { e.preventDefault(); $('dimScreen').click(); }
    else if (k === '4' && state.live && !$('quickFour')?.disabled) { e.preventDefault(); $('quickFour').click(); }
    else if (k === '6' && state.live && !$('quickSix')?.disabled) { e.preventDefault(); $('quickSix').click(); }
    else if (k === 'w' && state.live && !$('quickWicket')?.disabled) { e.preventDefault(); $('quickWicket').click(); }
    else if (k === 's' && state.live && !$('quickSummary')?.disabled) { e.preventDefault(); $('quickSummary').click(); }
    else if (k === 'k' && state.live && $('markMomentBtn')) { e.preventDefault(); $('markMomentBtn').click(); }
    else if (k === 'r' && state.stream && !$('recordClipBtn')?.disabled) { e.preventDefault(); $('recordClipBtn').click(); }
  });
  return { panel, closeDrawer, update, score, graphics, graphic, resetMonitor, fullscreen, exitFullscreen: exitFullscreenMode, applyOrientationLock, frameMonitor: settleFrame };
}
