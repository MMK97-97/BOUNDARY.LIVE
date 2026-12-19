import { captureReady } from './core.mjs';
import { matchStreamEligibility } from './score-data.mjs';
const $ = id => document.getElementById(id);
const defaults = { youtube: 'rtmps://a.rtmps.youtube.com/live2', facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/', instagram: '' };
export function installStreamSetup({ state, api, ui, updateControls, refreshInfo, openCamera, returnToStudio = () => ui.closeDrawer() }) {
  let identity = state.session, operation = 0;
  const locked = () => Boolean(state.live || state.starting || state.stopping || state.destinationBusy || state.youtubeBusy);
  function fieldDefaults() {
    $('destinationServer').value = defaults[$('destinationPlatform').value] || '';
    $('destinationServer').placeholder = defaults[$('destinationPlatform').value] || 'Paste your Instagram Live Producer RTMPS URL';
    $('destinationKey').value = ''; $('destinationOperation').textContent = '';
  }
  $('destinationPlatform').addEventListener('change', fieldDefaults); fieldDefaults();
  function update() {
    if (identity !== state.session) { identity = state.session; operation++; state.destinationBusy = false; $('destinationKey').value = ''; $('destinationOperation').textContent = ''; }
    const selected = state.info?.destinations?.filter(d => Object.hasOwn(defaults, d.id) && d.configured && $('dest-' + d.id).checked) || [];
    const matchElig = state.score ? matchStreamEligibility(state.score) : null;
    const matchReady = !$('overlayToggle').checked || Boolean(state.score && state.scoreTransport === 'relay' && matchElig?.allowed);
    const ready = [Boolean(state.session && state.info?.encoder.ready), selected.length > 0,
      matchReady, Boolean(state.camera && captureReady(state.camera, state.captureResolution))];
    const captions = [state.session ? state.info?.encoder.ready ? 'Connected · encoder ready' : 'Encoder needs attention' : 'Connect securely',
      selected.length ? selected.map(d => d.id).join(', ') : 'Choose where to stream',
      !$('overlayToggle').checked ? 'Overlay switched off' : state.score ? (!matchElig?.allowed ? `Match ${state.score.matchId} · ${state.score.status === 'complete' ? 'completed' : 'match day only'}` : `Match ${state.score.matchId}${state.scoreTransport !== 'relay' ? ' · connect cloud' : ' · synced'}`) : 'Load Match ID',
      state.camera ? `${state.camera.width} × ${state.camera.height}` : 'Open rear camera'];
    const statusIds = ['setupConnectionState', 'setupDestinationState', 'setupMatchState', 'setupCameraState'];
    statusIds.forEach((id, i) => { $(id).textContent = captions[i]; $(id).closest('button').classList.toggle('ready', ready[i]); });
    const count = ready.filter(Boolean).length; $('setupProgress').value = count;
    $('setupSummary').textContent = count === 4 ? '4 of 4 · Ready to go live' : `${count} of 4 ready`;
    $('setupSummary').classList.toggle('all-ready', count === 4);
    if ($('broadcastLabel')) {
      $('broadcastLabel').textContent = count === 4 ? 'ALL SYSTEMS GO' : count > 0 ? `${count} OF 4 STEPS COMPLETE` : 'QUICK PRE-FLIGHT';
    }
    if ($('returnToStudio')) {
      $('returnToStudio').textContent = state.live ? 'Return to Live Studio →' : count === 4 ? 'Open Live Studio & Go Live →' : 'Open Camera Preview →';
    }
    const configuredCount = state.info?.destinations?.filter(d => Object.hasOwn(defaults, d.id) && d.configured).length || 0;
    if ($('setupPlatformsBadge')) {
      $('setupPlatformsBadge').textContent = configuredCount ? `${configuredCount} connected` : 'Set up';
      $('setupPlatformsBadge').classList.toggle('is-ready', configuredCount > 0);
    }
    if ($('setupCloudBadge')) {
      $('setupCloudBadge').textContent = state.session ? (state.info?.encoder?.ready ? 'Connected' : 'Check encoder') : 'Offline';
      $('setupCloudBadge').classList.toggle('is-ready', Boolean(state.session && state.info?.encoder?.ready));
    }
    for (const id of ['destinationPlatform', 'destinationServer', 'destinationKey', 'saveDestination', 'clearDestination']) $(id).disabled = !state.session || locked();
    $('saveDestination').textContent = state.destinationBusy ? 'Saving…' : 'Save securely';
    $('setupCameraStep').disabled = locked() || state.cameraBusy;
    for (const [id, statusId, btnId, fallback] of [
      ['youtube', 'setupPlatformYoutubeStatus', 'setupPlatformYoutubeBtn', 'Stream to your YouTube channel'],
      ['facebook', 'setupPlatformFacebookStatus', 'setupPlatformFacebookBtn', 'Stream to your Facebook page'],
      ['instagram', 'setupPlatformInstagramStatus', 'setupPlatformInstagramBtn', 'Stream to your Instagram channel']
    ]) {
      const dest = state.info?.destinations?.find(d => d.id === id);
      const ok = Boolean(dest?.configured);
      if ($(statusId)) $(statusId).textContent = ok ? (id === 'youtube' && state.info?.youtube?.channel?.title ? `Connected · ${state.info.youtube.channel.title}` : 'Connected · Stream key ready') : fallback;
      if ($(btnId)) {
        $(btnId).textContent = ok ? 'Connected ✓' : 'Connect';
        $(btnId).classList.toggle('connected', ok);
      }
    }
  }
  $('setupConnectionStep').addEventListener('click', () => {
    if (state.session) { ui.panel('graphics'); return; }
    if ($('setupCloudAccordion')) $('setupCloudAccordion').open = true;
    $('cloudConnectionPanel').scrollIntoView({ block: 'start', behavior: 'smooth' });
    const field = !$('accountPanel').hidden ? (!$('accountLoginForm').hidden ? $('accountEmail') : !$('accountCreateForm').hidden ? $('accountCreateEmail') : null) : null;
    if (field) field.focus({ preventScroll: true });
    else { $('legacyConnectionDetails').open = true; $('relayToken').focus({ preventScroll: true }); }
  });
  $('setupDestinationStep').addEventListener('click', () => {
    if ($('setupPlatformsAccordion')) $('setupPlatformsAccordion').open = true;
    if ($('streamSetupPlatforms')) $('streamSetupPlatforms').scrollIntoView({ block: 'start', behavior: 'smooth' });
    else ui.panel('quality', 'destinationPanel');
  });
  for (const btn of document.querySelectorAll('[data-platform-connect]')) {
    btn.addEventListener('click', () => {
      const platform = btn.dataset.platformConnect;
      if (platform === 'youtube') { ui.panel('youtube'); return; }
      if (locked()) return;
      ui.panel('quality', 'manualDestinationDetails');
      $('manualDestinationDetails').open = true;
      if (platform === 'facebook' || platform === 'instagram') {
        $('destinationPlatform').value = platform;
        $('destinationPlatform').dispatchEvent(new Event('change'));
      }
      (platform === 'facebook' ? $('destinationKey') : $('destinationServer')).focus();
    });
  }
  $('setupCameraStep').addEventListener('click', () => { ui.closeDrawer(); if (!state.stream) openCamera(); });
  $('returnToStudio').addEventListener('click', returnToStudio);
  async function change(clear = false) {
    if (!state.session || locked()) return;
    const owner = state.session, id = $('destinationPlatform').value, generation = ++operation;
    let key = $('destinationKey').value.trim();
    let server = $('destinationServer').value.trim();
    if (id === 'youtube' && /^rtmp:\/\//i.test(server)) {
      server = server
        .replace(/^rtmp:\/\/([a-z0-9-]+)\.rtmp\.youtube\.com/i, 'rtmps://$1.rtmps.youtube.com')
        .replace(/^rtmp:\/\//i, 'rtmps://');
    }
    state.destinationBusy = true; $('destinationOperation').textContent = ''; updateControls();
    try {
      await api('/api/destination' + (clear ? '/clear' : ''), { method: 'POST', body: JSON.stringify(clear ? { id } : { id, server, key }) });
      if (owner !== state.session || generation !== operation) return;
      await refreshInfo();
      if (owner !== state.session || generation !== operation) return;
      if (!clear) $('dest-' + id).checked = Boolean(state.info?.destinations?.find(d => d.id === id)?.configured);
      const remembered = state.info?.savedStudio?.remembered;
      $('destinationOperation').textContent = clear ? `${remembered ? 'Saved studio' : 'Temporary session'} key removed. A server-configured fallback, if present, remains available.` :
        remembered ? 'Key saved encrypted in your studio and shared with linked devices. Destination selected.' : 'Key saved for this temporary session. Destination selected.';
      $('destinationOperation').className = 'helper good';
    } catch (e) {
      if (owner === state.session && generation === operation) { $('destinationOperation').textContent = e.message; $('destinationOperation').className = 'helper error'; }
    } finally {
      key = ''; $('destinationKey').value = '';
      if (generation === operation) { state.destinationBusy = false; updateControls(); }
    }
  }
  $('destinationForm').addEventListener('submit', e => { e.preventDefault(); change(); });
  $('clearDestination').addEventListener('click', () => change(true));
  update();
  return { update };
}
