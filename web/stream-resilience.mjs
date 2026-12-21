// Broadcast Stream Resilience & Auto-Recovery Policy.
// Zero dependencies — classifies mid-stream drops cleanly, manages exponential backoff,
// adaptive 1080p -> 720p Cool HD step-down, offline-to-online resumption, and healthy-window resets.

export const RECONNECT_DELAYS_MS = Object.freeze([2000, 3500, 5000, 8000, 12000, 18000, 25000, 30000]);
export const MAX_RECONNECT_ATTEMPTS = RECONNECT_DELAYS_MS.length;
export const HEALTHY_STREAM_RESET_MS = 30_000;

export function nextReconnectDelay(attemptIndex = 0) {
  const idx = Math.max(0, Math.floor(Number(attemptIndex) || 0));
  return RECONNECT_DELAYS_MS[Math.min(idx, RECONNECT_DELAYS_MS.length - 1)];
}

/**
 * Classify whether a mid-stream failure is transient & auto-recoverable or a permanent user/config error.
 */
export function classifyStreamDrop({ code = '', message = '', recoverable = false, reason = '' } = {}) {
  const rawCode = String(code || '').trim().toUpperCase();
  const msg = String(message || '');
  const rsn = String(reason || '').trim().toLowerCase();

  const fatalPattern = /completed match|match ended|scorecard only|match day|platform rejected|invalid stream key|not live enabled|select at least one destination|no valid live setup|already streaming|stop the other session|unsupported browser recording container|camera permission/i;
  if (!recoverable && fatalPattern.test(msg)) {
    return {
      canRecover: false,
      adaptCool: false,
      stepDownResolution: false,
      reopenCamera: false,
      waitForOnline: false,
      userMessage: msg || 'Stream stopped.'
    };
  }

  if (rsn === 'offline' || rawCode === 'OFFLINE' || /internet connection lost|network offline/i.test(msg)) {
    return {
      canRecover: true,
      adaptCool: false,
      stepDownResolution: false,
      reopenCamera: false,
      waitForOnline: true,
      userMessage: 'Signal lost — holding broadcast and resuming automatically when internet returns…'
    };
  }

  if (
    rawCode === 'BACKPRESSURE' ||
    rsn === 'upload_congested' ||
    /fell behind|saturated|cannot keep up|congested/i.test(msg)
  ) {
    return {
      canRecover: true,
      adaptCool: true,
      stepDownResolution: true,
      reopenCamera: false,
      waitForOnline: false,
      userMessage: 'Upload congested — auto-stepping to 720p Cool HD & resuming live…'
    };
  }

  if (rsn === 'camera_ended' || /camera capture stopped|camera was disconnected/i.test(msg)) {
    return {
      canRecover: true,
      adaptCool: false,
      stepDownResolution: false,
      reopenCamera: true,
      waitForOnline: false,
      userMessage: 'Camera paused by device — reopening camera & resuming broadcast…'
    };
  }

  if (rsn === 'recorder_error' || rsn === 'recorder_stopped' || /camera encoding/i.test(msg)) {
    return {
      canRecover: true,
      adaptCool: true,
      stepDownResolution: false,
      reopenCamera: false,
      waitForOnline: false,
      userMessage: 'Camera encoder hiccupped — restarting encoder & resuming live…'
    };
  }

  if (
    recoverable ||
    rawCode === 'ENCODER_RESTART' ||
    rawCode === 'OUTPUT_DROPPED' ||
    rawCode === 'HEARTBEAT_TIMEOUT' ||
    ['heartbeat_timeout', 'ws_close', 'ws_error', 'ws_not_open', 'ready_timeout'].includes(rsn) ||
    /all destinations stopped|encoder ended|no camera data|timed out|could not reach|relay stopped responding|connection was lost|disconnected|session expired/i.test(msg)
  ) {
    return {
      canRecover: true,
      adaptCool: rawCode === 'ENCODER_RESTART' || /encoder ended/i.test(msg),
      stepDownResolution: false,
      reopenCamera: false,
      waitForOnline: false,
      refreshSession: /session expired/i.test(msg),
      userMessage: msg ? `Connection hiccup (${msg.slice(0, 70)}) — auto-recovering live…` : 'Signal dipped — auto-recovering live broadcast…'
    };
  }

  return {
    canRecover: false,
    adaptCool: false,
    stepDownResolution: false,
    reopenCamera: false,
    waitForOnline: false,
    userMessage: msg || 'Stream stopped.'
  };
}

export function canAutoRecover({
  autoReconnect = true,
  closedByUser = false,
  autoEndStopped = false,
  hasSession = false,
  hasSavedStudio = false,
  attempts = 0,
  maxAttempts = MAX_RECONNECT_ATTEMPTS
} = {}) {
  return Boolean(
    autoReconnect &&
    !closedByUser &&
    !autoEndStopped &&
    (hasSession || hasSavedStudio) &&
    Number(attempts) < Number(maxAttempts)
  );
}
