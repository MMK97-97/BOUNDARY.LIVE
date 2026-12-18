// Shared native capture rules. Orientation changes do not change pixel quality.
export const SIZES = Object.freeze({ '1080': { width: 1920, height: 1080 }, '720': { width: 1280, height: 720 }, '480': { width: 854, height: 480 } });
export function captureProfile(settings) {
  const w = Number(settings?.width), h = Number(settings?.height);
  if (![w, h].every(Number.isInteger) || Math.min(w, h) < 480 || Math.max(w, h) > 4096 || Math.min(w, h) > 2160) return null;
  return ['1080', '720', '480'].find(size => Math.max(w, h) >= SIZES[size].width && Math.min(w, h) >= SIZES[size].height) || null;
}
export function effectiveVideoSettings(trackSettings, videoEl) {
  const base = trackSettings && typeof trackSettings === 'object' ? { ...trackSettings } : {};
  const vw = Math.round(Number(videoEl?.videoWidth) || 0);
  const vh = Math.round(Number(videoEl?.videoHeight) || 0);
  if (vw >= 480 && vh >= 480 && Math.max(vw, vh) <= 4096 && Math.min(vw, vh) <= 2160) {
    base.width = vw;
    base.height = vh;
  }
  return base;
}
export function detectViewportPortrait(env = globalThis) {
  const vvW = Number(env?.visualViewport?.width);
  const vvH = Number(env?.visualViewport?.height);
  if (Number.isFinite(vvW) && Number.isFinite(vvH) && vvW > 0 && vvH > 0 && Math.abs(vvH - vvW) > 1) {
    return vvH > vvW;
  }
  const iw = Number(env?.innerWidth);
  const ih = Number(env?.innerHeight);
  if (Number.isFinite(iw) && Number.isFinite(ih) && iw > 0 && ih > 0 && Math.abs(ih - iw) > 1) {
    return ih > iw;
  }
  const type = String(env?.screen?.orientation?.type || '');
  if (/^portrait/i.test(type)) return true;
  if (/^landscape/i.test(type)) return false;
  if (typeof env?.matchMedia === 'function') {
    try { return Boolean(env.matchMedia('(orientation: portrait)').matches); } catch {}
  }
  return false;
}
export function shouldReopenCameraForOrientation({ orientationLock = 'auto', screenPortrait = false, camWidth = 0, camHeight = 0, lastAttemptKey = '' } = {}) {
  const w = Number(camWidth), h = Number(camHeight);
  const wantPortrait = orientationLock === 'portrait' ? true : orientationLock === 'landscape' ? false : Boolean(screenPortrait);
  const key = `${orientationLock}:${wantPortrait ? 'P' : 'L'}`;
  if (!(w > 0 && h > 0)) return { reopen: false, wantPortrait, key };
  const camPortrait = h > w;
  if (camPortrait === wantPortrait) return { reopen: false, wantPortrait, key };
  if (key === lastAttemptKey) return { reopen: false, wantPortrait, key };
  return { reopen: true, wantPortrait, key };
}
export function captureReady(settings, resolution = '1080') {
  const profile = captureProfile(settings);
  return Boolean(profile && (resolution === 'auto' || SIZES[resolution] && Number(profile) >= Number(resolution)));
}
export async function openNativeCamera(media, resolution = '1080', deviceId = '', portrait = false, { frameRate = 30, facingMode = 'environment', contentHint = 'motion' } = {}) {
  const sizes = resolution === 'auto' ? ['1080', '720', '480'] : SIZES[resolution] ? [resolution] : [];
  // Clean 48kHz mono broadcast mic capture avoids phone stereo wind-phase distortion & reduces DSP load
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: { ideal: 48000 }, channelCount: { ideal: 1 } };
  const fps = Math.max(15, Math.min(60, Number(frameRate) || 30));
  // Cap 60/120fps camera sensors to 30fps (or requested fps) to prevent ~40% wasted ISP heat while never rejecting 30fps-only lenses
  const maxFps = Math.max(30, fps);
  const facing = facingMode === 'user' ? 'user' : 'environment';
  const hint = contentHint === 'detail' ? 'detail' : 'motion';
  let lastError;
  for (const size of sizes) {
    const target = SIZES[size];
    const orientations = portrait ? [[target.height, target.width], [target.width, target.height]] : [[target.width, target.height], [target.height, target.width]];
    // Some cameras expose a larger sensor mode rather than an exact 16:9 mode.
    for (const [w, h, exact] of [...orientations.map(pair => [...pair, true]), [...orientations[0], false]]) {
      const video = { width: { [exact ? 'exact' : 'ideal']: w }, height: { [exact ? 'exact' : 'ideal']: h }, frameRate: { ideal: fps, max: maxFps },
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }) };
      if (media.getSupportedConstraints?.().resizeMode) video.resizeMode = 'none';
      let stream;
      try {
        stream = await media.getUserMedia({ video, audio });
        const vTrack = stream.getVideoTracks?.()[0];
        const aTrack = stream.getAudioTracks?.()[0];
        // Signal hardware encoders for crisp sports motion/detail & full-spectrum natural pitch/commentary audio
        try { if (vTrack && typeof vTrack === 'object') vTrack.contentHint = hint; } catch {}
        try { if (aTrack && typeof aTrack === 'object') aTrack.contentHint = 'music'; } catch {}
        if (!captureReady(vTrack?.getSettings(), size)) {
          const error = new Error('The camera cannot provide the selected native resolution. Choose Auto or a supported resolution.');
          error.name = 'OverconstrainedError'; throw error;
        }
        return stream;
      } catch (error) {
        stream?.getTracks().forEach(track => track.stop()); lastError = error;
        if (error.name !== 'OverconstrainedError') throw error;
      }
    }
  }
  throw lastError || new Error('Choose a supported capture resolution.');
}
export function programSize(settings) {
  const profile = captureProfile(settings) || '1080', size = SIZES[profile];
  return Number(settings?.height) > Number(settings?.width) ? { width: size.height, height: size.width } : { ...size };
}
// The monitor fits the same program canvas that is sent to the encoder.
export function programRect(width, height, canvasWidth = 1920, canvasHeight = 1080) {
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height)) return { width: 0, height: 0 };
  const scale = Math.min(width / canvasWidth, height / canvasHeight);
  return { width: canvasWidth * scale, height: canvasHeight * scale };
}
