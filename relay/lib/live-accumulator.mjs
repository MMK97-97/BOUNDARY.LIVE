// Server-side Live Scorecard Accumulator for Render / self-hosted MK97 Cloud Studio.
// Watches configured CricClubs leagues (FWCWL 300, TPL/TampaCricket 1507, TCL 157) via
// the public liveScoreOverlayData.do JSON endpoint while matches are live, recording every
// batter, dismissal, bowler, fall-of-wicket, partnership, over log, and squad player
// automatically — persisted in Postgres (when DATABASE_URL is set) or atomic disk/memory.
// Strictly read-only, zero Cloudflare bypass, zero fabricated player rows.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { clean, validateIds, normalizeScore } from '../../web/score-data.mjs';
import { knownLeague, validateLeague } from '../../web/cricclubs-reference.mjs';
import { discoverLeagueSchedule } from '../../web/cricclubs-schedule.mjs';
import { parseDismissal, computeInningsAnalytics } from './cricclubs-parser.mjs';
import { postgresOptions } from './vault.mjs';

const normKey = v => clean(v, 120).toLowerCase().replace(/[^a-z0-9]/g, '');
const playerKey = p => (p?.id ? `id:${String(p.id)}` : p?.name ? `n:${normKey(p.name)}` : '');
function resolvePlayerKey(map, p) {
  const pk = playerKey(p);
  if (!pk) return '';
  if (map[pk]) return pk;
  const nk = normKey(p?.name);
  if (nk) {
    for (const [k, existing] of Object.entries(map)) {
      if (normKey(existing?.name) === nk) return k;
    }
  }
  return pk;
}

function oversToBalls(ovStr) {
  const m = String(ovStr || '').match(/^(\d{1,3})(?:\.([0-5]))?$/);
  if (!m) return null;
  return Number(m[1]) * 6 + Number(m[2] || 0);
}

function calcSr(runs, balls) {
  const r = Number(runs), b = Number(balls);
  return Number.isFinite(r) && Number.isFinite(b) && b > 0 ? ((r * 100) / b).toFixed(1) : '';
}

function calcEcon(runs, oversStr) {
  const balls = oversToBalls(oversStr);
  const r = Number(runs);
  return balls > 0 && Number.isFinite(r) ? ((r * 6) / balls).toFixed(2) : '';
}

function mergePlayer(prev, next) {
  if (!prev) return { ...next };
  const out = { ...prev };
  for (const [k, v] of Object.entries(next || {})) {
    if (v !== '' && v != null && v !== false) out[k] = v;
  }
  if (prev.status && !/^not\s+out$/i.test(prev.status) && /^not\s+out$/i.test(next?.status || '')) {
    out.status = prev.status;
  }
  // Preserve earliest batting/bowling appearance order
  if (Number.isInteger(prev._order)) out._order = prev._order;
  return out;
}

/** In-memory bounded LRU store (safe default on read-only containers without DB). */
export class MemoryMatchStore {
  constructor(max = 60) {
    this.max = Math.max(5, Number(max) || 60);
    this.map = new Map();
    this.backend = 'memory';
  }
  async loadAll() { return [...this.map.values()].map(v => structuredClone(v)); }
  async get(matchKey) { return this.map.has(matchKey) ? structuredClone(this.map.get(matchKey)) : null; }
  async save(record) {
    if (this.map.has(record.matchKey)) this.map.delete(record.matchKey);
    this.map.set(record.matchKey, structuredClone(record));
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value);
    }
  }
  async close() {
    if (this.ownsPool && typeof this.pool?.end === 'function') {
      await this.pool.end().catch(() => {});
    }
  }
}

/** Atomic JSON file store (uses /tmp or mounted volume; degrades cleanly if unwritable). */
export class FileMatchStore {
  constructor(dir, max = 60) {
    this.dir = path.resolve(dir);
    this.max = Math.max(5, Number(max) || 60);
    this.backend = 'file';
  }
  _file(matchKey) {
    const safe = String(matchKey).replace(/[^0-9:_-]/g, '').replace(':', '-');
    return path.join(this.dir, `match-${safe}.json`);
  }
  async loadAll() {
    try {
      const files = await fs.readdir(this.dir);
      const out = [];
      for (const f of files.filter(x => /^match-\d+-\d+\.json$/.test(x)).slice(0, this.max)) {
        try {
          const parsed = JSON.parse(await fs.readFile(path.join(this.dir, f), 'utf8'));
          if (parsed?.schema === 'mk97.accumulated.match.v1' && parsed.matchKey) out.push(parsed);
        } catch {}
      }
      return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, this.max);
    } catch { return []; }
  }
  async get(matchKey) {
    try {
      const parsed = JSON.parse(await fs.readFile(this._file(matchKey), 'utf8'));
      return parsed?.schema === 'mk97.accumulated.match.v1' ? parsed : null;
    } catch { return null; }
  }
  async save(record) {
    const target = this._file(record.matchKey);
    const tmp = `${target}.${randomBytes(5).toString('hex')}.next`;
    try {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
      await fs.rename(tmp, target);
    } catch {
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }
  async close() {
    if (this.ownsPool && typeof this.pool?.end === 'function') {
      await this.pool.end().catch(() => {});
    }
  }
}

/** Durable PostgreSQL store in private schema mk97_private (survives Render deploys & restarts). */
export class PostgresMatchStore {
  constructor(pool, max = 120, ownsPool = false) {
    this.pool = pool;
    this.max = Math.max(10, Number(max) || 120);
    this.ownsPool = Boolean(ownsPool);
    this.initialized = null;
    this.backend = 'postgres';
  }
  async init() {
    if (!this.initialized) {
      this.initialized = this.pool.query(`DO $mk97_acc$
        DECLARE api_role text;
        BEGIN
          PERFORM pg_catalog.pg_advisory_xact_lock(72297972);
          CREATE SCHEMA IF NOT EXISTS mk97_private;
          CREATE TABLE IF NOT EXISTS mk97_private.match_scorecards (
            match_key TEXT PRIMARY KEY,
            club_id TEXT NOT NULL,
            match_id TEXT NOT NULL,
            league TEXT NOT NULL,
            status TEXT NOT NULL,
            updated_at BIGINT NOT NULL,
            payload JSONB NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_match_scorecards_updated ON mk97_private.match_scorecards (updated_at DESC);
          ALTER TABLE mk97_private.match_scorecards ENABLE ROW LEVEL SECURITY;
          REVOKE ALL ON SCHEMA mk97_private FROM PUBLIC;
          REVOKE ALL ON TABLE mk97_private.match_scorecards FROM PUBLIC;
          FOR api_role IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
            EXECUTE format('REVOKE ALL ON SCHEMA mk97_private FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON TABLE mk97_private.match_scorecards FROM %I', api_role);
          END LOOP;
        END $mk97_acc$`).catch(err => { this.initialized = null; throw err; });
    }
    await this.initialized;
  }
  async loadAll() {
    try {
      await this.init();
      const res = await this.pool.query(
        'SELECT payload FROM mk97_private.match_scorecards ORDER BY updated_at DESC LIMIT $1',
        [this.max]
      );
      return res.rows.map(r => r.payload).filter(p => p?.schema === 'mk97.accumulated.match.v1');
    } catch { return []; }
  }
  async get(matchKey) {
    try {
      await this.init();
      const res = await this.pool.query('SELECT payload FROM mk97_private.match_scorecards WHERE match_key = $1', [matchKey]);
      return res.rows[0]?.payload || null;
    } catch { return null; }
  }
  async save(record) {
    try {
      await this.init();
      await this.pool.query(
        `INSERT INTO mk97_private.match_scorecards (match_key, club_id, match_id, league, status, updated_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (match_key) DO UPDATE SET
           league = EXCLUDED.league,
           status = EXCLUDED.status,
           updated_at = EXCLUDED.updated_at,
           payload = EXCLUDED.payload`,
        [record.matchKey, record.clubId, record.matchId, record.league, record.status, record.updatedAt, JSON.stringify(record)]
      );
    } catch {}
  }
  async close() {
    if (this.ownsPool && typeof this.pool?.end === 'function') {
      await this.pool.end().catch(() => {});
    }
  }
}

export class ServerLiveAccumulator {
  constructor({
    store = new MemoryMatchStore(60),
    fetchFn = fetch,
    now = Date.now,
    clubs = ['300', '1507', '157'],
    discoverIntervalMs = 120_000,
    pollIntervalMs = 8_000,
    flushIntervalMs = 12_000,
    maxStoredMatches = 60,
    maxLiveWatch = 6
  } = {}) {
    this.store = store;
    this.fetchFn = fetchFn;
    this.now = now;
    this.clubs = [...new Set((clubs || []).map(c => String(c).trim()).filter(c => /^[1-9]\d{0,11}$/.test(c)))];
    this.discoverIntervalMs = Math.max(15_000, Number(discoverIntervalMs) || 120_000);
    this.pollIntervalMs = Math.max(3_000, Number(pollIntervalMs) || 8_000);
    this.flushIntervalMs = Math.max(1_000, Number(flushIntervalMs) || 12_000);
    this.maxStoredMatches = Math.max(10, Number(maxStoredMatches) || 60);
    this.maxLiveWatch = Math.max(1, Math.min(12, Number(maxLiveWatch) || 6));

    this.records = new Map();
    this.dirty = new Set();
    this.inflightFlushes = new Set();
    this.lastFlushedAt = new Map();
    this.watched = new Map(); // matchKey -> { clubId, matchId, league, addedAt, lastPolledAt, retryAfter }
    this.readyPromise = null;
    this.running = false;
    this.discoverTimer = null;
    this.pollTimer = null;
    this.lastDiscoveryAt = 0;
    this.lastPollAt = 0;
    this.discovering = false;
    this.polling = false;
    this.totalPolls = 0;
  }

  async ready() {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        try {
          const loaded = await this.store.loadAll();
          for (const rec of loaded || []) {
            if (rec?.matchKey) this.records.set(rec.matchKey, rec);
          }
        } catch {}
      })();
    }
    await this.readyPromise;
  }

  _ensureRecord(clubId, matchId, league = '') {
    const ids = validateIds(clubId, matchId);
    const matchKey = `${ids.clubId}:${ids.matchId}`;
    let rec = this.records.get(matchKey);
    const resolvedLeague = validateLeague(league) || rec?.league || knownLeague(ids.clubId)?.league || 'FWCWL';
    if (!rec) {
      rec = {
        schema: 'mk97.accumulated.match.v1',
        matchKey,
        clubId: ids.clubId,
        matchId: ids.matchId,
        league: resolvedLeague,
        status: 'live',
        series: '',
        ground: '',
        result: '',
        toss: '',
        playerOfMatch: '',
        liveYouTubeLink: '',
        totalOvers: '',
        firstObservedAt: this.now(),
        updatedAt: this.now(),
        observedFromStart: false,
        pollsRecorded: 0,
        teams: [],
        innings: {},
        squads: {},
        ballByBall: [],
        commentary: []
      };
      this.records.set(matchKey, rec);
      while (this.records.size > this.maxStoredMatches) {
        const oldestKey = [...this.records.entries()]
          .sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0))[0]?.[0];
        if (!oldestKey || oldestKey === matchKey) break;
        this.records.delete(oldestKey);
      }
    } else if (resolvedLeague && !rec.league) {
      rec.league = resolvedLeague;
    }
    return rec;
  }

  _ensureInnings(rec, id, team = '', bowling = '') {
    const key = String(id || '1');
    if (!rec.innings[key]) {
      rec.innings[key] = {
        id: key,
        team: clean(team, 100),
        bowling: clean(bowling, 100),
        runs: '',
        wickets: '',
        overs: '',
        runRate: '',
        batters: {},
        bowlers: {},
        fow: [],
        fallOfWickets: [],
        partnerships: [],
        oversLog: {},
        extras: null,
        didNotBat: [],
        complete: false,
        imported: false,
        lastBallsSig: '',
        lastWickets: -1
      };
    } else {
      if (team) rec.innings[key].team = clean(team, 100);
      if (bowling) rec.innings[key].bowling = clean(bowling, 100);
      if (!Array.isArray(rec.innings[key].didNotBat)) rec.innings[key].didNotBat = [];
      if (!Array.isArray(rec.innings[key].fallOfWickets)) rec.innings[key].fallOfWickets = [];
    }
    return rec.innings[key];
  }

  _addSquadPlayer(rec, teamName, player, teamId = '') {
    const tName = clean(teamName, 100);
    const decoded = clean(player?.name, 140);
    const isCaptain = Boolean(player?.isCaptain || /\(\s*c(?:\s*&\s*wk)?\s*\)/i.test(decoded));
    const isWicketKeeper = Boolean(player?.isWicketKeeper || /\(\s*(?:c\s*&\s*)?wk\s*\)|†/i.test(decoded));
    const pName = decoded.replace(/^\s*[†*]+\s*/, '').replace(/\s*(?:\((?:c|wk|c\s*&\s*wk)\)|[*†])+\s*$/i, '').trim();
    if (!tName || !pName) return;
    const tk = normKey(tName);
    if (!tk) return;
    if (!rec.squads[tk]) rec.squads[tk] = { team: tName, teamId: clean(teamId, 20), players: {} };
    if (teamId && !rec.squads[tk].teamId) rec.squads[tk].teamId = clean(teamId, 20);
    const pk = resolvePlayerKey(rec.squads[tk].players, { id: player?.id, name: pName });
    if (!pk) return;
    const prev = rec.squads[tk].players[pk] || {};
    rec.squads[tk].players[pk] = {
      id: clean(player?.id || prev.id, 30),
      name: pName,
      ...(isCaptain || prev.isCaptain ? { isCaptain: true } : {}),
      ...(isWicketKeeper || prev.isWicketKeeper ? { isWicketKeeper: true } : {}),
      played: true
    };
  }

  /** Record a normalized CricClubs score snapshot into the server accumulator. */
  recordScore(score, { league = '', flushNow = false } = {}) {
    if (!score?.clubId || !score?.matchId || score.status === 'scheduled') return null;
    const rec = this._ensureRecord(score.clubId, score.matchId, league);
    const ts = this.now();

    const prevStatus = rec.status;
    rec.status = score.status || rec.status;
    rec.series = score.series || rec.series;
    rec.ground = score.ground || rec.ground;
    rec.result = score.result || rec.result;
    rec.toss = score.stats?.toss || rec.toss;
    rec.playerOfMatch = score.stats?.playerOfMatch || rec.playerOfMatch;
    rec.liveYouTubeLink = score.stats?.liveYouTubeLink || rec.liveYouTubeLink;
    rec.totalOvers = score.totalOvers || rec.totalOvers;
    if (Array.isArray(score.teams) && score.teams.length) rec.teams = score.teams;

    // Detect if we started recording right from the opening over of the match
    const curBalls = oversToBalls(score.overs);
    if (rec.pollsRecorded === 0 && String(score.innings || '1') === '1' && curBalls !== null && curBalls <= 6 && Number(score.wickets || 0) === 0) {
      rec.observedFromStart = true;
    }
    rec.pollsRecorded++;
    rec.updatedAt = ts;

    let importantChange = prevStatus !== rec.status;

    const activeId = String(score.innings || '1');
    const activeTeamObj = (score.teams || []).find(t => normKey(t.code) === normKey(score.batting) || normKey(t.name) === normKey(score.batting));
    const oppTeamObj = (score.teams || []).find(t => t !== activeTeamObj);
    const batTeamName = activeTeamObj?.name || score.batting || 'Team A';
    const bowlTeamName = oppTeamObj?.name || score.bowling || 'Team B';

    // Record any innings cards already present
    for (const card of score.inningsCards || []) {
      const inn = this._ensureInnings(rec, card.id, card.team, card.bowling);
      if (card.runs !== '' && card.runs != null) inn.runs = String(card.runs);
      if (card.wickets !== '' && card.wickets != null) inn.wickets = String(card.wickets);
      if (card.overs !== '' && card.overs != null) inn.overs = String(card.overs);
      if (card.runRate) inn.runRate = String(card.runRate);
      for (const b of card.batting || []) {
        const pk = resolvePlayerKey(inn.batters, b);
        if (!pk) continue;
        const order = inn.batters[pk]?._order ?? Object.keys(inn.batters).length;
        inn.batters[pk] = mergePlayer(inn.batters[pk], { ...b, strikeRate: b.strikeRate || calcSr(b.runs, b.balls), _order: order });
        this._addSquadPlayer(rec, card.team, b);
      }
      for (const bw of card.bowlers || []) {
        const pk = resolvePlayerKey(inn.bowlers, bw);
        if (!pk) continue;
        const order = inn.bowlers[pk]?._order ?? Object.keys(inn.bowlers).length;
        inn.bowlers[pk] = mergePlayer(inn.bowlers[pk], { ...bw, economy: bw.economy || calcEcon(bw.runs, bw.overs), _order: order });
        this._addSquadPlayer(rec, card.bowling, bw);
      }
    }

    // Record active innings live players, dismissal, bowler, FOW, partnership & over log
    const activeInn = this._ensureInnings(rec, activeId, batTeamName, bowlTeamName);
    activeInn.runs = String(score.runs ?? activeInn.runs);
    activeInn.wickets = String(score.wickets ?? activeInn.wickets);
    activeInn.overs = String(score.overs ?? activeInn.overs);
    activeInn.runRate = String(score.runRate || activeInn.runRate);

    const wktNum = Number(score.wickets);
    const wicketFellNow = activeInn.lastWickets >= 0 && Number.isFinite(wktNum) && wktNum > activeInn.lastWickets;
    if (wicketFellNow) importantChange = true;
    if (Number.isFinite(wktNum)) activeInn.lastWickets = wktNum;

    const lockCompleted = Boolean(activeInn.complete && score.status === 'complete');
    if (!lockCompleted) for (const b of score.batters || []) {
      const pk = resolvePlayerKey(activeInn.batters, b);
      if (!pk) continue;
      const isNew = !activeInn.batters[pk];
      const order = activeInn.batters[pk]?._order ?? Object.keys(activeInn.batters).length;
      const dis = parseDismissal(b.status);
      activeInn.batters[pk] = mergePlayer(activeInn.batters[pk], {
        ...b,
        strikeRate: b.strikeRate || calcSr(b.runs, b.balls),
        ...(dis.kind ? { dismissalKind: dis.kind } : {}),
        ...(dis.bowler ? { bowlerName: dis.bowler } : {}),
        ...(dis.fielder ? { fielderName: dis.fielder } : {}),
        _order: order
      });
      if (isNew) importantChange = true;
      this._addSquadPlayer(rec, batTeamName, b, activeTeamObj?.id);
    }

    if (!lockCompleted && score.lastOut?.name && Number(score.wickets) > 0) {
      const lo = score.lastOut;
      const pk = resolvePlayerKey(activeInn.batters, lo);
      const dis = parseDismissal(lo.status);
      if (pk) {
        const order = activeInn.batters[pk]?._order ?? Object.keys(activeInn.batters).length;
        activeInn.batters[pk] = mergePlayer(activeInn.batters[pk], {
          ...lo,
          status: lo.status || 'out',
          strikeRate: lo.strikeRate || calcSr(lo.runs, lo.balls),
          ...(dis.kind ? { dismissalKind: dis.kind } : {}),
          ...(dis.bowler ? { bowlerName: dis.bowler } : {}),
          ...(dis.fielder ? { fielderName: dis.fielder } : {}),
          _order: order
        });
      }
      this._addSquadPlayer(rec, batTeamName, lo, activeTeamObj?.id);
      if (dis.bowler) this._addSquadPlayer(rec, bowlTeamName, { name: dis.bowler }, oppTeamObj?.id);
      if (dis.fielder && dis.fielder !== dis.bowler) this._addSquadPlayer(rec, bowlTeamName, { name: dis.fielder, isWicketKeeper: /†|^st\s+/i.test(clean(lo.status, 200)) }, oppTeamObj?.id);

      // Compute accurate FOW runs using partnership offset (or exact score on wicket-fall tick)
      const totalRunsNum = Number(score.runs);
      const pRuns = score.stats?.partnership?.runs != null ? Number(score.stats.partnership.runs) : NaN;
      const pBalls = score.stats?.partnership?.balls != null ? Number(score.stats.partnership.balls) : NaN;
      if (wktNum > 0 && !activeInn.fow.some(f => normKey(f.batter) === normKey(lo.name))) {
        const fowRuns = wicketFellNow
          ? String(score.runs ?? '')
          : Number.isFinite(totalRunsNum) && Number.isFinite(pRuns) && pRuns >= 0 && pRuns <= totalRunsNum
            ? String(totalRunsNum - pRuns)
            : (Number.isFinite(pBalls) && pBalls > 0 ? '' : String(score.runs ?? ''));
        const fowOver = (wicketFellNow || !Number.isFinite(pBalls) || pBalls === 0) ? String(score.overs ?? '') : '';
        if (fowRuns !== '') {
          activeInn.fow.push({ wicket: String(wktNum), runs: fowRuns, over: fowOver, batter: lo.name });
          activeInn.fow.sort((a, b) => Number(a.wicket) - Number(b.wicket));
          importantChange = true;
        }
      }
    }

    if (!lockCompleted && score.bowler?.name) {
      const bw = score.bowler;
      const pk = resolvePlayerKey(activeInn.bowlers, bw);
      if (pk) {
        const isNew = !activeInn.bowlers[pk];
        const order = activeInn.bowlers[pk]?._order ?? Object.keys(activeInn.bowlers).length;
        activeInn.bowlers[pk] = mergePlayer(activeInn.bowlers[pk], {
          ...bw,
          economy: bw.economy || calcEcon(bw.runs, bw.overs),
          _order: order
        });
        if (isNew) importantChange = true;
      }
      this._addSquadPlayer(rec, bowlTeamName, bw, oppTeamObj?.id);
    }

    // Track partnerships across wickets
    if (score.stats?.partnership?.runs != null) {
      const p = score.stats.partnership;
      const b1 = p.batters?.[0]?.name || '';
      const b2 = p.batters?.[1]?.name || '';
      const standKey = [normKey(b1), normKey(b2)].sort().join(':');
      const wicketOrdinal = Number.isFinite(wktNum) ? String(wktNum + 1) : 'Current';
      const stand = {
        wicket: score.status === 'complete' ? `${wicketOrdinal}*` : wicketOrdinal,
        runs: String(p.runs),
        balls: String(p.balls ?? ''),
        batter1: b1,
        batter2: b2,
        ...(p.batters?.[0]?.runs != null ? { batter1Runs: String(p.batters[0].runs) } : {}),
        ...(p.batters?.[0]?.balls != null ? { batter1Balls: String(p.batters[0].balls) } : {}),
        ...(p.batters?.[1]?.runs != null ? { batter2Runs: String(p.batters[1].runs) } : {}),
        ...(p.batters?.[1]?.balls != null ? { batter2Balls: String(p.batters[1].balls) } : {})
      };
      const existingIdx = activeInn.partnerships.findIndex(x => [normKey(x.batter1), normKey(x.batter2)].sort().join(':') === standKey);
      if (existingIdx >= 0) activeInn.partnerships[existingIdx] = stand;
      else if (b1 || b2 || Number(p.runs) > 0) activeInn.partnerships.push(stand);
    }

    // Record over-by-over summary & ball-by-ball transition log
    if (Array.isArray(score.balls) && score.balls.length && score.overs) {
      const ovMatch = String(score.overs).match(/^(\d{1,3})(?:\.([0-5]))?$/);
      if (ovMatch) {
        const overNum = Number(ovMatch[1]) + (ovMatch[2] && Number(ovMatch[2]) > 0 ? 1 : 0);
        if (overNum > 0) {
          const cleanBalls = score.balls.slice(-12).map(b => clean(b, 8)).filter(Boolean);
          let ovRuns = 0, ovWkts = 0;
          for (const b of cleanBalls) {
            const up = b.toUpperCase();
            if (up === 'W' || /^W\+/.test(up) || up === 'OUT') ovWkts++;
            const num = up.match(/^(\d+)/);
            if (num) ovRuns += Number(num[1]);
            else if (/WD|NB/.test(up)) ovRuns += 1;
          }
          const overKey = String(overNum);
          const isNewOver = !activeInn.oversLog[overKey];
          activeInn.oversLog[overKey] = {
            over: overKey,
            runs: String(ovRuns),
            wickets: String(ovWkts),
            cumulativeRuns: String(score.runs ?? ''),
            cumulativeWickets: String(score.wickets ?? ''),
            bowler: score.bowler?.name || '',
            balls: cleanBalls
          };
          if (isNewOver) importantChange = true;

          // Append factual delivery event when the ball list advances
          const sig = `${activeId}:${score.overs}:${cleanBalls.join(',')}`;
          if (sig !== activeInn.lastBallsSig && score.status === 'live') {
            activeInn.lastBallsSig = sig;
            const lastBall = cleanBalls[cleanBalls.length - 1] || '';
            const up = lastBall.toUpperCase();
            const isSix = up === '6' || /^6[A-Z]+/.test(up);
            const isFour = !isSix && (up === '4' || /^4[A-Z]+/.test(up));
            const isWicket = up === 'W' || /^W\+/.test(up) || up === 'OUT';
            const striker = score.batters?.[0]?.name || '';
            const bowlerName = score.bowler?.name || '';
            const label = isWicket
              ? `WICKET! ${score.lastOut?.name || striker} ${score.lastOut?.status || 'out'}`.trim()
              : isSix ? 'SIX (6 runs)' : isFour ? 'FOUR (4 runs)' : lastBall === '.' ? 'No run' : `${lastBall}`;
            const line = [bowlerName && striker ? `${bowlerName} to ${striker}` : (bowlerName || striker), label].filter(Boolean).join(', ');
            const id = `srv-${activeId}-${score.overs}-${cleanBalls.length}`;
            if (!rec.ballByBall.some(d => d.id === id)) {
              rec.ballByBall.push({
                id,
                innings: activeId,
                over: String(score.overs),
                bowler: bowlerName,
                batter: striker,
                runs: up.match(/^(\d+)/)?.[1] || (isWicket || lastBall === '.' ? '0' : '1'),
                ...(isFour ? { isFour: true } : {}),
                ...(isSix ? { isSix: true } : {}),
                ...(isWicket ? { isWicket: true } : {}),
                text: `${line} (${score.batting} ${score.runs}/${score.wickets})`
              });
              if (rec.ballByBall.length > 360) rec.ballByBall = rec.ballByBall.slice(-360);
            }
          }
        }
      }
    }

    this.dirty.add(rec.matchKey);
    const lastFlush = this.lastFlushedAt.get(rec.matchKey) || 0;
    if (flushNow || importantChange || ts - lastFlush >= this.flushIntervalMs) {
      this._flushOne(rec.matchKey).catch(() => {});
    }
    return this.getAccumulatedView(rec.clubId, rec.matchId);
  }

  /** Persist a complete imported or scraped scorecard document durably for all viewers. */
  recordImportedScorecard(score, document, { league = '', flushNow = true } = {}) {
    const clubId = score?.clubId || document?.clubId;
    const matchId = score?.matchId || document?.matchId;
    if (!clubId || !matchId || !document) return null;
    const rec = this._ensureRecord(clubId, matchId, league || document.league || '');
    const ts = this.now();
    rec.status = score?.status || rec.status || 'complete';
    rec.series = score?.series || document.metadata?.series || rec.series;
    rec.ground = score?.ground || document.metadata?.ground || rec.ground;
    rec.result = score?.result || document.metadata?.result || rec.result;
    rec.toss = score?.stats?.toss || document.metadata?.toss || rec.toss;
    rec.playerOfMatch = score?.stats?.playerOfMatch || document.metadata?.playerOfMatch || rec.playerOfMatch;
    rec.liveYouTubeLink = score?.stats?.liveYouTubeLink || rec.liveYouTubeLink;
    rec.totalOvers = score?.totalOvers || document.metadata?.totalOvers || rec.totalOvers;
    if (Array.isArray(score?.teams) && score.teams.length) rec.teams = score.teams;
    rec.updatedAt = ts;
    rec.importedAt = ts;
    rec.origin = document.origin || 'imported';

    const cards = (score?.inningsCards?.length && score.inningsCards.some(c => c.batting?.length || c.bowlers?.length))
      ? score.inningsCards
      : (document.inningsCards || []);
    for (const [idx, card] of cards.entries()) {
      const id = String(card.id || idx + 1);
      const inn = this._ensureInnings(rec, id, card.team, card.bowling);
      if (card.runs !== '' && card.runs != null) inn.runs = String(card.runs);
      if (card.wickets !== '' && card.wickets != null) inn.wickets = String(card.wickets);
      if (card.overs !== '' && card.overs != null) inn.overs = String(card.overs);
      if (card.runRate) inn.runRate = String(card.runRate);
      if (card.complete) inn.complete = true;
      inn.imported = true;
      if (card.extras && (card.extras.total !== '' || card.extras.text)) inn.extras = card.extras;
      if (Array.isArray(card.didNotBat) && card.didNotBat.length) inn.didNotBat = [...new Set(card.didNotBat)].slice(0, 15);
      if (Array.isArray(card.fallOfWickets) && card.fallOfWickets.length) inn.fallOfWickets = card.fallOfWickets.slice(0, 20);
      if (Array.isArray(card.fallOfWicketsList) && card.fallOfWicketsList.length) inn.fow = card.fallOfWicketsList.slice(0, 20);
      if (Array.isArray(card.partnerships) && card.partnerships.length) inn.partnerships = card.partnerships.slice(0, 20);
      if (Array.isArray(card.batting) && card.batting.length) {
        if (card.complete) inn.batters = {};
        for (const [bIdx, b] of card.batting.entries()) {
          const pk = playerKey(b);
          if (!pk) continue;
          const dis = parseDismissal(b.status);
          inn.batters[pk] = mergePlayer(inn.batters[pk], {
            ...b,
            strikeRate: b.strikeRate || calcSr(b.runs, b.balls),
            ...(dis.kind ? { dismissalKind: dis.kind } : {}),
            ...(dis.bowler ? { bowlerName: dis.bowler } : {}),
            ...(dis.fielder ? { fielderName: dis.fielder } : {}),
            _order: bIdx
          });
          this._addSquadPlayer(rec, card.team, b);
        }
      }
      for (const dnb of card.didNotBat || []) this._addSquadPlayer(rec, card.team, { name: dnb });
      if (Array.isArray(card.bowlers) && card.bowlers.length) {
        if (card.complete) inn.bowlers = {};
        for (const [bwIdx, bw] of card.bowlers.entries()) {
          const pk = playerKey(bw);
          if (!pk) continue;
          inn.bowlers[pk] = mergePlayer(inn.bowlers[pk], {
            ...bw,
            economy: bw.economy || calcEcon(bw.runs, bw.overs),
            _order: bwIdx
          });
          this._addSquadPlayer(rec, card.bowling, bw);
        }
      }
      for (const ov of card.overSummary || []) {
        if (ov?.over) inn.oversLog[String(ov.over)] = ov;
      }
    }
    for (const sq of document.squads || score?.squads || []) {
      for (const p of sq.players || []) this._addSquadPlayer(rec, sq.team, p, sq.teamId);
    }
    if (Array.isArray(document.ballByBall) && document.ballByBall.length) {
      rec.ballByBall = document.ballByBall.slice(-360);
    }
    if (Array.isArray(document.commentary) && document.commentary.length) {
      rec.commentary = document.commentary.slice(-120);
    }
    this.dirty.add(rec.matchKey);
    if (flushNow) this._flushOne(rec.matchKey).catch(() => {});
    return this.getAccumulatedView(rec.clubId, rec.matchId);
  }

  async _flushOne(matchKey) {
    const rec = this.records.get(matchKey);
    if (!rec) return;
    this.dirty.delete(matchKey);
    this.lastFlushedAt.set(matchKey, this.now());
    const task = this.store.save(rec);
    this.inflightFlushes.add(task);
    try { await task; } finally { this.inflightFlushes.delete(task); }
  }

  async flushAll() {
    const keys = [...this.dirty];
    for (const k of keys) await this._flushOne(k);
    if (this.inflightFlushes.size) await Promise.allSettled([...this.inflightFlushes]);
  }

  /** Async lookup that also checks durable store if match was evicted from memory cache. */
  async getAccumulatedViewAsync(clubId, matchId) {
    await this.ready();
    const ids = validateIds(clubId, matchId);
    const matchKey = `${ids.clubId}:${ids.matchId}`;
    if (!this.records.has(matchKey)) {
      try {
        const stored = await this.store.get(matchKey);
        if (stored?.schema === 'mk97.accumulated.match.v1' && stored.matchKey === matchKey) {
          this.records.set(matchKey, stored);
        }
      } catch {}
    }
    return this.getAccumulatedView(ids.clubId, ids.matchId);
  }

  /** Export a clean public view of an accumulated match scorecard. */
  getAccumulatedView(clubId, matchId) {
    const ids = validateIds(clubId, matchId);
    const rec = this.records.get(`${ids.clubId}:${ids.matchId}`);
    if (!rec) return null;

    const inningsCards = Object.values(rec.innings)
      .sort((a, b) => Number(a.id) - Number(b.id))
      .filter(inn => {
        if (rec.status === 'live' && String(inn.id) === '2') {
          const started = Object.keys(inn.batters || {}).length > 0 || Object.keys(inn.bowlers || {}).length > 0 || Number(inn.runs) > 0 || (oversToBalls(inn.overs) || 0) > 0;
          if (!started) return false;
        }
        return true;
      })
      .map(inn => {
        const batting = Object.values(inn.batters)
          .sort((a, b) => (a._order ?? 999) - (b._order ?? 999))
          .map(({ _order, ...rest }) => rest);
        const bowlers = Object.values(inn.bowlers)
          .sort((a, b) => (a._order ?? 999) - (b._order ?? 999))
          .map(({ _order, ...rest }) => rest);
        const overSummary = Object.values(inn.oversLog || {}).sort((a, b) => Number(a.over) - Number(b.over));
        const expectedBalls = oversToBalls(inn.overs);
        const bowledBalls = bowlers.reduce((sum, bw) => sum + (oversToBalls(bw.overs) || 0), 0);
        const bowlingReconciled = Boolean(expectedBalls > 0 && bowledBalls === expectedBalls);
        const card = {
          id: inn.id,
          team: inn.team,
          bowling: inn.bowling,
          runs: inn.runs,
          wickets: inn.wickets,
          overs: inn.overs,
          runRate: /^\d+(?:\.\d{1,2})?$/.test(String(inn.runRate || '')) ? String(inn.runRate) : '',
          batting,
          bowlers,
          ...(inn.extras ? { extras: inn.extras } : {}),
          ...(inn.didNotBat?.length ? { didNotBat: inn.didNotBat } : {}),
          fallOfWickets: inn.fallOfWickets?.length ? inn.fallOfWickets : inn.fow.map(f => `${f.runs}-${f.wicket} (${f.batter}${f.over ? `, ${f.over} ov` : ''})`),
          fallOfWicketsList: inn.fow,
          partnerships: inn.partnerships,
          overSummary,
          complete: Boolean(inn.complete),
          ...(inn.imported ? { imported: true } : {}),
          serverAccumulated: true,
          bowlingReconciled
        };
        card.analytics = computeInningsAnalytics(card);
        return card;
      });

    const squads = Object.values(rec.squads || {})
      .map(s => ({
        team: s.team,
        ...(s.teamId ? { teamId: s.teamId } : {}),
        players: Object.values(s.players || {}).slice(0, 25)
      }))
      .filter(s => s.players.length > 0);

    return {
      schema: 'mk97.accumulated.view.v1',
      clubId: rec.clubId,
      matchId: rec.matchId,
      league: rec.league,
      status: rec.status,
      series: rec.series,
      ground: rec.ground,
      result: rec.result,
      toss: rec.toss,
      playerOfMatch: rec.playerOfMatch,
      liveYouTubeLink: rec.liveYouTubeLink,
      totalOvers: rec.totalOvers,
      teams: rec.teams,
      inningsCards,
      squads,
      ballByBall: rec.ballByBall || [],
      ...(rec.commentary?.length ? { commentary: rec.commentary } : {}),
      meta: {
        backend: this.store.backend || 'memory',
        pollsRecorded: rec.pollsRecorded,
        observedFromStart: Boolean(rec.observedFromStart),
        ...(rec.importedAt ? { importedAt: rec.importedAt, origin: rec.origin || 'imported' } : {}),
        firstObservedAt: rec.firstObservedAt,
        updatedAt: rec.updatedAt,
        battingRows: inningsCards.reduce((n, c) => n + c.batting.length, 0),
        bowlingRows: inningsCards.reduce((n, c) => n + c.bowlers.length, 0),
        completeInnings: inningsCards.filter(c => c.complete).length
      }
    };
  }

  /** Merge server-accumulated innings/squads/ballByBall into a normalized score without overriding complete scraped cards. */
  enrichScore(score) {
    if (!score?.clubId || !score?.matchId) return score;
    const view = this.getAccumulatedView(score.clubId, score.matchId);
    if (!view) return score;

    const baseInnings = Array.isArray(score.inningsCards) && score.inningsCards.length
      ? score.inningsCards
      : view.inningsCards;

    const mergedInnings = baseInnings.map(card => {
      const acc = view.inningsCards.find(c => String(c.id) === String(card.id) || (normKey(c.team) && normKey(c.team) === normKey(card.team)));
      if (!acc) return card;
      if (card.complete) return card;
      const batting = acc.complete ? acc.batting : ((card.batting?.length || 0) >= acc.batting.length && (card.batting?.length || 0) > 0 ? card.batting : acc.batting);
      const bowlers = acc.complete ? acc.bowlers : ((card.bowlers?.length || 0) >= acc.bowlers.length && (card.bowlers?.length || 0) > 0 ? card.bowlers : acc.bowlers);
      return {
        ...card,
        complete: Boolean(card.complete || acc.complete),
        ...(acc.imported ? { imported: true } : {}),
        batting,
        bowlers,
        ...(card.extras ? { extras: card.extras } : acc.extras ? { extras: acc.extras } : {}),
        ...(card.didNotBat?.length ? { didNotBat: card.didNotBat } : acc.didNotBat?.length ? { didNotBat: acc.didNotBat } : {}),
        fallOfWickets: card.fallOfWickets?.length ? card.fallOfWickets : acc.fallOfWickets,
        fallOfWicketsList: card.fallOfWicketsList?.length ? card.fallOfWicketsList : acc.fallOfWicketsList,
        partnerships: card.partnerships?.length ? card.partnerships : acc.partnerships,
        overSummary: card.overSummary?.length ? card.overSummary : acc.overSummary,
        analytics: card.analytics?.topBatter ? card.analytics : acc.analytics,
        serverAccumulated: true,
        ...(acc.bowlingReconciled ? { bowlingReconciled: true } : {})
      };
    });

    // Also include any earlier innings captured by the server that aren't in score.inningsCards
    for (const acc of view.inningsCards) {
      if (!mergedInnings.some(c => String(c.id) === String(acc.id))) {
        mergedInnings.push(acc);
      }
    }
    mergedInnings.sort((a, b) => Number(a.id) - Number(b.id));

    const active = mergedInnings.find(c => String(c.id) === String(score.innings));
    const allComplete = mergedInnings.length > 0 && mergedInnings.every(c => c.complete);
    const mergedCards = score.cards?.complete
      ? score.cards
      : {
          batting: active?.batting?.length ? active.batting : (score.cards?.batting || []),
          bowling: active?.bowlers?.length ? active.bowlers : (score.cards?.bowling || []),
          complete: Boolean(active?.complete || score.cards?.complete)
        };

    return {
      ...score,
      ...(allComplete ? { source: 'CricClubs ticker + scorecard', scorecard: { state: 'complete', fetchedAt: view.meta.updatedAt || Date.now(), message: 'Full scorecard loaded from MK97 Cloud.' } } : {}),
      inningsCards: mergedInnings,
      cards: mergedCards,
      ...(view.commentary?.length && !score.commentary?.length ? { commentary: view.commentary } : {}),
      squads: score.squads?.length ? score.squads : view.squads,
      ballByBall: score.ballByBall?.length ? score.ballByBall : view.ballByBall,
      serverAccumulator: view.meta
    };
  }

  /** Explicitly add a match to immediate background server watching. */
  watchMatch({ clubId, matchId, league = '' }) {
    const ids = validateIds(clubId, matchId);
    const matchKey = `${ids.clubId}:${ids.matchId}`;
    const resolvedLeague = validateLeague(league) || knownLeague(ids.clubId)?.league || 'FWCWL';
    if (!this.watched.has(matchKey) && this.watched.size >= this.maxLiveWatch) {
      // Evict oldest completed or least recently polled watched match
      const victim = [...this.watched.entries()]
        .sort((a, b) => (a[1].addedAt || 0) - (b[1].addedAt || 0))[0]?.[0];
      if (victim) this.watched.delete(victim);
    }
    this.watched.set(matchKey, {
      clubId: ids.clubId,
      matchId: ids.matchId,
      league: resolvedLeague,
      addedAt: this.now(),
      lastPolledAt: 0,
      retryAfter: 0
    });
    return { ok: true, matchKey, clubId: ids.clubId, matchId: ids.matchId, league: resolvedLeague };
  }

  async _fetchLiveMatch(clubId, matchId) {
    const url = `https://cricclubs.com/liveScoreOverlayData.do?clubId=${encodeURIComponent(clubId)}&matchId=${encodeURIComponent(matchId)}`;
    const response = await this.fetchFn(url, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 429) {
      const retry = Number(response.headers.get('retry-after')) || 60;
      await response.body?.cancel();
      throw Object.assign(new Error('Rate limited'), { retryMs: Math.min(300_000, Math.max(15_000, retry * 1000)) });
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const text = await response.text();
    if (text.length > 2_000_000) return null;
    const raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!raw?.values || typeof raw.values !== 'object') return null;
    return normalizeScore(raw, { clubId, matchId }, this.now());
  }

  async discoverLiveMatches() {
    if (this.discovering || !this.clubs.length) return [];
    this.discovering = true;
    const found = [];
    try {
      await this.ready();
      for (const clubId of this.clubs) {
        const league = knownLeague(clubId)?.league || 'FWCWL';
        try {
          const result = await discoverLeagueSchedule({ clubId, league, limit: 24, fetchFn: this.fetchFn, force: true });
          for (const m of result?.matches || []) {
            if (m.status === 'live' && /^[1-9]\d{0,11}$/.test(String(m.matchId))) {
              this.watchMatch({ clubId: m.clubId, matchId: m.matchId, league: m.league || league });
              found.push(`${m.clubId}:${m.matchId}`);
            }
          }
        } catch {}
      }
      this.lastDiscoveryAt = this.now();
    } finally {
      this.discovering = false;
    }
    return found;
  }

  async pollWatchedOnce() {
    if (this.polling || !this.watched.size) return 0;
    this.polling = true;
    let polled = 0;
    try {
      await this.ready();
      const entries = [...this.watched.entries()];
      for (const [matchKey, item] of entries) {
        if (this.now() < (item.retryAfter || 0)) continue;
        // Auto-expire unstarted watched matches after 8 hours to keep memory bounded
        if (!this.records.has(matchKey) && this.now() - (item.addedAt || 0) > 8 * 3600_000) {
          this.watched.delete(matchKey);
          continue;
        }
        try {
          const score = await this._fetchLiveMatch(item.clubId, item.matchId);
          item.lastPolledAt = this.now();
          this.totalPolls++;
          polled++;
          if (score) {
            this.recordScore(score, { league: item.league, flushNow: score.status === 'complete' });
            // Stop actively polling once match finishes (keep accumulated scorecard in store!)
            if (score.status === 'complete') {
              this.watched.delete(matchKey);
            }
          }
        } catch (err) {
          if (err?.retryMs) item.retryAfter = this.now() + err.retryMs;
        }
      }
      this.lastPollAt = this.now();
    } finally {
      this.polling = false;
    }
    return polled;
  }

  start({ initialDelayMs = 3_000, isBusy = null } = {}) {
    if (this.running) return;
    this.running = true;
    this.isBusy = typeof isBusy === 'function' ? isBusy : null;
    this.ready().catch(() => {});

    const runDiscovery = () => {
      if (!this.running || this.isBusy?.()) return;
      this.discoverLiveMatches().then(() => {
        if (this.running && !this.isBusy?.() && this.watched.size) this.pollWatchedOnce().catch(() => {});
      }).catch(() => {});
    };

    const startTimer = setTimeout(() => {
      if (!this.running) return;
      runDiscovery();
      this.discoverTimer = setInterval(runDiscovery, this.discoverIntervalMs);
      this.discoverTimer.unref?.();
    }, Math.max(0, Number(initialDelayMs) || 0));
    startTimer.unref?.();
    this._startTimer = startTimer;

    this.pollTimer = setInterval(() => {
      if (!this.running) return;
      this.pollWatchedOnce().catch(() => {});
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  async stop() {
    this.running = false;
    clearTimeout(this._startTimer);
    clearInterval(this.discoverTimer);
    clearInterval(this.pollTimer);
    this._startTimer = null;
    this.discoverTimer = null;
    this.pollTimer = null;
    await this.flushAll().catch(() => {});
    await this.store.close?.().catch(() => {});
  }

  status() {
    return {
      enabled: true,
      running: this.running,
      backend: this.store.backend || 'memory',
      clubs: this.clubs,
      activeLiveWatches: [...this.watched.values()].map(w => ({ clubId: w.clubId, matchId: w.matchId, league: w.league, lastPolledAt: w.lastPolledAt })),
      storedMatches: this.records.size,
      totalPolls: this.totalPolls,
      lastDiscoveryAt: this.lastDiscoveryAt,
      lastPollAt: this.lastPollAt
    };
  }
}

export async function createConfiguredMatchStore(env = process.env, existingPool = null) {
  if (existingPool) {
    const pgStore = new PostgresMatchStore(existingPool, 120, false);
    try { await pgStore.init(); return pgStore; } catch {}
  } else if (env.DATABASE_URL) {
    try {
      const { Pool } = await import('pg');
      const pool = new Pool(postgresOptions(env.DATABASE_URL, env.DATABASE_CA_CERT));
      pool.on('error', () => {});
      const pgStore = new PostgresMatchStore(pool, 120, true);
      await pgStore.init();
      return pgStore;
    } catch {}
  }
  const dir = env.LIVE_ACCUMULATOR_DIR || path.join(os.tmpdir(), 'mk97-live-scorecards');
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return new FileMatchStore(dir);
  } catch {
    return new MemoryMatchStore();
  }
}
