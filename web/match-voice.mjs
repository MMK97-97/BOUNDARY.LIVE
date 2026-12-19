// Optional Live Broadcast Stadium Audio Chimes & Hands-Free Voice Announcer.
// Pure Web Audio API tone synthesis + optional Web Speech API callouts.
// Strictly OFF by default until user enables; never fires on historic/completed matches.

const MODES = ['off', 'chimes', 'voice'];

/**
 * Compare two sequential live score snapshots from the SAME match and return
 * the highest-priority live event to announce (or null if none).
 */
export function inspectLiveTransition(prev, next) {
  if (!prev || !next) return null;
  if (String(prev.clubId) !== String(next.clubId) || String(prev.matchId) !== String(next.matchId)) return null;
  if (prev.status === 'complete') return null;

  // Match finished live transition
  if (next.status === 'complete' && next.result) {
    return { kind: 'result', text: `Match complete. ${next.result}` };
  }
  if (next.status !== 'live') return null;
  if (String(prev.innings) !== String(next.innings)) {
    return { kind: 'innings', text: `Innings update. ${next.batting} batting now.` };
  }

  const prevW = Number(prev.wickets);
  const nextW = Number(next.wickets);
  const prevR = Number(prev.runs);
  const nextR = Number(next.runs);

  // 1. Wicket fell
  if (Number.isFinite(prevW) && Number.isFinite(nextW) && nextW > prevW) {
    const outName = next.lastOut?.name ? `${next.lastOut.name} is out` : 'Wicket down';
    return { kind: 'wicket', text: `Wicket! ${outName}. ${next.batting} ${next.runs} for ${next.wickets}.` };
  }

  // 2. Player 50 or 100 milestone
  for (const nb of next.batters || []) {
    if (!nb?.name) continue;
    const nr = Number(nb.runs);
    if (!Number.isFinite(nr)) continue;
    const pb = (prev.batters || []).find(b => (b.id && nb.id && String(b.id) === String(nb.id)) || b.name === nb.name);
    const pr = pb ? Number(pb.runs) : NaN;
    if (Number.isFinite(pr)) {
      if (pr < 100 && nr >= 100) return { kind: 'milestone', text: `Century! ${nb.name} reaches ${nr} runs!` };
      if (pr < 50 && nr >= 50) return { kind: 'milestone', text: `Fifty! ${nb.name} reaches ${nr} runs!` };
    }
  }

  // 3. Six or Four scored
  if (Number.isFinite(prevR) && Number.isFinite(nextR) && nextR > prevR) {
    const delta = nextR - prevR;
    const lastBall = String((next.balls || []).slice(-1)[0] || '').toUpperCase();
    const striker = next.batters?.[0]?.name || next.batting || '';
    if (delta >= 6 || lastBall === '6' || /^6[A-Z]/.test(lastBall)) {
      return { kind: 'six', text: `Six! ${striker ? `${striker}, ` : ''}${next.batting} ${next.runs} for ${next.wickets}.` };
    }
    if (delta === 4 || lastBall === '4' || /^4[A-Z]/.test(lastBall)) {
      return { kind: 'four', text: `Four! ${striker ? `${striker}, ` : ''}${next.batting} ${next.runs} for ${next.wickets}.` };
    }
  }
  return null;
}

export function createMatchAnnouncer({ storage = null, audioCtxFactory = null, speech = null } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  let mode = 'off';
  let ctx = null;
  let lastScore = null;
  let lastAnnouncedKey = '';

  try {
    const saved = store?.getItem?.('mk97.audioAlerts');
    if (MODES.includes(saved)) mode = saved;
  } catch {}

  function setMode(next) {
    if (!MODES.includes(next)) return mode;
    mode = next;
    try { store?.setItem?.('mk97.audioAlerts', mode); } catch {}
    if (mode !== 'off') playChime('ready');
    return mode;
  }

  function cycleMode() {
    const idx = MODES.indexOf(mode);
    return setMode(MODES[(idx + 1) % MODES.length]);
  }

  function ensureAudio() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
      return ctx;
    }
    try {
      const Ctor = audioCtxFactory || (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null);
      if (Ctor) ctx = typeof audioCtxFactory === 'function' ? audioCtxFactory() : new Ctor();
    } catch {}
    return ctx;
  }

  function playChime(kind) {
    const ac = ensureAudio();
    if (!ac || typeof ac.createOscillator !== 'function') return false;
    const patterns = {
      ready: [[587.3, 0, 0.08], [880, 0.09, 0.11]],
      four: [[523.3, 0, 0.09], [659.3, 0.10, 0.12]],
      six: [[523.3, 0, 0.08], [659.3, 0.09, 0.08], [784.0, 0.18, 0.18]],
      wicket: [[392.0, 0, 0.13], [293.7, 0.14, 0.22]],
      milestone: [[523.3, 0, 0.08], [659.3, 0.09, 0.08], [784.0, 0.18, 0.08], [1046.5, 0.27, 0.22]],
      result: [[523.3, 0, 0.10], [659.3, 0.11, 0.10], [784.0, 0.22, 0.22]],
      innings: [[440, 0, 0.10], [554.4, 0.12, 0.14]]
    };
    const notes = patterns[kind] || patterns.ready;
    const t0 = ac.currentTime || 0;
    try {
      for (const [freq, delay, dur] of notes) {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = kind === 'wicket' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t0 + delay);
        gain.gain.setValueAtTime(0.0001, t0 + delay);
        gain.gain.exponentialRampToValueAtTime(0.14, t0 + delay + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + dur);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(t0 + delay);
        osc.stop(t0 + delay + dur + 0.02);
      }
      return true;
    } catch { return false; }
  }

  function speak(text) {
    const synth = speech || (typeof window !== 'undefined' ? window.speechSynthesis : null);
    if (!synth || typeof synth.speak !== 'function' || !text) return false;
    try {
      synth.cancel?.();
      const Utter = typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null;
      const u = Utter ? new Utter(text) : { text };
      u.rate = 1.04;
      u.pitch = 1.0;
      synth.speak(u);
      return true;
    } catch { return false; }
  }

  function handleScore(score) {
    const prev = lastScore;
    lastScore = score;
    if (mode === 'off' || !prev || !score) return null;
    const ev = inspectLiveTransition(prev, score);
    if (!ev) return null;
    const dedupKey = `${score.clubId}:${score.matchId}:${score.innings}:${score.runs}:${score.wickets}:${ev.kind}`;
    if (dedupKey === lastAnnouncedKey) return null;
    lastAnnouncedKey = dedupKey;
    playChime(ev.kind);
    if (mode === 'voice') speak(ev.text);
    return ev;
  }

  return {
    getMode: () => mode,
    setMode,
    cycleMode,
    playChime,
    handleScore
  };
}
