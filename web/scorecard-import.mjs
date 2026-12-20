// Browser-compatible CricClubs full scorecard HTML/JSON parser and score enricher.
import { clean, validateIds } from './score-data.mjs';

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

const aliases = {
  name: ['batting', 'batsman', 'batsmen', 'batter', 'batters', 'bowling', 'bowler', 'bowlers', 'player', 'name'],
  runs: ['r', 'runs'], balls: ['b', 'bf', 'balls', 'ballsfaced'], fours: ['4', '4s', 'fours'], sixes: ['6', '6s', 'sixes'],
  strikeRate: ['sr', 'strikerate'], status: ['dismissal', 'howout', 'out', 'status'],
  dots: ['0', '0s', 'dots', 'dotballs', 'dot'], minutes: ['min', 'mins', 'minutes'],
  overs: ['o', 'ov', 'overs'], maidens: ['m', 'maidens'], wickets: ['w', 'wkts', 'wickets'], economy: ['econ', 'eco', 'er', 'economy'],
  wides: ['wd', 'wds', 'wides'], noBalls: ['nb', 'nbs', 'noballs'],
  over: ['over', 'ball', 'delivery'], text: ['commentary', 'comment', 'description']
};
function parseFowList(rawList = []) {
  const out = [];
  for (const raw of Array.isArray(rawList) ? rawList : [rawList]) {
    const text = clean(raw, 2000);
    if (!text) continue;
    const re = /(\d{1,4})\s*([-/])\s*(\d{1,4})\s*\(\s*([^,()]+?)(?:\s*,\s*(\d{1,3}(?:\.[0-5])?)\s*(?:ov|overs?)?)?\s*\)/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const a = Number(m[1]), sep = m[2], b = Number(m[3]);
      const batter = clean(m[4], 120), ov = overs(m[5] || '');
      let runs, wicket;
      if (sep === '/') { runs = String(a); wicket = String(b); }
      else if (a === out.length + 1 && b >= a && a <= 10) { wicket = String(a); runs = String(b); }
      else if (b === out.length + 1 && b <= 10) { runs = String(a); wicket = String(b); }
      else if (a <= 10 && b > 10) { wicket = String(a); runs = String(b); }
      else { runs = String(a); wicket = String(b); }
      out.push({ wicket, runs, over: ov, batter });
    }
  }
  return out.slice(0, 20);
}
function deriveFowPartnerships(card) {
  const fow = card?.fallOfWicketsList || [];
  if (!fow.length) return [];
  const parts = [];
  let prev = 0;
  for (const [idx, item] of fow.entries()) {
    const cur = Number(item.runs);
    if (!Number.isFinite(cur)) continue;
    parts.push({ wicket: String(item.wicket || idx + 1), runs: String(Math.max(0, cur - prev)), balls: '', batter1: item.batter || '', batter2: '', derivedFromFow: true });
    prev = cur;
  }
  const total = Number(card?.runs);
  if (Number.isFinite(total) && total > prev) {
    const notOut = (card.batting || []).filter(p => /not\s+out/i.test(p.status || '')).map(p => p.name);
    parts.push({ wicket: `${fow.length + 1}*`, runs: String(total - prev), balls: '', batter1: notOut[0] || '', batter2: notOut[1] || '', derivedFromFow: true });
  }
  return parts;
}
function cardAnalytics(card) {
  const batting = card.batting || [], bowlers = card.bowlers || [];
  const totalFours = batting.reduce((s, p) => s + (Number(p.fours) || 0), 0);
  const totalSixes = batting.reduce((s, p) => s + (Number(p.sixes) || 0), 0);
  const boundaryRuns = totalFours * 4 + totalSixes * 6;
  const totalRuns = Number(card.runs) || batting.reduce((s, p) => s + (Number(p.runs) || 0), 0);
  const boundaryPct = totalRuns > 0 ? Number(((boundaryRuns / totalRuns) * 100).toFixed(1)) : 0;
  const extrasRuns = Number(card.extras?.total) || 0;
  const topBat = [...batting].sort((a, b) => (Number(b.runs) || 0) - (Number(a.runs) || 0))[0];
  const topBowl = [...bowlers].sort((a, b) => (Number(b.wickets) || 0) - (Number(a.wickets) || 0) || (Number(a.runs) || 999) - (Number(b.runs) || 999))[0];
  return {
    totalFours, totalSixes, boundaryRuns, boundaryPct, extrasRuns,
    topBatter: topBat ? `${topBat.name} ${topBat.runs}(${topBat.balls})` : '',
    topBowler: topBowl ? `${topBowl.name} ${topBowl.wickets}/${topBowl.runs} (${topBowl.overs})` : ''
  };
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

function header(row) {
  const cells = [...row.children].filter(c => c.tagName === 'TH' || c.tagName === 'TD');
  const titles = cells.map(e => key(e.textContent)), indexes = {};
  for (const [field, names] of Object.entries(aliases)) indexes[field] = titles.findIndex(t => names.includes(t));
  const batting = indexes.runs >= 0 && indexes.balls >= 0 && (indexes.fours >= 0 || indexes.strikeRate >= 0);
  const bowling = indexes.overs >= 0 && indexes.runs >= 0 && indexes.wickets >= 0;
  const commentary = indexes.over >= 0 && indexes.text >= 0;
  if (indexes.name < 0 && titles[0] === '' && (batting || bowling)) indexes.name = 0;
  if (indexes.status < 0 && indexes.name === 0 && indexes.runs > 1 && titles[1] === '') indexes.status = 1;
  return { indexes, type: commentary ? 'commentary' : bowling && indexes.name >= 0 ? 'bowling' : batting && indexes.name >= 0 ? 'batting' : null };
}

function rowPlayer(cells, h) {
  const at = field => h[field] < 0 || !cells[h[field]] ? '' : clean(cells[h[field]].textContent, 300);
  const cell = cells[h.name];
  const link = [...cell.querySelectorAll('a[href]')].find(e => /viewPlayer\.do/.test(e.getAttribute('href') || ''));
  const detailNode = cell.querySelector('small,.dismissal,.out-string');
  const detail = detailNode ? detailNode.textContent : '';
  let rawName = '';
  if (link) rawName = link.textContent;
  else {
    const clone = cell.cloneNode(true);
    for (const n of clone.querySelectorAll('small,.dismissal,.out-string')) n.remove();
    rawName = clone.textContent;
  }
  const isCaptain = /\(\s*c(?:\s*&\s*wk)?\s*\)/i.test(rawName);
  const isWicketKeeper = /\(\s*(?:c\s*&\s*)?wk\s*\)|†/i.test(rawName);
  const name = clean(rawName, 120).replace(/\s*(?:\((?:c|wk|c\s*&\s*wk)\)|[*†])+\s*$/i, '');
  let id = '';
  try { const url = new URL(link.getAttribute('href'), 'https://cricclubs.com'); id = number(url.searchParams.get('playerId')); } catch {}
  const status = at('status') || clean(detail || (link ? cell.textContent.replace(link.textContent, '') : ''), 200);
  return { at, id, name, status, isCaptain, isWicketKeeper };
}

function extras(text) {
  const value = text.match(/^extras?\s*[:\-]?\s*(\d{1,6})\b/i)?.[1] || text.match(/\)\s*(\d{1,6})\s*$/)?.[1];
  const out = { total: value || '', text: clean(text, 300) };
  for (const [field, pattern] of Object.entries({ byes: /\b(?:b|byes?)\s*[:=]?\s*(\d+)\b/i, legByes: /\b(?:lb|leg byes?)\s*[:=]?\s*(\d+)\b/i,
    wides: /\b(?:w|wd|wides?)\s*[:=]?\s*(\d+)\b/i, noBalls: /\b(?:nb|no balls?)\s*[:=]?\s*(\d+)\b/i, penalty: /\b(?:p|penalty)\s*[:=]?\s*(\d+)\b/i })) out[field] = number(text.match(pattern)?.[1] || '');
  return out;
}

function context(doc, table, previous) {
  let node = table;
  for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
    if (!node || node.tagName === 'BODY' || node.tagName === 'HTML') break;
    if (node.getAttribute('data-team')) return { team: clean(node.getAttribute('data-team'), 100), ...summary(node.getAttribute('data-score') || '') };
    let sib = node.previousElementSibling;
    while (sib) {
      if (sib.matches?.(HEADINGS)) { const h = teamHeading(sib.textContent); if (h) return h; }
      sib = sib.previousElementSibling;
    }
    for (const child of node.children) {
      if (child.matches?.(HEADINGS)) { const h = teamHeading(child.textContent); if (h) return h; }
    }
    const id = node.getAttribute('id');
    if (id) {
      const links = [...doc.querySelectorAll('a[href],[data-target],[data-bs-target]')].filter(e => [e.getAttribute('href'), e.getAttribute('data-target'), e.getAttribute('data-bs-target')].includes('#' + id));
      for (const l of links) { const h = teamHeading(l.textContent); if (h) return h; }
    }
  }
  return previous;
}

function metadata(doc) {
  const out = { series: '', ground: '', result: '', toss: '', playerOfMatch: '', date: '', umpires: '', scorer: '', matchType: '' };
  const labels = {
    series: ['series', 'tournament', 'league', 'division'],
    ground: ['ground', 'venue', 'location', 'stadium'],
    result: ['result', 'matchresult', 'status'],
    toss: ['toss', 'tosswonby'],
    playerOfMatch: ['playerofthematch', 'manofthematch', 'mom', 'mvp'],
    date: ['date', 'matchdate', 'playedon', 'datetime'],
    umpires: ['umpires', 'umpire', 'matchofficials', 'officials'],
    scorer: ['scorer', 'scorers'],
    matchType: ['matchtype', 'format', 'gameformat']
  };
  const set = (label, value) => { for (const [field, names] of Object.entries(labels)) if (names.includes(key(label)) && value && !out[field]) out[field] = clean(value, 200); };
  for (const r of [...doc.querySelectorAll('tr')].slice(0, 500)) {
    const cells = [...r.children].filter(c => c.tagName === 'TH' || c.tagName === 'TD');
    if (cells.length >= 2 && cells.length <= 6 && cells.length % 2 === 0) {
      for (let i = 0; i < cells.length; i += 2) set(cells[i].textContent, cells[i + 1].textContent);
    }
  }
  for (const dt of [...doc.querySelectorAll('dt')].slice(0, 100)) {
    const dd = dt.nextElementSibling;
    if (dd?.tagName === 'DD') set(dt.textContent, dd.textContent);
  }
  for (const node of [...doc.querySelectorAll('li,p,.match-info,.ms-match-info')].slice(0, 120)) {
    const text = clean(node.textContent, 260);
    const m = text.match(/^([A-Za-z ]{2,25})\s*:\s*(.+)$/);
    if (m) set(m[1], m[2]);
  }
  for (const d of [...doc.querySelectorAll('time,.match-date,[data-match-date]')].slice(0, 4)) {
    if (!out.date) out.date = clean(d.textContent || d.getAttribute('datetime'), 100);
  }
  for (const m of [...doc.querySelectorAll('.match-result,[data-match-result]')].slice(0, 2)) {
    if (!out.result) out.result = clean(m.textContent, 200);
  }
  return out;
}

function stripPlayerRole(rawName) {
  const decoded = clean(rawName, 140);
  const isCaptain = /\(\s*c(?:\s*&\s*wk)?\s*\)/i.test(decoded);
  const isWicketKeeper = /\(\s*(?:c\s*&\s*)?wk\s*\)|†/i.test(decoded);
  const name = decoded
    .replace(/^\s*[†*]+\s*/, '')
    .replace(/\s*(?:\((?:c|wk|c\s*&\s*wk)\)|[*†])+\s*$/i, '')
    .trim();
  return { name, isCaptain, isWicketKeeper };
}

function extractDismissalSquadPeople(status) {
  const text = clean(status, 200);
  if (!text || /^not\s+out\b/i.test(text)) return [];
  const out = [];
  const pushPerson = (raw, wkHint = false) => {
    const role = stripPlayerRole(raw);
    if (!role.name || role.name.length < 2 || /^(?:sub|substitute|unknown)$/i.test(role.name)) return;
    out.push({ name: role.name, isCaptain: role.isCaptain, isWicketKeeper: role.isWicketKeeper || wkHint });
  };
  const cAndB = text.match(/^c\s*(?:&|and)\s*b\s+(.+)$/i);
  if (cAndB) { pushPerson(cAndB[1]); return out; }
  const st = text.match(/^st\s+(.+?)\s+b\s+(.+)$/i);
  if (st) { pushPerson(st[1], true); pushPerson(st[2]); return out; }
  const caught = text.match(/^c\s+(.+?)\s+b\s+(.+)$/i);
  if (caught) { pushPerson(caught[1], /†/.test(caught[1])); pushPerson(caught[2]); return out; }
  const lbw = text.match(/^lbw\s+(?:b\s+)?(.+)$/i);
  if (lbw) { pushPerson(lbw[1]); return out; }
  const runOut = text.match(/^run\s*out(?:\s*\(([^)]+)\))?/i);
  if (runOut && runOut[1]) {
    for (const part of runOut[1].split(/[/,&]+/)) pushPerson(part);
    return out;
  }
  const bowled = text.match(/^b\s+(.+)$/i);
  if (bowled) { pushPerson(bowled[1]); return out; }
  return out;
}

function isDismissalText(text) {
  return /^(?:not\s+out|batting|c\s+.*|c\s*&\s*b\s+.*|b\s+.*|lbw\b.*|run\s*out\b.*|st\s+.*|retired\b.*|hit\s+wicket\b.*|absent\b.*|obstructing\b.*|timed\s+out\b.*)$/i.test(String(text || '').trim());
}

function detectPlainHeaderCols(line, kind) {
  const tokens = line.split(/\t|\s{2,}|\s+/).map(t => key(t)).filter(Boolean);
  const statTokens = tokens.filter(t => {
    for (const [f, names] of Object.entries(aliases)) {
      if (f === 'name' || f === 'status') continue;
      if (names.includes(t)) return true;
    }
    return false;
  });
  if (kind === 'batting') {
    const cols = [];
    for (const t of statTokens) {
      for (const f of ['runs', 'balls', 'dots', 'fours', 'sixes', 'minutes', 'strikeRate']) {
        if (aliases[f].includes(t) && !cols.includes(f)) { cols.push(f); break; }
      }
    }
    return cols.includes('runs') && cols.includes('balls') ? cols : null;
  }
  const cols = [];
  for (const t of statTokens) {
    for (const f of ['overs', 'maidens', 'runs', 'wickets', 'dots', 'fours', 'sixes', 'wides', 'noBalls', 'economy']) {
      if (aliases[f].includes(t) && !cols.includes(f)) { cols.push(f); break; }
    }
  }
  return cols.includes('overs') && cols.includes('runs') && cols.includes('wickets') ? cols : null;
}

function mapNumericStats(nums, colOrder, kind) {
  const out = {};
  if (colOrder && nums.length >= 4) {
    for (let i = 0; i < Math.min(nums.length, colOrder.length); i++) {
      out[colOrder[i]] = nums[i];
    }
    return out;
  }
  if (kind === 'batting') {
    if (nums.length >= 6) {
      // Common CricClubs layouts: R B 0s 4s 6s SR  or  R B 4s 6s 0s SR
      out.runs = nums[0]; out.balls = nums[1];
      out.fours = nums[nums.length - 3]; out.sixes = nums[nums.length - 2];
      out.strikeRate = nums[nums.length - 1];
    } else {
      out.runs = nums[0]; out.balls = nums[1]; out.fours = nums[2]; out.sixes = nums[3];
      if (nums[4] != null) out.strikeRate = nums[4];
    }
    return out;
  }
  // Bowling: O M R W [0s 4s 6s WD NB] [Econ]
  out.overs = nums[0]; out.maidens = nums[1]; out.runs = nums[2]; out.wickets = nums[3];
  if (nums.length === 5) {
    out.economy = nums[4];
  } else if (nums.length === 10) {
    // O M R W 0s 4s 6s WD NB Econ (exact CricClubs default bowling table)
    out.dots = nums[4]; out.wides = nums[7]; out.noBalls = nums[8]; out.economy = nums[9];
  } else if (nums.length === 7) {
    // O M R W Econ WD NB  or  O M R W WD NB Econ
    if (nums[4].includes('.')) { out.economy = nums[4]; out.wides = nums[5]; out.noBalls = nums[6]; }
    else { out.wides = nums[4]; out.noBalls = nums[5]; out.economy = nums[6]; }
  } else if (nums.length > 5) {
    const last = nums[nums.length - 1];
    if (rate(last)) out.economy = last;
  }
  return out;
}

function buildPlainSquads(inningsCards = [], explicitSquads = []) {
  const byTeam = new Map();
  const add = (teamName, p) => {
    const t = clean(teamName, 100);
    const role = stripPlayerRole(p?.name || '');
    const n = role.name;
    if (!t || !n) return;
    const tk = key(t);
    if (!tk) return;
    if (!byTeam.has(tk)) byTeam.set(tk, { team: t, players: new Map() });
    const pk = key(n);
    if (!pk) return;
    const prev = byTeam.get(tk).players.get(pk) || {};
    byTeam.get(tk).players.set(pk, {
      id: clean(p?.id || prev.id, 30),
      name: n,
      ...(p?.isCaptain || role.isCaptain || prev.isCaptain ? { isCaptain: true } : {}),
      ...(p?.isWicketKeeper || role.isWicketKeeper || prev.isWicketKeeper ? { isWicketKeeper: true } : {}),
      played: true
    });
  };
  for (const sq of explicitSquads || []) {
    for (const p of sq?.players || []) add(sq.team, p);
  }
  for (const card of inningsCards || []) {
    for (const b of card.batting || []) {
      add(card.team, b);
      if (card.bowling && b.status) {
        for (const fp of extractDismissalSquadPeople(b.status)) add(card.bowling, fp);
      }
    }
    for (const d of card.didNotBat || []) add(card.team, { name: d });
    for (const bw of card.bowlers || []) add(card.bowling, bw);
  }
  return [...byTeam.values()].map(s => ({ team: s.team, players: [...s.players.values()].slice(0, 25) })).filter(s => s.players.length > 0);
}

function extractHtmlSquads(doc) {
  const out = [];
  const containers = [...doc.querySelectorAll('[class*="squad"],[class*="playing-xi"],[class*="playingxi"],[id*="squad"],[id*="playing"],.team-players,.lineup')].slice(0, 12);
  for (const box of containers) {
    const headEl = box.querySelector('h2,h3,h4,h5,.panel-title,.card-header,.team-name,strong');
    const teamRaw = clean(headEl?.textContent || box.getAttribute('data-team') || '', 100)
      .replace(/\s*(?:playing\s*xi|squad|xi|players?|\(\d+\))\s*$/i, '').trim();
    if (!teamRaw) continue;
    const names = [...box.querySelectorAll('li,a[href*="viewPlayer"],.player-name')]
      .map(n => stripPlayerRole(n.textContent))
      .filter(p => p.name && p.name.length >= 2 && p.name.length <= 60 && !sameTeam(p.name, teamRaw));
    if (names.length >= 2) out.push({ team: teamRaw, players: names.slice(0, 25) });
  }
  return out;
}

function parsePlainTextScorecard(text, ids, ref) {
  const rawLines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const inningsCards = [];
  const explicitSquads = [];
  let currentSquad = null;
  let currentCard = null;
  let section = null;
  let battingCols = null;
  let bowlingCols = null;
  let pendingName = '';
  let pendingStatus = '';
  let expectFollowup = '';
  const meta = {};

  const ensureCard = head => {
    let c = inningsCards.find(x => sameTeam(x.team, head.team));
    if (!c) {
      c = {
        id: String(inningsCards.length + 1), team: head.team, bowling: '',
        runs: head.runs || '', wickets: head.wickets || '', overs: head.overs || '',
        batting: [], bowlers: [], extras: null, fallOfWickets: [], didNotBat: [], complete: false, issues: []
      };
      inningsCards.push(c);
    } else {
      if (head.runs && !c.runs) c.runs = head.runs;
      if (head.wickets && !c.wickets) c.wickets = head.wickets;
      if (head.overs && !c.overs) c.overs = head.overs;
    }
    return c;
  };

  const pushBatter = (rawName, rawStatus, nums) => {
    if (!currentCard || !rawName || nums.length < 4) return false;
    const mapped = mapNumericStats(nums, battingCols, 'batting');
    const r = number(mapped.runs), b = number(mapped.balls);
    if (r === '' || b === '') return false;
    const fours = number(mapped.fours || '0') || '0';
    const sixes = number(mapped.sixes || '0') || '0';
    const sr = rate(mapped.strikeRate || '') || (Number(b) > 0 ? ((Number(r) / Number(b)) * 100).toFixed(2) : '0.00');
    const dotsVal = number(mapped.dots || '');
    const role = stripPlayerRole(rawName);
    if (!role.name) return false;
    if (!currentCard.batting.some(x => sameTeam(x.name, role.name))) {
      currentCard.batting.push({
        id: '', name: role.name, status: clean(rawStatus, 200),
        runs: r, balls: b, fours, sixes, strikeRate: sr,
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(role.isCaptain ? { isCaptain: true } : {}),
        ...(role.isWicketKeeper ? { isWicketKeeper: true } : {})
      });
    }
    return true;
  };

  const pushBowler = (rawName, nums) => {
    if (!currentCard || !rawName || nums.length < 4) return false;
    const mapped = mapNumericStats(nums, bowlingCols, 'bowling');
    const ov = overs(mapped.overs || ''), maidens = number(mapped.maidens || '0') || '0';
    const r = number(mapped.runs || ''), w = number(mapped.wickets || '');
    if (ov === '' || r === '' || w === '') return false;
    const econ = rate(mapped.economy || '') || (legalBalls(ov) > 0 ? (Number(r) / (legalBalls(ov) / 6)).toFixed(2) : '0.00');
    const dotsVal = number(mapped.dots || ''), widesVal = number(mapped.wides || ''), noBallsVal = number(mapped.noBalls || '');
    const role = stripPlayerRole(rawName);
    if (!role.name) return false;
    if (!currentCard.bowlers.some(x => sameTeam(x.name, role.name))) {
      currentCard.bowlers.push({
        id: '', name: role.name, overs: ov, maidens, runs: r, wickets: w, economy: econ,
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(widesVal ? { wides: widesVal } : {}),
        ...(noBallsVal ? { noBalls: noBallsVal } : {})
      });
    }
    return true;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const nextLine = rawLines[i + 1] || '';

    const metaMatch = line.match(/^([A-Za-z ]{2,25})\s*:\s*(.+)$/);
    if (metaMatch) {
      const mk = metaMatch[1].trim().toLowerCase().replace(/\s+/g, '');
      const mv = clean(metaMatch[2], 200);
      if (['toss', 'result', 'venue', 'ground', 'date', 'mom', 'playerofmatch', 'manofthematch', 'umpires', 'scorer', 'matchtype', 'format', 'series'].includes(mk)) {
        const dest = mk === 'venue' ? 'ground' : (mk === 'mom' || mk === 'manofthematch' || mk === 'playerofmatch') ? 'playerOfMatch' : mk === 'format' ? 'matchType' : mk;
        if (!meta[dest]) meta[dest] = mv;
      }
    }

    // 1-line or 2-line team heading (e.g. "Royal Phoenix CC" followed by "126/10 (25.5/35 ov)")
    let head = teamHeading(line);
    if (!head && nextLine && !/^(?:total|extras?|fall of wickets|did not bat|yet to bat|batting|batsm[ae]n|batter|bowling|bowler)\b/i.test(line) && !/\d{1,3}\s+\d{1,3}\s+\d{1,3}/.test(line)) {
      const combined = teamHeading(`${line} ${nextLine}`);
      if (combined?.team && combined.runs !== '' && combined.overs !== '') {
        head = combined;
        i++; // consume score line too
      }
    }
    if (head?.team) {
      currentCard = ensureCard(head);
      section = null; pendingName = ''; pendingStatus = ''; expectFollowup = '';
      continue;
    }

    if (/^(?:playing\s*xi|squads?|team\s*squads?)\b/i.test(line)) {
      section = 'squads';
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      const inlineTeam = line.replace(/^(?:playing\s*xi|squads?|team\s*squads?)\s*[:\-–]?\s*/i, '').trim();
      if (inlineTeam && inlineTeam.length >= 2) {
        currentSquad = { team: clean(inlineTeam, 100), players: [] };
        explicitSquads.push(currentSquad);
      } else {
        currentSquad = null;
      }
      continue;
    }
    const namedSquadHead = line.match(/^([A-Za-z0-9 .&'-]{2,60}?)\s+(?:playing\s*xi|squad)(?:\s*\(\d+\))?\s*:?\s*(.*)$/i);
    if (namedSquadHead) {
      section = 'squads';
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      currentSquad = { team: clean(namedSquadHead[1], 100), players: [] };
      explicitSquads.push(currentSquad);
      const restPlayers = clean(namedSquadHead[2], 1200);
      if (restPlayers) {
        for (const item of restPlayers.split(/[,•|]+/)) {
          const r = stripPlayerRole(item);
          if (r.name && r.name.length >= 2) currentSquad.players.push(r);
        }
      }
      continue;
    }
    if (section === 'squads') {
      const teamWithColon = line.match(/^([A-Za-z0-9 .&'-]{2,60}?)(?:\s*\(\d{1,2}\))?\s*:\s*(.+)$/);
      if (teamWithColon && !/^(?:toss|result|venue|ground|date|umpires?|scorer|series|format|match\s*type|man\s*of|player\s*of)\b/i.test(teamWithColon[1])) {
        const sq = { team: clean(teamWithColon[1], 100), players: [] };
        for (const item of teamWithColon[2].split(/[,•|]+/)) {
          const r = stripPlayerRole(item);
          if (r.name && r.name.length >= 2) sq.players.push(r);
        }
        if (sq.players.length >= 2) { explicitSquads.push(sq); currentSquad = sq; continue; }
      }
      const teamCountHead = line.match(/^([A-Za-z0-9 .&'-]{2,60}?)\s*\(\s*(\d{1,2})\s*\)$/);
      if (teamCountHead) {
        currentSquad = { team: clean(teamCountHead[1], 100), players: [] };
        explicitSquads.push(currentSquad);
        continue;
      }
      if (currentSquad && (line.includes(',') ? line.length <= 900 : line.length <= 70) && !/\d{2,}/.test(line) && !/^(?:batting|bowling|total|extras?|fall of wickets|did not bat)\b/i.test(line)) {
        const cleanPlayerLine = line.replace(/^\d{1,2}[.)]\s*/, '');
        const parts = cleanPlayerLine.includes(',') ? cleanPlayerLine.split(/[,•|]+/) : [cleanPlayerLine];
        for (const part of parts) {
          const r = stripPlayerRole(part);
          if (r.name && r.name.length >= 2) currentSquad.players.push(r);
        }
        continue;
      }
    }

    if (/^(?:batting|batsman|batsmen|batter|batters)\b/i.test(line)) {
      section = 'batting';
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      const cols = detectPlainHeaderCols(line, 'batting');
      if (cols) battingCols = cols;
      continue;
    }
    if (/^(?:bowling|bowler|bowlers)\b/i.test(line)) {
      section = 'bowlers';
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      const cols = detectPlainHeaderCols(line, 'bowling');
      if (cols) bowlingCols = cols;
      continue;
    }
    if (/^total\b/i.test(line)) {
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      if (currentCard) {
        const tot = summary(`${line} ${/^\(?[\d/.-]+\s*(?:overs?|ovs?)\)?/i.test(nextLine) ? nextLine : ''}`);
        if (tot.runs) currentCard.runs = tot.runs;
        if (tot.wickets) currentCard.wickets = tot.wickets;
        if (tot.overs) currentCard.overs = tot.overs;
      }
      continue;
    }
    if (/^extras?\b/i.test(line)) {
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      if (currentCard) {
        let exText = line;
        if (!/\d/.test(line) && nextLine && /\d/.test(nextLine)) { exText = `${line} ${nextLine}`; i++; }
        currentCard.extras = extras(exText);
        if (!currentCard.extras.total) {
          const toks = exText.split(/\s+/).filter(Boolean);
          currentCard.extras.total = [...toks].reverse().map(number).find(Boolean) || '';
        }
      }
      continue;
    }
    if (/^(?:did not bat|yet to bat)\b/i.test(line)) {
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      const rest = line.replace(/^(?:did not bat|yet to bat)\s*:?\s*/i, '').trim();
      if (currentCard && rest) {
        currentCard.didNotBat.push(...rest.split(/[,•|]+/).map(n => clean(n, 120)).filter(Boolean));
      } else if (currentCard) {
        expectFollowup = 'dnb';
      }
      continue;
    }
    if (/^fall of wickets\b/i.test(line)) {
      pendingName = ''; pendingStatus = ''; expectFollowup = '';
      const rest = line.replace(/^fall of wickets\s*:?\s*/i, '').trim();
      if (currentCard && rest) currentCard.fallOfWickets.push(clean(rest, 1000));
      else if (currentCard) expectFollowup = 'fow';
      continue;
    }
    if (expectFollowup && currentCard) {
      if (expectFollowup === 'dnb') {
        currentCard.didNotBat.push(...line.split(/[,•|]+/).map(n => clean(n, 120)).filter(Boolean));
        expectFollowup = '';
        continue;
      }
      if (expectFollowup === 'fow') {
        currentCard.fallOfWickets.push(clean(line, 1000));
        expectFollowup = '';
        continue;
      }
    }

    // Pure stats-only line (e.g. Chrome multi-line copy-paste: Name on prev line, dismissal optional, stats on this line)
    const pureNums = line.split(/[\t\s]+/).filter(Boolean);
    const allNumeric = pureNums.length >= 4 && pureNums.length <= 12 && pureNums.every(t => /^\d{1,4}(?:\.\d{1,2})?$/.test(t) || t === '-' || t === '—');
    if (allNumeric && currentCard && pendingName) {
      const cleanedNums = pureNums.map(t => (t === '-' || t === '—') ? '' : t);
      if (section === 'batting' && pushBatter(pendingName, pendingStatus, cleanedNums)) {
        pendingName = ''; pendingStatus = '';
        continue;
      }
      if (section === 'bowlers' && pushBowler(pendingName, cleanedNums)) {
        pendingName = ''; pendingStatus = '';
        continue;
      }
    }

    if (currentCard && section === 'batting') {
      // Single line (tab or space separated): Name [status] R B 4s 6s [SR] ... (4 to 8 trailing numeric tokens)
      const trailingMatch = line.match(/^(.*?)\s+((?:\d{1,4}(?:\.\d{1,2})?(?:\s+|$)){4,8})$/);
      if (trailingMatch) {
        const prefix = trailingMatch[1].trim();
        const nums = trailingMatch[2].trim().split(/\s+/);
        if (prefix && !/^(?:r|runs|b|balls|4s|6s|sr|0s|dots)\b/i.test(prefix)) {
          let name = prefix, status = '';
          const tabParts = prefix.split(/\t+/).map(s => s.trim()).filter(Boolean);
          if (tabParts.length >= 2) {
            name = tabParts[0]; status = tabParts.slice(1).join(' ');
          } else if (pendingName && isDismissalText(prefix)) {
            name = pendingName; status = prefix;
          } else {
            const sm = prefix.match(/^(.*?)\s+(not\s+out|batting|c\s+.*?|c\s*&\s*b\s+.*?|b\s+.*?|lbw\s+.*?|run\s*out\s*.*?|st\s+.*?|retired\s+.*?|hit\s+wicket.*?)$/i);
            if (sm && sm[1].trim()) { name = sm[1].trim(); status = sm[2].trim(); }
          }
          if (pushBatter(name, status, nums)) {
            pendingName = ''; pendingStatus = '';
            continue;
          }
        }
      }
      // Track multi-line player name and dismissal lines
      if (!/^(?:r|runs|b|balls|4s|6s|sr|0s|how out|dismissal)\b/i.test(line)) {
        if (pendingName && !pendingStatus && isDismissalText(line)) {
          pendingStatus = line;
        } else if (!isDismissalText(line) && line.length <= 80) {
          pendingName = line;
          pendingStatus = '';
        }
      }
      continue;
    }

    if (currentCard && section === 'bowlers') {
      // Single line: Name O M R W [0s 4s 6s WD NB] [Econ] (4 to 10 trailing numeric tokens)
      const trailingMatch = line.match(/^(.*?)\s+((?:\d{1,4}(?:\.\d{1,2})?(?:\s+|$)){4,10})$/);
      if (trailingMatch) {
        const prefix = trailingMatch[1].trim();
        const nums = trailingMatch[2].trim().split(/\s+/);
        if (prefix && !/^(?:o|ov|overs|m|r|w|econ|wd|nb|0s)\b/i.test(prefix)) {
          if (pushBowler(prefix, nums)) {
            pendingName = ''; pendingStatus = '';
            continue;
          }
        }
      }
      if (!/^(?:o|ov|overs|m|r|w|econ|wd|nb|0s)\b/i.test(line) && line.length <= 80) {
        pendingName = line;
        pendingStatus = '';
      }
      continue;
    }
  }

  const builtSquads = buildPlainSquads(inningsCards, explicitSquads);
  if (!inningsCards.some(c => c.batting.length || c.bowlers.length) && !builtSquads.length) return null;

  for (const card of inningsCards) {
    const opp = inningsCards.filter(c => c !== card);
    if (opp.length === 1) card.bowling = opp[0].team;
    const battingOK = card.extras?.total !== '' && card.extras?.total != null && card.runs !== '' && card.batting.length > 0 &&
      card.batting.reduce((n, p) => n + Number(p.runs), 0) + Number(card.extras.total) === Number(card.runs);
    const bowlingOK = card.overs !== '' && card.bowlers.length > 0 && card.bowlers.reduce((n, p) => n + legalBalls(p.overs), 0) === legalBalls(card.overs);
    card.complete = Boolean(card.batting.length > 0 && card.bowlers.length > 0 && battingOK && bowlingOK);
    card.didNotBat = [...new Set(card.didNotBat)].slice(0, 15);
    card.fallOfWickets = card.fallOfWickets.slice(0, 20);
    card.fallOfWicketsList = parseFowList(card.fallOfWickets);
    card.partnerships = deriveFowPartnerships(card);
    card.analytics = cardAnalytics(card);
  }

  return {
    schema: 'mk97.cricclubs.scorecard.v1',
    clubId: ids.clubId,
    matchId: ids.matchId,
    league: ref.league || 'FWCWL',
    inningsCards,
    squads: buildPlainSquads(inningsCards, explicitSquads),
    commentary: [],
    metadata: meta,
    origin: inningsCards.some(c => c.batting.length || c.bowlers.length) ? 'imported-text' : 'imported-squads',
    fetchedAt: Date.now()
  };
}

export function parseBrowserScorecard(rawInput, ref) {
  const ids = validateIds(ref.clubId, ref.matchId);
  const text = String(rawInput ?? '').trim();
  if (!text) throw new Error('Paste or choose a CricClubs scorecard HTML or JSON file.');
  if (text.length > 2_000_000) throw new Error('Scorecard file exceeds the 2 MB limit.');
  if (text.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error('Invalid JSON scorecard file.'); }
    if (['mk97.cricclubs.scorecard.v1', 'mk97.cricclubs.match.v1'].includes(parsed?.schema)) {
      if (String(parsed.clubId) !== ids.clubId || String(parsed.matchId) !== ids.matchId) throw new Error('The imported JSON scorecard is for a different Club ID or Match ID.');
      return { ...parsed, origin: 'imported-json', fetchedAt: Date.now() };
    }
    throw new Error('Unsupported JSON schema. Use a CricClubs HTML scorecard or mk97.cricclubs.match.v1 / scorecard.v1 JSON.');
  }
  if (isChallengeHtml(text)) {
    throw new Error('The provided HTML is a Cloudflare verification screen, not the match scorecard.');
  }

  if (!text.includes('<table') && !text.includes('<html')) {
    const plain = parsePlainTextScorecard(text, ids, ref);
    if (plain) return plain;
  }
  const doc = new DOMParser().parseFromString(text, 'text/html');
  if (doc.querySelectorAll('table').length === 0) {
    const plain = parsePlainTextScorecard(text, ids, ref);
    if (plain) return plain;
  }
  for (const link of doc.querySelectorAll('link[rel="canonical"]')) {
    try {
      const u = new URL(link.getAttribute('href'), 'https://cricclubs.com');
      if (u.pathname.endsWith('/viewScorecard.do')) {
        for (const name of ['clubId', 'matchId']) {
          if (u.searchParams.has(name) && u.searchParams.get(name) !== ids[name]) {
            throw new Error(`The scorecard HTML belongs to a different ${name} (${u.searchParams.get(name)}).`);
          }
        }
      }
    } catch (err) {
      if (err?.message?.includes('belongs to a different')) throw err;
    }
  }
  for (const name of ['clubId', 'matchId']) {
    const attrName = name === 'clubId' ? 'data-club-id' : 'data-match-id';
    for (const e of doc.querySelectorAll(`body[${attrName}],main[${attrName}],[data-scorecard][${attrName}]`)) {
      const value = e.getAttribute(attrName);
      if (value && String(value) !== ids[name]) throw new Error(`The scorecard HTML belongs to a different ${name} (${value}).`);
    }
    const inputValues = [...doc.querySelectorAll(`input[name="${name}"]`)]
      .map(e => String(e.getAttribute('value') || '').trim())
      .filter(v => v && v !== '0');
    if (inputValues.length && !inputValues.includes(ids[name])) {
      throw new Error(`The scorecard HTML belongs to a different ${name} (${inputValues[0]}).`);
    }
  }
  for (const n of doc.querySelectorAll('script,style,template,noscript,iframe,object,input,textarea,select,button')) n.remove();
  const inningsCards = [], commentary = [];
  const addComment = (over, cText, id = '') => {
    cText = clean(cText, 2000); if (!cText) return;
    over = clean(over, 10);
    const rowId = clean(id || `c-${commentary.length}-${over}`, 80);
    if (!commentary.some(p => p.id === rowId || (p.over === over && p.text === cText))) commentary.push({ id: rowId, over, text: cText });
  };
  let heading = null;
  for (const e of doc.querySelectorAll(HEADINGS + ',table')) {
    if (e.tagName !== 'TABLE') { heading = teamHeading(e.textContent) || heading; continue; }
    const rows = [...e.querySelectorAll('tr')].filter(r => r.closest('table') === e);
    let found;
    for (let i = 0; i < Math.min(rows.length, 8); i++) { const h = header(rows[i]); if (h.type) { found = { ...h, row: i }; break; } }
    if (!found) continue;
    const ctx = context(doc, e, heading);
    if (found.type === 'commentary') {
      for (const row of rows.slice(found.row + 1)) {
        const c = [...row.children].filter(x => x.tagName === 'TD' || x.tagName === 'TH');
        addComment(c[found.indexes.over]?.textContent || '', c[found.indexes.text]?.textContent || '', row.getAttribute('id') || '');
      }
      continue;
    }
    if (!ctx?.team) continue;
    let card = inningsCards.find(c => sameTeam(c.team, ctx.team));
    if (!card) {
      if (inningsCards.length >= 4) break;
      card = { id: String(inningsCards.length + 1), team: ctx.team, bowling: '', runs: ctx.runs || '', wickets: ctx.wickets || '', overs: ctx.overs || '',
        batting: [], bowlers: [], extras: null, fallOfWickets: [], didNotBat: [], complete: false, issues: [], tables: { batting: false, bowling: false } };
      inningsCards.push(card);
    }
    const field = found.type === 'batting' ? 'batting' : 'bowlers', parsed = [];
    card.tables[found.type] = true;
    for (const row of rows.slice(found.row + 1)) {
      const cells = [...row.children].filter(x => x.tagName === 'TD' || x.tagName === 'TH'); if (!cells.length) continue;
      const values = cells.map(c => clean(c.textContent, 500)), rText = values.join(' ').trim(); if (!rText) continue;
      if (/^total\b/i.test(rText)) {
        const total = summary(rText, values);
        for (const k of ['runs', 'wickets', 'overs']) if (total[k]) card[k] = total[k];
        continue;
      }
      if (/^extras?\b/i.test(rText)) {
        card.extras = extras(rText);
        if (!card.extras.total) {
          const runsCol = found.indexes.runs >= 0 ? number(values[found.indexes.runs] || '') : '';
          card.extras.total = runsCol || [...values].reverse().map(number).find(Boolean) || '';
        }
        continue;
      }
      if (/^fall of wickets\b/i.test(rText)) { card.fallOfWickets.push(clean(rText.replace(/^fall of wickets\s*:?\s*/i, ''), 1000)); continue; }
      if (/^(?:did not bat|yet to bat)\b/i.test(rText)) { card.didNotBat.push(...rText.replace(/^(?:did not bat|yet to bat)\s*:?\s*/i, '').split(',').map(n => clean(n, 120)).filter(Boolean)); continue; }
      if (header(row).type) continue;
      if (cells.length < 3) continue;
      const p = rowPlayer(cells, found.indexes);
      if (!p.name) continue;
      const dotsVal = number(p.at('dots')), widesVal = number(p.at('wides')), noBallsVal = number(p.at('noBalls'));
      const player = field === 'batting' ? {
        id: p.id, name: p.name, status: p.status, runs: number(p.at('runs')), balls: number(p.at('balls')),
        fours: number(p.at('fours')), sixes: number(p.at('sixes')), strikeRate: rate(p.at('strikeRate')),
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(p.isCaptain ? { isCaptain: true } : {}),
        ...(p.isWicketKeeper ? { isWicketKeeper: true } : {})
      } : {
        id: p.id, name: p.name, overs: overs(p.at('overs')), maidens: number(p.at('maidens')), runs: number(p.at('runs')), wickets: number(p.at('wickets')), economy: rate(p.at('economy')),
        ...(dotsVal ? { dots: dotsVal } : {}),
        ...(widesVal ? { wides: widesVal } : {}),
        ...(noBallsVal ? { noBalls: noBallsVal } : {})
      };
      if (player.runs === '' || field === 'batting' && player.balls === '' || field === 'bowlers' && (player.overs === '' || player.wickets === '')) continue;
      if (!parsed.some(v => p.id && v.id === p.id || sameTeam(v.name, p.name))) parsed.push(player);
    }
    if (parsed.length) card[field] = parsed.slice(0, 15);
  }
  for (const e of [...doc.querySelectorAll('.commentary-item,.commentary-row,[data-commentary-id]')].slice(0, 500)) {
    const desc = e.querySelector('.commentary-text,.description,p');
    const ov = e.querySelector('.over,.ball,[data-over]');
    addComment(ov?.textContent || e.getAttribute('data-over') || '', desc?.textContent || '', e.getAttribute('data-commentary-id') || e.getAttribute('id') || '');
  }
  const htmlSquads = extractHtmlSquads(doc);
  if (!inningsCards.some(c => c.batting.length || c.bowlers.length) && !htmlSquads.length) throw new Error('No batting, bowling, or squad tables were found in the supplied HTML.');
  for (const card of inningsCards) {
    const opponent = inningsCards.filter(c => c !== card); if (opponent.length === 1) card.bowling = opponent[0].team;
    const battingOK = card.extras?.total !== '' && card.extras?.total != null && card.runs !== '' && card.batting.length > 0 &&
      card.batting.reduce((n, p) => n + Number(p.runs), 0) + Number(card.extras.total) === Number(card.runs);
    const bowlingOK = card.overs !== '' && card.bowlers.length > 0 && card.bowlers.reduce((n, p) => n + legalBalls(p.overs), 0) === legalBalls(card.overs);
    card.complete = Boolean(card.tables.batting && card.tables.bowling && card.wickets !== '' && Number(card.wickets) <= 20 && battingOK && bowlingOK);
    card.didNotBat = [...new Set(card.didNotBat)].slice(0, 15);
    card.fallOfWickets = card.fallOfWickets.slice(0, 20);
    card.fallOfWicketsList = parseFowList(card.fallOfWickets);
    card.partnerships = deriveFowPartnerships(card);
    card.analytics = cardAnalytics(card);
    delete card.tables;
  }
  return {
    schema: 'mk97.cricclubs.scorecard.v1',
    clubId: ids.clubId,
    matchId: ids.matchId,
    league: ref.league || 'FWCWL',
    inningsCards,
    squads: buildPlainSquads(inningsCards, htmlSquads),
    commentary: commentary.slice(-120),
    metadata: metadata(doc),
    origin: 'imported-html',
    fetchedAt: Date.now()
  };
}

export function enrichBrowserScore(score, document) {
  if (!score || !document) return score;
  const matchCardForTeam = parsedTeam => {
    const exact = (score.inningsCards || []).filter(c => sameTeam(c.team, parsedTeam));
    if (exact.length === 1) return exact[0];
    const teamByCode = (score.teams || []).find(t => sameTeam(t.code, parsedTeam) || sameTeam(t.name, parsedTeam));
    if (teamByCode) {
      const byName = (score.inningsCards || []).filter(c => sameTeam(c.team, teamByCode.name));
      if (byName.length === 1) return byName[0];
    }
    return null;
  };
  const cards = [];
  for (const parsed of document.inningsCards || []) {
    const current = matchCardForTeam(parsed.team);
    if (current) {
      cards.push({ ...parsed, id: current.id, team: current.team || parsed.team, bowling: current.bowling || parsed.bowling, runs: parsed.runs || current.runs, wickets: parsed.wickets || current.wickets, overs: parsed.overs || current.overs, runRate: current.runRate || '', fetchedAt: document.fetchedAt });
    } else {
      cards.push({ ...parsed, fetchedAt: document.fetchedAt });
    }
  }
  const inningsCards = (score.inningsCards || []).length
    ? score.inningsCards.map(c => cards.find(p => p.id === c.id || sameTeam(p.team, c.team)) || c)
    : cards;
  const active = inningsCards.find(c => c.id === score.innings) || inningsCards.at(-1);
  const complete = inningsCards.length > 0 && inningsCards.every(c => c.complete);
  const derivedSquads = document.squads?.length ? document.squads : buildPlainSquads(inningsCards);
  return {
    ...score,
    source: 'CricClubs ticker + scorecard',
    series: score.series || document.metadata?.series || '',
    ground: score.ground || document.metadata?.ground || '',
    result: score.result || document.metadata?.result || '',
    inningsCards,
    cards: active ? { batting: active.batting || [], bowling: active.bowlers || [], complete: Boolean(active.complete) } : score.cards,
    commentary: document.commentary?.length ? document.commentary : score.commentary,
    ...(document.ballByBall?.length ? { ballByBall: document.ballByBall } : {}),
    ...(derivedSquads?.length ? { squads: derivedSquads } : {}),
    stats: {
      ...score.stats,
      toss: document.metadata?.toss || score.stats?.toss || '',
      playerOfMatch: document.metadata?.playerOfMatch || score.stats?.playerOfMatch || '',
      date: document.metadata?.date || score.stats?.date || '',
      startTime: document.metadata?.startTime || score.stats?.startTime || '',
      umpires: document.metadata?.umpires || score.stats?.umpires || '',
      umpire1: document.metadata?.umpire1 || score.stats?.umpire1 || '',
      umpire2: document.metadata?.umpire2 || score.stats?.umpire2 || '',
      matchReferee: document.metadata?.matchReferee || score.stats?.matchReferee || '',
      scorer: document.metadata?.scorer || score.stats?.scorer || '',
      matchType: document.metadata?.matchType || score.stats?.matchType || '',
      ballType: document.metadata?.ballType || score.stats?.ballType || '',
      division: document.metadata?.division || score.stats?.division || ''
    },
    scorecard: {
      state: complete ? 'complete' : 'partial',
      fetchedAt: document.fetchedAt || Date.now(),
      message: complete ? 'Full scorecard loaded and reconciled.' : 'Full scorecard tables loaded.'
    }
  };
}

export function exportScoreAsMatchJson(score, league = 'FWCWL') {
  if (!score?.clubId || !score?.matchId) throw new Error('Load a match first before exporting match JSON.');
  const cleanLeague = clean(league || 'FWCWL', 80).replace(/[^A-Za-z0-9_-]/g, '') || 'FWCWL';
  const q = `matchId=${encodeURIComponent(score.matchId)}&clubId=${encodeURIComponent(score.clubId)}`;
  const inningsCards = (score.inningsCards || []).map(c => ({
    ...c,
    fallOfWicketsList: c.fallOfWicketsList?.length ? c.fallOfWicketsList : parseFowList(c.fallOfWickets || []),
    partnerships: c.partnerships?.length ? c.partnerships : deriveFowPartnerships(c),
    analytics: c.analytics || cardAnalytics(c)
  }));
  const battingRows = inningsCards.reduce((n, c) => n + (c.batting?.length || 0), 0);
  const bowlingRows = inningsCards.reduce((n, c) => n + (c.bowlers?.length || 0), 0);
  const fowCount = inningsCards.reduce((n, c) => n + (c.fallOfWicketsList?.length || 0), 0);
  const partnershipCount = inningsCards.reduce((n, c) => n + (c.partnerships?.length || 0), 0);
  const reconciledInnings = inningsCards.filter(c => c.complete).length;
  return {
    schema: 'mk97.cricclubs.match.v1',
    clubId: String(score.clubId),
    matchId: String(score.matchId),
    league: cleanLeague,
    scrapedAt: Date.now(),
    urls: {
      liveOverlay: `https://cricclubs.com/liveScoreOverlayData.do?clubId=${encodeURIComponent(score.clubId)}&matchId=${encodeURIComponent(score.matchId)}`,
      scorecard: `https://cricclubs.com/${cleanLeague}/viewScorecard.do?${q}`,
      ballByBall: `https://cricclubs.com/${cleanLeague}/ballByBall.do?${q}`,
      info: `https://cricclubs.com/${cleanLeague}/info.do?${q}`
    },
    match: {
      status: score.status || 'live',
      series: score.series || '',
      division: score.stats?.division || '',
      matchType: score.stats?.matchType || '',
      ballType: score.stats?.ballType || '',
      totalOvers: score.totalOvers || '',
      date: score.stats?.date || '',
      startTime: score.stats?.startTime || '',
      ground: score.ground || '',
      toss: score.stats?.toss || '',
      tossWon: score.stats?.tossWon || '',
      result: score.result || '',
      playerOfMatch: score.stats?.playerOfMatch || '',
      momImage: score.stats?.momImage || '',
      umpires: score.stats?.umpires || '',
      umpire1: score.stats?.umpire1 || '',
      umpire2: score.stats?.umpire2 || '',
      scorer: score.stats?.scorer || '',
      matchReferee: score.stats?.matchReferee || '',
      liveYouTubeLink: score.stats?.liveYouTubeLink || '',
      isDls: Boolean(score.stats?.isDls),
      parScore: score.stats?.parScore || '',
      superOver: Boolean(score.superOver)
    },
    teams: score.teams || [],
    live: {
      innings: score.innings || '',
      batting: score.batting || '',
      bowling: score.bowling || '',
      runs: score.runs || '0',
      wickets: score.wickets || '0',
      overs: score.overs || '0.0',
      runRate: score.runRate || '',
      requiredRate: score.requiredRate || '',
      target: score.target || '',
      balls: score.balls || [],
      batters: score.batters || [],
      bowler: score.bowler || null,
      lastOut: score.lastOut || null,
      partnership: score.stats?.partnership || null
    },
    inningsCards,
    ballByBall: score.ballByBall || [],
    commentary: score.commentary || [],
    squads: score.squads || [],
    coverage: {
      innings: inningsCards.length,
      reconciledInnings,
      battingRows,
      bowlingRows,
      fallOfWickets: fowCount,
      partnerships: partnershipCount,
      ballByBall: (score.ballByBall || []).length,
      commentary: (score.commentary || []).length,
      squadPlayers: (score.squads || []).reduce((n, sq) => n + (sq.players?.length || 0), 0),
      complete: Boolean(inningsCards.length > 0 && reconciledInnings === inningsCards.length && battingRows > 0 && bowlingRows > 0)
    }
  };
}
