import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { CricketEvents, FPS } from './events.mjs';
import { GraphicRenderer } from './graphics.mjs';

// A single encoder reads the original camera/audio plus transparent graphics.
// No camera frames, PCM history, highlights or exports are retained.
export function liveProgramArgs({ mimeType = 'video/mp4', bitrateKbps = 6000, width = 1920, height = 1080, preset = 'veryfast', framing = 'fit', fps = 30, graphicFps = 30, threads = 2, filterThreads = 1, audioBitrateKbps = 128 } = {}) {
  if (!['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'].includes(preset)) preset = 'veryfast';
  const outFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
  const gFps = Math.max(1, Math.min(30, Math.round(Number(graphicFps) || 30)));
  const gop = outFps * 2;
  const encThreads = Math.max(1, Math.min(4, Math.round(Number(threads) || 2)));
  const fltThreads = Math.max(1, Math.min(2, Math.round(Number(filterThreads) || 1)));
  const audioKbps = Math.max(64, Math.min(192, Math.round(Number(audioBitrateKbps) || 128)));
  // Use fast_bilinear for ultrafast cloud encoding to prevent CPU bottlenecks; lanczos for multi-core self-hosted presets.
  const scaleFlags = preset === 'ultrafast' ? 'fast_bilinear' : preset === 'superfast' ? 'bilinear' : 'lanczos';
  const cameraFilter = framing === 'fill'
    ? `scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=${scaleFlags},crop=${width}:${height}`
    : `scale=w=min(iw\\,${width}):h=min(ih\\,${height}):force_original_aspect_ratio=decrease:force_divisible_by=2:flags=${scaleFlags},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;
  return ['-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:2',
    '-protocol_whitelist', 'pipe', '-probesize', '1000000', '-analyzeduration', '500000',
    '-f', mimeType.toLowerCase().startsWith('video/webm') ? 'matroska' : 'mov', '-i', 'pipe:0',
    '-thread_queue_size', '16', '-probesize', '32', '-analyzeduration', '1', '-f', 'image2pipe', '-framerate', String(gFps), '-c:v', 'png', '-i', 'pipe:3',
    '-filter_complex', `[0:v]setpts=PTS-STARTPTS,${cameraFilter},setsar=1,fps=${outFps}[cam];[cam][1:v]overlay=shortest=1:format=auto,format=yuv420p[out]`,
    '-map', '[out]', '-map', '0:a:0?', '-c:v', 'libx264', '-threads', String(encThreads), '-filter_complex_threads', String(fltThreads), '-preset', preset, '-tune', 'zerolatency',
    ...(preset === 'ultrafast' ? [] : ['-profile:v', 'high']), '-level:v', '4.1', '-pix_fmt', 'yuv420p', '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0',
    '-b:v', `${bitrateKbps}k`, '-maxrate', `${bitrateKbps}k`, '-minrate', `${bitrateKbps}k`, '-bufsize', `${bitrateKbps * 2}k`,
    '-x264-params', 'nal-hrd=cbr:force-cfr=1', '-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ar', '44100', '-ac', '2', '-af', 'aresample=async=1000:first_pts=0',
    '-max_muxing_queue_size', '1024', '-shortest', '-flvflags', 'no_duration_filesize', '-flush_packets', '1', '-f', 'flv', 'pipe:1'];
}
export class LiveProgram extends EventEmitter {
  constructor({ binary, font, dir, mimeType, options, bitrateKbps, score, overlay = true, overlayStyle = 'gold', ticker = '', stingers = true, width = 1920, height = 1080, realtime = true, preset, framing, fps = 30, graphicFps = 30, threads = 2, filterThreads = 1, audioBitrateKbps = 128 }) {
    super(); this.options = options; this.stingers = stingers !== false; this.renderer = new GraphicRenderer(font, { width, height }, overlayStyle, ticker); this.detector = new CricketEvents();
    this.score = score; this.showOverlay = overlay; this.queue = []; this.current = null; this.outputFrames = 0;
    this.graphicFps = Math.max(1, Math.min(30, Math.round(Number(graphicFps) || FPS)));
    this.eventFrames = Math.max(1, Math.round(2 * this.graphicFps));
    this.startedAt = null; this.realtime = realtime; this.blocked = false; this.closing = false; this.dead = false;
    if (score) this.detector.update(score);
    this.encoder = spawn(binary, liveProgramArgs({ mimeType, bitrateKbps, width, height, preset, framing, fps, graphicFps: this.graphicFps, threads, filterThreads, audioBitrateKbps }), { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    this.encoder.on('error', () => this.fail('The live encoder could not start.'));
    this.encoder.stdin.on('error', () => {}); this.encoder.stdio[3].on('error', () => {});
    this.encoder.on('close', () => this.dispose());
    this.timer = setInterval(() => { try { this.pump(); } catch { this.fail('Live graphics could not be processed. Reconnect and try again.'); } }, 16);
  }
  startFrames() { if (this.startedAt === null) this.startedAt = Date.now(); }
  fail(message) { if (this.dead) return; this.emit('failure', message); this.stop(false); }
  setScore(score) {
    if (score && this.score && (score.clubId !== this.score.clubId || score.matchId !== this.score.matchId || score.innings !== this.score.innings || score.batting !== this.score.batting)) {
      this.queue = []; this.current = null; this.emit('graphic', null);
    }
    const events = this.detector.update(score); this.score = score;
    for (const event of events) {
      if (['team', 'player'].includes(event.type) && this.options.milestones) this.enqueue({ ...event, frames: this.eventFrames });
      if (event.type === 'over' && this.options.cards) { this.enqueue({ ...event, type: 'batting', frames: this.eventFrames }); this.enqueue({ ...event, type: 'bowling', frames: this.eventFrames }); }
    }
    if (this.stingers && Array.isArray(this.detector.lastMoments)) {
      for (const moment of this.detector.lastMoments) this.enqueue({ ...moment, frames: this.eventFrames });
    }
  }
  enqueue(event) {
    if (!['team', 'player', 'batting', 'bowling', 'summary', 'four', 'six', 'wicket', 'banner'].includes(event.type) || this.queue.length >= 12 || this.closing) return false;
    const frames = Math.max(this.eventFrames, Math.min(this.graphicFps * 6, Math.round(Number(event.frames) || this.eventFrames)));
    this.queue.push({ ...event, frames, queuedAt: Date.now() }); return true;
  }
  banner(title, subtitle = '') {
    const cleanTitle = String(title ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 48);
    if (!cleanTitle) throw new Error('Enter a banner message first.');
    const cleanSub = String(subtitle ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 68);
    return this.enqueue({
      type: 'banner',
      id: `banner:${randomBytes(6).toString('hex')}`,
      title: cleanTitle,
      subtitle: cleanSub,
      frames: Math.max(this.eventFrames, Math.round(4 * this.graphicFps))
    });
  }
  cards(kind) {
    if (!['batting', 'bowling', 'summary', 'four', 'six', 'wicket'].includes(kind) || !this.score) throw new Error('Load a scorecard first.');
    const cards = this.detector.cards(this.score);
    if (['four', 'six', 'wicket'].includes(kind)) {
      const target = kind === 'wicket' ? (this.score.lastOut || this.score.batters?.[0]) : this.score.batters?.[0];
      const title = target?.name || this.score.batting || kind.toUpperCase();
      const subtitle = target ? `${target.name}${target.runs != null ? ` ${target.runs}(${target.balls ?? '—'})` : ''}` : `${this.score.batting || ''} ${this.score.runs ?? '—'}/${this.score.wickets ?? '—'}`;
      return this.enqueue({ type: kind, id: `manual:${randomBytes(6).toString('hex')}`, title, subtitle, milestone: kind === 'wicket' ? Number(this.score.wickets) || '' : kind === 'six' ? 6 : 4 });
    }
    return this.enqueue({ type: kind, id: `manual:${randomBytes(6).toString('hex')}`, over: Math.floor(Number(this.score.overs)), cards });
  }
  snapshot() { return { cards: this.score ? this.detector.cards(this.score) : null, current: this.current ? { type: this.current.type, remaining: Math.max(0, ((this.current.frames || this.eventFrames) - this.current.position) / this.graphicFps) } : null }; }
  pump() {
    if (this.dead || this.startedAt === null || this.blocked || this.encoder.stdio[3].destroyed) return;
    const target = this.realtime ? Math.floor((Date.now() - this.startedAt) * this.graphicFps / 1000) : this.outputFrames + 3;
    for (let i = 0; i < 4 && this.outputFrames <= target && !this.blocked; i++) {
      if (!this.current && !this.closing) {
        while (this.queue.length) { const job = this.queue.shift(); if (Date.now() - job.queuedAt > 30000) continue; this.current = { ...job, position: 0 }; break; }
      }
      const png = this.renderer.frame(this.score, this.current, this.showOverlay);
      const limit = this.current ? (this.current.frames || this.eventFrames) : this.eventFrames;
      if (this.current?.position === 0) this.emit('graphic', { type: this.current.type, duration: Math.max(1, Math.round(limit / this.graphicFps)), png: png.toString('base64') });
      if (!this.encoder.stdio[3].write(png)) { this.blocked = true; this.encoder.stdio[3].once('drain', () => { this.blocked = false; }); }
      this.outputFrames++;
      if (this.current && ++this.current.position >= limit) { this.current = null; this.emit('graphic', null); }
    }
  }
  stop(graceful) {
    if (this.dead) return;
    this.closing = true; this.queue = []; this.current = null;
    if (graceful) { if (!this.encoder.stdin.destroyed) this.encoder.stdin.end(); }
    else {
      this.dispose();
      for (const stream of this.encoder.stdio) if (stream && !stream.destroyed) stream.destroy();
      this.encoder.kill(); const timer = setTimeout(() => { if (this.encoder.exitCode === null) this.encoder.kill('SIGKILL'); }, 500); timer.unref();
    }
  }
  dispose() { this.dead = true; clearInterval(this.timer); this.queue = []; this.current = null; this.renderer.cache.clear(); }
}
