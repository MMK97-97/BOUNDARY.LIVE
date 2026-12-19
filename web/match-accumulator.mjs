// Automatic, zero-fabrication Live Match Scorecard & Timeline Accumulator.
// Merges all source-supplied live overlay players (batters, lastOut, bowler, partnership,
// dismissal bowlers, MoM) into innings cards immediately on 1 click, and automatically
// accumulates every batter, bowler, fall-of-wicket, and over-by-over ball log seen
// while following a live match (persisted locally per clubId:matchId).
import { clean } from './score-data.mjs';

const STORAGE_PREFIX = 'mk97.matchlog.';
const MAX_STORED_MATCHES = 18;

const normKey = v => clean(v, 120).toLowerCase().replace(/[^a-z0-9]/g, '');
const playerKey = p => (p?.id ? `id:${String(p.id)}` : p?.name ? `n:${normKey(p.name)}` : '');

function calcStrikeRate(runs, balls) {
  const r = Number(runs), b = Number(balls);
  return Number.isFinite(r) && Number.isFinite(b) && b > 0 ? ((r * 100) / b).toFixed(1) : '';
}

function calcEconomy(runs, oversStr) {
  const m = String(oversStr || '').match(/^(\d{1,3})(?:\.([0-5]))?$/);
  if (!m) return '';
  const balls = Number(m[1]) * 6 + Number(m[2] || 0);
  const r = Number(runs);
  return balls > 0 && Number.isFinite(r) ? ((r * 6) / balls).toFixed(2) : '';
}

function extractDismissalPeople(status) {
  const text = clean(status, 200);
  if (!text || /^not\s+out\b/i.test(text)) return { bowler: '', fielder: '' };
  const cAndB = text.match(/^c\s*(?:&|and)\s*b\s+(.+)$/i);
  if (cAndB) { const b = clean(cAndB[1], 80); return { bowler: b, fielder: b }; }
  const st = text.match(/^st\s+(.+?)\s+b\s+(.+)$/i);
  if (st) return { fielder: clean(st[1].replace(/[†*]/g, ''), 80), bowler: clean(st[2], 80) };
  const caught = text.match(/^c\s+(.+?)\s+b\s+(.+)$/i);
  if (caught) return { fielder: clean(caught[1].replace(/[†*]/g, ''), 80), bowler: clean(caught[2], 80) };
  const lbw = text.match(/^lbw\s+(?:b\s+)?(.+)$/i);
  if (lbw) return { bowler: clean(lbw[1], 80), fielder: '' };
  const runOut = text.match(/^run\s*out(?:\s*\(([^)]+)\))?/i);
  if (runOut) return { bowler: '', fielder: clean(runOut[1] || '', 80) };
  const bowled = text.match(/^b\s+(.+)$/i);
  if (bowled) return { bowler: clean(bowled[1], 80), fielder: '' };
  return { bowler: '', fielder: '' };
}

function mergePlayer(prev, next) {
  if (!prev) return { ...next };
  const out = { ...prev };
  for (const [k, v] of Object.entries(next || {})) {
    if (v !== '' && v != null && v !== false) out[k] = v;
  }
  // Prefer dismissal status over "not out" once a batter is out
  if (prev.status && !/^not\s+out$/i.test(prev.status) && /^not\s+out$/i.test(next?.status || '')) {
    out.status = prev.status;
  }
  if (Number.isInteger(prev._order)) out._order = prev._order;
  return out;
}

export function createMatchAccumulator({ storage = null } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  const memory = new Map();

  function loadLog(matchKey) {
    if (memory.has(matchKey)) return memory.get(matchKey);
    let data = null;
    if (store) {
      try {
        const raw = store.getItem(STORAGE_PREFIX + matchKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && parsed.matchKey === matchKey && parsed.v === 2) data = parsed;
        }
      } catch {}
    }
    if (!data) {
      data = { v: 2, matchKey, updatedAt: 0, innings: {}, squads: {}, ballByBall: [], serverAccumulator: null };
    }
    if (!Array.isArray(data.ballByBall)) data.ballByBall = [];
    memory.set(matchKey, data);
    return data;
  }

  function persistLog(log) {
    if (!store || !log?.matchKey) return;
    try {
      log.updatedAt = Date.now();
      store.setItem(STORAGE_PREFIX + log.matchKey, JSON.stringify(log));
      // Prune oldest match logs beyond MAX_STORED_MATCHES
      const keys = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) {
          let ts = 0;
          try { ts = Number(JSON.parse(store.getItem(k) || '{}').updatedAt) || 0; } catch {}
          keys.push({ k, ts });
        }
      }
      if (keys.length > MAX_STORED_MATCHES) {
        keys.sort((a, b) => a.ts - b.ts);
        for (const item of keys.slice(0, keys.length - MAX_STORED_MATCHES)) {
          store.removeItem(item.k);
        }
      }
    } catch {}
  }

  function ensureInnings(log, id, team = '', bowling = '') {
    const key = String(id || '1');
    if (!log.innings[key]) {
      log.innings[key] = {
        id: key,
        team: clean(team, 100),
        bowling: clean(bowling, 100),
        batters: {},
        bowlers: {},
        fow: [],
        partnerships: [],
        overs: {},
        serverAccumulated: false,
        bowlingReconciled: false
      };
    } else {
      if (team && !log.innings[key].team) log.innings[key].team = clean(team, 100);
      if (bowling && !log.innings[key].bowling) log.innings[key].bowling = clean(bowling, 100);
    }
    return log.innings[key];
  }

  function addSquadPlayer(log, teamName, player) {
    const tName = clean(teamName, 100);
    const pName = clean(player?.name, 120);
    if (!tName || !pName) return;
    const tk = normKey(tName);
    if (!tk) return;
    if (!log.squads[tk]) log.squads[tk] = { team: tName, teamId: clean(player?.teamId, 20), players: {} };
    if (player?.teamId && !log.squads[tk].teamId) log.squads[tk].teamId = clean(player.teamId, 20);
    const pk = playerKey({ id: player?.id, name: pName });
    if (!pk) return;
    const prev = log.squads[tk].players[pk] || {};
    log.squads[tk].players[pk] = {
      id: clean(player?.id || prev.id, 30),
      name: pName,
      ...(player?.isCaptain || prev.isCaptain ? { isCaptain: true } : {}),
      ...(player?.isWicketKeeper || prev.isWicketKeeper ? { isWicketKeeper: true } : {}),
      played: true
    };
  }

  function record(score) {
    if (!score?.clubId || !score?.matchId || score.status === 'scheduled') return score;
    const matchKey = `${score.clubId}:${score.matchId}`;
    const log = loadLog(matchKey);

    const activeId = String(score.innings || '1');
    const t1Obj = score.teams?.[0];
    const t2Obj = score.teams?.[1];
    const activeTeamObj = (score.teams || []).find(t => normKey(t.code) === normKey(score.batting) || normKey(t.name) === normKey(score.batting));
    const oppTeamObj = (score.teams || []).find(t => t !== activeTeamObj);
    const batTeamName = activeTeamObj?.name || score.batting || 'Team A';
    const bowlTeamName = oppTeamObj?.name || score.bowling || 'Team B';

    // 1. Seed / record any existing innings cards
    for (const card of score.inningsCards || []) {
      const inn = ensureInnings(log, card.id, card.team, card.bowling);
      if (card.serverAccumulated) inn.serverAccumulated = true;
      if (card.bowlingReconciled) inn.bowlingReconciled = true;
      for (const [idx, b] of (card.batting || []).entries()) {
        const pk = playerKey(b);
        if (pk) {
          const order = inn.batters[pk]?._order ?? Object.keys(inn.batters).length ?? idx;
          inn.batters[pk] = mergePlayer(inn.batters[pk], { ...b, strikeRate: b.strikeRate || calcStrikeRate(b.runs, b.balls), _order: order });
        }
        addSquadPlayer(log, card.team, b);
      }
      for (const dnb of card.didNotBat || []) {
        addSquadPlayer(log, card.team, { name: dnb });
      }
      for (const [idx, bw] of (card.bowlers || []).entries()) {
        const pk = playerKey(bw);
        if (pk) {
          const order = inn.bowlers[pk]?._order ?? Object.keys(inn.bowlers).length ?? idx;
          inn.bowlers[pk] = mergePlayer(inn.bowlers[pk], { ...bw, economy: bw.economy || calcEconomy(bw.runs, bw.overs), _order: order });
        }
        addSquadPlayer(log, card.bowling, bw);
      }
      if (Array.isArray(card.fallOfWicketsList) && card.fallOfWicketsList.length > (inn.fow?.length || 0)) {
        inn.fow = card.fallOfWicketsList;
      }
      if (Array.isArray(card.partnerships) && card.partnerships.length > (inn.partnerships?.length || 0)) {
        inn.partnerships = card.partnerships;
      }
      for (const ov of card.overSummary || []) {
        if (ov?.over) inn.overs[String(ov.over)] = ov;
      }
    }
    if (score.serverAccumulator) log.serverAccumulator = score.serverAccumulator;
    if (Array.isArray(score.ballByBall) && score.ballByBall.length >= (log.ballByBall?.length || 0)) {
      log.ballByBall = score.ballByBall.slice(-360);
    }

    // 2. Record active innings batters, lastOut, bowler, partnership, and over balls
    const activeInn = ensureInnings(log, activeId, batTeamName, bowlTeamName);
    if (Number(score.wickets) === 0) {
      for (const [pk, b] of Object.entries(activeInn.batters)) {
        if (b?.status && !/^not\s+out$/i.test(b.status)) delete activeInn.batters[pk];
      }
      activeInn.fow = [];
    }
    for (const b of score.batters || []) {
      const pk = playerKey(b);
      if (!pk) continue;
      const order = activeInn.batters[pk]?._order ?? Object.keys(activeInn.batters).length;
      activeInn.batters[pk] = mergePlayer(activeInn.batters[pk], {
        ...b,
        strikeRate: b.strikeRate || calcStrikeRate(b.runs, b.balls),
        _order: order
      });
      addSquadPlayer(log, batTeamName, { ...b, teamId: activeTeamObj?.id });
    }

    if (score.lastOut?.name && Number(score.wickets) > 0) {
      const lo = score.lastOut;
      const pk = playerKey(lo);
      if (pk) {
        const order = activeInn.batters[pk]?._order ?? Object.keys(activeInn.batters).length;
        activeInn.batters[pk] = mergePlayer(activeInn.batters[pk], {
          ...lo,
          status: lo.status || 'out',
          strikeRate: lo.strikeRate || calcStrikeRate(lo.runs, lo.balls),
          _order: order
        });
      }
      addSquadPlayer(log, batTeamName, { ...lo, teamId: activeTeamObj?.id });
      const people = extractDismissalPeople(lo.status);
      if (people.bowler) addSquadPlayer(log, bowlTeamName, { name: people.bowler, teamId: oppTeamObj?.id });
      if (people.fielder && people.fielder !== people.bowler) addSquadPlayer(log, bowlTeamName, { name: people.fielder, teamId: oppTeamObj?.id });

      // Record Fall of Wicket accurately using partnership offset when known (e.g., 208 - 88 = 120/5)
      const wktNum = Number(score.wickets);
      const totalRunsNum = Number(score.runs);
      const pRuns = score.stats?.partnership?.runs != null ? Number(score.stats.partnership.runs) : NaN;
      const pBalls = score.stats?.partnership?.balls != null ? Number(score.stats.partnership.balls) : NaN;
      if (wktNum > 0 && !activeInn.fow.some(f => normKey(f.batter) === normKey(lo.name))) {
        const fowRuns = Number.isFinite(totalRunsNum) && Number.isFinite(pRuns) && pRuns >= 0 && pRuns <= totalRunsNum
          ? String(totalRunsNum - pRuns)
          : (Number.isFinite(pBalls) && pBalls > 0 ? '' : String(score.runs ?? ''));
        const fowOver = (!Number.isFinite(pBalls) || pBalls === 0) ? String(score.overs ?? '') : '';
        if (fowRuns !== '') {
          activeInn.fow.push({
            wicket: String(wktNum),
            runs: fowRuns,
            over: fowOver,
            batter: lo.name
          });
        }
      }
    }

    if (score.bowler?.name) {
      const bw = score.bowler;
      const pk = playerKey(bw);
      if (pk) {
        const order = activeInn.bowlers[pk]?._order ?? Object.keys(activeInn.bowlers).length;
        activeInn.bowlers[pk] = mergePlayer(activeInn.bowlers[pk], {
          ...bw,
          economy: bw.economy || calcEconomy(bw.runs, bw.overs),
          _order: order
        });
      }
      addSquadPlayer(log, bowlTeamName, { ...bw, teamId: oppTeamObj?.id });
    }

    // Record live partnership
    if (score.stats?.partnership?.runs != null) {
      const p = score.stats.partnership;
      const b1 = p.batters?.[0]?.name || '';
      const b2 = p.batters?.[1]?.name || '';
      const standKey = [normKey(b1), normKey(b2)].sort().join(':');
      const stand = {
        wicket: score.status === 'complete' ? (Number(score.wickets) === 0 ? 'Unbroken' : 'Final') : 'Current',
        runs: String(p.runs),
        balls: String(p.balls ?? ''),
        batter1: b1,
        batter2: b2,
        ...(p.batters?.[0]?.runs != null ? { batter1Runs: String(p.batters[0].runs) } : {}),
        ...(p.batters?.[0]?.balls != null ? { batter1Balls: String(p.batters[0].balls) } : {}),
        ...(p.batters?.[1]?.runs != null ? { batter2Runs: String(p.batters[1].runs) } : {}),
        ...(p.batters?.[1]?.balls != null ? { batter2Balls: String(p.batters[1].balls) } : {})
      };
      const idx = activeInn.partnerships.findIndex(x => [normKey(x.batter1), normKey(x.batter2)].sort().join(':') === standKey);
      if (idx >= 0) activeInn.partnerships[idx] = stand;
      else if (b1 || b2 || Number(p.runs) > 0) activeInn.partnerships.push(stand);
    }

    // Record current over balls snapshot for over-by-over summary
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
          activeInn.overs[String(overNum)] = {
            over: String(overNum),
            runs: String(ovRuns),
            wickets: String(ovWkts),
            cumulativeRuns: String(score.runs ?? ''),
            cumulativeWickets: String(score.wickets ?? ''),
            bowler: score.bowler?.name || '',
            balls: cleanBalls
          };
        }
      }
    }

    // Record squads supplied by scraped scorecard/info
    for (const sq of score.squads || []) {
      for (const p of sq.players || []) addSquadPlayer(log, sq.team, { ...p, teamId: sq.teamId });
    }

    persistLog(log);

    // Build enriched view score (never sets complete: true on partial observed data!)
    const baseInnings = Array.isArray(score.inningsCards) && score.inningsCards.length
      ? score.inningsCards
      : [
          ...(t1Obj ? [{ id: '1', team: t1Obj.name, bowling: t2Obj?.name || '', runs: t1Obj.runs, wickets: t1Obj.wickets, overs: t1Obj.overs, runRate: t1Obj.runRate || '', batting: [], bowlers: [], complete: false }] : []),
          ...(t2Obj ? [{ id: '2', team: t2Obj.name, bowling: t1Obj?.name || '', runs: t2Obj.runs, wickets: t2Obj.wickets, overs: t2Obj.overs, runRate: t2Obj.runRate || '', batting: [], bowlers: [], complete: false }] : [])
        ];

    const enrichedInnings = baseInnings.map(card => {
      const obs = log.innings[String(card.id)];
      if (!obs) return card;
      const obsBatters = Object.values(obs.batters)
        .sort((a, b) => (a._order ?? 999) - (b._order ?? 999))
        .map(({ _order, ...rest }) => rest);
      const obsBowlers = Object.values(obs.bowlers)
        .sort((a, b) => (a._order ?? 999) - (b._order ?? 999))
        .map(({ _order, ...rest }) => rest);
      const batting = card.complete || (card.batting?.length >= obsBatters.length && card.batting?.length > 0)
        ? card.batting
        : obsBatters;
      const bowlers = card.complete || (card.bowlers?.length >= obsBowlers.length && card.bowlers?.length > 0)
        ? card.bowlers
        : obsBowlers;
      const partnerships = card.partnerships?.length >= (obs.partnerships?.length || 0) && card.partnerships?.length > 0 ? card.partnerships : obs.partnerships;
      const fowList = card.fallOfWicketsList?.length >= (obs.fow?.length || 0) && card.fallOfWicketsList?.length > 0 ? card.fallOfWicketsList : obs.fow;
      const obsOvers = Object.values(obs.overs).sort((a, b) => Number(a.over) - Number(b.over));
      const overSummary = card.overSummary?.length >= obsOvers.length && card.overSummary?.length > 0
        ? card.overSummary
        : obsOvers;
      const totalFours = batting.reduce((n, b) => n + (Number(b.fours) || 0), 0);
      const totalSixes = batting.reduce((n, b) => n + (Number(b.sixes) || 0), 0);
      const boundaryRuns = totalFours * 4 + totalSixes * 6;
      const totalRuns = Number(card.runs) || 0;
      const wktCount = Number(card.wickets);
      const batterRunsSum = batting.reduce((n, b) => n + (Number(b.runs) || 0), 0);
      const inferredExtras = !card.extras && Number.isFinite(wktCount) && wktCount === 0 && batting.length >= 2 && totalRuns > batterRunsSum
        ? { total: String(totalRuns - batterRunsSum), text: 'unitemized' }
        : card.extras || null;
      const analytics = card.analytics && card.complete
        ? card.analytics
        : {
            totalFours,
            totalSixes,
            boundaryRuns,
            boundaryPct: totalRuns > 0 ? Number(((boundaryRuns / totalRuns) * 100).toFixed(1)) : 0,
            extrasRuns: Number(inferredExtras?.total) || 0
          };
      return {
        ...card,
        batting,
        bowlers,
        ...(inferredExtras ? { extras: inferredExtras } : {}),
        ...(partnerships.length ? { partnerships } : {}),
        ...(fowList.length ? { fallOfWicketsList: fowList } : {}),
        ...(overSummary.length ? { overSummary } : {}),
        analytics,
        ...(card.serverAccumulated || obs.serverAccumulated ? { serverAccumulated: true } : {}),
        ...(card.bowlingReconciled || obs.bowlingReconciled ? { bowlingReconciled: true } : {}),
        partialObserved: !card.complete && (batting.length > 0 || bowlers.length > 0)
      };
    });

    const squads = score.squads?.length
      ? score.squads
      : Object.values(log.squads)
          .map(s => ({ team: s.team, ...(s.teamId ? { teamId: s.teamId } : {}), players: Object.values(s.players).slice(0, 25) }))
          .filter(s => s.players.length > 0);
    const ballByBall = score.ballByBall?.length ? score.ballByBall : (log.ballByBall || []);
    const serverAccumulator = score.serverAccumulator || log.serverAccumulator || null;

    return {
      ...score,
      inningsCards: enrichedInnings,
      ...(squads.length ? { squads } : {}),
      ...(ballByBall.length ? { ballByBall } : {}),
      ...(serverAccumulator ? { serverAccumulator } : {})
    };
  }

  /** Merge a Render server-side accumulated scorecard (mk97.accumulated.view.v1) into local state & score. */
  function mergeServerRecord(score, serverRecord) {
    if (!score?.clubId || !score?.matchId || !serverRecord || serverRecord.schema !== 'mk97.accumulated.view.v1') return score;
    if (String(serverRecord.clubId) !== String(score.clubId) || String(serverRecord.matchId) !== String(score.matchId)) return score;
    const matchKey = `${score.clubId}:${score.matchId}`;
    const log = loadLog(matchKey);

    for (const card of serverRecord.inningsCards || []) {
      const inn = ensureInnings(log, card.id, card.team, card.bowling);
      inn.serverAccumulated = true;
      if (card.bowlingReconciled) inn.bowlingReconciled = true;
      for (const [idx, b] of (card.batting || []).entries()) {
        const pk = playerKey(b);
        if (pk) {
          inn.batters[pk] = mergePlayer(inn.batters[pk], {
            ...b,
            strikeRate: b.strikeRate || calcStrikeRate(b.runs, b.balls),
            _order: idx
          });
        }
        addSquadPlayer(log, card.team, b);
      }
      for (const [idx, bw] of (card.bowlers || []).entries()) {
        const pk = playerKey(bw);
        if (pk) {
          inn.bowlers[pk] = mergePlayer(inn.bowlers[pk], {
            ...bw,
            economy: bw.economy || calcEconomy(bw.runs, bw.overs),
            _order: idx
          });
        }
        addSquadPlayer(log, card.bowling, bw);
      }
      if (Array.isArray(card.fallOfWicketsList) && card.fallOfWicketsList.length > (inn.fow?.length || 0)) {
        inn.fow = card.fallOfWicketsList;
      }
      if (Array.isArray(card.partnerships) && card.partnerships.length > (inn.partnerships?.length || 0)) {
        inn.partnerships = card.partnerships;
      }
      for (const ov of card.overSummary || []) {
        if (ov?.over) inn.overs[String(ov.over)] = ov;
      }
    }
    for (const sq of serverRecord.squads || []) {
      for (const p of sq.players || []) addSquadPlayer(log, sq.team, { ...p, teamId: sq.teamId });
    }
    if (Array.isArray(serverRecord.ballByBall) && serverRecord.ballByBall.length >= (log.ballByBall?.length || 0)) {
      log.ballByBall = serverRecord.ballByBall.slice(-360);
    }
    if (serverRecord.meta) log.serverAccumulator = serverRecord.meta;
    persistLog(log);
    return record(score);
  }

  return { record, mergeServerRecord };
}
