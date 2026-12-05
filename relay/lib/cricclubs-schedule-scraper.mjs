// Compliant, server-rendered CricClubs league schedule scraper & HTML parser.
// Obeys robots.txt, enforces rate limits/cooldowns, never executes page scripts,
// and never bypasses bot verification (HTTP 401/403/429/503 or challenge HTML).
import robotsParser from 'robots-parser';
import { loadBuffer } from 'cheerio';
import { createHash } from 'node:crypto';
import { clean, validateIds } from '../../web/score-data.mjs';
import { knownLeague, validateLeague } from '../../web/cricclubs-reference.mjs';
import { sortScheduleMatches } from '../../web/cricclubs-schedule.mjs';
import { CricClubsError } from './cricclubs-parser.mjs';

const AGENT = 'MK97Scorecard';
const USER_AGENT = `${AGENT}/1.0 (+https://github.com/MMK97-97/BOUNDARY.LIVE)`;
const ROBOTS_URL = 'https://cricclubs.com/robots.txt';
const ALLOWED_ROUTES = new Set(['fixtures.do', 'listMatches.do', 'viewLeague.do', 'upcomingMatches.do']);

const fail = (code, message) => { throw new CricClubsError(code, message); };
const key = v => clean(v, 120).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const shortCode = name => {
  const words = clean(name, 60).split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return clean(name, 20).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'TM';
};
const networkError = error => error instanceof CricClubsError ? error : new CricClubsError('NETWORK_ERROR',
  error?.name === 'TimeoutError' ? 'CricClubs league schedule request timed out.' : 'Could not retrieve the CricClubs league schedule.');

export function leagueScheduleReference(input) {
  let clubId = '', league = '', route = 'fixtures.do';
  if (typeof input === 'string' || input instanceof URL) {
    let url;
    try { url = new URL(input); } catch { fail('INVALID_REFERENCE', 'Provide a complete HTTPS CricClubs league schedule URL.'); }
    if (url.protocol !== 'https:' || !['cricclubs.com', 'www.cricclubs.com'].includes(url.hostname) || url.port || url.username || url.password || url.hash) {
      fail('INVALID_REFERENCE', 'Only https://cricclubs.com league schedule URLs without credentials or fragments are accepted.');
    }
    const m = url.pathname.match(/^\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]+\.do)$/);
    if (!m || !ALLOWED_ROUTES.has(m[2])) {
      fail('INVALID_REFERENCE', 'Use a CricClubs league fixtures.do or listMatches.do URL.');
    }
    if (url.searchParams.getAll('clubId').length !== 1) {
      fail('INVALID_REFERENCE', 'League schedule URL must include one Club ID.');
    }
    league = validateLeague(m[1]);
    route = m[2];
    clubId = validateIds(url.searchParams.get('clubId'), '1').clubId;
  } else {
    clubId = validateIds(input?.clubId, '1').clubId;
    league = validateLeague(input?.league) || knownLeague(clubId)?.league || '';
    if (!league) fail('INVALID_REFERENCE', 'Provide the CricClubs league path (for example FWCWL, TampaCricket, or TCL).');
    if (input?.route && ALLOWED_ROUTES.has(input.route)) route = input.route;
  }
  const fixturesUrl = `https://cricclubs.com/${league}/fixtures.do?clubId=${clubId}`;
  const resultsUrl = `https://cricclubs.com/${league}/listMatches.do?clubId=${clubId}`;
  const url = `https://cricclubs.com/${league}/${route}?clubId=${clubId}`;
  return { clubId, league, route, url, fixturesUrl, resultsUrl };
}

const COL_ALIASES = {
  date: ['date', 'datetime', 'matchdate', 'gamedate', 'scheduleddate', 'day'],
  time: ['time', 'starttime', 'matchtime'],
  series: ['series', 'division', 'league', 'tournament', 'group', 'category'],
  match: ['match', 'teams', 'fixture', 'game', 'matchup'],
  team1: ['team1', 'home', 'hometeam', 'teama', 'firstteam'],
  team2: ['team2', 'away', 'awayteam', 'teamb', 'secondteam'],
  ground: ['ground', 'venue', 'location', 'field', 'park'],
  result: ['result', 'status', 'score', 'summary', 'outcome']
};

function detectScheduleHeader($, row) {
  const cells = $(row).children('th,td').toArray();
  const titles = cells.map(e => key($(e).text()));
  const idx = {};
  for (const [field, names] of Object.entries(COL_ALIASES)) {
    idx[field] = titles.findIndex(t => names.includes(t));
  }
  const hasTeams = (idx.team1 >= 0 && idx.team2 >= 0) || idx.match >= 0;
  const hasContext = idx.date >= 0 || idx.ground >= 0 || idx.series >= 0 || idx.result >= 0;
  return hasTeams && hasContext ? idx : null;
}

function splitMatchup(text) {
  const plain = clean(text, 200);
  const m = plain.match(/^(.{2,60}?)\s+(?:vs\.?|v\.?)\s+(.{2,60}?)$/i);
  if (!m) return null;
  return [clean(m[1], 60), clean(m[2], 60)];
}

function inferStatus({ result = '', t1Score = '', t2Score = '', rawText = '', defaultStatus = 'scheduled' }) {
  const r = clean(result, 120);
  const full = `${r} ${rawText}`;
  if (/\b(?:won by|match tied|it is a tie|abandoned|forfeited|no result|drawn?|completed|final)\b/i.test(r)) {
    return 'complete';
  }
  if (/\b(?:live|in progress|innings break|batting)\b/i.test(full) || ((t1Score || t2Score) && !/\b(?:scheduled|upcoming)\b/i.test(r))) {
    return t1Score && t2Score && /\bwon\b|\btie\b/i.test(full) ? 'complete' : 'live';
  }
  return defaultStatus;
}

function extractDateFromText(text) {
  const plain = clean(text, 300);
  const m = plain.match(/\b((?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*20\d{2})?|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?(?:\s+20\d{2})?)(?:\s*[·,|@-]?\s*\d{1,2}:\d{2}\s*(?:AM|PM)?)?)\b/i);
  return m ? clean(m[1], 60) : '';
}

function extractScoreSnippet(text) {
  const m = clean(text, 120).match(/\b(\d{1,4}\/\d{1,2}(?:\s*\(\d{1,3}(?:\.[0-5])?\s*(?:ov|overs)?\))?)/i);
  return m ? clean(m[1], 32) : '';
}

export function parseCricClubsLeagueSchedule(html, input, now = Date.now()) {
  const ref = leagueScheduleReference(input);
  const bytes = Buffer.isBuffer(html) ? html : Buffer.from(String(html ?? ''));
  if (bytes.length > 2_000_000) fail('TOO_LARGE', 'CricClubs league schedule exceeds the 2 MB limit.');
  const raw = bytes.toString('utf8');
  if (/(?:cf-chl-|challenge-platform|id=["']challenge-form|<title[^>]*>\s*(?:just a moment|attention required)|verify you are human)/i.test(raw)) {
    fail('ACCESS_BLOCKED', 'CricClubs returned a bot verification page; league schedule scraping stopped.');
  }
  const $ = loadBuffer(bytes);
  if ($('input[type="password"]').length && !$('table').length && !$('[data-match-id],[data-fixture-id]').length) {
    fail('ACCESS_BLOCKED', 'CricClubs requires sign-in for this league page; scraping stopped.');
  }
  $('input[name="clubId"],body[data-club-id],main[data-club-id]').each((_, e) => {
    const val = $(e).attr('name') === 'clubId' ? $(e).attr('value') : $(e).attr('data-club-id');
    if (val && /^\d+$/.test(val.trim()) && val.trim() !== ref.clubId) {
      fail('WRONG_LEAGUE', `This CricClubs page belongs to Club ${val.trim()}, not Club ${ref.clubId}.`);
    }
  });

  $('script,style,template,noscript,iframe,object').remove();

  const items = new Map();
  const defaultStatus = ref.route === 'listMatches.do' ? 'complete' : 'scheduled';

  const upsert = entry => {
    const team1 = clean(entry.team1, 60);
    const team2 = clean(entry.team2, 60);
    if (!team1 || !team2 || key(team1) === key(team2)) return;
    const matchId = /^\d{1,12}$/.test(String(entry.matchId || '')) ? String(entry.matchId) : '';
    const fixtureId = /^\d{1,12}$/.test(String(entry.fixtureId || '')) ? String(entry.fixtureId) : '';
    const dedupeKey = matchId
      ? `m:${matchId}`
      : fixtureId
        ? `f:${fixtureId}`
        : `s:${key(team1)}:${key(team2)}:${key(entry.date || '')}`;
    const resolvedId = matchId || (fixtureId ? `fixture-${fixtureId}` : `sched-${createHash('sha256').update(`${ref.clubId}|${team1}|${team2}|${entry.date || ''}`).digest('hex').slice(0, 8)}`);
    const prev = items.get(dedupeKey);
    items.set(dedupeKey, {
      clubId: ref.clubId,
      matchId: resolvedId,
      fixtureId: fixtureId || prev?.fixtureId || '',
      fixtureOnly: !matchId,
      league: ref.league,
      team1,
      team2,
      t1Code: shortCode(team1),
      t2Code: shortCode(team2),
      t1Score: clean(entry.t1Score || prev?.t1Score || '', 32),
      t2Score: clean(entry.t2Score || prev?.t2Score || '', 32),
      status: entry.status || prev?.status || defaultStatus,
      series: clean(entry.series || prev?.series || ref.league, 100),
      ground: clean(entry.ground || prev?.ground || '', 80),
      result: clean(entry.result || prev?.result || '', 120),
      date: clean(entry.date || prev?.date || '', 60),
      fetchedAt: now
    });
  };

  // 1. Parse standard server-rendered CricClubs fixtures/results tables
  $('table').slice(0, 40).each((_, table) => {
    const rows = $(table).find('tr').toArray().filter(r => $(r).closest('table')[0] === table);
    if (rows.length < 2 || rows.length > 600) return;
    let headerIdx = null, headerRow = -1;
    for (let i = 0; i < Math.min(rows.length, 5); i++) {
      const h = detectScheduleHeader($, rows[i]);
      if (h) { headerIdx = h; headerRow = i; break; }
    }
    if (!headerIdx) return;

    for (const row of rows.slice(headerRow + 1)) {
      const cells = $(row).children('td,th').toArray();
      if (cells.length < 2) continue;
      const cellText = i => i >= 0 && cells[i] ? clean($(cells[i]).text(), 200) : '';
      const rowHtml = $(row).html() || '';
      const rowText = clean($(row).text(), 400);
      const matchId = rowHtml.match(/matchId=(\d{1,12})/i)?.[1] || $(row).attr('data-match-id') || '';
      const fixtureId = rowHtml.match(/fixtureId=(\d{1,12})/i)?.[1] || $(row).attr('data-fixture-id') || '';
      const clubInRow = rowHtml.match(/clubId=(\d{1,12})/i)?.[1];
      if (clubInRow && clubInRow !== ref.clubId) continue;

      let team1 = '', team2 = '', t1Score = '', t2Score = '';
      if (headerIdx.team1 >= 0 && headerIdx.team2 >= 0) {
        const raw1 = cellText(headerIdx.team1);
        const raw2 = cellText(headerIdx.team2);
        t1Score = extractScoreSnippet(raw1);
        t2Score = extractScoreSnippet(raw2);
        team1 = clean(raw1.replace(t1Score, ''), 60);
        team2 = clean(raw2.replace(t2Score, ''), 60);
      } else if (headerIdx.match >= 0) {
        const pair = splitMatchup(cellText(headerIdx.match));
        if (pair) [team1, team2] = pair;
      }
      if (!team1 || !team2) continue;

      const datePart = cellText(headerIdx.date);
      const timePart = cellText(headerIdx.time);
      const date = clean([datePart, timePart && !datePart.includes(timePart) ? timePart : ''].filter(Boolean).join(' · '), 60) || extractDateFromText(rowText);
      const series = cellText(headerIdx.series);
      const ground = cellText(headerIdx.ground);
      const result = cellText(headerIdx.result);
      const status = inferStatus({ result, t1Score, t2Score, rawText: rowText, defaultStatus });

      upsert({ matchId, fixtureId, team1, team2, t1Score, t2Score, date, series, ground, result, status });
    }
  });

  // 2. Parse card-based CricClubs fixtures/results blocks (responsive layout)
  $('.schedule-all,.schedule-card,.match-card,.list-match,.match-item,[data-match-id],[data-fixture-id]').slice(0, 300).each((_, node) => {
    const el = $(node);
    const htmlStr = el.html() || '';
    const text = clean(el.text(), 450);
    const matchId = el.attr('data-match-id') || htmlStr.match(/matchId=(\d{1,12})/i)?.[1] || '';
    const fixtureId = el.attr('data-fixture-id') || htmlStr.match(/fixtureId=(\d{1,12})/i)?.[1] || '';
    const clubInCard = el.attr('data-club-id') || htmlStr.match(/clubId=(\d{1,12})/i)?.[1];
    if (clubInCard && clubInCard !== ref.clubId) return;

    const teamEls = el.find('.team-name,.teamName,.team,.schedule-team').toArray().map(n => clean($(n).text(), 60)).filter(Boolean);
    let team1 = teamEls[0] || '', team2 = teamEls[1] || '';
    if (!team1 || !team2) {
      const m = text.match(/([A-Za-z0-9][A-Za-z0-9 '&.-]{1,42}?)\s+(?:vs\.?|v)\s+([A-Za-z0-9][A-Za-z0-9 '&.-]{1,42}?)(?=\s*(?:\||·|,|@|\d{1,2}\/\d{1,2}|$))/i);
      if (m) { team1 = clean(m[1], 60); team2 = clean(m[2], 60); }
    }
    if (!team1 || !team2) return;

    const scores = el.find('.team-score,.score').toArray().map(n => extractScoreSnippet($(n).text())).filter(Boolean);
    const date = clean(el.find('time,.date,.match-date,.schedule-date').first().text(), 60) || extractDateFromText(text);
    const ground = clean(el.find('.ground,.venue,.location').first().text(), 80);
    const series = clean(el.find('.series,.division,.league-name').first().text(), 100);
    const result = clean(el.find('.result,.match-result,.status').first().text(), 120);
    const status = inferStatus({ result, t1Score: scores[0] || '', t2Score: scores[1] || '', rawText: text, defaultStatus });

    upsert({ matchId, fixtureId, team1, team2, t1Score: scores[0] || '', t2Score: scores[1] || '', date, series, ground, result, status });
  });

  const matches = sortScheduleMatches([...items.values()]);
  if (!matches.length) {
    fail('UNSUPPORTED_LAYOUT', 'No CricClubs league schedule rows were found in the HTML page.');
  }
  const counts = {
    total: matches.length,
    live: matches.filter(m => m.status === 'live').length,
    scheduled: matches.filter(m => m.status === 'scheduled').length,
    complete: matches.filter(m => m.status === 'complete').length
  };
  return { schema: 'mk97.cricclubs.schedule.v1', ...ref, matches, counts };
}

async function readBounded(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel(); fail('TOO_LARGE', 'CricClubs league schedule response exceeds 2 MB.');
  }
  if (!response.body) fail('EMPTY_RESPONSE', 'CricClubs returned an empty schedule response.');
  const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) fail('TOO_LARGE', 'CricClubs league schedule response exceeds 2 MB.');
      chunks.push(Buffer.from(value));
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export class CricClubsLeagueScraper {
  constructor({ fetchFn = fetch, now = Date.now, cacheMs = 60000, timeoutMs = 8000 } = {}) {
    this.fetchFn = fetchFn; this.now = now;
    this.cacheMs = Math.min(600000, Math.max(15000, Number(cacheMs) || 60000));
    this.timeoutMs = Math.min(15000, Math.max(1000, Number(timeoutMs) || 8000));
    this.cache = new Map(); this.inflight = new Map();
    this.robots = null; this.robotsPending = null;
    this.blocked = null; this.nextAllowed = 0; this.leagueCooldown = new Map(); this.intervalMs = 5000; this.globalDelayMs = 0;
  }
  async request(url, accept, maxBytes) {
    let response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        headers: { Accept: accept, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) { throw networkError(error); }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel(); fail('REDIRECT_REFUSED', 'CricClubs redirected the league schedule request; scraping stopped.');
    }
    if ([401, 403, 429, 503].includes(response.status)) {
      const code = response.status === 429 ? 'RATE_LIMITED' : response.status === 503 ? 'UPSTREAM_UNAVAILABLE' : 'ACCESS_BLOCKED';
      const retry = response.headers.get('retry-after'), seconds = /^\d+$/.test(retry || '') ? Number(retry) : (Date.parse(retry) - this.now()) / 1000;
      const delay = Math.max(300000, Number.isFinite(seconds) ? Math.min(seconds * 1000, 86400000) : 0);
      this.blocked = {
        until: code === 'ACCESS_BLOCKED' ? Infinity : this.now() + delay,
        code,
        message: response.status === 429
          ? 'CricClubs rate-limited league schedule requests; automatic scraping paused.'
          : code === 'ACCESS_BLOCKED'
            ? `CricClubs returned HTTP ${response.status} (bot verification) for league schedule HTML. Open your league fixtures page in your browser and import/paste it instead — no verification screen is bypassed.`
            : 'CricClubs is temporarily unavailable; league schedule scraping paused.'
      };
      await response.body?.cancel(); throw new CricClubsError(code, this.blocked.message);
    }
    if (!response.ok && !(url === ROBOTS_URL && response.status === 404)) {
      await response.body?.cancel(); fail('UPSTREAM_ERROR', `CricClubs returned HTTP ${response.status}.`);
    }
    if (url === ROBOTS_URL && response.status === 404) { await response.body?.cancel(); return { body: Buffer.from(''), type: 'text/plain' }; }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    return { body: await readBounded(response, maxBytes), type };
  }
  async policy() {
    if (this.robots && this.robots.expires > this.now()) return this.robots.parser;
    if (this.robotsPending) return this.robotsPending;
    this.robotsPending = (async () => {
      const { body, type } = await this.request(ROBOTS_URL, 'text/plain', 512000);
      const text = body.toString('utf8');
      if (type && type !== 'text/plain' || /<(?:!doctype|html|script)\b/i.test(text)) {
        fail('ROBOTS_UNAVAILABLE', 'A usable robots.txt was not returned; league schedule scraping stopped.');
      }
      const parser = robotsParser(ROBOTS_URL, text), crawlDelay = Number(parser.getCrawlDelay(AGENT));
      this.globalDelayMs = Number.isFinite(crawlDelay) && crawlDelay > 0 ? crawlDelay * 1000 : 0;
      this.intervalMs = Math.max(5000, this.globalDelayMs);
      this.robots = { parser, expires: this.now() + 3600000 };
      return parser;
    })();
    try { return await this.robotsPending; } finally { this.robotsPending = null; }
  }
  async scrape(input, { force = false } = {}) {
    const ref = leagueScheduleReference(input), cacheKey = ref.url, cached = this.cache.get(cacheKey);
    if (!force && cached && cached.expires > this.now()) return structuredClone(cached.document);
    if (this.inflight.has(cacheKey)) return structuredClone(await this.inflight.get(cacheKey));
    if (this.inflight.size >= 4) fail('BUSY', 'Too many pending league schedule requests.');
    const operation = (async () => {
      try {
        if (this.blocked?.until > this.now()) throw new CricClubsError(this.blocked.code, this.blocked.message);
        this.blocked = null;
        const leagueNext = this.leagueCooldown.get(cacheKey) || 0;
        if (this.now() < Math.max(this.nextAllowed, leagueNext)) fail('COOLDOWN', 'Waiting for the CricClubs league schedule request interval.');
        const policy = await this.policy();
        if (policy.isAllowed(ref.url, AGENT) === false) fail('ROBOTS_DENIED', 'CricClubs robots.txt disallows this league schedule path.');
        if (this.now() < Math.max(this.nextAllowed, this.leagueCooldown.get(cacheKey) || 0)) fail('COOLDOWN', 'Waiting for the CricClubs league schedule request interval.');
        this.leagueCooldown.set(cacheKey, this.now() + this.intervalMs);
        if (this.globalDelayMs > 0) this.nextAllowed = this.now() + this.globalDelayMs;
        const { body, type } = await this.request(ref.url, 'text/html,application/xhtml+xml', 2_000_000);
        if (type && !['text/html', 'application/xhtml+xml'].includes(type)) fail('UNSUPPORTED_TYPE', 'CricClubs did not return an HTML schedule page.');
        const document = { ...parseCricClubsLeagueSchedule(body, ref, this.now()), fetchedAt: this.now() };
        if (this.cache.size >= 12 && !this.cache.has(cacheKey)) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(cacheKey, { expires: this.now() + Math.max(this.cacheMs, this.intervalMs), document });
        return document;
      } catch (error) {
        error = networkError(error);
        if (['ACCESS_BLOCKED', 'ROBOTS_DENIED', 'ROBOTS_UNAVAILABLE'].includes(error.code) && !this.blocked) {
          this.blocked = {
            until: error.code === 'ACCESS_BLOCKED' ? Infinity : error.code === 'ROBOTS_DENIED' ? this.robots?.expires || this.now() + 3600000 : this.now() + 300000,
            code: error.code,
            message: error.message
          };
        }
        if (!['COOLDOWN', 'BUSY'].includes(error.code) && !(this.blocked?.until > this.now())) {
          this.nextAllowed = Math.max(this.nextAllowed, this.now() + 60000);
        }
        throw error;
      }
    })();
    this.inflight.set(cacheKey, operation);
    try { return structuredClone(await operation); } finally { this.inflight.delete(cacheKey); }
  }
}
