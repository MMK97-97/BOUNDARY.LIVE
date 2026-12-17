import { captureProfile } from './capture.mjs';
const $ = id => document.getElementById(id);
const localDate = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export function installYouTube({ state, api, notice, refreshInfo, updateControls = () => {}, closePanel = () => {} }) {
  let data = null, busy = false, popup = null, pending = null, authorizationChannel = null, timeout = null;
  let revision = 0;
  let identity = state.session, polling = false, authPolling = false, epoch = 0, requestId = null, submitted = null, titleTouched = false, autoWatch = null, autoPrepKey = '', lastLivePollAt = 0;
  const isRealOrigin = !location.origin.endsWith('.test') && !location.origin.includes('fixture');
  $('ytSchedule').value = localDate(new Date(Date.now() + 5 * 60000));
  if (!$('ytAudience').value) $('ytAudience').value = 'false';
  $('ytTimezone').textContent = 'Schedule timezone: ' + Intl.DateTimeFormat().resolvedOptions().timeZone;
  $('ytTitle').addEventListener('input', () => { titleTouched = true; });
  const locked = () => state.live || state.starting || state.stopping || state.destinationBusy;
  const post = (path, value = {}) => api('/api/youtube/' + path, { method: 'POST', body: JSON.stringify(value), timeoutMs: 60000 });
  function clearAuth() {
    epoch++; clearTimeout(timeout); timeout = null; pending = null;
    authorizationChannel?.close(); authorizationChannel = null;
    try { popup?.close(); } catch {} popup = null;
  }
  function setBusy(value) { if (value) revision++; busy = value; state.youtubeBusy = value; update(); updateControls(); }
  function accept(value) {
    if (identity !== state.session) {
      identity = state.session; clearAuth(); requestId = null; submitted = null; busy = false; state.youtubeBusy = false; data = null; autoPrepKey = '';
      $('ytEndConfirm').hidden = true; $('ytNewConfirm').hidden = true;
    }
    data = value;
    if (data?.setup) {
      requestId = data.setup.requestId;
      if (data.setup.details) {
        submitted = { ...data.setup.details, requestId, ...(data.autoStart ? { autoStart: true } : {}) };
        $('ytTitle').value = submitted.title; $('ytDescription').value = submitted.description;
        $('ytPrivacy').value = submitted.privacy; $('ytAudience').value = String(submitted.madeForKids);
        $('ytSchedule').value = localDate(new Date(submitted.scheduledStartTime));
        if ($('ytAutoLive') && data.autoStart !== undefined) $('ytAutoLive').checked = Boolean(data.autoStart);
      }
    } else if (!busy) { requestId = null; submitted = null; }
    update();
    if (isRealOrigin && state.session && data?.connected && !data?.authorizing && /Google authori[sz]ation expired|revoked|needs refreshing|invalid_grant|rejected/i.test(data?.error || '') && !busy && !locked()) {
      post('disconnect').then(() => { data = null; requestId = null; submitted = null; autoPrepKey = ''; return refreshInfo(); }).catch(() => {});
      return;
    }
    if (isRealOrigin && state.session && data?.connected && !data?.authorizing && !data?.error && !busy && !locked()) {
      const ended = data.broadcast && ['complete', 'revoked'].includes(data.broadcast.state);
      const key = `${data.channel?.id || 'yt'}:${ended ? data.broadcast.id : 'nosetup'}`;
      if ((!data.setup || ended) && autoPrepKey !== key) {
        autoPrepKey = key;
        setTimeout(() => {
          if (ended) post('reset').then(() => { requestId = null; submitted = null; return autoPrepareIfConnected(); }).catch(() => {});
          else autoPrepareIfConnected();
        }, 50);
      }
    }
  }
  function update() {
    const ytDest = state.info?.destinations?.find(d => d.id === 'youtube');
    const hasManualKey = Boolean(ytDest?.configured && ytDest?.mode !== 'account');
    const b = data?.broadcast, connected = Boolean(data?.connected), disabled = !state.session || busy || data?.busy || locked();

    if ($('ytKeyBadge')) {
      $('ytKeyBadge').textContent = hasManualKey ? 'Key ready · Kept on studio' : 'No key';
      $('ytKeyBadge').className = 'status-chip' + (hasManualKey ? ' ready' : '');
    }
    if ($('ytSaveKey')) $('ytSaveKey').disabled = disabled;
    if ($('ytClearKey')) {
      $('ytClearKey').hidden = !hasManualKey;
      $('ytClearKey').disabled = disabled;
    }
    if ($('ytUseManualKey')) $('ytUseManualKey').disabled = !hasManualKey || disabled;
    if ($('ytKeyConnectedActions')) $('ytKeyConnectedActions').hidden = !hasManualKey;
    if (hasManualKey && $('ytKeyFeedback') && !busy) {
      $('ytKeyFeedback').textContent = 'YouTube stream key is configured and selected. Return to studio, open camera and press START.';
      $('ytKeyFeedback').className = 'helper good';
    }
    const recommended = new URL('./youtube-callback.html', document.baseURI).href;
    const validOrigins = [location.origin];
    try { if (state.relay) validOrigins.push(new URL(state.relay).origin); } catch {}
    const mismatch = Boolean(data?.redirectUri && !validOrigins.includes(new URL(data.redirectUri).origin));
    $('ytConnect').disabled = Boolean(disabled || !data?.configured || data?.authorizing || mismatch);
    $('ytConnect').hidden = false;
    $('ytConnect').textContent = data?.error ? 'Reconnect with Google' : connected ? 'Switch Google / YouTube account' : 'Connect with Google';
    $('ytCancelAuth').hidden = !pending && !data?.authorizing;
    $('ytCancelAuth').disabled = Boolean(!state.session || locked());
    $('ytDisconnect').hidden = !connected; $('ytDisconnect').disabled = Boolean(disabled || data?.authorizing);
    $('ytConfiguration').hidden = Boolean(data?.configured && !mismatch);
    if ($('ytManualKeyDetails') && (hasManualKey || (state.session && (!data?.configured || mismatch || Boolean(data?.error))))) {
      $('ytManualKeyDetails').open = true;
    }
    $('ytCallback').value = mismatch ? recommended : data?.redirectUri || recommended;
    $('ytCopyCallback').disabled = !state.session;
    $('ytCallbackHelp').textContent = mismatch ? 'Callback mismatch. Set YOUTUBE_REDIRECT_URI to ' + recommended + ' in Render and register the identical URL in Google Cloud.' : 'Register this exact URL as an authorized redirect URI for your Google Web application client.';
    $('ytAccountState').textContent = !state.session ? 'Connect cloud studio first' : pending || data?.authorizing ? 'Connecting…' : connected ? 'Account connected' : hasManualKey ? 'Stream key configured' : 'Not connected';
    $('ytChannel').textContent = data?.channel?.title || (hasManualKey ? 'YouTube Live · Stream Key' : 'Your channel. Your broadcast.');
    const channels = Array.isArray(data?.channels) ? data.channels : [];
    const multiChannel = connected && channels.length > 1;
    if ($('ytChannelRow')) $('ytChannelRow').hidden = !multiChannel;
    if ($('ytChannelSelect')) {
      if (multiChannel && typeof $('ytChannelSelect').replaceChildren === 'function') {
        const sig = channels.map(ch => `${ch.id}:${ch.title}:${ch.subscriberCount ?? ''}`).join('|');
        if ($('ytChannelSelect').dataset && $('ytChannelSelect').dataset.sig !== sig) {
          $('ytChannelSelect').dataset.sig = sig;
          const opts = channels.map(ch => {
            const opt = document.createElement('option');
            opt.value = ch.id;
            opt.textContent = ch.subscriberCount != null ? `${ch.title} (${ch.subscriberCount.toLocaleString()} subs)` : ch.title;
            return opt;
          });
          $('ytChannelSelect').replaceChildren(...opts);
        }
      }
      $('ytChannelSelect').value = data?.channel?.id || '';
      $('ytChannelSelect').disabled = Boolean(disabled || data?.authorizing || (b && ['live', 'testing', 'liveStarting', 'testStarting'].includes(b.state)));
    }
    if ($('ytEligibilityBadge')) {
      if (connected) {
        const subs = data?.channel?.subscriberCount;
        const subText = subs != null ? `${subs.toLocaleString()} subscribers · ` : '';
        $('ytEligibilityBadge').textContent = data?.verificationUrl ? `${subText}Enable YouTube Live verification` : `${subText}No 50-sub limit · external RTMPS encoder ready`;
        $('ytEligibilityBadge').className = 'status-chip' + (data?.verificationUrl ? '' : ' ready');
      } else {
        $('ytEligibilityBadge').textContent = 'No 50-subscriber limit · any verified YouTube channel (0+ subs)';
        $('ytEligibilityBadge').className = 'status-chip';
      }
    }
    if ($('ytVerifyLink')) {
      $('ytVerifyLink').hidden = !data?.verificationUrl;
      if (data?.verificationUrl) $('ytVerifyLink').href = data.verificationUrl;
    }
    $('ytSetupHelp').textContent = !state.session ? 'Connect your cloud studio in Stream setup before linking YouTube.' : data?.configurationError || 'MK97 streams as an external RTMPS encoder (like PRISM/OBS) — 0 subscribers allowed on any verified YouTube channel. Sign in with Google or paste a channel Stream Key below.';
    $('ytAuthStatus').textContent = pending ? 'Finish Google sign-in in the opened tab, then return here. MK97 checks the secure result automatically.' : '';
    const isBroadcasting = Boolean(b && ['live', 'testing', 'liveStarting', 'testStarting'].includes(b.state));
    for (const name of ['ytTitle', 'ytDescription', 'ytPrivacy', 'ytStartMode', 'ytAudience']) $(name).disabled = Boolean(disabled || !connected || data?.authorizing || isBroadcasting);
    if ($('ytAutoLive')) $('ytAutoLive').disabled = Boolean(disabled || !connected || data?.authorizing || isBroadcasting);
    $('ytScheduleRow').hidden = $('ytStartMode').value !== 'scheduled';
    $('ytSchedule').required = $('ytStartMode').value === 'scheduled';
    $('ytSchedule').disabled = Boolean(disabled || !connected || data?.authorizing || isBroadcasting || $('ytStartMode').value !== 'scheduled');
    $('ytCreate').disabled = Boolean(disabled || !connected || data?.authorizing || isBroadcasting || data?.setup?.uncertain);
    $('ytCreate').textContent = busy ? 'Working…' : data?.setup?.stage === 'ready' ? 'Update YouTube broadcast' : data?.setup ? 'Retry setup' : 'Create YouTube setup';
    if (!titleTouched && !data?.setup && !submitted && state.score) $('ytTitle').value = `${state.score.batting} vs ${state.score.bowling} · ${state.score.series || 'Live cricket'}`.slice(0, 100);
    $('ytCapture').textContent = `Capture: ${state.camera?.height ? captureProfile(state.camera) + 'p' : state.captureResolution === 'auto' ? 'Auto' : state.captureResolution + 'p'} · ${state.coolMode ? 24 : 30} fps program. YouTube detects the incoming format.`;
    $('ytEvent').hidden = !b;
    $('ytOperation').textContent = data?.setup && data.setup.stage !== 'ready' ? `Setup stage: ${data.setup.stage}${data.setup.uncertain ? ' · result unconfirmed; review Studio before New setup' : ''}` : '';
    $('ytError').textContent = (hasManualKey && !connected) ? '' : (data?.error || '');
    $('ytNew').hidden = !data?.setup; $('ytNew').disabled = Boolean(disabled || ['live', 'testing', 'liveStarting', 'testStarting'].includes(b?.state));
    if (b) {
      if (!$('watchUrl').value || $('watchUrl').value === autoWatch) { $('watchUrl').value = b.watchUrl; autoWatch = b.watchUrl; try { localStorage.setItem('boundary.watch', b.watchUrl); } catch {} }
      $('ytEventTitle').textContent = b.title; $('ytEventState').textContent = b.state; $('ytEventPrivacy').textContent = b.privacy;
      $('ytSignal').textContent = b.streamStatus; $('ytHealth').textContent = b.health; $('ytKeyState').textContent = b.keyReady ? 'Ready · kept on cloud studio' : 'Not available for upload';
      $('ytIssues').textContent = b.issues?.length ? 'YouTube checks: ' + b.issues.join(', ') : 'Check the platform preview for video, score and audio.';
      $('ytWatch').href = b.watchUrl; $('ytStudio').href = b.studioUrl;
      const transitionDisabled = !state.session || busy || data?.busy || data?.authorizing || state.starting || state.stopping;
      $('ytPreview').disabled = Boolean(transitionDisabled || b.streamStatus !== 'active' || !['ready', 'created'].includes(b.state));
      $('ytGoLive').disabled = Boolean(transitionDisabled || b.streamStatus !== 'active' || !['ready', 'testing'].includes(b.state));
      $('ytEnd').disabled = Boolean(transitionDisabled || !['live', 'testing', 'liveStarting', 'testStarting'].includes(b.state));
      $('ytRefresh').disabled = Boolean(!state.session || busy || data?.busy);
      $('ytUseSetup').disabled = Boolean(disabled || !b.keyReady);
    }
  }
  $('ytToggleKeyVisible')?.addEventListener('click', () => {
    const input = $('ytKeyInput');
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    $('ytToggleKeyVisible').textContent = isPass ? 'Hide' : 'Show';
  });

  $('ytKeyForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!state.session || locked() || busy) return;
    let server = $('ytServerInput').value.trim();
    let key = $('ytKeyInput').value.trim();
    if (!key) return notice('Enter your YouTube stream key.', 'error');
    if (/^rtmp:\/\//i.test(server)) {
      server = server
        .replace(/^rtmp:\/\/([a-z0-9-]+)\.rtmp\.youtube\.com/i, 'rtmps://$1.rtmps.youtube.com')
        .replace(/^rtmp:\/\//i, 'rtmps://');
    }
    setBusy(true);
    if ($('ytKeyFeedback')) {
      $('ytKeyFeedback').textContent = 'Saving stream key to cloud studio…';
      $('ytKeyFeedback').className = 'helper';
    }
    try {
      if (data?.connected) { try { await post('disconnect'); data = null; } catch {} }
      await api('/api/destination', { method: 'POST', body: JSON.stringify({ id: 'youtube', server, key }) });
      $('ytKeyInput').value = '';
      await refreshInfo();
      $('dest-youtube').checked = true;
      updateControls();
      notice('YouTube stream key saved and selected. Open camera and press START.', 'success');
    } catch (e) {
      if ($('ytKeyFeedback')) {
        $('ytKeyFeedback').textContent = e.message;
        $('ytKeyFeedback').className = 'helper error';
      }
      notice(e.message, 'error');
    } finally {
      setBusy(false);
    }
  });

  $('ytClearKey')?.addEventListener('click', async () => {
    if (!state.session || locked() || busy) return;
    setBusy(true);
    try {
      await api('/api/destination/clear', { method: 'POST', body: JSON.stringify({ id: 'youtube' }) });
      await refreshInfo();
      $('dest-youtube').checked = false;
      updateControls();
      if ($('ytKeyFeedback')) {
        $('ytKeyFeedback').textContent = '';
      }
      notice('YouTube stream key removed.', 'info');
    } catch (e) {
      notice(e.message, 'error');
    } finally {
      setBusy(false);
    }
  });

  $('ytUseManualKey')?.addEventListener('click', () => {
    if (locked()) return;
    $('dest-youtube').checked = true;
    updateControls();
    closePanel();
  });

  $('ytChannelSelect')?.addEventListener('change', () => {
    const channelId = $('ytChannelSelect').value;
    if (!channelId || !state.session || locked() || busy || channelId === data?.channel?.id) return;
    requestId = null; submitted = null; autoPrepKey = '';
    action(() => post('channel', { channelId }), 'Switched YouTube channel. Preparing live setup…').then(() => autoPrepareIfConnected());
  });
  $('ytStartMode').addEventListener('change', update);
  $('ytCopyCallback').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('ytCallback').value); notice('Callback URL copied. Add it to your Google Web application client.'); }
    catch { $('ytCallback').focus(); $('ytCallback').select(); notice('Select and copy the callback URL shown here.'); }
  });
  async function action(work, message, select = false) {
    if (busy || data?.busy) return; const session = state.session; setBusy(true);
    try {
      const result = await work(); if (state.session !== session) return;
      if (result?.connected != null) data = result;
      await refreshInfo(); if (state.session !== session) return;
      if (select && data?.broadcast?.keyReady) $('dest-youtube').checked = true;
      if (message) notice(message, 'success');
    } catch (e) {
      if (state.session === session) {
        notice(e.message, 'error');
        try { const next = await api('/api/youtube/status'); if (state.session === session) { accept(next); if (!next.setup) { requestId = null; submitted = null; } } } catch {}
      }
    } finally { if (state.session === session) setBusy(false); }
  }
  async function autoPrepareIfConnected() {
    if (!isRealOrigin || !data?.connected || data?.setup || busy || locked()) return;
    const autoReqId = [...crypto.getRandomValues(new Uint8Array(24))].map(v => v.toString(16).padStart(2, '0')).join('');
    const title = ($('ytTitle').value || (state.score ? `${state.score.batting} vs ${state.score.bowling} · ${state.score.series || 'Live cricket'}` : `${data.channel?.title || 'MK97'} Live Stream`)).slice(0, 100);
    const audienceVal = $('ytAudience').value;
    const autoStart = $('ytAutoLive') ? Boolean($('ytAutoLive').checked) : true;
    const autoDetails = { requestId: autoReqId, title, description: $('ytDescription').value || 'Live cricket broadcast', privacy: $('ytPrivacy').value || 'public', scheduledStartTime: new Date().toISOString(), madeForKids: audienceVal === 'true', ...(autoStart ? { autoStart: true } : {}) };
    requestId = autoReqId; submitted = autoDetails;
    await action(() => post('setup', autoDetails), `YouTube connected (${data.channel?.title || 'Channel'}) and live setup ready! Open camera and press START.`, true);
  }
  async function ensureBroadcastReady(score = state.score) {
    if (!isRealOrigin || !state.session || !data?.connected || locked()) return Boolean(data?.broadcast?.keyReady);
    while (busy) await new Promise(resolve => setTimeout(resolve, 120));
    const desiredTitle = (score?.batting && score?.bowling
      ? `${score.batting} vs ${score.bowling} · ${score.series || 'Live cricket'}`
      : ($('ytTitle')?.value || `${data.channel?.title || 'MK97'} Live Stream`)
    ).slice(0, 100);
    const currentState = String(data?.broadcast?.state || '').toLowerCase();
    const currentTitle = String(data?.broadcast?.title || '').trim();
    const endedOrStale = ['complete', 'revoked'].includes(currentState);
    const differentMatch = Boolean(
      data?.setup &&
      currentState === 'ready' &&
      score?.batting &&
      score?.bowling &&
      !titleTouched &&
      currentTitle &&
      !currentTitle.toLowerCase().includes(String(score.batting).toLowerCase())
    );
    if (data?.setup && data?.broadcast?.keyReady && !endedOrStale && !differentMatch) {
      $('dest-youtube').checked = true;
      updateControls();
      return true;
    }
    if (data?.setup && (endedOrStale || differentMatch)) {
      const owner = state.session;
      await action(async () => {
        const r = await post('reset');
        if (state.session === owner) { requestId = null; submitted = null; }
        return r;
      }, '');
      if (state.session !== owner) return false;
    }
    if (!titleTouched && $('ytTitle')) $('ytTitle').value = desiredTitle;
    if ($('ytAutoLive')) $('ytAutoLive').checked = true;
    const autoReqId = [...crypto.getRandomValues(new Uint8Array(24))].map(v => v.toString(16).padStart(2, '0')).join('');
    const audienceVal = $('ytAudience')?.value;
    const autoDetails = {
      requestId: autoReqId,
      title: desiredTitle,
      description: $('ytDescription')?.value || 'Live cricket broadcast',
      privacy: $('ytPrivacy')?.value || 'public',
      scheduledStartTime: new Date().toISOString(),
      madeForKids: audienceVal === 'true',
      autoStart: true
    };
    requestId = autoReqId;
    submitted = autoDetails;
    await action(() => post('setup', autoDetails), '', true);
    if (data?.broadcast?.keyReady) {
      $('dest-youtube').checked = true;
      updateControls();
      return true;
    }
    return false;
  }
  async function cancelSignIn(message) {
    const session = state.session; let cancelled = false; clearAuth();
    try { if (session) { const next = await post('auth/cancel'); if (state.session === session) { data = next; await refreshInfo(); cancelled = true; } } }
    catch (e) { if (state.session === session) notice(e.message, 'error'); }
    finally { if (state.session === session) { setBusy(false); if (message && cancelled) notice(message); } }
  }
  $('ytConnect').addEventListener('click', async () => {
    if (busy || locked() || !state.session || !data?.configured) return;
    clearAuth(); popup = window.open('about:blank', '_blank', 'popup,width=520,height=740');
    if (!popup) return notice('Allow popups for this studio, then connect YouTube again.', 'error');
    const session = state.session; setBusy(true);
    try {
      const flow = await post('auth/start'); if (session !== state.session) return clearAuth();
      const u = new URL(flow.authorizationUrl); if (u.origin !== 'https://accounts.google.com' || !/^[A-Za-z0-9_-]{43}$/.test(flow.state)) throw new Error('Cloud studio returned an invalid Google sign-in URL.');
      pending = { state: flow.state, session, epoch, callbackMode: flow.callbackMode };
      if (flow.callbackMode !== 'server' && typeof BroadcastChannel === 'function') {
        authorizationChannel = new BroadcastChannel('boundary.youtube.' + flow.state);
        authorizationChannel.onmessage = e => { if (e.origin === location.origin) completeSignIn(e.data); };
      }
      popup.location.replace(u.href); update();
      timeout = setTimeout(() => cancelSignIn('Google sign-in timed out. Connect again when ready.'), 5 * 60000);
      await refreshInfo();
      if (session === state.session && pending) notice('Complete Google sign-in in the opened tab, then return to MK97.');
    } catch (e) {
      if (session !== state.session) return;
      clearAuth(); try { await post('auth/cancel'); await refreshInfo(); } catch {}
      if (session === state.session) { setBusy(false); notice(e.message, 'error'); }
    }
  });
  $('ytCancelAuth').addEventListener('click', () => cancelSignIn('Google sign-in cancelled.'));
  async function completeSignIn(v) {
    if (!pending || pending.callbackMode === 'server' || v?.type !== 'boundary:youtube-oauth' || v.state !== pending.state || pending.session !== state.session) return;
    const returned = { state: pending.state, ...(v.error ? { error: 'denied' } : { code: typeof v.code === 'string' ? v.code.slice(0, 4097) : '' }) };
    clearAuth(); setBusy(false); autoPrepKey = '';
    await action(() => post('auth/complete', returned), 'YouTube connected. Preparing live setup…');
    await autoPrepareIfConnected();
  }
  window.addEventListener('message', event => { if (event.origin === location.origin && event.source === popup) completeSignIn(event.data); });
  async function pollAuthorization() {
    if (!pending || authPolling || document.hidden) return;
    const flow = pending; authPolling = true;
    try {
      const next = await api('/api/youtube/status');
      if (pending !== flow || state.session !== flow.session || epoch !== flow.epoch) return;
      const result = next.authorization;
      if (result?.state !== flow.state || !['connected', 'failed'].includes(result.status)) return;
      data = next; clearAuth(); autoPrepKey = '';
      await refreshInfo(); if (state.session !== flow.session) return;
      setBusy(false);
      notice(result.status === 'connected' ? 'YouTube connected. Preparing live setup…' : result.error || 'Google sign-in failed. Check your Google setup and reconnect.', result.status === 'connected' ? 'success' : 'error');
      if (result.status === 'connected') await autoPrepareIfConnected();
    } catch (e) { if (pending === flow) $('ytAuthStatus').textContent = 'Waiting for your cloud studio. Return here after Google sign-in; you can retry if the connection fails.'; }
    finally { authPolling = false; }
  }
  const authTimer = setInterval(pollAuthorization, 2000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollAuthorization(); pollStatus(); } });
  window.addEventListener('focus', pollAuthorization);
  $('ytBroadcastForm').addEventListener('submit', async event => {
    event.preventDefault(); if (locked() || busy || !data?.connected || data?.authorizing) return;
    const isUpdate = Boolean(data?.setup?.stage === 'ready');
    if (isUpdate) {
      submitted = null;
      requestId = null;
    }
    if (!submitted) {
      const at = $('ytStartMode').value === 'now' ? new Date() : new Date($('ytSchedule').value);
      if (!Number.isFinite(at.getTime())) return notice('Choose a valid scheduled start time.', 'error');
      const audience = $('ytAudience').value || 'false';
      if (!['true', 'false'].includes(audience)) return notice('Choose the audience declaration.', 'error');
      requestId ||= [...crypto.getRandomValues(new Uint8Array(24))].map(v => v.toString(16).padStart(2, '0')).join('');
      const autoStart = Boolean($('ytAutoLive')?.checked);
      submitted = { requestId, title: $('ytTitle').value, description: $('ytDescription').value, privacy: $('ytPrivacy').value,
        scheduledStartTime: at.toISOString(), madeForKids: audience === 'true', ...(autoStart ? { autoStart: true } : {}) };
    }
    if (isUpdate) {
      await action(async () => {
        try { await post('reset'); } catch {}
        return post('setup', submitted);
      }, 'YouTube broadcast updated and selected! Return to studio, open camera and press START.', true);
    } else {
      action(() => post('setup', submitted), 'YouTube setup ready and selected. Return to studio, open your camera and press START. Use Go live after the signal becomes active.', true);
    }
  });
  $('ytUseSetup').addEventListener('click', () => { if (locked() || !data?.broadcast?.keyReady) return; $('dest-youtube').checked = true; updateControls(); closePanel(); });
  $('ytDisconnect').addEventListener('click', () => { const owner = state.session; return action(async () => {
    const result = await post('disconnect'); if (state.session !== owner) return;
    clearAuth(); data = null; requestId = null; submitted = null; autoPrepKey = '';
    if (!result.revoked) notice('Disconnected locally. Google revocation could not be confirmed; remove this app in your Google account connections if needed.');
  }); });
  $('ytRefresh').addEventListener('click', () => action(() => api('/api/youtube/status?refresh=1')));
  for (const [button, target, message] of [['ytPreview', 'testing', 'YouTube preview requested. Check its monitor player in YouTube Studio.'], ['ytGoLive', 'live', 'YouTube Go live requested. Check status and public playback.']]) $(button).addEventListener('click', () => action(() => post('transition', { state: target }), message));
  $('ytEnd').addEventListener('click', () => { $('ytEndConfirm').hidden = false; });
  $('ytEndNo').addEventListener('click', () => { $('ytEndConfirm').hidden = true; });
  $('ytEndYes').addEventListener('click', () => { $('ytEndConfirm').hidden = true; action(() => post('transition', { state: 'complete' }), 'YouTube end requested. Other selected destinations continue.'); });
  $('ytNew').addEventListener('click', () => { $('ytNewConfirm').hidden = false; $('ytReviewed').checked = false; $('ytNewYes').disabled = true; });
  $('ytReviewed').addEventListener('change', () => { $('ytNewYes').disabled = !$('ytReviewed').checked; });
  $('ytNewNo').addEventListener('click', () => { $('ytNewConfirm').hidden = true; });
  $('ytNewYes').addEventListener('click', () => {
    if (!$('ytReviewed').checked || locked()) return; $('ytNewConfirm').hidden = true;
    const owner = state.session;
    action(async () => { const r = await post('reset'); if (state.session !== owner) return; requestId = null; submitted = null; return r; }, 'Ready for new event details. Previous events remain in YouTube Studio.');
  });
  async function pollStatus(force = false) {
    if (!state.session || !data?.connected || busy || polling || document.hidden) return;
    const isAlreadyLive = Boolean(state.live && data?.broadcast?.state === 'live' && data?.broadcast?.streamStatus === 'active');
    if (!force && state.live && isAlreadyLive && Date.now() - lastLivePollAt < 20000) return;
    const session = state.session, generation = revision; polling = true; lastLivePollAt = Date.now();
    try {
      const wantRefresh = isRealOrigin && state.live && (!isAlreadyLive || force);
      const next = await api(wantRefresh ? '/api/youtube/status?refresh=1' : '/api/youtube/status', { timeoutMs: 25000 });
      if (session !== state.session || generation !== revision) return;
      const changed = next.broadcast?.keyReady !== data?.broadcast?.keyReady || next.connected !== data?.connected;
      accept(next); if (changed) await refreshInfo();
      if (isRealOrigin && state.live && next.broadcast?.streamStatus === 'active') {
        const curState = next.broadcast?.state;
        if (curState === 'ready' && next.autoStart) {
          try {
            const liveRes = await post('transition', { state: 'live' });
            if (session === state.session) {
              accept(liveRes);
              if (liveRes?.broadcast?.state === 'live') notice('YouTube broadcast is now LIVE!', 'success');
            }
          } catch {}
        } else if (curState === 'ready') {
          try {
            const testRes = await post('transition', { state: 'testing' });
            if (session === state.session) accept(testRes);
          } catch {}
        } else if (curState === 'testing') {
          try {
            const liveRes = await post('transition', { state: 'live' });
            if (session === state.session) {
              accept(liveRes);
              notice('YouTube broadcast is now LIVE!', 'success');
            }
          } catch {}
        }
      }
    } catch (e) { if (session === state.session && generation === revision) $('ytError').textContent = e.message; }
    finally { polling = false; }
  }
  function syncFromMatch(score) {
    if (!score || titleTouched || data?.setup || submitted) return;
    $('ytTitle').value = `${score.batting} vs ${score.bowling} · ${score.series || 'Live cricket'}`.slice(0, 100);
  }
  const statusTimer = setInterval(() => { if (state.live) pollStatus(); }, 5000);
  const regularStatusTimer = setInterval(() => { if (!state.live) pollStatus(true); }, 15000);
  return { accept, update, syncFromMatch, ensureBroadcastReady, destroy() { clearAuth(); clearInterval(authTimer); clearInterval(statusTimer); clearInterval(regularStatusTimer); } };
}
