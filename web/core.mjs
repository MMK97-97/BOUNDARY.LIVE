import { matchReference } from './cricclubs-reference.mjs';
import { matchStreamEligibility } from './score-data.mjs';
export const PROFILES = Object.freeze({ balanced: { bitrate: 8_000_000, fps: 30 }, detail: { bitrate: 14_000_000, fps: 30 } });
import { captureReady } from './capture.mjs';
export { SIZES, captureReady } from './capture.mjs';
export function parseMatch(input, savedClub, savedLeague) { return matchReference(input, savedClub, savedLeague); }
export function effectiveBitrate(profileKey, nativeProfile = '1080', coolMode = false) {
  const profile = PROFILES[profileKey] || PROFILES.balanced;
  const qualityScale = nativeProfile === '1080' ? 1 : nativeProfile === '720' ? .56 : .25;
  const base = Math.round(profile.bitrate * qualityScale);
  if (!coolMode) return base;
  const cap = nativeProfile === '1080' ? 3_500_000 : nativeProfile === '720' ? 2_000_000 : 950_000;
  return Math.min(base, cap);
}
export function cloudIngestBitrate(profileKey, nativeProfile = '1080', coolMode = false, isCloud = false) {
  const base = effectiveBitrate(profileKey, nativeProfile, coolMode);
  if (!isCloud) return base;
  const isDetail = profileKey === 'detail';
  const cloudCap = nativeProfile === '1080'
    ? (coolMode ? 3_200_000 : isDetail ? 6_500_000 : 4_800_000)
    : nativeProfile === '720'
      ? (coolMode ? 2_400_000 : isDetail ? 4_800_000 : 3_600_000)
      : (coolMode ? 1_000_000 : isDetail ? 2_200_000 : 1_600_000);
  return Math.min(base, cloudCap);
}
export function thermalAdaptiveBitrate({ baseBitrate = 4_800_000, thermalLevel = 0, localRecording = false } = {}) {
  const base = Math.max(950_000, Number(baseBitrate) || 4_800_000);
  const level = Math.max(0, Number(thermalLevel) || 0);
  if (level >= 3) return Math.max(1_800_000, Math.round(base * 0.75));
  if (level >= 2 || localRecording) return Math.max(2_000_000, Math.round(base * 0.88));
  return base;
}
export function relayOrigin(value) {
  const u = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local)) || u.username || u.password || u.search || u.hash || u.pathname !== '/') throw new Error('Use the relay’s HTTPS origin only, without a path. HTTP is allowed only on localhost.');
  return u.origin;
}
export function supportedMimes(Recorder) {
  if (!Recorder?.isTypeSupported) throw new Error('This browser does not support MediaRecorder. Try current Chrome on Android or Safari on iPhone.');
  // Prefer fragmented H.264/AAC MP4 (Chrome 126+ & Safari) or VP8/Opus WebM (Android/Firefox).
  // Never pick video/webm;codecs=h264,opus: Chrome omits SPS/PPS avcC headers in live MKV chunks, producing audio-only / blank video in FFmpeg.
  const candidates = [
    // Prefer H.264 High Profile (CABAC + 8x8 transforms) hardware ASIC for crispest sports video at lowest heat
    'video/mp4;codecs=avc1.64002a,mp4a.40.2',
    'video/mp4;codecs=avc1.640029,mp4a.40.2',
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  const supported = candidates.filter(m => Recorder.isTypeSupported(m));
  if (!supported.length) throw new Error('No compatible camera encoding format is available in this browser.');
  return supported;
}
export function chooseMime(Recorder) {
  return supportedMimes(Recorder)[0];
}
export function clampZoom(value, range) {
  const min = Number(range.min), max = Number(range.max), step = Number(range.step) || 0.1;
  const v = Math.min(max, Math.max(min, Number(value) || min));
  return Number(Math.min(max, Math.max(min, min + Math.round((v - min) / step) * step)).toFixed(4));
}
export const is1080Landscape = s => Number(s.width) >= 1920 && Number(s.height) >= 1080 && Number(s.width) >= Number(s.height);
export function duration(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(v => String(v).padStart(2, '0')).join(':');
}
export function preflight({ connected, encoderReady, camera, destinations, overlay, score, resolution = '1080', now = new Date() }) {
  if (!connected) return 'Connect your cloud studio first.';
  if (!encoderReady) return 'The relay needs FFmpeg and a font. Check its setup.';
  if (!camera) return 'Open the camera to continue.';
  if (!captureReady(camera, resolution)) return `${resolution === 'auto' ? 'At least 480p native capture' : resolution + 'p native capture'} is required. Choose Auto or a supported camera resolution.`;
  if (!destinations.length) return 'Select at least one configured destination.';
  if (overlay && !score) return 'Load a scorecard, or turn off the score overlay.';
  if (score) {
    const eligibility = matchStreamEligibility(score, { now });
    if (!eligibility.allowed) return eligibility.message;
  }
  return null;
}
