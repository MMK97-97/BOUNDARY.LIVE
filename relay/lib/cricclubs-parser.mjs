// Parse server-rendered scorecards only. Scripts, lazy-loaded API calls and page
// instructions are never executed. Only the fields below leave the parser.
import { loadBuffer } from 'cheerio';
import { createHash } from 'node:crypto';
import { clean, validateIds } from '../../web/score-data.mjs';

export class CricClubsError extends Error {
  constructor(code, message) { super(message); this.name = 'CricClubsError'; this.code = code; }
}
const fail = (code, message) => { throw new CricClubsError(code, message); };
const key = v => clean(v, 200).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const sameTeam = (a, b) => key(a) && key(a) === key(b);
const number = v => /^\d{1,6}$/.test(String(v).trim()) ? String(v).trim() : '';
const rate = v => /^\d{1,6}(?:\.\d{1,3})?$/.test(String(v).trim()) ? String(v).trim() : '';
const overs = v => /^\d{1,4}(?:\.[0-5])?$/.test(String(v).trim()) ? String(v).trim() : '';
const legalBalls = v => { if (!overs(v)) return null; const [o, b = '0'] = v.split('.'); return Number(o) * 6 + Number(b); };
const HEADINGS = 'h1,h2,h3,h4,h5,h6,caption,.panel-heading,.panel-title,.box-title,.innings-header,.card-header,.accordion-header,.accordion-button,.nav-tabs a,.nav-pills a,.score-header,.team-header,.innings-title';

function isChallengeHtml(raw) {
  if (/<title[^>]*>\s*(?:just a moment|attention required)/i.test(raw)) return true;
  if (/(?:id=["']challenge-form|verify you are human|cf-turnstile|cf-chl-widget)/i.test(raw)) return true;
  if (/(?:cf-chl-|challenge-platform)/i.test(raw)) {
    const hasScorecardTable = /<table\b/i.test(raw) && /\b(?:batsm[ae]n|batter|batting|bowler|bowling)\b/i.test(raw) && /\b(?:runs?|overs?|wickets?|strike\s*rate|econ)\b/i.test(raw);
    if (!hasScorecardTable) return true;
  }
  return false;
}

export function cricclubsReference(input) {
  let ids, league;
  if (typeof input === 'string' || input instanceof URL) {
    let url;
    try { url = new URL(input); } catch { fail('INVALID_REFERENCE', 'Provide a complete HTTPS CricClubs scorecard URL.'); }
    if (url.protocol !== 'https:' || url.hostname !== 'cricclubs.com' || url.port || url.username || url.password || url.hash) {
      fail('INVALID_REFERENCE', 'Only https://cricclubs.com scorecard URLs without credentials or fragments are accepted.');
    }
    const m = url.pathname.match(/^\/([A-Za-z0-9_-]{1,80})\/viewScorecard\.do$/);
    if (!m || [...url.searchParams.keys()].some(k => !['clubId', 'matchId'].includes(k)) ||
      url.searchParams.getAll('clubId').length !== 1 || url.searchParams.getAll('matchId').length !== 1) {
      fail('INVALID_REFERENCE', 'Use the scorecard URL with one Club ID and one Match ID.');
    }
    league = m[1]; ids = validateIds(url.searchParams.get('clubId'), url.searchParams.get('matchId'));
  } else {
    ids = validateIds(input?.clubId, input?.matchId); league = input?.league;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(league || ''))) fail('INVALID_REFERENCE', 'Provide the CricClubs league path, for example FWCWL.');
  }
  const url = new URL(`https://cricclubs.com/${league}/viewScorecard.do`);
  url.searchParams.set('matchId', ids.matchId); url.searchParams.set('clubId', ids.clubId);
  return { ...ids, league: String(league), url: url.href };
}

function assertIdentity($, ref) {
  $('link[rel="canonical"]').each((_, e) => {
    let url; try { url = new URL($(e).attr('href'), ref.url); } catch { return; }
    if (url.pathname.endsWith('/viewScorecard.do')) {
      for (const name of ['clubId', 'matchId']) if (url.searchParams.has(name) && url.searchParams.get(name) !== ref[name]) {
        fail('WRONG_MATCH', 'The scorecard canonical URL identifies a different match.');
      }
    }
  });
  for (const name of ['clubId', 'matchId']) {
    const attrName = name === 'clubId' ? 'data-club-id' : 'data-match-id';
    $(`body[${attrName}],main[${attrName}],[data-scorecard][${attrName}]`).each((_, e) => {
      const value = $(e).attr(attrName);
      if (value && String(value) !== ref[name]) fail('WRONG_MATCH', `The scorecard contains a different ${name}.`);
    });
    const inputValues = [];
    $(`input[name="${name}"]`).each((_, e) => {
      const value = String($(e).attr('value') || '').trim();
      if (value && value !== '0') inputValues.push(value);
    });
    if (inputValues.length && !inputValues.includes(ref[name])) {
      fail('WRONG_MATCH', `The scorecard contains a different ${name}.`);
    }
  }
}

function summary(text, cells = []) {
  text = clean(text, 1000);
  const ovMatch = text.match(/(?:^|[^\d.])(\d{1,4}(?:\.[0-5])?)\s*\/\s*\d{1,3}(?:\.[0-5])?\s*(?:overs?|ovs?)\b/i)
    || text.match(/(?:^|[^\d.])(\d{1,4}(?:\.[0-5])?)\s*(?:overs?|ovs?)\b/i)
    || text.match(/\d+\s*[/\-]\s*\d+\s*\(\s*(\d{1,4}(?:\.[0-5])?)(?:\s*\/\s*\d{1,3}(?:\.[0-5])?)?\s*\)/);
  const ov = ovMatch?.[1] || '';
  const hasOversContext = Boolean(ov) || /\b(?:overs?|ovs?)\b/i.test(text);
  const fraction = text.match(/(?:^|[^\d.])(\d{1,6})\s*\/\s*(\d{1,2})(?![.\d]|(?:\s*(?:overs?|ovs?)\b))/i)
    || (hasOversContext ? text.match(/(?:^|[^\d.])(\d{1,6})\s*-\s*(\d{1,2})(?![.\d])/) : null);
  const wkts = fraction?.[2] || text.match(/\b(\d{1,2})\s*(?:wickets?|wkts?)\b/i)?.[1] || '';
  const runs = fraction?.[1] || (/^total\b/i.test(text) ? text.match(/^total\s*[:\-]?\s*(\d{1,6})(?:\s|$|\()/i)?.[1] || [...cells].reverse().map(number).find(Boolean) : '') || '';
  return { runs: number(runs), wickets: number(wkts), overs: overs(ov) };
}
function teamHeading(text) {
  text = clean(text, 300);
  if (/\binnings\b/i.test(text)) {
    const before = text.split(/\s+(?:\(\s*)?(?:(?:1st|2nd|3rd|4th|first|second)\s+)?innings\b/i)[0].replace(/\s*[:\-–—]?\s*\(?\d+\s*[/\-]\s*\d+.*$/, '').trim();
    const after = text.split(/\binnings\s*\)?\s*[:\-–—]?\s*/i)[1]?.replace(/\s*[:\-–—]?\s*\(?\d+\s*[/\-]\s*\d+.*$/, '').trim() || '';
    const team = before && !/^(?:first|second|1st|2nd|3rd|4th|current|batting|bowling|match|super over)$/i.test(before) ? before : after;
    return team && !/^(?:first|second|1st|2nd|3rd|4th|current|batting|bowling|match|super over)$/i.test(team) ? { team: clean(team, 100), ...summary(text) } : null;
  }
  const hasScore = /(?:^|[^\d.])\d{1,4}\s*[/\-]\s*\d{1,2}(?![.\d]|(?:\s*(?:overs?|ovs?)\b))/.test(text);
  const hasOvers = /\b\d{1,4}(?:\.[0-5])?(?:\s*\/\s*\d{1,3}(?:\.[0-5])?)?\s*(?:overs?|ovs?)\b|\(\s*\d{1,4}(?:\.[0-5])?(?:\s*\/\s*\d{1,3}(?:\.[0-5])?)?\s*(?:overs?|ovs?)?\s*\)/i.test(text);
  if (hasScore && hasOvers) {
    const team = text.replace(/\s*[:\-–—]?\s*\(?\d{1,4}\s*[/\-]\s*\d{1,2}\b.*$/, '').trim();
    return team && !/^(?:total|extras?|fall of wickets|first|second|1st|2nd|current|batting|bowling|match|super over)$/i.test(team) ? { team: clean(team, 100), ...summary(text) } : null;
  }
  return null;
}
function context($, table, previous) {
  let node = $(table);
  for (let depth = 0; node.length && depth < 7; depth++, node = node.parent()) {
    if (node.is('body,html')) break;
    if (node.attr('data-team')) return { team: clean(node.attr('data-team'), 100), ...summary(node.attr('data-score') || '') };
    const prev = node.prevAll(HEADINGS).toArray().map(e => teamHeading($(e).text())).find(Boolean);
    if (prev) return prev;
    const caption = node.children(HEADINGS).toArray().map(e => teamHeading($(e).text())).find(Boolean);
    if (caption) return caption;
    const id = node.attr('id');
    if (id) {
      const label = $('a[href],[data-target],[data-bs-target]').toArray().filter(e => [$(e).attr('href'), $(e).attr('data-target'), $(e).attr('data-bs-target')].includes('#' + id)).map(e => teamHeading($(e).text())).find(Boolean);
      if (label) return label;
    }
  }
  return previous;
}
const aliases = {
  name: ['batting', 'batsman', 'batsmen', 'batter', 'batters', 'bowling', 'bowler', 'bowlers', 'player', 'name'],
  runs: ['r', 'runs'], balls: ['b', 'bf', 'balls', 'ballsfaced'], fours: ['4', '4s', 'fours'], sixes: ['6', '6s', 'sixes'],
  strikeRate: ['sr', 'strikerate'], status: ['dismissal', 'howout', 'out', 'status'],
  dots: ['0', '0s', 'dots', 'dotballs', 'dot'], minutes: ['min', 'mins', 'minutes'],
  overs: ['o', 'ov', 'overs'], maidens: ['m', 'maidens'], wickets: ['w', 'wkts', 'wickets'], economy: ['econ', 'eco', 'er', 'economy'],
  wides: ['wd', 'wds', 'wides'], noBalls: ['nb', 'nbs', 'noballs'],
  over: ['over', 'ball', 'delivery'], text: ['commentary', 'comment', 'description'],
  fowWicket: ['wkt', 'wicket', 'fall'], fowScore: ['score', 'runs', 'teamscore'],
  partWicket: ['wkt', 'wicket', 'forwicket'], partBatters: ['batters', 'batsmen', 'partners', 'partnership', 'players']
};
function header($, row) {
  const cells = $(row).children('th,td').toArray(), titles = cells.map(e => key($(e).text())), indexes = {};
  for (const [field, names] of Object.entries(aliases)) indexes[field] = titles.findIndex(t => names.includes(t));
  const batting = indexes.runs >= 0 && indexes.balls >= 0 && (indexes.fours >= 0 || indexes.strikeRate >= 0);
  const bowling = indexes.overs >= 0 && indexes.runs >= 0 && indexes.wickets >= 0;
  const commentary = indexes.over >= 0 && indexes.text >= 0;
  const partnership = !batting && !bowling && indexes.runs >= 0 && indexes.balls >= 0 && indexes.partBatters >= 0;
  const fow = !batting && !bowling && !commentary && indexes.fowWicket >= 0 && indexes.fowScore >= 0 && indexes.over >= 0;
  if (indexes.name < 0 && titles[0] === '' && (batting || bowling)) indexes.name = 0;
  if (indexes.status < 0 && indexes.name === 0 && indexes.runs > 1 && titles[1] === '') indexes.status = 1;
  return { indexes, type: commentary ? 'commentary' : bowling && indexes.name >= 0 ? 'bowling' : batting && indexes.name >= 0 ? 'batting' : partnership ? 'partnership' : fow ? 'fow' : null };
}
export function parseDismissal(rawStatus) {
  const text = clean(rawStatus, 200);
  if (!text) return { kind: '', bowler: '', fielder: '' };
  if (/^not\s+out\b/i.test(text) || /^batting\b/i.test(text)) return { kind: 'not_out', bowler: '', fielder: '' };
  if (/^retired\b/i.test(text)) return { kind: 'retired', bowler: '', fielder: '' };
  const cAndB = text.match(/^c\s*(?:&|and)\s*b\s+(.+)$/i);
  if (cAndB) { const b = clean(cAndB[1], 80); return { kind: 'caught_and_bowled', bowler: b, fielder: b }; }
  const st = text.match(/^st\s+(.+?)\s+b\s+(.+)$/i);
  if (st) return { kind: 'stumped', fielder: clean(st[1].replace(/[†*]/g, ''), 80), bowler: clean(st[2], 80) };
  const caught = text.match(/^c\s+(.+?)\s+b\s+(.+)$/i);
  if (caught) return { kind: 'caught', fielder: clean(caught[1].replace(/[†*]/g, ''), 80), bowler: clean(caught[2], 80) };
  const lbw = text.match(/^lbw\s+(?:b\s+)?(.+)$/i);
  if (lbw) return { kind: 'lbw', bowler: clean(lbw[1], 80), fielder: '' };
  const hitWkt = text.match(/^hit\s+wicket\s+(?:b\s+)?(.+)$/i);
  if (hitWkt) return { kind: 'hit_wicket', bowler: clean(hitWkt[1], 80), fielder: '' };
  const runOut = text.match(/^run\s*out(?:\s*\(([^)]+)\))?/i);
  if (runOut) return { kind: 'run_out', bowler: '', fielder: clean(runOut[1] || '', 80) };
  const bowled = text.match(/^b\s+(.+)$/i);
  if (bowled) return { kind: 'bowled', bowler: clean(bowled[1], 80), fielder: '' };
  return { kind: 'out', bowler: '', fielder: '' };
}
export function parseFallOfWickets(rawList = []) {
  const out = [];
  const entries = Array.isArray(rawList) ? rawList : [rawList];
  for (const raw of entries) {
    const text = clean(raw, 2000);
    if (!text) continue;
    // Match both "40-1 (Player One, 5.2 ov)" and "1-40 (Player One, 5.2)" and "40/1 (Player One, 5.2)"
    const re = /(\d{1,4})\s*([-/])\s*(\d{1,4})\s*\(\s*([^,()]+?)(?:\s*,\s*(\d{1,3}(?:\.[0-5])?)\s*(?:ov|overs?)?)?\s*\)/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const a = Number(m[1]), sep = m[2], b = Number(m[3]);
      const batter = clean(m[4], 120), ov = overs(m[5] || '');
      let runs, wicket;
      if (sep === '/') { runs = String(a); wicket = String(b); }
      else if (a === out.length + 1 && b >= a && a <= 10 && !(b === out.length + 1 && a > b)) { wicket = String(a); runs = String(b); }
      else if (b === out.length + 1 && b <= 10) { runs = String(a); wicket = String(b); }
      else if (a <= 10 && b > 10) { wicket = String(a); runs = String(b); }
      else { runs = String(a); wicket = String(b); }
      out.push({ wicket, runs, over: ov, batter });
    }
  }
  return out.slice(0, 20);
}
export function derivePartnershipsFromFow(card) {
  const fow = card?.fallOfWicketsList || [];
  if (!fow.length) return [];
  const parts = [];
  let prevRuns = 0;
  for (const [idx, item] of fow.entries()) {
    const curRuns = Number(item.runs);
    if (!Number.isFinite(curRuns)) continue;
    const standRuns = Math.max(0, curRuns - prevRuns);
    parts.push({
      wicket: String(item.wicket || idx + 1),
      runs: String(standRuns),
      balls: '',
      batter1: item.batter || '',
      batter2: '',
      derivedFromFow: true
    });
    prevRuns = curRuns;
  }
  const totalRuns = Number(card?.runs);
  if (Number.isFinite(totalRuns) && totalRuns > prevRuns) {
    const notOut = (card.batting || []).filter(p => /not\s+out/i.test(p.status || '')).map(p => p.name);
    parts.push({
      wicket: `${fow.length + 1}*`,
      runs: String(totalRuns - prevRuns),
      balls: '',
      batter1: notOut[0] || '',
      batter2: notOut[1] || '',
      derivedFromFow: true
    });
  }
  return parts.slice(0, 20);
}
export function computeInningsAnalytics(card) {
  if (!card) return null;
  const batting = Array.isArray(card.batting) ? card.batting : [];
  const bowlers = Array.isArray(card.bowlers) ? card.bowlers : [];
  const totalFours = batting.reduce((sum, p) => sum + (Number(p.fours) || 0), 0);
  const totalSixes = batting.reduce((sum, p) => sum + (Number(p.sixes) || 0), 0);
  const boundaryRuns = totalFours * 4 + totalSixes * 6;
  const totalRuns = Number(card.runs) || batting.reduce((sum, p) => sum + (Number(p.runs) || 0), 0);
  const boundaryPct = totalRuns > 0 ? Number(((boundaryRuns / totalRuns) * 100).toFixed(1)) : 0;
  const extrasRuns = Number(card.extras?.total) || 0;
  const topBat = [...batting].sort((a, b) => (Number(b.runs) || 0) - (Number(a.runs) || 0) || (Number(a.balls) || 999) - (Number(b.balls) || 999))[0];
  const topBowl = [...bowlers].sort((a, b) => (Number(b.wickets) || 0) - (Number(a.wickets) || 0) || (Number(a.runs) || 999) - (Number(b.runs) || 999))[0];
  return {
    totalFours,
    totalSixes,
    boundaryRuns,
    boundaryPct,
    extrasRuns,
    battingCount: batting.length,
    bowlingCount: bowlers.length,
    topBatter: topBat ? `${topBat.name} ${topBat.runs}(${topBat.balls})` : '',
    topBowler: topBowl ? `${topBowl.name} ${topBowl.wickets}/${topBowl.runs} (${topBowl.overs})` : ''
  };
}
export function buildOverSummary(deliveries = []) {
  const byOver = new Map();
  for (const d of deliveries) {
    const m = String(d?.over || '').match(/^(\d{1,3})(?:\.(\d))?$/);
    if (!m) continue;
    const overNum = Number(m[1]) + (m[2] !== undefined ? 1 : 0);
    const keyOver = String(overNum);
    let entry = byOver.get(keyOver);
    if (!entry) {
      entry = { over: keyOver, runs: 0, wickets: 0, bowler: d.bowler || '', balls: [] };
      byOver.set(keyOver, entry);
    }
    const r = Number(d.runs);
    if (Number.isFinite(r) && r >= 0) entry.runs += r;
    if (d.isWicket) entry.wickets += 1;
    if (!entry.bowler && d.bowler) entry.bowler = d.bowler;
    const token = d.isWicket ? 'W' : d.extraType ? `${d.runs || 1}${d.extraType}` : d.runs !== '' && d.runs != null ? String(d.runs) : '.';
    entry.balls.push(token);
  }
  const sorted = [...byOver.values()].sort((a, b) => Number(a.over) - Number(b.over));
  let cumRuns = 0, cumWkts = 0;
  return sorted.map(o => {
    cumRuns += o.runs;
    cumWkts += o.wickets;
    return {
      over: o.over,
      runs: String(o.runs),
      wickets: String(o.wickets),
      cumulativeRuns: String(cumRuns),
      cumulativeWickets: String(cumWkts),
      bowler: o.bowler,
      balls: o.balls.slice(0, 16)
    };
  });
}
function parseDeliveryLine(over, rawText, id = '', innings = '') {
  const text = clean(rawText, 1000);
  const ov = clean(over, 10);
  if (!text) return null;
  const low = text.toLowerCase();
  const isWicket = /\b(?:out|wicket|bowled|caught|lbw|stumped|run out|hit wicket)\b/i.test(text);
  const isSix = /\b(?:six|6 runs|maximum)\b/i.test(text);
  const isFour = !isSix && /\b(?:four|4 runs|boundary)\b/i.test(text);
  let extraType = '', extraRuns = '';
  if (/\bwide\b|\bwd\b/i.test(low)) extraType = 'wd';
  else if (/\bno\s*ball\b|\bnb\b/i.test(low)) extraType = 'nb';
  else if (/\bleg\s*bye\b|\blb\b/i.test(low)) extraType = 'lb';
  else if (/\bbye\b/i.test(low)) extraType = 'b';
  let runs = '';
  if (isSix) runs = '6';
  else if (isFour) runs = '4';
  else if (/\bno\s+run\b|\bdot\b/i.test(low)) runs = '0';
  else {
    const rm = text.match(/\b(\d)\s*runs?\b/i);
    if (rm) runs = rm[1];
    else if (/\bsingle\b|\b1\s*run\b/i.test(low)) runs = '1';
    else if (extraType) runs = '1';
    else if (isWicket) runs = '0';
  }
  if (extraType) extraRuns = runs || '1';
  let bowler = '', batter = '';
  const vsMatch = text.match(/^([A-Za-z][A-Za-z .'-]{1,40}?)\s+to\s+([A-Za-z][A-Za-z .'-]{1,40}?)\s*[,:-]/i);
  if (vsMatch) { bowler = clean(vsMatch[1], 80); batter = clean(vsMatch[2], 80); }
  const ballPart = ov.includes('.') ? ov.split('.')[1] : '';
  return {
    id: clean(id, 80) || createHash('sha256').update(`${innings}|${ov}|${text}`).digest('hex').slice(0, 24),
    ...(innings ? { innings: clean(innings, 8) } : {}),
    over: ov,
    ...(ballPart ? { ball: ballPart } : {}),
    ...(bowler ? { bowler } : {}),
    ...(batter ? { batter } : {}),
    ...(runs !== '' ? { runs } : {}),
    ...(isFour ? { isFour: true } : {}),
    ...(isSix ? { isSix: true } : {}),
    ...(isWicket ? { isWicket: true } : {}),
    ...(extraType ? { extraType } : {}),
    ...(extraRuns ? { extraRuns } : {}),
    text
  };
}
function rowPlayer($, cells, h) {
  const at = field => h[field] < 0 || !cells[h[field]] ? '' : clean($(cells[h[field]]).text(), 300);
  const cell = $(cells[h.name]), link = cell.find('a[href]').filter((_, e) => /viewPlayer\.do/.test($(e).attr('href'))).first();
  const detail = cell.find('small,.dismissal,.out-string').first().text();
  const rawNameText = clean(link.length ? link.text() : cell.clone().find('small,.dismissal,.out-string').remove().end().text(), 140);
  const isCaptain = /\(\s*c(?:\s*&\s*wk)?\s*\)/i.test(rawNameText);
  const isWicketKeeper = /\(\s*(?:c\s*&\s*)?wk\s*\)|†/i.test(rawNameText);
  const name = clean(rawNameText.replace(/\s*(?:\((?:c|wk|c\s*&\s*wk)\)|[*†])+\s*$/i, ''), 120);
  let id = ''; try { const url = new URL(link.attr('href'), 'https://cricclubs.com'); id = number(url.searchParams.get('playerId')); } catch { /* optional public player ID */ }
  const status = at('status') || clean(detail || (link.length ? cell.text().replace(link.text(), '') : ''), 200);
  return { at, id, name, status, isCaptain, isWicketKeeper };
}
function extras(text) {
  const value = text.match(/^extras?\s*[:\-]?\s*(\d{1,6})\b/i)?.[1] || text.match(/\)\s*(\d{1,6})\s*$/)?.[1];
  const out = { total: value || '', text: clean(text, 300) };
  for (const [field, pattern] of Object.entries({ byes: /\b(?:b|byes?)\s*[:=]?\s*(\d+)\b/i, legByes: /\b(?:lb|leg byes?)\s*[:=]?\s*(\d+)\b/i,
    wides: /\b(?:w|wd|wides?)\s*[:=]?\s*(\d+)\b/i, noBalls: /\b(?:nb|no balls?)\s*[:=]?\s*(\d+)\b/i, penalty: /\b(?:p|penalty)\s*[:=]?\s*(\d+)\b/i })) out[field] = number(text.match(pattern)?.[1] || '');
  return out;
}
function metadata($) {
  const out = { series: '', division: '', ground: '', result: '', toss: '', playerOfMatch: '', date: '', startTime: '', umpires: '', umpire1: '', umpire2: '', scorer: '', matchReferee: '', matchType: '', ballType: '', totalOvers: '' };
  const labels = {
    series: ['series', 'tournament', 'league'],
    division: ['division', 'group', 'category'],
    ground: ['ground', 'venue', 'location', 'stadium'],
    result: ['result', 'matchresult', 'status'],
    toss: ['toss', 'tosswonby'],
    playerOfMatch: ['playerofthematch', 'manofthematch', 'mom', 'mvp'],
    date: ['date', 'matchdate', 'playedon', 'datetime'],
    startTime: ['starttime', 'time', 'matchtime'],
    umpires: ['umpires', 'umpire', 'matchofficials', 'officials'],
    umpire1: ['umpire1', 'firstumpire', 'mainumpire'],
    umpire2: ['umpire2', 'secondumpire', 'legumpire'],
    scorer: ['scorer', 'scorers'],
    matchReferee: ['referee', 'matchreferee'],
    matchType: ['matchtype', 'format', 'gameformat'],
    ballType: ['balltype', 'ball'],
    totalOvers: ['overs', 'maxovers', 'totalovers']
  };
  const set = (label, value) => { for (const [field, names] of Object.entries(labels)) if (names.includes(key(label)) && value && !out[field]) out[field] = clean(value, 200); };
  $('tr').slice(0, 500).each((_, e) => {
    const cells = $(e).children('th,td');
    if (cells.length >= 2 && cells.length <= 6 && cells.length % 2 === 0) {
      for (let i = 0; i < cells.length; i += 2) set(cells.eq(i).text(), cells.eq(i + 1).text());
    }
  });
  $('dt').slice(0, 100).each((_, e) => set($(e).text(), $(e).next('dd').text()));
  $('li,p,.match-info,.ms-match-info').slice(0, 120).each((_, e) => {
    const text = clean($(e).text(), 260);
    const m = text.match(/^([A-Za-z0-9 ]{2,25})\s*:\s*(.+)$/);
    if (m) set(m[1], m[2]);
  });
  $('time,.match-date,[data-match-date]').slice(0, 4).each((_, e) => { if (!out.date) out.date = clean($(e).text() || $(e).attr('datetime'), 100); });
  $('.match-result,[data-match-result]').slice(0, 2).each((_, e) => { if (!out.result) out.result = clean($(e).text(), 200); });
  if (!out.umpires && (out.umpire1 || out.umpire2)) {
    out.umpires = [out.umpire1, out.umpire2].filter(Boolean).join(', ');
  }
  return out;
}
function extractSquadsFromDom($, inningsCards = []) {
  const byTeam = new Map();
  const ensureTeam = team => {
    const name = clean(team, 100);
    if (!name) return null;
    const k = key(name);
    if (!byTeam.has(k)) byTeam.set(k, { team: name, players: new Map() });
    return byTeam.get(k);
  };
  const addPlayer = (teamObj, p) => {
    if (!teamObj || !p?.name) return;
    const pk = p.id ? `id:${p.id}` : `n:${key(p.name)}`;
    const prev = teamObj.players.get(pk) || {};
    teamObj.players.set(pk, {
      id: p.id || prev.id || '',
      name: p.name || prev.name,
      ...(p.role || prev.role ? { role: p.role || prev.role } : {}),
      ...(p.isCaptain || prev.isCaptain ? { isCaptain: true } : {}),
      ...(p.isWicketKeeper || prev.isWicketKeeper ? { isWicketKeeper: true } : {}),
      ...(p.played === true || prev.played === true ? { played: true } : p.played === false ? { played: false } : {})
    });
  };
  // 1. Pull explicit Playing XI / Squad containers if present in HTML
  $('.squad,.playing-xi,.team-squad,[data-squad-team]').slice(0, 8).each((_, node) => {
    const el = $(node);
    const tName = el.attr('data-squad-team') || el.find('h2,h3,h4,.squad-team,.panel-title').first().text().replace(/\s*(?:playing\s*xi|squad|roster)\s*$/i, '');
    const teamObj = ensureTeam(tName);
    if (!teamObj) return;
    el.find('li,a[href*="viewPlayer.do"],.player-name').slice(0, 25).each((__, pNode) => {
      const raw = clean($(pNode).text(), 140);
      if (!raw || raw.length < 2) return;
      const isCaptain = /\(\s*c(?:\s*&\s*wk)?\s*\)/i.test(raw);
      const isWicketKeeper = /\(\s*(?:c\s*&\s*)?wk\s*\)|†/i.test(raw);
      const name = clean(raw.replace(/\s*(?:\((?:c|wk|c\s*&\s*wk)\)|[*†])+\s*$/i, ''), 120);
      let id = '';
      const href = $(pNode).attr('href') || $(pNode).find('a[href*="viewPlayer.do"]').first().attr('href') || '';
      try { if (href) id = number(new URL(href, 'https://cricclubs.com').searchParams.get('playerId')); } catch {}
      addPlayer(teamObj, { id, name, isCaptain, isWicketKeeper, played: true });
    });
  });
  // 2. Merge batting, did-not-bat, and bowling lists from innings cards so full Playing XIs are complete
  for (const card of inningsCards) {
    const batTeam = ensureTeam(card.team);
    for (const b of card.batting || []) addPlayer(batTeam, { id: b.id, name: b.name, isCaptain: b.isCaptain, isWicketKeeper: b.isWicketKeeper, played: true });
    for (const dnb of card.didNotBat || []) addPlayer(batTeam, { name: dnb, played: true });
    const bowlTeam = ensureTeam(card.bowling);
    for (const bw of card.bowlers || []) addPlayer(bowlTeam, { id: bw.id, name: bw.name, played: true });
  }
  return [...byTeam.values()].map(entry => ({
    team: entry.team,
    players: [...entry.players.values()].slice(0, 25)
  })).filter(s => s.players.length > 0);
}

export function parseCricClubsScorecard(html, input) {
  const ref = cricclubsReference(input), bytes = Buffer.isBuffer(html) ? html : Buffer.from(String(html));
  if (bytes.length > 2_000_000) fail('TOO_LARGE', 'CricClubs scorecard exceeds the 2 MB limit.');
  const prefix = bytes.toString('utf8');
  if (isChallengeHtml(prefix)) {
    fail('ACCESS_BLOCKED', 'CricClubs returned a verification page; full scorecard scraping stopped.');
  }
  const $ = loadBuffer(bytes);
  if ($('input[type="password"]').length && !/\b(?:batting|bowling)\b/i.test($('table').text())) fail('ACCESS_BLOCKED', 'CricClubs requires sign-in; full scorecard scraping stopped.');
  assertIdentity($, ref);
  $('script,style,template,noscript,iframe,object,input,textarea,select,button').remove();
  if ($('table').length > 100) fail('UNSUPPORTED_LAYOUT', 'The scorecard contains too many tables.');
  const inningsCards = [], commentary = [], warnings = [];
  const addComment = (over, text, id = '') => {
    text = clean(text, 2000); if (!text) return;
    over = clean(over, 10);
    const row = { id: clean(id, 80) || createHash('sha256').update(`${over}|${text}`).digest('hex').slice(0, 24), over, text };
    if (!commentary.some(p => p.id === row.id)) commentary.push(row);
  };
  let heading = null;
  $(HEADINGS + ',table').each((_, e) => {
    if (e.tagName !== 'table') { heading = teamHeading($(e).text()) || heading; return; }
    const rows = $(e).find('tr').toArray().filter(r => $(r).closest('table')[0] === e);
    if (rows.length > 1000) fail('UNSUPPORTED_LAYOUT', 'A scorecard table exceeds the row limit.');
    let found;
    for (let i = 0; i < Math.min(rows.length, 8); i++) { const h = header($, rows[i]); if (h.type) { found = { ...h, row: i }; break; } }
    if (!found) return;
    const ctx = context($, e, heading);
    if (found.type === 'commentary') {
      for (const row of rows.slice(found.row + 1)) { const c = $(row).children('td,th'); addComment(c.eq(found.indexes.over).text(), c.eq(found.indexes.text).text(), $(row).attr('id')); }
      return;
    }
    if (found.type === 'partnership' || found.type === 'fow') {
      if (!ctx?.team) return;
      let targetCard = inningsCards.find(c => sameTeam(c.team, ctx.team));
      if (!targetCard) return;
      if (found.type === 'fow') {
        targetCard.fallOfWicketsList ||= [];
        for (const row of rows.slice(found.row + 1)) {
          const c = $(row).children('td,th').toArray().map(n => clean($(n).text(), 140));
          const wkt = number(c[found.indexes.fowWicket] || '');
          const sc = clean(c[found.indexes.fowScore] || '', 16).replace(/\/\d+$/, '');
          const ov = overs(c[found.indexes.over] || '');
          const bat = clean(c[found.indexes.name] || '', 120);
          if (wkt && sc) targetCard.fallOfWicketsList.push({ wicket: wkt, runs: number(sc) || sc, over: ov, batter: bat });
        }
      } else if (found.type === 'partnership') {
        targetCard.partnerships ||= [];
        for (const row of rows.slice(found.row + 1)) {
          const c = $(row).children('td,th').toArray().map(n => clean($(n).text(), 160));
          const r = number(c[found.indexes.runs] || '');
          const b = number(c[found.indexes.balls] || '');
          const pairText = clean(c[found.indexes.partBatters] || '', 160);
          const pair = pairText.split(/\s*(?:&|,|\band\b|\+)\s*/i).map(s => clean(s, 80)).filter(Boolean);
          if (r !== '' || pair.length) {
            targetCard.partnerships.push({
              wicket: clean(c[found.indexes.partWicket] || String(targetCard.partnerships.length + 1), 8),
              runs: r, balls: b, batter1: pair[0] || '', batter2: pair[1] || ''
            });
          }
        }
      }
      return;
    }
    if (rows.length > 150) fail('UNSUPPORTED_LAYOUT', 'A player table exceeds the row limit.');
    if (!ctx?.team) { warnings.push('A player table could not be assigned to a named innings.'); return; }
    let card = inningsCards.find(c => sameTeam(c.team, ctx.team));
    if (!card) {
      if (inningsCards.length >= 4) fail('UNSUPPORTED_LAYOUT', 'More than four innings require a specific parser.');
      card = { id: String(inningsCards.length + 1), team: ctx.team, bowling: '', runs: ctx.runs || '', wickets: ctx.wickets || '', overs: ctx.overs || '',
        batting: [], bowlers: [], extras: null, fallOfWickets: [], fallOfWicketsList: [], partnerships: [], didNotBat: [], complete: false, issues: [], tables: { batting: false, bowling: false } };
      inningsCards.push(card);
    }
    const field = found.type === 'batting' ? 'batting' : 'bowlers', parsed = [];
    card.tables[found.type] = true;
    for (const row of rows.slice(found.row + 1)) {
      const cells = $(row).children('td,th').toArray(); if (!cells.length) continue;
      const values = cells.map(c => clean($(c).text(), 500)), text = values.join(' ').trim(); if (!text) continue;
      if (/^total\b/i.test(text)) {
        const total = summary(text, values);
        for (const k of ['runs', 'wickets', 'overs']) if (total[k]) {
          if (card[k] && (k === 'overs' ? legalBalls(card[k]) !== legalBalls(total[k]) : Number(card[k]) !== Number(total[k]))) card.issues.push('Conflicting innings totals in the page.');
          card[k] = total[k];
        }
        continue;
      }
      if (/^extras?\b/i.test(text)) {
        card.extras = extras(text);
        if (!card.extras.total) {
          const runsCol = found.indexes.runs >= 0 ? number(values[found.indexes.runs] || '') : '';
          card.extras.total = runsCol || [...values].reverse().map(number).find(Boolean) || '';
        }
        continue;
      }
      if (/^fall of wickets\b/i.test(text)) { card.fallOfWickets.push(clean(text.replace(/^fall of wickets\s*:?\s*/i, ''), 1000)); continue; }
      if (/^(?:did not bat|yet to bat)\b/i.test(text)) { card.didNotBat.push(...text.replace(/^(?:did not bat|yet to bat)\s*:?\s*/i, '').split(',').map(n => clean(n, 120)).filter(Boolean)); continue; }
      if (header($, row).type) continue;
      if (cells.length < 3 || cells.every(c => Number($(c).attr('colspan') || 1) > 1)) { card.issues.push('An unrecognized short player-table row was not parsed.'); continue; }
      const p = rowPlayer($, cells, found.indexes);
      if (!p.name) continue;
      const dismissal = field === 'batting' ? parseDismissal(p.status) : null;
      const dotsVal = number(p.at('dots'));
      const minsVal = number(p.at('minutes'));
      const widesVal = number(p.at('wides'));
      const noBallsVal = number(p.at('noBalls'));
      const bowlFoursVal = number(p.at('fours'));
      const bowlSixesVal = number(p.at('sixes'));
      const player = field === 'batting' ? {
        id: p.id, name: p.name, status: p.status, runs: number(p.at('runs')), balls: number(p.at('balls')),
        fours: number(p.at('fours')), sixes: number(p.at('sixes')), strikeRate: rate(p.at('strikeRate')),
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(minsVal ? { minutes: minsVal } : {}),
        ...(p.isCaptain ? { isCaptain: true } : {}),
        ...(p.isWicketKeeper ? { isWicketKeeper: true } : {}),
        ...(dismissal?.kind ? { dismissalKind: dismissal.kind } : {}),
        ...(dismissal?.bowler ? { bowlerName: dismissal.bowler } : {}),
        ...(dismissal?.fielder ? { fielderName: dismissal.fielder } : {})
      } : {
        id: p.id, name: p.name, overs: overs(p.at('overs')), maidens: number(p.at('maidens')), runs: number(p.at('runs')), wickets: number(p.at('wickets')), economy: rate(p.at('economy')),
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(widesVal ? { wides: widesVal } : {}),
        ...(noBallsVal ? { noBalls: noBallsVal } : {}),
        ...(bowlFoursVal ? { fours: bowlFoursVal } : {}),
        ...(bowlSixesVal ? { sixes: bowlSixesVal } : {})
      };
      if (player.runs === '' || field === 'batting' && player.balls === '' || field === 'bowlers' && (player.overs === '' || player.wickets === '')) {
        card.issues.push('A player row contains missing or unsupported numeric fields.'); continue;
      }
      if (parsed.some(v => p.id && v.id === p.id || sameTeam(v.name, p.name))) { card.issues.push('Duplicate player rows in a table.'); continue; }
      parsed.push(player);
    }
    if (parsed.length > 15) fail('UNSUPPORTED_LAYOUT', 'An innings table exceeds 15 player rows.');
    // Responsive copies are permitted only when their normalized contents agree.
    if (card[field].length && JSON.stringify(card[field]) !== JSON.stringify(parsed)) card.issues.push('Conflicting duplicate player tables.');
    else if (parsed.length) card[field] = parsed;
  });
  $('.commentary-item,.commentary-row,[data-commentary-id]').slice(0, 500).each((_, e) => {
    const node = $(e), text = node.find('.commentary-text,.description,p').first().text();
    addComment(node.find('.over,.ball,[data-over]').first().text() || node.attr('data-over') || '', text, node.attr('data-commentary-id') || node.attr('id'));
  });
  if (!inningsCards.some(c => c.batting.length || c.bowlers.length)) fail('UNSUPPORTED_LAYOUT', 'No supported server-rendered innings tables were found. The page may require JavaScript or a parser update.');
  for (const card of inningsCards) {
    const opponent = inningsCards.filter(c => c !== card); if (opponent.length === 1) card.bowling = opponent[0].team;
    const battingOK = card.extras?.total !== '' && card.extras?.total != null && card.runs !== '' && card.batting.length > 0 &&
      card.batting.reduce((n, p) => n + Number(p.runs), 0) + Number(card.extras.total) === Number(card.runs);
    const bowlingOK = card.overs !== '' && card.bowlers.length > 0 && card.bowlers.reduce((n, p) => n + legalBalls(p.overs), 0) === legalBalls(card.overs);
    if (!battingOK) card.issues.push('Batting runs plus source extras do not reconcile with a supplied innings total.');
    if (!bowlingOK) card.issues.push('Bowler overs do not reconcile with supplied innings overs.');
    card.complete = card.tables.batting && card.tables.bowling && card.wickets !== '' && Number(card.wickets) <= 20 && battingOK && bowlingOK && card.issues.length === 0;
    card.didNotBat = [...new Set(card.didNotBat)].slice(0, 15);
    card.fallOfWickets = card.fallOfWickets.slice(0, 20);
    if (!card.fallOfWicketsList?.length && card.fallOfWickets.length) {
      card.fallOfWicketsList = parseFallOfWickets(card.fallOfWickets);
    }
    if (!card.partnerships?.length && card.fallOfWicketsList?.length) {
      card.partnerships = derivePartnershipsFromFow(card);
    }
    card.analytics = computeInningsAnalytics(card);
    card.issues = [...new Set(card.issues)];
    delete card.tables;
  }
  const ballByBall = commentary.map(c => parseDeliveryLine(c.over, c.text, c.id)).filter(Boolean);
  const squads = extractSquadsFromDom($, inningsCards);
  return { schema: 'mk97.cricclubs.scorecard.v1', ...ref, inningsCards, commentary: commentary.slice(-120),
    ballByBall: ballByBall.slice(-240), squads, metadata: metadata($),
    coverage: { innings: inningsCards.length, reconciledInnings: inningsCards.filter(c => c.complete).length, commentary: commentary.length > 0,
      commentaryRowsPresent: commentary.length, commentaryRowsReturned: Math.min(commentary.length, 120), commentaryTruncated: commentary.length > 120,
      fallOfWickets: inningsCards.reduce((n, c) => n + (c.fallOfWicketsList?.length || 0), 0),
      partnerships: inningsCards.reduce((n, c) => n + (c.partnerships?.length || 0), 0),
      squadPlayers: squads.reduce((n, s) => n + (s.players?.length || 0), 0) },
    warnings: [...new Set([...warnings, ...(commentary.length > 120 ? ['Commentary is limited to the last 120 unique rows in this response.'] : []), 'Only scorecard and commentary records present in the returned HTML are included.'])] };
}

export function parseBallByBallHtml(html, input) {
  const ref = cricclubsReference(input);
  const bytes = Buffer.isBuffer(html) ? html : Buffer.from(String(html ?? ''));
  if (bytes.length > 2_000_000) fail('TOO_LARGE', 'CricClubs ball-by-ball page exceeds the 2 MB limit.');
  const raw = bytes.toString('utf8');
  if (isChallengeHtml(raw)) {
    fail('ACCESS_BLOCKED', 'CricClubs returned a verification page for ball-by-ball data.');
  }
  const $ = loadBuffer(bytes);
  assertIdentity($, ref);
  $('script,style,template,noscript,iframe,object,input,textarea,select,button').remove();
  const deliveries = [];
  const seen = new Set();
  const push = (over, text, id = '', innings = '') => {
    const item = parseDeliveryLine(over, text, id, innings);
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    deliveries.push(item);
  };
  let curInnings = '1';
  $('h1,h2,h3,h4,.innings-header,table,.ball-by-ball-item,.commentary-item,.commentary-row,[data-commentary-id],[data-ball-id]').slice(0, 1200).each((_, e) => {
    const el = $(e);
    if (el.is('h1,h2,h3,h4,.innings-header')) {
      const t = clean(el.text(), 120);
      if (/2nd|second/i.test(t)) curInnings = '2';
      else if (/1st|first/i.test(t)) curInnings = '1';
      return;
    }
    if (e.tagName === 'table') {
      const rows = el.find('tr').toArray().filter(r => $(r).closest('table')[0] === e);
      let found;
      for (let i = 0; i < Math.min(rows.length, 5); i++) { const h = header($, rows[i]); if (h.type === 'commentary') { found = { ...h, row: i }; break; } }
      if (!found) return;
      for (const row of rows.slice(found.row + 1)) {
        const c = $(row).children('td,th');
        push(c.eq(found.indexes.over).text(), c.eq(found.indexes.text).text(), $(row).attr('id') || '', curInnings);
      }
      return;
    }
    const text = el.find('.commentary-text,.description,.ball-text,p').first().text() || el.text();
    const ov = el.find('.over,.ball,[data-over]').first().text() || el.attr('data-over') || '';
    push(ov, text, el.attr('data-ball-id') || el.attr('data-commentary-id') || el.attr('id') || '', el.attr('data-innings') || curInnings);
  });
  const byInnings = {};
  for (const d of deliveries) {
    const inn = d.innings || '1';
    (byInnings[inn] ||= []).push(d);
  }
  const overSummaries = Object.fromEntries(Object.entries(byInnings).map(([inn, list]) => [inn, buildOverSummary(list)]));
  return {
    schema: 'mk97.cricclubs.ballbyball.v1',
    clubId: ref.clubId, matchId: ref.matchId, league: ref.league,
    deliveries: deliveries.slice(-400),
    overSummaries,
    totalDeliveriesPresent: deliveries.length
  };
}

export function parseMatchInfoHtml(html, input) {
  const ref = cricclubsReference(input);
  const bytes = Buffer.isBuffer(html) ? html : Buffer.from(String(html ?? ''));
  if (bytes.length > 2_000_000) fail('TOO_LARGE', 'CricClubs match info page exceeds the 2 MB limit.');
  const raw = bytes.toString('utf8');
  if (isChallengeHtml(raw)) {
    fail('ACCESS_BLOCKED', 'CricClubs returned a verification page for match info.');
  }
  const $ = loadBuffer(bytes);
  assertIdentity($, ref);
  $('script,style,template,noscript,iframe,object,input,textarea,select,button').remove();
  return {
    schema: 'mk97.cricclubs.info.v1',
    clubId: ref.clubId, matchId: ref.matchId, league: ref.league,
    metadata: metadata($),
    squads: extractSquadsFromDom($, [])
  };
}

export function enrichCricClubsScore(score, document) {
  if (String(document.clubId) !== score.clubId || String(document.matchId) !== score.matchId) fail('WRONG_MATCH', 'Full scorecard and ticker identify different matches.');
  const messages = [], cards = [];
  for (const parsed of document.inningsCards) {
    if ((parsed.issues || []).some(issue => /conflicting|duplicate/i.test(issue))) { messages.push('Conflicting HTML tables were excluded from the score overlay.'); continue; }
    const matches = (score.inningsCards || []).filter(c => sameTeam(c.team, parsed.team));
    if (matches.length !== 1) { messages.push('An HTML innings could not be matched unambiguously to the ticker teams.'); continue; }
    const current = matches[0];
    if (['runs', 'wickets', 'overs'].some(k => parsed[k] === '' || (k === 'overs' ? legalBalls(parsed[k]) !== legalBalls(current[k]) : Number(parsed[k]) !== Number(current[k])))) {
      messages.push('Full scorecard totals differ from the latest ticker; waiting for matching data.'); continue;
    }
    cards.push({ ...parsed, id: current.id, bowling: current.bowling, runRate: current.runRate || '', fetchedAt: document.fetchedAt });
  }
  const inningsCards = (score.inningsCards || []).map(c => cards.find(p => p.id === c.id) || c);
  const active = cards.find(c => c.id === score.innings), complete = cards.length > 0 && cards.length === inningsCards.length && cards.every(c => c.complete);
  return { ...score,
    source: cards.length ? 'CricClubs ticker + scorecard' : score.source,
    series: score.series || document.metadata.series || '',
    ground: score.ground || document.metadata.ground || '',
    result: score.result || document.metadata.result || '',
    inningsCards,
    cards: active ? { batting: active.batting, bowling: active.bowlers, complete: active.complete } : score.cards,
    commentary: document.commentary.length ? document.commentary : score.commentary,
    ...(document.ballByBall?.length ? { ballByBall: document.ballByBall } : {}),
    ...(document.squads?.length ? { squads: document.squads } : {}),
    stats: {
      ...score.stats,
      toss: document.metadata.toss || score.stats?.toss || '',
      playerOfMatch: document.metadata.playerOfMatch || score.stats?.playerOfMatch || '',
      date: document.metadata.date || score.stats?.date || '',
      startTime: document.metadata.startTime || score.stats?.startTime || '',
      umpires: document.metadata.umpires || score.stats?.umpires || '',
      umpire1: document.metadata.umpire1 || score.stats?.umpire1 || '',
      umpire2: document.metadata.umpire2 || score.stats?.umpire2 || '',
      matchReferee: document.metadata.matchReferee || score.stats?.matchReferee || '',
      scorer: document.metadata.scorer || score.stats?.scorer || '',
      matchType: document.metadata.matchType || score.stats?.matchType || '',
      ballType: document.metadata.ballType || score.stats?.ballType || '',
      division: document.metadata.division || score.stats?.division || ''
    },
    scorecard: { state: complete ? 'complete' : 'partial', fetchedAt: document.fetchedAt, message: messages[0] || (complete ? 'Innings tables reconcile with source totals.' : 'Some innings records remain incomplete or unverified.') } };
}
