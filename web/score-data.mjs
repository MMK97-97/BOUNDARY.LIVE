// Shared source normalization. Safe in both Node and the browser; no credentials or generated match data.
const truth = v => v === true || v === 'true' || v === '1' || v === 1;
const decodeEntities = s => s
  .replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
  .replace(/&#(\d{1,6});/g, (_, dec) => { const cp = Number(dec); return cp >= 32 && cp <= 0x10ffff && cp !== 60 && cp !== 62 ? String.fromCodePoint(cp) : ''; })
  .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => { const cp = parseInt(hex, 16); return cp >= 32 && cp <= 0x10ffff && cp !== 60 && cp !== 62 ? String.fromCodePoint(cp) : ''; });
export const clean = (value, length = 80) => decodeEntities(String(value ?? '').replace(/<[^>]*>/g, ''))
  .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, length);
const cleanRate = value => { const r = clean(value, 10); return /^\d+(?:\.\d{1,2})?$/.test(r) ? r : ''; };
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
export function sourceYoutubeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const normalized = raw.startsWith('//') ? 'https:' + raw : raw;
    const url = new URL(normalized);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    if (!['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return '';
    const embedMatch = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{6,20})$/);
    if (embedMatch) return `https://www.youtube.com/watch?v=${embedMatch[1]}`;
    return url.href;
  } catch { return ''; }
}
function sourceBatter(p) { return normalPlayer({ id: p.playerID ?? p.id, name: p.playerName || p.name || `${p.firstName || ''} ${p.lastName || ''}`,
  firstName: p.firstName, lastName: p.lastName, nickName: p.nickName,
  profileImage: p.profilepic_file_path || p.profileImage,
  runs: p.runsScored ?? p.runs, balls: p.ballsFaced ?? p.balls, fours: p.fours, sixes: p.sixers ?? p.sixes,
  dots: p.dots ?? p.dotBalls, minutes: p.minutes, isCaptain: p.isCaptain, isWicketKeeper: p.isWicketKeeper,
  dismissalKind: p.dismissalKind, bowlerName: p.bowlerName, fielderName: p.fielderName,
  status: p.outStringNoLink || p.status, strikeRate: p.strikeRate }); }
function sourceBowler(p) { return normalBowler({ id: p.playerID ?? p.id, name: p.playerName || p.name || `${p.firstName || ''} ${p.lastName || ''}`,
  firstName: p.firstName, lastName: p.lastName, nickName: p.nickName,
  profileImage: p.profilepic_file_path || p.profileImage,
  overs: p.overs ?? p.oversBowled ?? (/^\d{1,4}$/.test(String(p.balls)) ? `${Math.floor(Number(p.balls) / 6)}.${Number(p.balls) % 6}` : ''),
  maidens: p.maidens, runs: p.runs, wickets: p.wickets, economy: p.economy,
  dots: p.dots ?? p.dotBalls, wides: p.wides, noBalls: p.noBalls, fours: p.fours, sixes: p.sixes }); }
function fowItem(v) {
  if (!v || typeof v !== 'object') return null;
  const wicket = clean(v.wicket, 4), runs = clean(v.runs, 6), over = clean(v.over, 8), batter = clean(v.batter, 120);
  if (!wicket && !runs && !batter) return null;
  return { wicket, runs, over, batter };
}
function partnershipEntry(v) {
  if (!v || typeof v !== 'object') return null;
  const runs = clean(v.runs, 6), balls = clean(v.balls, 6);
  if (runs === '' && !v.batter1 && !v.batter2) return null;
  return {
    wicket: clean(v.wicket, 8),
    runs,
    balls,
    batter1: clean(v.batter1, 80),
    batter2: clean(v.batter2, 80),
    ...(v.batter1Runs != null && v.batter1Runs !== '' ? { batter1Runs: clean(v.batter1Runs, 5) } : {}),
    ...(v.batter1Balls != null && v.batter1Balls !== '' ? { batter1Balls: clean(v.batter1Balls, 5) } : {}),
    ...(v.batter2Runs != null && v.batter2Runs !== '' ? { batter2Runs: clean(v.batter2Runs, 5) } : {}),
    ...(v.batter2Balls != null && v.batter2Balls !== '' ? { batter2Balls: clean(v.batter2Balls, 5) } : {}),
    ...(v.derivedFromFow ? { derivedFromFow: true } : {})
  };
}
function overSummaryEntry(v) {
  if (!v || typeof v !== 'object') return null;
  const over = clean(v.over, 8);
  if (!over) return null;
  return {
    over,
    runs: clean(v.runs, 5),
    wickets: clean(v.wickets, 3),
    ...(v.cumulativeRuns != null && v.cumulativeRuns !== '' ? { cumulativeRuns: clean(v.cumulativeRuns, 6) } : {}),
    ...(v.cumulativeWickets != null && v.cumulativeWickets !== '' ? { cumulativeWickets: clean(v.cumulativeWickets, 3) } : {}),
    ...(v.bowler ? { bowler: clean(v.bowler, 80) } : {}),
    ...(Array.isArray(v.balls) ? { balls: v.balls.slice(0, 16).map(b => clean(b, 10)).filter(Boolean) } : {})
  };
}
function ballByBallRow(v, i) {
  if (!v || typeof v !== 'object') return null;
  const text = clean(v.text ?? v.commentary ?? v.comment, 1000);
  const over = clean(v.over, 10);
  if (!text && !over) return null;
  return {
    id: clean(v.id || `b-${i}`, 80),
    ...(v.innings ? { innings: clean(v.innings, 8) } : {}),
    over,
    ...(v.ball != null && v.ball !== '' ? { ball: clean(v.ball, 4) } : {}),
    ...(v.bowler ? { bowler: clean(v.bowler, 80) } : {}),
    ...(v.batter ? { batter: clean(v.batter, 80) } : {}),
    ...(v.runs != null && v.runs !== '' ? { runs: clean(v.runs, 4) } : {}),
    ...(v.isFour ? { isFour: true } : {}),
    ...(v.isSix ? { isSix: true } : {}),
    ...(v.isWicket ? { isWicket: true } : {}),
    ...(v.extraType ? { extraType: clean(v.extraType, 16) } : {}),
    ...(v.extraRuns != null && v.extraRuns !== '' ? { extraRuns: clean(v.extraRuns, 4) } : {}),
    text
  };
}
function squadEntry(s) {
  if (!s || typeof s !== 'object') return null;
  const team = clean(s.team, 100);
  if (!team) return null;
  const players = (Array.isArray(s.players) ? s.players : []).slice(0, 25).filter(p => p && typeof p === 'object').map(p => ({
    id: clean(p.id, 30),
    name: clean(p.name, 120),
    ...(p.role ? { role: clean(p.role, 40) } : {}),
    ...(p.isCaptain ? { isCaptain: true } : {}),
    ...(p.isWicketKeeper ? { isWicketKeeper: true } : {}),
    ...(p.played === false ? { played: false } : p.played === true ? { played: true } : {})
  })).filter(p => p.name);
  return { team, ...(s.teamId ? { teamId: clean(s.teamId, 20) } : {}), players };
}
function inningsCard(p) {
  const fowList = (Array.isArray(p.fallOfWicketsList) ? p.fallOfWicketsList : []).slice(0, 20).map(fowItem).filter(Boolean);
  const partnerships = (Array.isArray(p.partnerships) ? p.partnerships : []).slice(0, 20).map(partnershipEntry).filter(Boolean);
  const overSummary = (Array.isArray(p.overSummary) ? p.overSummary : []).slice(0, 120).map(overSummaryEntry).filter(Boolean);
  return { id: clean(p.id, 8), team: clean(p.team, 100), bowling: clean(p.bowling, 100),
    runs: clean(p.runs, 6), wickets: clean(p.wickets, 3), overs: clean(p.overs, 6), runRate: cleanRate(p.runRate),
    batting: rows(p.batting).map(normalPlayer), bowlers: rows(p.bowlers).map(normalBowler), complete: p.complete === true,
    extras: p.extras && typeof p.extras === 'object' ? Object.fromEntries(['total', 'byes', 'legByes', 'wides', 'noBalls', 'penalty', 'text'].map(k => [k, clean(p.extras[k], k === 'text' ? 300 : 6)])) : null,
    fallOfWickets: (Array.isArray(p.fallOfWickets) ? p.fallOfWickets : []).slice(0, 20).map(v => clean(v, 1000)),
    didNotBat: (Array.isArray(p.didNotBat) ? p.didNotBat : []).slice(0, 15).map(v => clean(v, 120)),
    ...(fowList.length ? { fallOfWicketsList: fowList } : {}),
    ...(partnerships.length ? { partnerships } : {}),
    ...(overSummary.length ? { overSummary } : {}),
    ...(p.analytics && typeof p.analytics === 'object' ? { analytics: {
      totalFours: Number(p.analytics.totalFours) || 0,
      totalSixes: Number(p.analytics.totalSixes) || 0,
      boundaryRuns: Number(p.analytics.boundaryRuns) || 0,
      boundaryPct: Number(p.analytics.boundaryPct) || 0,
      extrasRuns: Number(p.analytics.extrasRuns) || 0,
      ...(p.analytics.topBatter ? { topBatter: clean(p.analytics.topBatter, 120) } : {}),
      ...(p.analytics.topBowler ? { topBowler: clean(p.analytics.topBowler, 120) } : {})
    } } : {}) };
}
function partnership(raw) {
  if (!raw || typeof raw !== 'object' || raw.runs == null || raw.balls == null) return null;
  return {
    runs: clean(raw.runs, 6),
    balls: clean(raw.balls, 6),
    ...(raw.teamId ? { teamId: clean(raw.teamId, 20) } : {}),
    batters: (Array.isArray(raw.batters) ? raw.batters : []).slice(0, 2).map(p => ({
      ...(p?.id ? { id: clean(p.id, 30) } : {}),
      name: clean(p?.name, 80),
      runs: clean(p?.runs, 5),
      balls: clean(p?.balls, 5),
      ...(p?.totalRuns != null && p?.totalRuns !== '' ? { totalRuns: clean(p.totalRuns, 5) } : {}),
      ...(p?.totalBalls != null && p?.totalBalls !== '' ? { totalBalls: clean(p.totalBalls, 5) } : {}),
      ...(sourceLogo(p?.profileImage) ? { profileImage: sourceLogo(p.profileImage) } : {})
    }))
  };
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
      overs: decimal(raw.overs, 'overs'), runRate: cleanRate(raw.runRate),
      target: clean(raw.target, 8), result: clean(raw.result, 100),
      status: ['live', 'complete', 'break', 'scheduled'].includes(raw.status) ? raw.status : 'live',
      balls: Array.isArray(raw.balls) ? raw.balls.slice(-32).map(v => clean(v, 8)) : [],
      detail: clean(raw.detail, 110), source: 'Approved score feed',
      batters: (Array.isArray(raw.batters) ? raw.batters : []).slice(0, 2).map(normalPlayer), bowler: raw.bowler ? normalBowler(raw.bowler) : null,
      series: clean(raw.series, 120), ground: clean(raw.ground, 100),
      teams: rows(raw.teams).slice(0, 2).map(t => ({ ...(t.id ? { id: clean(t.id, 20) } : {}), name: clean(t.name, 100), code: clean(t.code || t.name, 12), logo: sourceLogo(t.logo), runs: clean(t.runs, 6), wickets: clean(t.wickets, 3), overs: clean(t.overs, 6), runRate: cleanRate(t.runRate) })),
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
      umpire1: clean(raw.stats?.umpire1, 60),
      umpire2: clean(raw.stats?.umpire2, 60),
      matchReferee: clean(raw.stats?.matchReferee, 60),
      scorer: clean(raw.stats?.scorer, 80),
      matchType: clean(raw.stats?.matchType, 40),
      ballType: clean(raw.stats?.ballType, 40),
      division: clean(raw.stats?.division, 80),
      startTime: clean(raw.stats?.startTime, 40),
      liveYouTubeLink: sourceYoutubeUrl(raw.stats?.liveYouTubeLink),
      momImage: sourceLogo(raw.stats?.momImage),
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
    if (Array.isArray(raw.ballByBall) && raw.ballByBall.length) {
      s.ballByBall = raw.ballByBall.slice(-400).map(ballByBallRow).filter(Boolean);
    }
    if (Array.isArray(raw.squads) && raw.squads.length) {
      s.squads = raw.squads.slice(0, 4).map(squadEntry).filter(Boolean);
    }
  } else {
    const v = raw?.values;
    if (!v || typeof v !== 'object') throw new Error('CricClubs did not return a supported score feed. Check feed access with your league.');
    if (v.matchId && String(v.matchId) !== ids.matchId) throw new Error('Score feed returned a different Match ID.');
    if (v.clubId && String(v.clubId) !== ids.clubId) throw new Error('Score feed returned a different Club ID.');
    const superOver = truth(raw.isSuperOver);
    const second = superOver ? truth(raw.isSuperOverSecondInningsStarted) : truth(raw.isSecondInningsStarted ?? v.isSecondInningsStarted);
    const bat = second ? 't2' : 't1', bowl = second ? 't1' : 't2';
    const batters = [1, 2].filter(n => v[`batsman${n}Name`]).map(n => normalPlayer({
      id: v[`batsman${n}ID`], name: v[`batsman${n}Name`],
      firstName: v[`batsman${n}FirstName`], lastName: v[`batsman${n}LastName`], nickName: v[`batsman${n}NickName`],
      profileImage: v[`batsman${n}ProfileImange`] ?? v[`batsman${n}ProfileImage`],
      runs: v[`batsman${n}Runs`], balls: v[`batsman${n}Balls`],
      fours: v[`batsman${n}Fours`], sixes: v[`batsman${n}Sixers`],
      status: clean(v[`batsman${n}OutString`], 200) || (truth(v[`batsman${n}IsOut`]) ? 'out' : 'not out'),
      strikeRate: v[`batsman${n}StrikeRate`] ?? v[`batsman${n}SR`]
    }));
    const bowler = v.bowlerName ? normalBowler({ id: v.bowlerID, name: v.bowlerName,
      firstName: v.bowlerFirstName, lastName: v.bowlerLastName, nickName: v.bowlerNickName,
      profileImage: v.bowlerProfileImange ?? v.bowlerProfileImage,
      overs: v.bowlerOvers,
      maidens: v.bowlerMaidens, runs: v.bowlerRuns, wickets: v.bowlerWickets, economy: v.bowlerEconomy ?? v.bowlerEcon }) : null;
    const runsVal = decimal(v[`${bat}Total`], 'batting total'), wicketsVal = decimal(v[`${bat}Wickets`], 'wickets'), oversVal = decimal(v[`${bat}Overs`], 'overs');
    const preMatch = !truth(v.isMatchEnded) && !second && !superOver && runsVal === '0' && wicketsVal === '0' && /^0(?:\.0)?$/.test(oversVal) && !batters.length && !bowler && !v.toss && !(Array.isArray(raw.balls) && raw.balls.length);
    s = {
      batting: clean(v[`${bat}Code`] || v[`${bat}Name`], 28),
      bowling: clean(v[`${bowl}Code`] || v[`${bowl}Name`] || 'Opposition', 28),
      runs: runsVal, wickets: wicketsVal,
      overs: oversVal, runRate: cleanRate(v[`${bat}RR`]),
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
        ...(v[`${t}ID`] ? { id: clean(v[`${t}ID`], 20) } : {}),
        name: clean(v[`${t}Name`], 100), code: clean(v[`${t}Code`] || v[`${t}Name`], 12), logo: sourceLogo(t === 't1' ? v.firstLogo : v.secondLogo),
        runs: clean(v[`${t}Total`], 6), wickets: clean(v[`${t}Wickets`], 3), overs: clean(v[`${t}Overs`], 6), runRate: cleanRate(v[`${t}RR`])
      })),
      partialView: ![1, 42, 45, 54].includes(Number(raw.view))
    };
    const p = v.currentPartnershipMap;
    s.lastOut = v.lastOutName ? normalPlayer({ id: v.lastOutID, name: v.lastOutName,
      firstName: v.lastOutFirstName, lastName: v.lastOutLastName,
      profileImage: v.lastOutProfileImange ?? v.lastOutProfileImage,
      runs: v.lastOutRuns, balls: v.lastOutBalls,
      fours: v.lastOutFours, sixes: v.lastOutSixers ?? v.lastOUtSixers, status: v.lastOutString }) : null;
    s.commentary = commentaryRows(raw.comments);
    s.stats = {
      toss: clean(v.toss, 120),
      tossWon: clean(v.tossWon, 40),
      playerOfMatch: clean(v.manOfTheMatch, 60),
      momImage: sourceLogo(v.momImagePath),
      date: clean(v.matchDate || v.date || v.matchDateTime || v.gameDate || v.dateStr, 60),
      umpires: clean(v.umpires || v.umpire, 120),
      umpire1: clean(v.umpire1, 60),
      umpire2: clean(v.umpire2, 60),
      matchReferee: clean(v.matchReferee, 60),
      scorer: clean(v.scorer, 80),
      matchType: clean(v.matchType || v.seriesType, 40),
      ballType: clean(v.ballType, 40),
      division: clean(v.divisionName || v.division, 80),
      startTime: clean(v.startTime, 40),
      liveYouTubeLink: sourceYoutubeUrl(v.liveYouTubeLink),
      dots: clean(v.dots, 6),
      fow: clean(v.fow, 500),
      parScore: clean(v.parScore, 8),
      isDls: truth(v.isDls),
      requiredRuns: clean(v.requiredRuns, 8),
      remainingOvers: clean(v.remainingOvers, 8),
      revisedOvers: clean(v.revisedOvers, 8),
      oppositeTeamSummary: clean(v.showScoreMsgForOpositTeam, 120),
      scoreNeededText: clean(v.showMsgForScoreNeeded, 120),
      partnership: p ? partnership({
        runs: p.partnershipTotalRuns, balls: p.partnershipTotalBalls, teamId: p.partnershipTeamID,
        batters: [1, 2].map(n => ({
          id: p[`partnershipBatsman${n}ID`],
          name: p[`partnershipBatsman${n}Name`],
          runs: p[`partnershipBatsman${n}ContributionRuns`],
          balls: p[`partnershipBatsman${n}ContributionBalls`],
          totalRuns: p[`partnershipBatsman${n}TotalRuns`],
          totalBalls: p[`partnershipBatsman${n}Balls`],
          profileImage: p[`partnershipBatsman${n}ProfilePic`]
        }))
      }) : null
    };
    s.inningsCards = ['t1', 't2'].filter(t => {
      if (!v[`${t}Name`] || !/^\d+$/.test(String(v[`${t}Total`]))) return false;
      if (t === 't2' && !second && !truth(v.isMatchEnded)) {
        const started = Number(v.t2Total) > 0 || Number(v.t2Wickets) > 0 || parseFloat(String(v.t2Overs || 0)) > 0 || rows(v.t2Batting).length > 0;
        if (!started) return false;
      }
      return true;
    }).map((t, i) => {
      const other = t === 't1' ? 't2' : 't1';
      return { id: superOver ? `SO${i + 1}` : String(i + 1), team: clean(v[`${t}Name`], 100), bowling: clean(v[`${other}Name`], 100),
        runs: clean(v[`${t}Total`], 6), wickets: clean(v[`${t}Wickets`], 3), overs: clean(v[`${t}Overs`], 6), runRate: cleanRate(v[`${t}RR`]),
        batting: rows(v[`${t}Batting`]).map(sourceBatter), bowlers: rows(v[`${other}Bowling`]).map(sourceBowler), complete: false };
    });
  }
  if (!s.batting) throw new Error('Score feed has no batting team. Wait for live scoring or use an approved feed.');
  if (!/^\d+$/.test(s.runs) || !/^\d{1,6}(?:\.[0-5])?$/.test(s.overs)) throw new Error('Unsupported runs or cricket over notation.');
  if (!/^\d{1,2}$/.test(s.wickets) || Number(s.wickets) > 20) throw new Error('Unsupported wicket value.');
  return { ...s, ...ids, fetchedAt: now, stale: false, error: null };
}
function normalPlayer(p) {
  p ||= {};
  const fullName = clean([p.firstName, p.lastName].filter(Boolean).join(' '), 120);
  const profileImage = sourceLogo(p.profileImage);
  return {
    id: clean(p.id, 30), name: clean(p.name, 120), runs: clean(p.runs, 5), balls: clean(p.balls, 5),
    fours: clean(p.fours, 4), sixes: clean(p.sixes, 4), status: clean(p.status, 200), strikeRate: clean(p.strikeRate, 8),
    ...(fullName && fullName !== clean(p.name, 120) ? { fullName } : {}),
    ...(p.nickName ? { nickName: clean(p.nickName, 60) } : {}),
    ...(profileImage ? { profileImage } : {}),
    ...(p.dots != null && p.dots !== '' ? { dots: clean(p.dots, 4) } : {}),
    ...(p.minutes != null && p.minutes !== '' ? { minutes: clean(p.minutes, 4) } : {}),
    ...(p.isCaptain ? { isCaptain: true } : {}),
    ...(p.isWicketKeeper ? { isWicketKeeper: true } : {}),
    ...(p.dismissalKind ? { dismissalKind: clean(p.dismissalKind, 24) } : {}),
    ...(p.bowlerName ? { bowlerName: clean(p.bowlerName, 80) } : {}),
    ...(p.fielderName ? { fielderName: clean(p.fielderName, 80) } : {})
  };
}
function normalBowler(p) {
  p ||= {};
  const fullName = clean([p.firstName, p.lastName].filter(Boolean).join(' '), 120);
  const profileImage = sourceLogo(p.profileImage);
  return {
    id: clean(p.id, 30), name: clean(p.name, 120), overs: clean(p.overs, 6), maidens: clean(p.maidens, 4),
    runs: clean(p.runs, 5), wickets: clean(p.wickets, 3), economy: clean(p.economy, 8),
    ...(fullName && fullName !== clean(p.name, 120) ? { fullName } : {}),
    ...(p.nickName ? { nickName: clean(p.nickName, 60) } : {}),
    ...(profileImage ? { profileImage } : {}),
    ...(p.dots != null && p.dots !== '' ? { dots: clean(p.dots, 4) } : {}),
    ...(p.wides != null && p.wides !== '' ? { wides: clean(p.wides, 4) } : {}),
    ...(p.noBalls != null && p.noBalls !== '' ? { noBalls: clean(p.noBalls, 4) } : {}),
    ...(p.fours != null && p.fours !== '' ? { fours: clean(p.fours, 4) } : {}),
    ...(p.sixes != null && p.sixes !== '' ? { sixes: clean(p.sixes, 4) } : {})
  };
}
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
