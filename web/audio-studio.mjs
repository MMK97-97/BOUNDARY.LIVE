// Pro Broadcast Audio Processing Chain (100% local Web Audio API, zero external calls).
// Modes:
// - raw: untouched original microphone MediaStreamTrack (zero CPU overhead)
// - wind: 105 Hz high-pass outdoor wind-cut + soft broadcast limiter
// - commentary: 120 Hz wind-cut + 2.8 kHz voice presence boost + broadcast voice compressor

export const AUDIO_PRESETS = Object.freeze({
  raw: { id: 'raw', label: 'Raw ground audio (Unprocessed)', highPassHz: 0, presenceDb: 0, compressor: false },
  wind: { id: 'wind', label: 'Outdoor Wind-Cut (Recommended)', highPassHz: 105, presenceDb: 1.5, compressor: true, threshold: -18, ratio: 3.5 },
  commentary: { id: 'commentary', label: 'Commentary Voice Boost', highPassHz: 125, presenceDb: 4.5, compressor: true, threshold: -22, ratio: 5 }
});

export function normalizeAudioPreset(preset) {
  return Object.hasOwn(AUDIO_PRESETS, preset) ? preset : 'wind';
}

export function clampMicGain(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.5, Math.min(2.0, Math.round(n * 20) / 20));
}

export class BroadcastAudioProcessor {
  constructor({ preset = 'wind', gain = 1, env = globalThis } = {}) {
    this.preset = normalizeAudioPreset(preset);
    this.gain = clampMicGain(gain);
    this.env = env;
    this.ctx = null;
    this.source = null;
    this.highPass = null;
    this.presence = null;
    this.compressor = null;
    this.gainNode = null;
    this.destination = null;
    this.rawTracks = [];
    this.processedStream = null;
  }

  get active() {
    return Boolean(this.ctx && this.processedStream && (this.preset !== 'raw' || Math.abs(this.gain - 1) > 0.01));
  }

  applySettings() {
    const cfg = AUDIO_PRESETS[this.preset];
    if (this.highPass) {
      this.highPass.type = 'highpass';
      this.highPass.frequency.value = cfg.highPassHz || 20;
      this.highPass.Q.value = 0.707;
    }
    if (this.presence) {
      this.presence.type = 'peaking';
      this.presence.frequency.value = 2800;
      this.presence.Q.value = 1.1;
      this.presence.gain.value = cfg.presenceDb || 0;
    }
    if (this.compressor) {
      this.compressor.threshold.value = cfg.compressor ? (cfg.threshold ?? -18) : 0;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = cfg.compressor ? (cfg.ratio ?? 3.5) : 1;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.16;
    }
    if (this.gainNode) {
      this.gainNode.gain.value = this.gain;
    }
  }

  setPreset(preset) {
    this.preset = normalizeAudioPreset(preset);
    this.applySettings();
  }

  setGain(gain) {
    this.gain = clampMicGain(gain);
    this.applySettings();
  }

  attach(rawAudioTracks = []) {
    this.detach();
    const tracks = Array.isArray(rawAudioTracks) ? rawAudioTracks.filter(Boolean) : [];
    this.rawTracks = tracks;
    if (!tracks.length) return [];

    // Raw preset at unity gain passes original hardware track directly with zero overhead
    if (this.preset === 'raw' && Math.abs(this.gain - 1) < 0.01) {
      return tracks;
    }

    const Ctx = this.env.AudioContext || this.env.webkitAudioContext;
    if (!Ctx || typeof this.env.MediaStream !== 'function') return tracks;

    try {
      // Use 'playback' latencyHint so mobile CoreAudio/AAudio runs larger hardware DMA buffers (far less CPU heat & zero crackle)
      let ctx;
      try { ctx = new Ctx({ latencyHint: 'playback' }); } catch { ctx = new Ctx(); }
      const inputStream = new this.env.MediaStream([tracks[0]]);
      const source = ctx.createMediaStreamSource(inputStream);
      const highPass = ctx.createBiquadFilter();
      const presence = ctx.createBiquadFilter();
      const compressor = ctx.createDynamicsCompressor();
      const gainNode = ctx.createGain();
      const destination = ctx.createMediaStreamDestination();

      this.ctx = ctx;
      this.source = source;
      this.highPass = highPass;
      this.presence = presence;
      this.compressor = compressor;
      this.gainNode = gainNode;
      this.destination = destination;
      this.applySettings();

      source.connect(highPass);
      highPass.connect(presence);
      presence.connect(compressor);
      compressor.connect(gainNode);
      gainNode.connect(destination);

      if (ctx.state === 'suspended') ctx.resume?.().catch(() => {});
      this.processedStream = destination.stream;
      const outTracks = destination.stream?.getAudioTracks?.() || [];
      if (!outTracks.length) {
        this.detach();
        return tracks;
      }
      // Preserve mute state from raw track
      outTracks[0].enabled = tracks[0].enabled !== false;
      return outTracks;
    } catch {
      this.detach();
      return tracks;
    }
  }

  setMuted(muted) {
    for (const t of this.rawTracks) t.enabled = !muted;
    for (const t of this.processedStream?.getAudioTracks?.() || []) t.enabled = !muted;
  }

  resume() {
    if (this.ctx?.state === 'suspended') {
      this.ctx.resume?.().catch(() => {});
    }
  }

  detach() {
    try { this.source?.disconnect(); } catch {}
    try { this.highPass?.disconnect(); } catch {}
    try { this.presence?.disconnect(); } catch {}
    try { this.compressor?.disconnect(); } catch {}
    try { this.gainNode?.disconnect(); } catch {}
    try { this.ctx?.close?.(); } catch {}
    if (this.processedStream) {
      for (const t of this.processedStream.getAudioTracks?.() || []) {
        try { t.stop(); } catch {}
      }
    }
    this.ctx = null;
    this.source = null;
    this.highPass = null;
    this.presence = null;
    this.compressor = null;
    this.gainNode = null;
    this.destination = null;
    this.processedStream = null;
    this.rawTracks = [];
  }
}
