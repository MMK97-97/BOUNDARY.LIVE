// Unified, compliant CricClubs Full Match Data Scraper.
// Combines public live overlay JSON (liveScoreOverlayData.do) with server-rendered
// CricClubs match pages (viewScorecard.do, ballByBall.do, info.do) when accessible
// or supplied locally. Strictly obeys robots.txt, rate limits, byte caps, and never
// bypasses bot verification (HTTP 401/403/429/503 or Cloudflare challenges).
import robotsParser from 'robots-parser';
import { clean, normalizeScore } from '../../web/score-data.mjs';
import { knownLeague, validateLeague } from '../../web/cricclubs-reference.mjs';
import {
  CricClubsError, cricclubsReference, parseCricClubsScorecard,
  parseBallByBallHtml, parseMatchInfoHtml, enrichCricClubsScore,
  computeInningsAnalytics, parseFallOfWickets, derivePartnershipsFromFow, buildOverSummary, parseDismissal
} from './cricclubs-parser.mjs';

const AGENT = 'MK97Scorecard';
const USER_AGENT = `${AGENT}/1.0 (+https://github.com/MMK97-97/BOUNDARY.LIVE)`;
const ROBOTS_URL = 'https://cricclubs.com/robots.txt';

export function matchEndpoints(input) {
  let normalizedInput = input;
  if (input && typeof input === 'object' && !(input instanceof URL) && !input.league && input.clubId) {
    const inferred = knownLeague(input.clubId)?.league || 'FWCWL';
    normalizedInput = { ...input, league: validateLeague(inferred) || 'FWCWL' };
  }
  const ref = cricclubsReference(normalizedInput);
  const q = `matchId=${encodeURIComponent(ref.matchId)}&clubId=${encodeURIComponent(ref.clubId)}`;
  return {
    ...ref,
    urls: {
      liveOverlay: `https://cricclubs.com/liveScoreOverlayData.do?clubId=${encodeURIComponent(ref.clubId)}&matchId=${encodeURIComponent(ref.matchId)}`,
      scorecard: ref.url,
      ballByBall: `https://cricclubs.com/${ref.league}/ballByBall.do?${q}`,
      info: `https://cricclubs.com/${ref.league}/info.do?${q}`
    }
  };
}

async function readBounded(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new CricClubsError('TOO_LARGE', 'CricClubs response exceeds the 2 MB size limit.');
  }
  if (!response.body) throw new CricClubsError('EMPTY_RESPONSE', 'CricClubs returned an empty response.');
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) throw new CricClubsError('TOO_LARGE', 'CricClubs response exceeds the 2 MB size limit.');
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function mergeSquads(...lists) {
  const byTeam = new Map();
  for (const list of lists) {
    for (const squad of list || []) {
      if (!squad?.team) continue;
      const tk = clean(squad.team, 100).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!tk) continue;
      if (!byTeam.has(tk)) byTeam.set(tk, { team: squad.team, teamId: squad.teamId || '', players: new Map() });
      const target = byTeam.get(tk);
      if (!target.teamId && squad.teamId) target.teamId = squad.teamId;
      for (const p of squad.players || []) {
        if (!p?.name) continue;
        const pk = p.id ? `id:${p.id}` : `n:${clean(p.name, 120).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
        const prev = target.players.get(pk) || {};
        target.players.set(pk, {
          id: p.id || prev.id || '',
          name: p.name || prev.name,
          ...(p.role || prev.role ? { role: p.role || prev.role } : {}),
          ...(p.isCaptain || prev.isCaptain ? { isCaptain: true } : {}),
          ...(p.isWicketKeeper || prev.isWicketKeeper ? { isWicketKeeper: true } : {}),
          ...(p.played === true || prev.played === true ? { played: true } : p.played === false ? { played: false } : {})
        });
      }
    }
  }
  return [...byTeam.values()].map(s => ({
    team: s.team,
    ...(s.teamId ? { teamId: s.teamId } : {}),
    players: [...s.players.values()].slice(0, 25)
  })).filter(s => s.players.length > 0);
}

function calcSr(runs, balls) {
  const r = Number(runs), b = Number(balls);
  return Number.isFinite(r) && Number.isFinite(b) && b > 0 ? ((r * 100) / b).toFixed(2) : '';
}
function calcEcon(runs, ovStr) {
  const m = String(ovStr || '').match(/^(\d{1,3})(?:\.([0-5]))?$/);
  if (!m) return '';
  const balls = Number(m[1]) * 6 + Number(m[2] || 0);
  const r = Number(runs);
  return balls > 0 && Number.isFinite(r) ? ((r * 6) / balls).toFixed(2) : '';
}

function computeMatchAnalytics(inningsCards = [], liveScore = null) {
  const allBatters = [];
  const allBowlers = [];
  let totalRuns = 0, totalWickets = 0, totalFours = 0, totalSixes = 0, totalExtras = 0;
  for (const card of inningsCards) {
    const r = Number(card.runs) || 0;
    const w = Number(card.wickets) || 0;
    totalRuns += r;
    totalWickets += w;
    totalExtras += Number(card.extras?.total) || 0;
    for (const b of card.batting || []) {
      totalFours += Number(b.fours) || 0;
      totalSixes += Number(b.sixes) || 0;
      allBatters.push({ team: card.team, name: b.name, runs: Number(b.runs) || 0, balls: Number(b.balls) || 0, fours: Number(b.fours) || 0, sixes: Number(b.sixes) || 0, strikeRate: b.strikeRate || calcSr(b.runs, b.balls) });
    }
    for (const bw of card.bowlers || []) {
      allBowlers.push({ team: card.bowling || '', name: bw.name, overs: bw.overs || '', runs: Number(bw.runs) || 0, wickets: Number(bw.wickets) || 0, economy: bw.economy || calcEcon(bw.runs, bw.overs) });
    }
  }
  if (!allBatters.length && liveScore?.batters?.length) {
    for (const b of [...liveScore.batters, ...(liveScore.lastOut ? [liveScore.lastOut] : [])]) {
      totalFours += Number(b.fours) || 0;
      totalSixes += Number(b.sixes) || 0;
      allBatters.push({ team: liveScore.batting, name: b.name, runs: Number(b.runs) || 0, balls: Number(b.balls) || 0, fours: Number(b.fours) || 0, sixes: Number(b.sixes) || 0, strikeRate: b.strikeRate || calcSr(b.runs, b.balls) });
    }
  }
  if (!allBowlers.length && liveScore?.bowler?.name) {
    const bw = liveScore.bowler;
    allBowlers.push({ team: liveScore.bowling, name: bw.name, overs: bw.overs || '', runs: Number(bw.runs) || 0, wickets: Number(bw.wickets) || 0, economy: bw.economy || calcEcon(bw.runs, bw.overs) });
  }
  const topBatters = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 5);
  const topBowlers = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 5);
  const highestInnings = [...inningsCards].sort((a, b) => (Number(b.runs) || 0) - (Number(a.runs) || 0))[0] || null;
  return {
    totalRuns,
    totalWickets,
    totalFours,
    totalSixes,
    boundaryRuns: totalFours * 4 + totalSixes * 6,
    totalExtras,
    highestInnings: highestInnings ? `${highestInnings.team} ${highestInnings.runs}/${highestInnings.wickets} (${highestInnings.overs} ov)` : '',
    topBatters,
    topBowlers
  };
}

export function buildFullMatchDocument({ ref, liveScore = null, scorecardDoc = null, ballByBallDoc = null, infoDoc = null, sources = {}, warnings = [], now = Date.now() }) {
  const endpoints = ref?.urls ? ref : matchEndpoints(ref);
  let enriched = liveScore;
  if (liveScore && scorecardDoc) {
    try {
      enriched = enrichCricClubsScore(liveScore, scorecardDoc);
    } catch {
      enriched = liveScore;
    }
  }

  const metaScorecard = scorecardDoc?.metadata || {};
  const metaInfo = infoDoc?.metadata || {};
  const stats = enriched?.stats || liveScore?.stats || {};

  // Build unified innings cards (prefer parsed scorecard tables, fall back to live overlay innings)
  const rawInnings = (scorecardDoc?.inningsCards?.length ? scorecardDoc.inningsCards : enriched?.inningsCards || liveScore?.inningsCards || []);
  const overSummaries = ballByBallDoc?.overSummaries || {};
  const inningsCards = rawInnings.map((card, idx) => {
    const id = String(card.id || idx + 1);
    const liveCard = (liveScore?.inningsCards || []).find(c => c.id === id) || null;
    const isActiveLive = Boolean(liveScore && id === String(liveScore.innings));
    let batting = Array.isArray(card.batting) ? [...card.batting] : [];
    let bowlers = Array.isArray(card.bowlers) ? [...card.bowlers] : [];
    if (!scorecardDoc && isActiveLive) {
      if (!batting.length) {
        const liveBats = [...(liveScore.batters || [])];
        if (liveScore.lastOut && !liveBats.some(b => (b.id && b.id === liveScore.lastOut.id) || b.name === liveScore.lastOut.name)) {
          liveBats.push(liveScore.lastOut);
        }
        batting = liveBats.map(b => {
          const dis = parseDismissal(b.status);
          return {
            ...b,
            strikeRate: b.strikeRate || calcSr(b.runs, b.balls),
            ...(dis.kind && !b.dismissalKind ? { dismissalKind: dis.kind } : {}),
            ...(dis.bowler && !b.bowlerName ? { bowlerName: dis.bowler } : {}),
            ...(dis.fielder && !b.fielderName ? { fielderName: dis.fielder } : {})
          };
        });
      }
      if (!bowlers.length && liveScore.bowler?.name) {
        bowlers = [{ ...liveScore.bowler, economy: liveScore.bowler.economy || calcEcon(liveScore.bowler.runs, liveScore.bowler.overs) }];
      }
    }
    const fowList = card.fallOfWicketsList?.length ? card.fallOfWicketsList : parseFallOfWickets(card.fallOfWickets || (isActiveLive && stats.fow ? [stats.fow] : []));
    let partnerships = card.partnerships?.length ? card.partnerships : derivePartnershipsFromFow({ ...card, batting, fallOfWicketsList: fowList });
    if (!partnerships.length && isActiveLive && stats.partnership?.runs != null) {
      const p = stats.partnership;
      partnerships = [{
        wicket: 'Current',
        runs: String(p.runs),
        balls: String(p.balls || ''),
        batter1: p.batters?.[0]?.name || '',
        batter2: p.batters?.[1]?.name || '',
        ...(p.batters?.[0]?.runs != null ? { batter1Runs: String(p.batters[0].runs) } : {}),
        ...(p.batters?.[0]?.balls != null ? { batter1Balls: String(p.batters[0].balls) } : {}),
        ...(p.batters?.[1]?.runs != null ? { batter2Runs: String(p.batters[1].runs) } : {}),
        ...(p.batters?.[1]?.balls != null ? { batter2Balls: String(p.batters[1].balls) } : {})
      }];
    }
    const overSummary = card.overSummary?.length ? card.overSummary : (overSummaries[id] || []);
    const merged = {
      ...card,
      id,
      batting,
      bowlers,
      runRate: card.runRate || liveCard?.runRate || '',
      fallOfWicketsList: fowList,
      partnerships,
      ...(overSummary.length ? { overSummary } : {})
    };
    merged.analytics = card.analytics && scorecardDoc ? card.analytics : computeInningsAnalytics(merged);
    return merged;
  });

  const ballByBall = ballByBallDoc?.deliveries?.length
    ? ballByBallDoc.deliveries
    : (scorecardDoc?.ballByBall || []);
  const commentary = scorecardDoc?.commentary?.length
    ? scorecardDoc.commentary
    : (liveScore?.commentary || []);
  const finalOverSummaries = Object.keys(overSummaries).length
    ? overSummaries
    : (ballByBall.length ? { '1': buildOverSummary(ballByBall) } : {});

  // Build squads from match info + scorecard + live active players
  const liveSquads = [];
  if (liveScore) {
    const batPlayers = [...(liveScore.batters || []), ...(liveScore.lastOut ? [liveScore.lastOut] : [])]
      .filter(p => p?.name)
      .map(p => ({ id: p.id || '', name: p.name, played: true }));
    if (batPlayers.length && liveScore.batting) {
      const batTeamObj = (liveScore.teams || []).find(t => t.code === liveScore.batting || t.name === liveScore.batting);
      liveSquads.push({ team: batTeamObj?.name || liveScore.batting, teamId: batTeamObj?.id || '', players: batPlayers });
    }
    if (liveScore.bowling) {
      const bowlTeamObj = (liveScore.teams || []).find(t => t.code === liveScore.bowling || t.name === liveScore.bowling);
      const bowlPlayers = [];
      if (liveScore.bowler?.name) bowlPlayers.push({ id: liveScore.bowler.id || '', name: liveScore.bowler.name, played: true });
      const lastDis = parseDismissal(liveScore.lastOut?.status || '');
      if (lastDis.bowler) bowlPlayers.push({ id: '', name: lastDis.bowler, played: true });
      if (lastDis.fielder && lastDis.fielder !== lastDis.bowler) bowlPlayers.push({ id: '', name: lastDis.fielder, played: true });
      if (bowlPlayers.length) {
        liveSquads.push({ team: bowlTeamObj?.name || liveScore.bowling, teamId: bowlTeamObj?.id || '', players: bowlPlayers });
      }
    }
  }
  const squads = mergeSquads(infoDoc?.squads, scorecardDoc?.squads, liveSquads);

  const teams = (liveScore?.teams?.length ? liveScore.teams : inningsCards.map(c => ({
    name: c.team, code: c.team.slice(0, 4).toUpperCase(), logo: '', runs: c.runs, wickets: c.wickets, overs: c.overs, runRate: c.runRate || ''
  })));

  const match = {
    status: liveScore?.status || (metaScorecard.result || metaInfo.result ? 'complete' : 'live'),
    series: liveScore?.series || metaScorecard.series || metaInfo.series || '',
    division: stats.division || metaScorecard.division || metaInfo.division || '',
    matchType: stats.matchType || metaScorecard.matchType || metaInfo.matchType || '',
    ballType: stats.ballType || metaScorecard.ballType || metaInfo.ballType || '',
    totalOvers: liveScore?.totalOvers || metaScorecard.totalOvers || metaInfo.totalOvers || '',
    date: stats.date || metaScorecard.date || metaInfo.date || '',
    startTime: stats.startTime || metaScorecard.startTime || metaInfo.startTime || '',
    ground: liveScore?.ground || metaScorecard.ground || metaInfo.ground || '',
    toss: stats.toss || metaScorecard.toss || metaInfo.toss || '',
    tossWon: stats.tossWon || '',
    result: liveScore?.result || metaScorecard.result || metaInfo.result || '',
    playerOfMatch: stats.playerOfMatch || metaScorecard.playerOfMatch || metaInfo.playerOfMatch || '',
    momImage: stats.momImage || '',
    umpires: stats.umpires || metaScorecard.umpires || metaInfo.umpires || '',
    umpire1: stats.umpire1 || metaScorecard.umpire1 || metaInfo.umpire1 || '',
    umpire2: stats.umpire2 || metaScorecard.umpire2 || metaInfo.umpire2 || '',
    scorer: stats.scorer || metaScorecard.scorer || metaInfo.scorer || '',
    matchReferee: stats.matchReferee || metaScorecard.matchReferee || metaInfo.matchReferee || '',
    liveYouTubeLink: stats.liveYouTubeLink || '',
    isDls: Boolean(stats.isDls),
    parScore: stats.parScore || '',
    superOver: Boolean(liveScore?.superOver)
  };

  const live = liveScore ? {
    innings: liveScore.innings,
    batting: liveScore.batting,
    bowling: liveScore.bowling,
    runs: liveScore.runs,
    wickets: liveScore.wickets,
    overs: liveScore.overs,
    runRate: liveScore.runRate,
    requiredRate: liveScore.requiredRate,
    target: liveScore.target,
    requiredRuns: stats.requiredRuns || '',
    remainingOvers: stats.remainingOvers || '',
    dots: stats.dots || '',
    balls: liveScore.balls || [],
    batters: liveScore.batters || [],
    bowler: liveScore.bowler || null,
    lastOut: liveScore.lastOut || null,
    partnership: stats.partnership || null
  } : null;

  const battingRows = inningsCards.reduce((n, c) => n + (c.batting?.length || 0), 0);
  const bowlingRows = inningsCards.reduce((n, c) => n + (c.bowlers?.length || 0), 0);
  const fowCount = inningsCards.reduce((n, c) => n + (c.fallOfWicketsList?.length || 0), 0);
  const partnershipCount = inningsCards.reduce((n, c) => n + (c.partnerships?.length || 0), 0);
  const squadPlayers = squads.reduce((n, s) => n + (s.players?.length || 0), 0);
  const reconciledInnings = inningsCards.filter(c => c.complete).length;

  const coverage = {
    liveOverlay: Boolean(liveScore),
    scorecardHtml: Boolean(scorecardDoc),
    ballByBallHtml: Boolean(ballByBallDoc),
    matchInfoHtml: Boolean(infoDoc),
    innings: inningsCards.length,
    reconciledInnings,
    battingRows,
    bowlingRows,
    fallOfWickets: fowCount,
    partnerships: partnershipCount,
    ballByBall: ballByBall.length,
    overSummaryOvers: Object.values(finalOverSummaries).reduce((n, list) => n + list.length, 0),
    commentary: commentary.length,
    squadPlayers,
    complete: Boolean(inningsCards.length > 0 && reconciledInnings === inningsCards.length && battingRows > 0 && bowlingRows > 0)
  };

  const allWarnings = [...new Set([
    ...(warnings || []),
    ...(scorecardDoc?.warnings || [])
  ])];

  return {
    schema: 'mk97.cricclubs.match.v1',
    clubId: endpoints.clubId,
    matchId: endpoints.matchId,
    league: endpoints.league,
    scrapedAt: now,
    urls: endpoints.urls,
    sources,
    match,
    teams,
    live,
    inningsCards,
    ballByBall,
    overSummaries: finalOverSummaries,
    commentary,
    squads,
    analytics: computeMatchAnalytics(inningsCards, liveScore),
    coverage,
    warnings: allWarnings
  };
}

export class CricClubsFullMatchScraper {
  constructor({ fetchFn = fetch, now = Date.now, timeoutMs = 8000, sleepFn = ms => new Promise(r => setTimeout(r, ms)), htmlDelayMs = 1500 } = {}) {
    this.fetchFn = fetchFn;
    this.now = now;
    this.timeoutMs = Math.min(15000, Math.max(1000, Number(timeoutMs) || 8000));
    this.sleepFn = sleepFn;
    this.htmlDelayMs = Math.max(0, Number(htmlDelayMs) || 0);
    this.robots = null;
    this.intervalMs = 5000;
  }

  async _fetchRaw(url, accept, maxBytes = 2_000_000) {
    let response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: { Accept: accept, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      throw new CricClubsError('NETWORK_ERROR', error?.name === 'TimeoutError' ? 'CricClubs request timed out.' : 'Could not connect to CricClubs.');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new CricClubsError('REDIRECT_REFUSED', 'CricClubs redirected the request; scraping stopped.');
    }
    if ([401, 403, 429, 503].includes(response.status)) {
      const code = response.status === 429 ? 'RATE_LIMITED' : response.status === 503 ? 'UPSTREAM_UNAVAILABLE' : 'ACCESS_BLOCKED';
      await response.body?.cancel();
      throw new CricClubsError(
        code,
        code === 'ACCESS_BLOCKED'
          ? `CricClubs returned HTTP ${response.status} (bot verification) for this HTML page. Save the page in your browser and pass --html / --ball-by-ball / --info instead.`
          : `CricClubs returned HTTP ${response.status}.`
      );
    }
    if (!response.ok && !(url === ROBOTS_URL && response.status === 404)) {
      await response.body?.cancel();
      throw new CricClubsError('UPSTREAM_ERROR', `CricClubs returned HTTP ${response.status}.`);
    }
    if (url === ROBOTS_URL && response.status === 404) {
      await response.body?.cancel();
      return { body: Buffer.from(''), type: 'text/plain' };
    }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    return { body: await readBounded(response, maxBytes), type };
  }

  async _robotsPolicy() {
    if (this.robots && this.robots.expires > this.now()) return this.robots.parser;
    const { body, type } = await this._fetchRaw(ROBOTS_URL, 'text/plain', 512000);
    const text = body.toString('utf8');
    if ((type && type !== 'text/plain') || /<(?:!doctype|html|script)\b/i.test(text)) {
      throw new CricClubsError('ROBOTS_UNAVAILABLE', 'A usable robots.txt was not returned; HTML scraping stopped.');
    }
    const parser = robotsParser(ROBOTS_URL, text);
    const crawlDelay = Number(parser.getCrawlDelay(AGENT));
    this.intervalMs = Math.max(this.htmlDelayMs, Number.isFinite(crawlDelay) ? crawlDelay * 1000 : 0);
    this.robots = { parser, expires: this.now() + 3600000 };
    return parser;
  }

  async scrapeMatch(input, {
    offline = false,
    includeHtml = true,
    includeBallByBall = true,
    includeInfo = true,
    scorecardHtml = null,
    ballByBallHtml = null,
    infoHtml = null,
    liveOverlayJson = null
  } = {}) {
    const ref = matchEndpoints(input);
    const sources = {};
    const warnings = [];
    let liveScore = null;
    let scorecardDoc = null;
    let ballByBallDoc = null;
    let infoDoc = null;
    let htmlBlocked = false;

    // 1. Live Overlay JSON (public HTTP 200 JSON endpoint — always tried unless offline)
    if (liveOverlayJson) {
      try {
        const parsed = typeof liveOverlayJson === 'string' ? JSON.parse(liveOverlayJson) : liveOverlayJson;
        liveScore = normalizeScore(parsed, ref, this.now());
        sources.liveOverlay = { status: 'ok', origin: 'supplied-json', url: ref.urls.liveOverlay };
      } catch (err) {
        sources.liveOverlay = { status: 'error', code: 'PARSE_ERROR', message: clean(err.message, 180), url: ref.urls.liveOverlay };
        warnings.push(`Supplied live JSON could not be normalized: ${clean(err.message, 140)}`);
      }
    } else if (!offline) {
      try {
        const { body } = await this._fetchRaw(ref.urls.liveOverlay, 'application/json', 2_000_000);
        const raw = JSON.parse(body.toString('utf8').replace(/^\uFEFF/, ''));
        liveScore = normalizeScore(raw, ref, this.now());
        sources.liveOverlay = { status: 'ok', origin: 'live-api', url: ref.urls.liveOverlay };
      } catch (err) {
        sources.liveOverlay = { status: 'error', code: err.code || 'LIVE_FETCH_FAILED', message: clean(err.message, 180), url: ref.urls.liveOverlay };
        warnings.push(`Live overlay JSON unavailable: ${clean(err.message, 140)}`);
      }
    } else {
      sources.liveOverlay = { status: 'skipped', origin: 'offline', url: ref.urls.liveOverlay };
    }

    // Helper for compliant HTML page fetch (checks robots.txt, stops immediately on 403/block)
    let policy = null;
    let fetchedHtmlCount = 0;
    const fetchHtmlPage = async (url) => {
      if (htmlBlocked) throw new CricClubsError('ACCESS_BLOCKED', 'Stopped further HTML requests after CricClubs bot verification response.');
      if (!policy) policy = await this._robotsPolicy();
      if (policy.isAllowed(url, AGENT) === false) {
        throw new CricClubsError('ROBOTS_DENIED', 'CricClubs robots.txt disallows this path.');
      }
      if (fetchedHtmlCount > 0 && this.intervalMs > 0) {
        await this.sleepFn(this.intervalMs);
      }
      fetchedHtmlCount++;
      const { body, type } = await this._fetchRaw(url, 'text/html,application/xhtml+xml', 2_000_000);
      if (type && !['text/html', 'application/xhtml+xml'].includes(type)) {
        throw new CricClubsError('UNSUPPORTED_TYPE', 'CricClubs did not return HTML for this route.');
      }
      return body;
    };

    // 2. Full Scorecard HTML (viewScorecard.do or local --html)
    if (scorecardHtml) {
      try {
        scorecardDoc = { ...parseCricClubsScorecard(scorecardHtml, ref), origin: 'saved-html', fetchedAt: this.now() };
        sources.scorecardHtml = { status: 'ok', origin: 'saved-html', url: ref.urls.scorecard };
      } catch (err) {
        sources.scorecardHtml = { status: 'error', code: err.code || 'PARSE_ERROR', message: clean(err.message, 180), url: ref.urls.scorecard };
        warnings.push(`Scorecard HTML parse error: ${clean(err.message, 140)}`);
      }
    } else if (!offline && includeHtml) {
      try {
        const htmlBody = await fetchHtmlPage(ref.urls.scorecard);
        scorecardDoc = { ...parseCricClubsScorecard(htmlBody, ref), origin: 'live-html', fetchedAt: this.now() };
        sources.scorecardHtml = { status: 'ok', origin: 'live-html', url: ref.urls.scorecard };
      } catch (err) {
        const blocked = ['ACCESS_BLOCKED', 'ROBOTS_DENIED', 'ROBOTS_UNAVAILABLE', 'RATE_LIMITED'].includes(err.code);
        if (blocked) htmlBlocked = true;
        sources.scorecardHtml = { status: blocked ? 'blocked' : 'error', code: err.code || 'SCRAPE_FAILED', message: clean(err.message, 220), url: ref.urls.scorecard };
        warnings.push(clean(err.message, 200));
      }
    } else {
      sources.scorecardHtml = { status: 'skipped', url: ref.urls.scorecard };
    }

    // 3. Ball-by-Ball HTML (ballByBall.do or local --ball-by-ball)
    if (ballByBallHtml) {
      try {
        ballByBallDoc = parseBallByBallHtml(ballByBallHtml, ref);
        sources.ballByBallHtml = { status: 'ok', origin: 'saved-html', url: ref.urls.ballByBall };
      } catch (err) {
        sources.ballByBallHtml = { status: 'error', code: err.code || 'PARSE_ERROR', message: clean(err.message, 180), url: ref.urls.ballByBall };
        warnings.push(`Ball-by-ball HTML parse error: ${clean(err.message, 140)}`);
      }
    } else if (!offline && includeHtml && includeBallByBall && !htmlBlocked) {
      try {
        const htmlBody = await fetchHtmlPage(ref.urls.ballByBall);
        ballByBallDoc = parseBallByBallHtml(htmlBody, ref);
        sources.ballByBallHtml = { status: 'ok', origin: 'live-html', url: ref.urls.ballByBall };
      } catch (err) {
        const blocked = ['ACCESS_BLOCKED', 'ROBOTS_DENIED', 'ROBOTS_UNAVAILABLE', 'RATE_LIMITED'].includes(err.code);
        if (blocked) htmlBlocked = true;
        sources.ballByBallHtml = { status: blocked ? 'blocked' : 'error', code: err.code || 'SCRAPE_FAILED', message: clean(err.message, 200), url: ref.urls.ballByBall };
      }
    } else {
      sources.ballByBallHtml = { status: htmlBlocked ? 'blocked' : 'skipped', code: htmlBlocked ? 'ACCESS_BLOCKED' : '', url: ref.urls.ballByBall };
    }

    // 4. Match Info & Squads HTML (info.do or local --info)
    if (infoHtml) {
      try {
        infoDoc = parseMatchInfoHtml(infoHtml, ref);
        sources.matchInfoHtml = { status: 'ok', origin: 'saved-html', url: ref.urls.info };
      } catch (err) {
        sources.matchInfoHtml = { status: 'error', code: err.code || 'PARSE_ERROR', message: clean(err.message, 180), url: ref.urls.info };
        warnings.push(`Match info HTML parse error: ${clean(err.message, 140)}`);
      }
    } else if (!offline && includeHtml && includeInfo && !htmlBlocked) {
      try {
        const htmlBody = await fetchHtmlPage(ref.urls.info);
        infoDoc = parseMatchInfoHtml(htmlBody, ref);
        sources.matchInfoHtml = { status: 'ok', origin: 'live-html', url: ref.urls.info };
      } catch (err) {
        const blocked = ['ACCESS_BLOCKED', 'ROBOTS_DENIED', 'ROBOTS_UNAVAILABLE', 'RATE_LIMITED'].includes(err.code);
        if (blocked) htmlBlocked = true;
        sources.matchInfoHtml = { status: blocked ? 'blocked' : 'error', code: err.code || 'SCRAPE_FAILED', message: clean(err.message, 200), url: ref.urls.info };
      }
    } else {
      sources.matchInfoHtml = { status: htmlBlocked ? 'blocked' : 'skipped', code: htmlBlocked ? 'ACCESS_BLOCKED' : '', url: ref.urls.info };
    }

    if (!liveScore && !scorecardDoc && !ballByBallDoc && !infoDoc) {
      throw new CricClubsError('NO_MATCH_DATA', warnings[0] || 'Could not retrieve any match data from CricClubs.');
    }

    return buildFullMatchDocument({
      ref,
      liveScore,
      scorecardDoc,
      ballByBallDoc,
      infoDoc,
      sources,
      warnings,
      now: this.now()
    });
  }
}

export async function scrapeFullMatchData(input, options = {}) {
  const scraper = new CricClubsFullMatchScraper(options);
  return scraper.scrapeMatch(input, options);
}
