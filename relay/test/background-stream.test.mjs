import test from 'node:test';
import assert from 'node:assert/strict';
import { createSilentWavBytes, createBackgroundKeeper } from '../../web/background-stream.mjs';

test('createSilentWavBytes generates a valid near-silent 8-bit PCM WAV header and payload', () => {
  const wav = createSilentWavBytes(8000, 1);
  assert.equal(wav.length, 44 + 8000);
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString('ascii'), 'RIFF');
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString('ascii'), 'WAVE');
  assert.equal(Buffer.from(wav.subarray(36, 40)).toString('ascii'), 'data');
  for (let i = 44; i < wav.length; i++) {
    assert.ok(wav[i] === 0x80 || wav[i] === 0x81, 'PCM samples must stay silent/sub-audible');
  }
});

test('createBackgroundKeeper coordinates worker heartbeat, Web Lock, Media Session, silent audio and PiP lifecycle', async () => {
  const events = [];
  let lockResolved = false;
  const listeners = new Map();
  let pipElement = null;
  let audioPaused = true;
  let revokedUrl = '';
  const actionHandlers = new Map();

  class FakeWorker {
    constructor(url) {
      this.url = url;
      events.push(['worker:new', url]);
    }
    postMessage(msg) {
      events.push(['worker:post', msg.type]);
      if (msg.type === 'start' && this.onmessage) {
        this.onmessage({ data: { type: 'tick', at: Date.now() } });
      }
    }
    terminate() {
      events.push(['worker:terminate']);
    }
  }

  class FakeMediaMetadata {
    constructor(init) { Object.assign(this, init); }
  }

  const videoEl = {
    hidden: false,
    paused: false,
    disablePictureInPicture: true,
    play: async () => { videoEl.paused = false; },
    requestPictureInPicture: async () => { pipElement = videoEl; listeners.get('enterpictureinpicture')?.(); },
    addEventListener: (name, fn) => listeners.set(name, fn)
  };

  const audioMock = {
    src: '',
    loop: false,
    volume: 1,
    playsInline: false,
    get paused() { return audioPaused; },
    setAttribute() {},
    removeAttribute(attr) { if (attr === 'src') this.src = ''; },
    load() {},
    play: async () => { audioPaused = false; events.push(['audio:play']); },
    pause: () => { audioPaused = true; events.push(['audio:pause']); }
  };

  const env = {
    Worker: FakeWorker,
    Blob,
    MediaMetadata: FakeMediaMetadata,
    URL: {
      createObjectURL: () => 'blob:mk97-silence',
      revokeObjectURL: u => { revokedUrl = u; }
    },
    setInterval,
    clearInterval,
    document: {
      pictureInPictureEnabled: true,
      get pictureInPictureElement() { return pipElement; },
      exitPictureInPicture: async () => { pipElement = null; listeners.get('leavepictureinpicture')?.(); },
      createElement: tag => { assert.equal(tag, 'audio'); return audioMock; }
    },
    navigator: {
      locks: {
        request: (name, cb) => {
          events.push(['lock:acquire', name]);
          return Promise.resolve(cb()).then(() => { lockResolved = true; events.push(['lock:release', name]); });
        }
      },
      mediaSession: {
        metadata: null,
        playbackState: 'none',
        setActionHandler: (action, fn) => actionHandlers.set(action, fn)
      }
    }
  };

  let ticks = 0;
  let pipStates = [];
  const keeper = createBackgroundKeeper({
    videoEl,
    onTick: () => { ticks++; },
    onPiPChange: state => pipStates.push(state),
    getMetadata: () => ({ title: 'ICAT 142/3 (16.2 ov)', artist: 'ICAT vs RBCC · MK97 Live' }),
    env
  });

  assert.equal(keeper.isPiPSupported(), true);
  assert.equal(keeper.isPiPActive(), false);

  keeper.primeAudio();
  assert.equal(audioMock.src, 'blob:mk97-silence');
  assert.equal(audioPaused, false);

  keeper.start({ intervalMs: 4000 });
  assert.equal(keeper.active, true);
  assert.equal(keeper.usingWorker, true);
  assert.equal(videoEl.disablePictureInPicture, false);
  assert.equal(ticks, 1);
  assert.equal(env.navigator.mediaSession.playbackState, 'playing');
  assert.equal(env.navigator.mediaSession.metadata.title, 'ICAT 142/3 (16.2 ov)');
  assert.equal(typeof actionHandlers.get('enterpictureinpicture'), 'function');

  // Auto-PiP action handler opens Picture-in-Picture
  actionHandlers.get('enterpictureinpicture')();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(keeper.isPiPActive(), true);
  assert.ok(pipStates.includes(true));

  // Stopping cleans up worker, Web Lock, audio blob URL, Media Session and PiP
  keeper.stop({ closePiP: true });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(keeper.active, false);
  assert.equal(keeper.usingWorker, false);
  assert.equal(lockResolved, true);
  assert.equal(audioPaused, true);
  assert.equal(revokedUrl, 'blob:mk97-silence');
  assert.equal(env.navigator.mediaSession.playbackState, 'none');
  assert.equal(actionHandlers.get('enterpictureinpicture'), null);
  assert.equal(keeper.isPiPActive(), false);
});

test('createBackgroundKeeper falls back cleanly to setInterval when Worker is unavailable', async () => {
  let ticks = 0;
  let cleared = false;
  const env = {
    setInterval: fn => { fn(); return 42; },
    clearInterval: id => { if (id === 42) cleared = true; }
  };
  const keeper = createBackgroundKeeper({ onTick: () => { ticks++; }, env });
  keeper.start({ intervalMs: 4000 });
  assert.equal(keeper.usingWorker, false);
  assert.equal(ticks, 1);
  keeper.stop();
  assert.equal(cleared, true);
});
