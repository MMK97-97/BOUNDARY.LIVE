// Shared source normalization. Safe in both Node and the browser; no credentials or generated match data.
const truth = v => v === true || v === 'true' || v === '1' || v === 1;
export const clean = (value, length = 80) => String(value ?? '')
  .replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"').replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, length);
const decimal = (value, label) => {
  const s = String(value ?? '').trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(s)) throw new Error(`Score feed is missing or has invalid ${label}.`);
  return s;
};
function commentaryRows(raw) {
  const rows = Array.isArray(raw) ? raw : typeof raw === 'string' && raw.trim() ? [{ text: raw }] : [];
  return rows.slice(-120).filter(v => v && typeof v === 'object').map((v, i) => ({ id: clean(v.id || `source-${i}`, 80),
    over: clean(v.over ?? v.overs, 10), text: clean(v.text ?? v.commentary ?? v.comment, 2000) })).filter(v => v.text);
}
const rows = value => Array.isArray(value) ? value.filter(p => p && typeof p === 'object' && !Array.isArray(p)).slice(0, 15) : [];
export function sourceLogo(value) {
  try { const url = new URL(String(value || ''), 'https://cricclubs.com');
    return url.protocol === 'https:' && !url.username && !url.password && /(^|\.)cricclubs\.com$/.test(url.hostname) && value ? url.href : '';
  } catch { return ''; }
}
function sourceBatter(p) { return normalPlayer({ id: p.playerID ?? p.id, name: p.playerName || p.name || `${p.firstName || ''} ${p.lastName || ''}`,
  runs: p.runsScored ?? p.runs, balls: p.ballsFaced ?? p.balls, fours: p.fours, sixes: p.sixers ?? p.sixes,
  status: p.outStringNoLink || p.status, strikeRate: p.strikeRate }); }
function sourceBowler(p) { return normalBowler({ id: p.playerID ?? p.id, name: p.playerName || p.name || `${p.firstName || ''} ${p.lastName || ''}`,
  overs: p.overs ?? p.oversBowled ?? (/^\d{1,4}$/.test(String(p.balls)) ? `${Math.floor(Number(p.balls) / 6)}.${Number(p.balls) % 6}` : ''),
  maidens: p.maidens, runs: p.runs, wickets: p.wickets, economy: p.economy }); }
function inningsCard(p) { return { id: clean(p.id, 8), team: clean(p.team, 100), bowling: clean(p.bowling, 100),
  runs: clean(p.runs, 6), wickets: clean(p.wickets, 3), overs: clean(p.overs, 6), runRate: clean(p.runRate, 10),
  batting: rows(p.batting).map(normalPlayer), bowlers: rows(p.bowlers).map(normalBowler), complete: p.complete === true,
  extras: p.extras && typeof p.extras === 'object' ? Object.fromEntries(['total', 'byes', 'legByes', 'wides', 'noBalls', 'penalty', 'text'].map(k => [k, clean(p.extras[k], k === 'text' ? 300 : 6)])) : null,
  fallOfWickets: (Array.isArray(p.fallOfWickets) ? p.fallOfWickets : []).slice(0, 20).map(v => clean(v, 1000)),
  didNotBat: (Array.isArray(p.didNotBat) ? p.didNotBat : []).slice(0, 15).map(v => clean(v, 120)) }; }
function partnership(raw) {
  if (!raw || typeof raw !== 'object' || raw.runs == null || raw.balls == null) return null;
  return { runs: clean(raw.runs, 6), balls: clean(raw.balls, 6), batters: (Array.isArray(raw.batters) ? raw.batters : []).slice(0, 2).map(p => ({ name: clean(p?.name, 40), runs: clean(p?.runs, 5), balls: clean(p?.balls, 5) })) };
}
export function validateIds(clubId, matchId) {
  if (!/^[1-9]\d{0,11}$/.test(String(clubId)) || !/^[1-9]\d{0,11}$/.test(String(matchId))) {
    throw new Error('Provide numeric Club ID and Match ID, or paste the full CricClubs scorecard URL.');
  }
  return { clubId: String(clubId), matchId: String(matchId) };
}
export function scheduledScore(ids, hint = {}, now = Date.now()) {
  ids = validateIds(ids.clubId, ids.matchId);
  const t1 = clean(hint?.team1 || hint?.batting || hint?.t1Code || 'TEAM A', 28) || 'TEAM A';
  const t2 = clean(hint?.team2 || hint?.bowling || hint?.t2Code || 'TEAM B', 28) || 'TEAM B';
  const c1 = clean(hint?.t1Code || t1, 12) || 'T1';
  const c2 = clean(hint?.t2Code || t2, 12) || 'T2';
  const date = clean(hint?.date, 60);
  return {
    batting: t1, bowling: t2, runs: '0', wickets: '0', overs: '0.0', runRate: '',
    target: '', result: '', status: 'scheduled', waitingForLive: true, balls: [],
    detail: clean(date ? `Scheduled · ${date}` : 'Waiting for CricClubs live scoring', 110),
    source: 'CricClubs · Scheduled', superOver: false,
    series: clean(hint?.series, 80), ground: clean(hint?.ground, 60),
    batters: [], bowler: null, innings: '1', requiredRate: '', totalOvers: '',
    deliveries: [], cards: { batting: [], bowling: [], complete: false },
    teams: [
      { name: t1, code: c1, logo: '', runs: '0', wickets: '0', overs: '0.0', runRate: '' },
      { name: t2, code: c2, logo: '', runs: '0', wickets: '0', overs: '0.0', runRate: '' }
    ],
    partialView: false, commentary: [], lastOut: null,
    stats: {
      toss: '', tossWon: '', playerOfMatch: '', date, umpires: '', scorer: '',
      matchType: clean(hint?.matchType, 40), dots: '', fow: '', parScore: '', isDls: false,
      requiredRuns: '', remainingOvers: '', revisedOvers: '',
      oppositeTeamSummary: '', scoreNeededText: '', partnership: null
    },
    inningsCards: [],
    ...ids, fetchedAt: now, stale: false, error: null
  };
}
export function normalizeScore(raw, ids, now = Date.now()) {
  ids = validateIds(ids.clubId, ids.matchId);
  let s;
  if (['boundary.score.v1', 'mk97.score.v1'].includes(raw?.schema)) {
    if (raw.matchId != null && String(raw.matchId) !== ids.matchId || raw.clubId != null && String(raw.clubId) !== ids.clubId) throw new Error('Score feed returned different match identifiers.');
    s = {
      batting: clean(raw.batting, 28), bowling: clean(raw.bowling, 28),
      runs: decimal(raw.runs, 'runs'), wickets: decimal(raw.wickets, 'wickets'),
      overs: decimal(raw.overs, 'overs'), runRate: clean(raw.runRate, 10),
      target: clean(raw.target, 8), result: clean(raw.result, 100),
      status: ['live', 'complete', 'break', 'scheduled'].includes(raw.status) ? raw.status : 'live',
      balls: Array.isArray(raw.balls) ? raw.balls.slice(-32).map(v => clean(v, 8)) : [],
      detail: clean(raw.detail, 110), source: 'Approved score feed',
      batters: (Array.isArray(raw.batters) ? raw.batters : []).slice(0, 2).map(normalPlayer), bowler: raw.bowler ? normalBowler(raw.bowler) : null,
      series: clean(raw.series, 120), ground: clean(raw.ground, 100),
      teams: rows(raw.teams).slice(0, 2).map(t => ({ name: clean(t.name, 100), code: clean(t.code || t.name, 12), logo: sourceLogo(t.logo), runs: clean(t.runs, 6), wickets: clean(t.wickets, 3), overs: clean(t.overs, 6), runRate: clean(t.runRate, 10) })),
      innings: clean(raw.innings || raw.batting, 40), requiredRate: clean(raw.requiredRate, 10), totalOvers: clean(raw.totalOvers, 6), superOver: truth(raw.superOver),
      cards: { batting: (Array.isArray(raw.cards?.batting) ? raw.cards.batting : []).slice(0, 15).map(normalPlayer), bowling: (Array.isArray(raw.cards?.bowling) ? raw.cards.bowling : []).slice(0, 15).map(normalBowler), complete: raw.cards?.complete === true && Array.isArray(raw.cards?.batting) && Array.isArray(raw.cards?.bowling) },
      deliveries: (Array.isArray(raw.deliveries) ? raw.deliveries : []).slice(-12).filter(d => d && typeof d === 'object').map(d => ({ id: clean(d.id, 80), batRuns: Number(d.batRuns), occurredAt: Date.parse(d.occurredAt), batterName: clean(d.batterName, 32) })).filter(d => d.id && Number.isFinite(d.occurredAt))
    };
    s.commentary = commentaryRows(raw.commentary);
    s.lastOut = raw.lastOut ? normalPlayer(raw.lastOut) : null;
    s.stats = {
      toss: clean(raw.stats?.toss, 120),
      tossWon: clean(raw.stats?.tossWon, 40),
      playerOfMatch: clean(raw.stats?.playerOfMatch, 60),
      date: clean(raw.stats?.date, 60),
      umpires: clean(raw.stats?.umpires, 120),
      scorer: clean(raw.stats?.scorer, 80),
      matchType: clean(raw.stats?.matchType, 40),
      dots: clean(raw.stats?.dots, 6),
      fow: clean(raw.stats?.fow, 500),
      parScore: clean(raw.stats?.parScore, 8),
      isDls: truth(raw.stats?.isDls),
      requiredRuns: clean(raw.stats?.requiredRuns, 8),
      remainingOvers: clean(raw.stats?.remainingOvers, 8),
      revisedOvers: clean(raw.stats?.revisedOvers, 8),
      oppositeTeamSummary: clean(raw.stats?.oppositeTeamSummary, 120),
      scoreNeededText: clean(raw.stats?.scoreNeededText, 120),
      partnership: partnership(raw.stats?.partnership)
    };
    s.inningsCards = rows(raw.inningsCards).slice(0, 4).map(inningsCard);
  } else {
    const v = raw?.values;
    if (!v || typeof v !== 'object') throw new Error('CricClubs did not return a supported score feed. Check feed access with your league.');
    if (v.matchId && String(v.matchId) !== ids.matchId) throw new Error('Score feed returned a different Match ID.');
    if (v.clubId && String(v.clubId) !== ids.clubId) throw new Error('Score feed returned a different Club ID.');
    const superOver = truth(raw.isSuperOver);
    const second = superOver ? truth(raw.isSuperOverSecondInningsStarted) : truth(raw.isSecondInningsStarted ?? v.isSecondInningsStarted);
    const bat = second ? 't2' : 't1', bowl = second ? 't1' : 't2';
    const batters = [1, 2].filter(n => v[`batsman${n}Name`]).map(n => normalPlayer({
      id: v[`batsman${n}ID`], name: v[`batsman${n}Name`], runs: v[`batsman${n}Runs`], balls: v[`batsman${n}Balls`],
      fours: v[`batsman${n}Fours`], sixes: v[`batsman${n}Sixers`],
      status: clean(v[`batsman${n}OutString`], 200) || (truth(v[`batsman${n}IsOut`]) ? 'out' : 'not out'),
      strikeRate: v[`batsman${n}StrikeRate`] ?? v[`batsman${n}SR`]
    }));
    const bowler = v.bowlerName ? normalBowler({ id: v.bowlerID, name: v.bowlerName, overs: v.bowlerOvers,
      maidens: v.bowlerMaidens, runs: v.bowlerRuns, wickets: v.bowlerWickets, economy: v.bowlerEconomy ?? v.bowlerEcon }) : null;
    const runsVal = decimal(v[`${bat}Total`], 'batting total'), wicketsVal = decimal(v[`${bat}Wickets`], 'wickets'), oversVal = decimal(v[`${bat}Overs`], 'overs');
    const preMatch = !truth(v.isMatchEnded) && !second && !superOver && runsVal === '0' && wicketsVal === '0' && /^0(?:\.0)?$/.test(oversVal) && !batters.length && !bowler && !v.toss && !(Array.isArray(raw.balls) && raw.balls.length);
    s = {
      batting: clean(v[`${bat}Code`] || v[`${bat}Name`], 28),
      bowling: clean(v[`${bowl}Code`] || v[`${bowl}Name`] || 'Opposition', 28),
      runs: runsVal, wickets: wicketsVal,
      overs: oversVal, runRate: clean(v[`${bat}RR`], 10),
      target: clean(v.revisedTarget, 8), result: clean(v.shortResult || v.result, 100),
      status: truth(v.isMatchEnded) ? 'complete' : preMatch ? 'scheduled' : 'live',
      waitingForLive: preMatch,
      balls: Array.isArray(raw.balls) ? raw.balls.slice(-32).map(b => clean(b, 8)) : [],
      detail: clean(v.customTextValue || v.showMsgForScoreNeeded || v.seriesName, 110),
      source: 'CricClubs', superOver,
      series: clean(v.seriesName, 80), ground: clean(v.groundName, 60), batters, bowler,
      innings: `${superOver ? 'SO' : ''}${second ? '2' : '1'}`, requiredRate: clean(v.RRR, 10),
      totalOvers: clean(v.totalOvers, 6), deliveries: [],
      cards: {
        batting: rows(v[`${bat}Batting`]).map(sourceBatter),
        bowling: rows(v[`${bowl}Bowling`]).map(sourceBowler),
        complete: false
      },
      teams: ['t1', 't2'].filter(t => v[`${t}Name`] && /^\d+$/.test(String(v[`${t}Total`]))).map(t => ({
        name: clean(v[`${t}Name`], 100), code: clean(v[`${t}Code`] || v[`${t}Name`], 12), logo: sourceLogo(t === 't1' ? v.firstLogo : v.secondLogo),
        runs: clean(v[`${t}Total`], 6), wickets: clean(v[`${t}Wickets`], 3), overs: clean(v[`${t}Overs`], 6), runRate: clean(v[`${t}RR`], 10)
      })),
      partialView: ![1, 42, 45, 54].includes(Number(raw.view))
    };
    const p = v.currentPartnershipMap;
    s.lastOut = v.lastOutName ? normalPlayer({ id: v.lastOutID, name: v.lastOutName, runs: v.lastOutRuns, balls: v.lastOutBalls,
      fours: v.lastOutFours, sixes: v.lastOutSixers ?? v.lastOUtSixers, status: v.lastOutString }) : null;
    s.commentary = commentaryRows(raw.comments);
    s.stats = {
      toss: clean(v.toss, 120),
      tossWon: clean(v.tossWon, 40),
      playerOfMatch: clean(v.manOfTheMatch, 60),
      date: clean(v.matchDate || v.date || v.matchDateTime || v.gameDate || v.dateStr, 60),
      umpires: clean(v.umpires || v.umpire, 120),
      scorer: clean(v.scorer, 80),
      matchType: clean(v.matchType || v.seriesType, 40),
      dots: clean(v.dots, 6),
      fow: clean(v.fow, 500),
      parScore: clean(v.parScore, 8),
      isDls: truth(v.isDls),
      requiredRuns: clean(v.requiredRuns, 8),
      remainingOvers: clean(v.remainingOvers, 8),
      revisedOvers: clean(v.revisedOvers, 8),
      oppositeTeamSummary: clean(v.showScoreMsgForOpositTeam, 120),
      scoreNeededText: clean(v.showMsgForScoreNeeded, 120),
      partnership: p ? partnership({ runs: p.partnershipTotalRuns, balls: p.partnershipTotalBalls,
        batters: [1, 2].map(n => ({ name: p[`partnershipBatsman${n}Name`], runs: p[`partnershipBatsman${n}ContributionRuns`], balls: p[`partnershipBatsman${n}ContributionBalls`] })) }) : null
    };
    s.inningsCards = ['t1', 't2'].filter(t => v[`${t}Name`] && /^\d+$/.test(String(v[`${t}Total`]))).map((t, i) => {
      const other = t === 't1' ? 't2' : 't1';
      return { id: superOver ? `SO${i + 1}` : String(i + 1), team: clean(v[`${t}Name`], 100), bowling: clean(v[`${other}Name`], 100),
        runs: clean(v[`${t}Total`], 6), wickets: clean(v[`${t}Wickets`], 3), overs: clean(v[`${t}Overs`], 6), runRate: clean(v[`${t}RR`], 10),
        batting: rows(v[`${t}Batting`]).map(sourceBatter), bowlers: rows(v[`${other}Bowling`]).map(sourceBowler), complete: false };
    });
  }
  if (!s.batting) throw new Error('Score feed has no batting team. Wait for live scoring or use an approved feed.');
  if (!/^\d+$/.test(s.runs) || !/^\d{1,6}(?:\.[0-5])?$/.test(s.overs)) throw new Error('Unsupported runs or cricket over notation.');
  if (!/^\d{1,2}$/.test(s.wickets) || Number(s.wickets) > 20) throw new Error('Unsupported wicket value.');
  return { ...s, ...ids, fetchedAt: now, stale: false, error: null };
}
function normalPlayer(p) { p ||= {}; return { id: clean(p.id, 30), name: clean(p.name, 120), runs: clean(p.runs, 5), balls: clean(p.balls, 5), fours: clean(p.fours, 4), sixes: clean(p.sixes, 4), status: clean(p.status, 200), strikeRate: clean(p.strikeRate, 8) }; }
function normalBowler(p) { p ||= {}; return { id: clean(p.id, 30), name: clean(p.name, 120), overs: clean(p.overs, 6), maidens: clean(p.maidens, 4), runs: clean(p.runs, 5), wickets: clean(p.wickets, 3), economy: clean(p.economy, 8) }; }
export function isMatchResultPublished(score) {
  if (!score || score.stale || score.status !== 'complete') return false;
  const result = clean(score.result, 100);
  if (!result || /^(?:null|undefined|none|n\/a|pending|in\s*progress|live|-+|—+)$/i.test(result)) return false;
  return true;
}

const MONTH_NAMES = Object.freeze({
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
});
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function validCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const display = `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
  return { year, month, day, iso, display };
}

export function parseMatchDate(rawDate, now = new Date()) {
  const ref = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date(now || Date.now());
  const text = clean(rawDate, 80);
  if (!text) return null;
  const low = text.toLowerCase();
  if (/\btoday\b/.test(low)) return validCalendarDate(ref.getFullYear(), ref.getMonth() + 1, ref.getDate());
  if (/\btomorrow\b/.test(low)) {
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
    return validCalendarDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  if (/\byesterday\b/.test(low)) {
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1);
    return validCalendarDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  let m = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) return validCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // US MM/DD/YYYY or MM-DD-YYYY (or 2-digit year)
  m = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const a = Number(m[1]), b = Number(m[2]);
    // Standard US MM/DD/YYYY; fall back to DD/MM/YYYY only when first number > 12
    return a > 12 && b <= 12 ? validCalendarDate(y, b, a) : validCalendarDate(y, a, b);
  }

  // Month Name + Day (+ optional Year), e.g. "Dec 5, 2026" or "Nov 12 · 09:00 AM"
  m = text.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(20\d{2}))?\b/i);
  if (m) {
    const month = MONTH_NAMES[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : ref.getFullYear();
    return validCalendarDate(year, month, day);
  }

  // Day + Month Name (+ optional Year), e.g. "05 Dec 2026"
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?(?:\s*,?\s*(20\d{2}))?\b/i);
  if (m) {
    const day = Number(m[1]);
    const month = MONTH_NAMES[m[2].toLowerCase()];
    const year = m[3] ? Number(m[3]) : ref.getFullYear();
    return validCalendarDate(year, month, day);
  }

  // Short MM/DD without year (e.g. "12/05 09:00 AM")
  m = text.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a > 12 && b <= 12 ? validCalendarDate(ref.getFullYear(), b, a) : validCalendarDate(ref.getFullYear(), a, b);
  }
  return null;
}

function formatClock12(hours, minutes) {
  const period = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${String(minutes).padStart(2, '0')} ${period}`;
}

export function parseMatchTime(rawDate) {
  const text = clean(rawDate, 100);
  if (!text) return null;
  // 12-hour clock: "09:00 AM", "2:30 pm", "9 AM", "12:15 p.m."
  let m = text.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?(?::[0-5]\d)?\s*([ap])\.?m\.?\b/i);
  if (m) {
    let hours = Number(m[1]);
    const minutes = m[2] != null ? Number(m[2]) : 0;
    const isPm = m[3].toLowerCase() === 'p';
    if (hours === 12) hours = isPm ? 12 : 0;
    else if (isPm) hours += 12;
    return { hours, minutes, display: formatClock12(hours, minutes) };
  }
  // 24-hour clock: "14:30", "09:15:00", "2026-12-16T14:30"
  m = text.match(/(?:^|[\sT·@,-])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\s*(?:UTC|GMT|EST|EDT|CST|CDT|MST|MDT|PST|PDT|IST))?(?=$|[\s·,-])/i);
  if (m) {
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    return { hours, minutes, display: formatClock12(hours, minutes) };
  }
  return null;
}

export function parseMatchDateTime(rawDate, now = new Date()) {
  const date = parseMatchDate(rawDate, now);
  if (!date) return null;
  const time = parseMatchTime(rawDate);
  if (!time) {
    return { ...date, time: null, timestampMs: null, displayWithTime: date.display };
  }
  const dt = new Date(date.year, date.month - 1, date.day, time.hours, time.minutes, 0, 0);
  return {
    ...date,
    time,
    timestampMs: dt.getTime(),
    displayWithTime: `${date.display} · ${time.display}`
  };
}

export function matchStreamEligibility(matchOrScore, { now = new Date(), preStartMinutes = 30 } = {}) {
  if (!matchOrScore || typeof matchOrScore !== 'object') {
    return {
      allowed: true, reason: 'none', code: '', matchDate: '', displayDate: '',
      matchTime: '', scheduledAtMs: null, startsInMinutes: null, timeState: 'open',
      label: '', ctaLabel: '⚡ Stream Live', message: ''
    };
  }
  const status = String(matchOrScore.status || '').toLowerCase();
  const result = clean(matchOrScore.result, 100);
  const hasFinalResult = Boolean(result && /\b(?:won by|match tied|it is a tie|abandoned|forfeited|no result|drawn?)\b/i.test(result));
  if (status === 'complete' || isMatchResultPublished(matchOrScore) || (status !== 'live' && status !== 'break' && hasFinalResult)) {
    return {
      allowed: false,
      reason: 'complete',
      code: 'MATCH_COMPLETE',
      matchDate: '',
      displayDate: '',
      matchTime: '',
      scheduledAtMs: null,
      startsInMinutes: null,
      timeState: 'complete',
      label: 'Scorecard only',
      ctaLabel: '',
      message: 'Completed matches cannot be streamed. Only the scorecard can be viewed.'
    };
  }
  const ref = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date(now || Date.now());
  const rawDate = matchOrScore.stats?.date || matchOrScore.date || '';
  const dt = parseMatchDateTime(rawDate, ref);
  const matchTime = dt?.time?.display || parseMatchTime(rawDate)?.display || '';
  const scheduledAtMs = dt?.timestampMs ?? null;
  const startsInMinutes = scheduledAtMs != null ? Math.round((scheduledAtMs - ref.getTime()) / 60000) : null;

  if (status === 'live' || status === 'break') {
    return {
      allowed: true,
      reason: 'live',
      code: '',
      matchDate: dt?.iso || '',
      displayDate: dt?.display || '',
      matchTime,
      scheduledAtMs,
      startsInMinutes,
      timeState: 'live',
      label: 'Live · Stream Ready',
      ctaLabel: '⚡ Stream Live',
      message: ''
    };
  }
  if (status === 'scheduled' && dt) {
    const today = validCalendarDate(ref.getFullYear(), ref.getMonth() + 1, ref.getDate());
    if (dt.iso === today.iso) {
      const timeReady = startsInMinutes === null || startsInMinutes <= preStartMinutes;
      const timeState = startsInMinutes === null ? 'match_day_ready' : timeReady ? 'match_time_live' : 'match_day_waiting';
      const label = matchTime
        ? (timeReady ? `Match Time · ${matchTime}` : `Match Day · ${matchTime}`)
        : 'Match Day · Ready';
      const ctaLabel = timeReady ? '⚡ 1-Click Stream' : `⚡ Auto-Stream ${matchTime}`;
      return {
        allowed: true,
        reason: 'match_day',
        code: '',
        matchDate: dt.iso,
        displayDate: dt.display,
        matchTime,
        scheduledAtMs,
        startsInMinutes,
        timeState,
        label,
        ctaLabel,
        message: ''
      };
    }
    const isPast = dt.iso < today.iso;
    return {
      allowed: false,
      reason: isPast ? 'past_match_day' : 'not_match_day',
      code: 'NOT_MATCH_DAY',
      matchDate: dt.iso,
      displayDate: dt.display,
      matchTime,
      scheduledAtMs,
      startsInMinutes,
      timeState: isPast ? 'past_match_day' : 'not_match_day',
      label: isPast ? `Match day passed (${dt.display})` : `Match day: ${dt.display}${matchTime ? ` · ${matchTime}` : ''}`,
      ctaLabel: '',
      message: `Matches can only be streamed on match day (${dt.displayWithTime}).`
    };
  }
  return {
    allowed: true,
    reason: status === 'scheduled' ? 'scheduled_no_date' : 'open',
    code: '',
    matchDate: dt?.iso || '',
    displayDate: dt?.display || '',
    matchTime,
    scheduledAtMs,
    startsInMinutes,
    timeState: status === 'scheduled' ? 'match_day_ready' : 'open',
    label: status === 'scheduled' ? (matchTime ? `Match Day · ${matchTime}` : 'Match Day') : '',
    ctaLabel: status === 'scheduled' ? '⚡ 1-Click Stream' : '⚡ Stream Live',
    message: ''
  };
}
export function scoreLines(score, now = Date.now()) {
  if (!score) return ['MK97  |  CRICKET', 'Waiting for score feed'];
  const delayed = score.stale || now - score.fetchedAt > 30000;
  if (score.status === 'scheduled') {
    const first = `${score.batting}  v  ${score.bowling}`;
    const status = delayed ? 'SCORE DELAYED' : 'MATCH SCHEDULED';
    const info = score.stats?.date || score.detail || 'Waiting for live score';
    return [clean(first, 95), clean(`${status}  |  ${info}  |  ${score.source}`, 120)];
  }
  const first = `${score.batting}  ${score.runs}/${score.wickets}    ${score.overs} ov${score.runRate ? `   CRR ${score.runRate}` : ''}`;
  const status = delayed ? 'SCORE DELAYED' : score.status === 'complete' ? 'MATCH COMPLETE' : score.superOver ? 'SUPER OVER' : 'LIVE SCORE';
  const shortName = name => name.length > 18 ? name.slice(0, 17) + '…' : name;
  const players = score.batters?.map(p => `${shortName(p.name)} ${p.runs}(${p.balls})`).join('  ·  ');
  const detail = score.result || players || score.detail || (score.target ? `Target ${score.target}` : score.bowling === 'Opposition' ? '' : `v ${score.bowling}`);
  return [clean(first, 95), clean(`${status}  |  ${detail ? `${detail}  |  ` : ''}${score.source}`, 120)];
}
