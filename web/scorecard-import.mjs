// Browser-compatible CricClubs full scorecard HTML/JSON parser and score enricher.
import { clean, validateIds } from './score-data.mjs';

const key = v => clean(v, 200).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const sameTeam = (a, b) => key(a) && key(a) === key(b);
const number = v => /^\d{1,6}$/.test(String(v).trim()) ? String(v).trim() : '';
const rate = v => /^\d{1,6}(?:\.\d{1,3})?$/.test(String(v).trim()) ? String(v).trim() : '';
const overs = v => /^\d{1,4}(?:\.[0-5])?$/.test(String(v).trim()) ? String(v).trim() : '';
const legalBalls = v => { if (!overs(v)) return null; const [o, b = '0'] = v.split('.'); return Number(o) * 6 + Number(b); };
const HEADINGS = 'h1,h2,h3,h4,h5,h6,caption,.panel-heading,.panel-title,.box-title,.innings-header';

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
  const fraction = text.match(/\b(\d{1,6})\s*\/\s*(\d{1,2})\b/);
  const wkts = fraction?.[2] || text.match(/\b(\d{1,2})\s*(?:wickets?|wkts?)\b/i)?.[1] || '';
  const ov = text.match(/\b(\d{1,4}(?:\.[0-5])?)\s*(?:overs?|ovs?)\b/i)?.[1] ||
    text.match(/\d+\s*\/\s*\d+\s*\(\s*(\d{1,4}(?:\.[0-5])?)\s*\)/)?.[1] || '';
  const runs = fraction?.[1] || (/^total\b/i.test(text) ? text.match(/^total\s*[:\-]?\s*(\d{1,6})(?:\s|$|\()/i)?.[1] || [...cells].reverse().map(number).find(Boolean) : '') || '';
  return { runs: number(runs), wickets: number(wkts), overs: overs(ov) };
}

function teamHeading(text) {
  text = clean(text, 300);
  if (/\binnings\b/i.test(text)) {
    const before = text.split(/\s+(?:(?:1st|2nd|3rd|4th|first|second)\s+)?innings\b/i)[0].replace(/\s*[:\-–—]?\s*\(?\d+\s*\/\s*\d+.*$/, '').trim();
    const after = text.split(/\binnings\s*[:\-–—]?\s*/i)[1]?.replace(/\s*[:\-–—]?\s*\(?\d+\s*\/\s*\d+.*$/, '').trim() || '';
    const team = before && !/^(?:first|second|1st|2nd|3rd|4th|current|batting|bowling|match|super over)$/i.test(before) ? before : after;
    return team && !/^(?:first|second|1st|2nd|3rd|4th|current|batting|bowling|match|super over)$/i.test(team) ? { team: clean(team, 100), ...summary(text) } : null;
  }
  if (/\b\d{1,4}\s*\/\s*\d{1,2}\b/.test(text) && /\b(?:\d{1,4}(?:\.[0-5])?\s*(?:overs?|ovs?)|\(\s*\d{1,4}(?:\.[0-5])?\s*\))/i.test(text)) {
    const team = text.replace(/\s*[:\-–—]?\s*\(?\d{1,4}\s*\/\s*\d{1,2}\b.*$/, '').trim();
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

function parsePlainTextScorecard(text, ids, ref) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const inningsCards = [];
  let currentCard = null;
  let section = null;
  const meta = {};

  for (const line of lines) {
    const metaMatch = line.match(/^([A-Za-z ]{2,25})\s*:\s*(.+)$/);
    if (metaMatch) {
      const k = metaMatch[1].trim().toLowerCase().replace(/\s+/g, '');
      const v = clean(metaMatch[2], 200);
      if (['toss', 'result', 'venue', 'ground', 'date', 'mom', 'playerofmatch', 'umpires', 'scorer', 'matchtype', 'format'].includes(k)) {
        meta[k] = v;
      }
    }

    const head = teamHeading(line);
    if (head?.team) {
      currentCard = inningsCards.find(c => sameTeam(c.team, head.team));
      if (!currentCard) {
        currentCard = {
          id: String(inningsCards.length + 1), team: head.team, bowling: '',
          runs: head.runs || '', wickets: head.wickets || '', overs: head.overs || '',
          batting: [], bowlers: [], extras: null, fallOfWickets: [], didNotBat: [], complete: false, issues: []
        };
        inningsCards.push(currentCard);
      }
      section = null;
      continue;
    }

    if (/^(?:batting|batsman|batsmen|batter|batters)\b/i.test(line)) {
      section = 'batting';
      continue;
    }
    if (/^(?:bowling|bowler|bowlers)\b/i.test(line)) {
      section = 'bowlers';
      continue;
    }
    if (/^total\b/i.test(line)) {
      if (currentCard) {
        const tot = summary(line);
        if (tot.runs) currentCard.runs = tot.runs;
        if (tot.wickets) currentCard.wickets = tot.wickets;
        if (tot.overs) currentCard.overs = tot.overs;
      }
      continue;
    }
    if (/^extras?\b/i.test(line)) {
      if (currentCard) currentCard.extras = extras(line);
      continue;
    }
    if (/^fall of wickets\b/i.test(line)) {
      if (currentCard) currentCard.fallOfWickets.push(clean(line.replace(/^fall of wickets\s*:?\s*/i, ''), 1000));
      continue;
    }

    if (currentCard && section === 'batting') {
      // Single line: Name [status] R B 4s 6s [SR]
      const bm = line.match(/^(.*?)\s+(\d{1,4})\s+(\d{1,4})\s+(\d{1,3})\s+(\d{1,3})(?:\s+([\d.]+))?$/);
      if (bm && bm[1].trim() && !/^(?:r|runs|b|balls|4s|6s|sr)\b/i.test(bm[1])) {
        const rawNameStatus = bm[1].trim();
        const runs = bm[2], balls = bm[3], fours = bm[4], sixes = bm[5], sr = bm[6] || (Number(balls) > 0 ? (Number(runs) / Number(balls) * 100).toFixed(2) : '0.00');
        let name = rawNameStatus, status = '';
        const sm = rawNameStatus.match(/^(.*?)\s+(not out|c\s+.*?|b\s+.*?|lbw\s+.*?|run out\s+.*?|st\s+.*?|retired\s+.*?|hit wicket.*?)$/i);
        if (sm) { name = sm[1].trim(); status = sm[2].trim(); }
        currentCard.batting.push({ id: '', name: clean(name, 120), status: clean(status, 200), runs, balls, fours, sixes, strikeRate: sr });
        continue;
      }
    }

    if (currentCard && section === 'bowlers') {
      // Single line: Name O M R W [Econ]
      const wm = line.match(/^(.*?)\s+(\d{1,3}(?:\.[0-5])?)\s+(\d{1,3})\s+(\d{1,4})\s+(\d{1,3})(?:\s+([\d.]+))?$/);
      if (wm && wm[1].trim() && !/^(?:o|ov|m|r|w|econ)\b/i.test(wm[1])) {
        const name = wm[1].trim(), ov = wm[2], maidens = wm[3], runs = wm[4], wickets = wm[5];
        const econ = wm[6] || (legalBalls(ov) > 0 ? (Number(runs) / (legalBalls(ov) / 6)).toFixed(2) : '0.00');
        currentCard.bowlers.push({ id: '', name: clean(name, 120), overs: ov, maidens, runs, wickets, economy: econ });
        continue;
      }
    }
  }

  if (!inningsCards.some(c => c.batting.length || c.bowlers.length)) return null;

  for (const card of inningsCards) {
    const opp = inningsCards.filter(c => c !== card);
    if (opp.length === 1) card.bowling = opp[0].team;
    const battingOK = card.extras?.total !== '' && card.extras?.total != null && card.runs !== '' && card.batting.length > 0 &&
      card.batting.reduce((n, p) => n + Number(p.runs), 0) + Number(card.extras.total) === Number(card.runs);
    const bowlingOK = card.overs !== '' && card.bowlers.length > 0 && card.bowlers.reduce((n, p) => n + legalBalls(p.overs), 0) === legalBalls(card.overs);
    card.complete = Boolean(card.batting.length > 0 && card.bowlers.length > 0 && battingOK && bowlingOK);
  }

  return {
    schema: 'mk97.cricclubs.scorecard.v1',
    clubId: ids.clubId,
    matchId: ids.matchId,
    league: ref.league || 'FWCWL',
    inningsCards,
    commentary: [],
    metadata: meta,
    origin: 'imported-text',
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
  if (/(?:cf-chl-|challenge-platform|id=["']challenge-form|<title[^>]*>\s*(?:just a moment|attention required)|verify you are human)/i.test(text)) {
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
  for (const name of ['clubId', 'matchId']) {
    for (const e of doc.querySelectorAll('input[name],body[data-match-id],body[data-club-id],main[data-match-id],main[data-club-id],[data-scorecard][data-match-id],[data-scorecard][data-club-id]')) {
      const value = e.getAttribute('name') === name ? e.getAttribute('value') : e.getAttribute(name === 'clubId' ? 'data-club-id' : 'data-match-id');
      if (value && String(value) !== ids[name]) throw new Error(`The scorecard HTML belongs to a different ${name} (${value}).`);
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
      if (/^extras?\b/i.test(rText)) { card.extras = extras(rText); if (!card.extras.total) card.extras.total = [...values].reverse().map(number).find(Boolean) || ''; continue; }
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
  if (!inningsCards.some(c => c.batting.length || c.bowlers.length)) throw new Error('No batting or bowling scorecard tables were found in the supplied HTML.');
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
    commentary: commentary.slice(-120),
    metadata: metadata(doc),
    origin: 'imported-html',
    fetchedAt: Date.now()
  };
}

export function enrichBrowserScore(score, document) {
  if (!score || !document) return score;
  const cards = [];
  for (const parsed of document.inningsCards || []) {
    const matches = (score.inningsCards || []).filter(c => sameTeam(c.team, parsed.team));
    if (matches.length === 1) {
      const current = matches[0];
      cards.push({ ...parsed, id: current.id, bowling: current.bowling, runs: parsed.runs || current.runs, wickets: parsed.wickets || current.wickets, overs: parsed.overs || current.overs, runRate: current.runRate || '', fetchedAt: document.fetchedAt });
    } else {
      cards.push({ ...parsed, fetchedAt: document.fetchedAt });
    }
  }
  const inningsCards = (score.inningsCards || []).length
    ? score.inningsCards.map(c => cards.find(p => p.id === c.id || sameTeam(p.team, c.team)) || c)
    : cards;
  const active = inningsCards.find(c => c.id === score.innings) || inningsCards.at(-1);
  const complete = inningsCards.length > 0 && inningsCards.every(c => c.complete);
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
    ...(document.squads?.length ? { squads: document.squads } : {}),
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
