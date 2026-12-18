#!/usr/bin/env node
// Developer CLI: Scrape entire match data from CricClubs (live overlay JSON + scorecard HTML + ball-by-ball + match info/squads).
// Usage:
//   npm run scrape:match -- --club 300 --match 986 --league FWCWL --out scorecard-output/match-300-986.json
//   npm run scrape:match -- --url "https://cricclubs.com/FWCWL/viewScorecard.do?matchId=986&clubId=300" --out match.json
//   npm run scrape:match -- --club 300 --match 986 --league FWCWL --html saved-scorecard.html --ball-by-ball saved-bbb.html --info saved-info.html --out match.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { knownLeague } from '../web/cricclubs-reference.mjs';
import { CricClubsFullMatchScraper, matchEndpoints } from '../relay/lib/cricclubs-match-scraper.mjs';

export function parseFullMatchArgs(args) {
  const o = { offline: false, noHtml: false };
  const valueFlags = {
    '--url': 'url',
    '--club': 'clubId',
    '--match': 'matchId',
    '--league': 'league',
    '--out': 'out',
    '--html': 'html',
    '--ball-by-ball': 'ballByBall',
    '--info': 'info',
    '--live-json': 'liveJson'
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--offline') { o.offline = true; continue; }
    if (arg === '--no-html') { o.noHtml = true; continue; }
    const name = valueFlags[arg];
    const value = args[++i];
    if (!name || !value || value.startsWith('--') || o[name] != null) {
      throw new Error('Use --url or --club / --match / --league, with optional --html, --ball-by-ball, --info, --live-json, --offline, --no-html, and --out.');
    }
    o[name] = value;
  }
  if (o.url && (o.clubId || o.matchId || o.league)) {
    throw new Error('Provide --url or separate match identifiers, not both.');
  }
  const ref = matchEndpoints(o.url || {
    clubId: o.clubId || '300',
    matchId: o.matchId,
    league: o.league || knownLeague(o.clubId || '300')?.league || 'FWCWL'
  });
  return { ...o, ref };
}

function readLocalFile(filePath, label) {
  if (!filePath) return null;
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > 2_000_000) {
    throw new Error(`${label} must be a file of at most 2 MB.`);
  }
  return fs.readFileSync(filePath);
}

export async function runFullMatchScrape(options, scraper = new CricClubsFullMatchScraper()) {
  const scorecardHtml = readLocalFile(options.html, 'Scorecard HTML');
  const ballByBallHtml = readLocalFile(options.ballByBall, 'Ball-by-ball HTML');
  const infoHtml = readLocalFile(options.info, 'Match info HTML');
  const liveOverlayJson = options.liveJson ? readLocalFile(options.liveJson, 'Live JSON').toString('utf8') : null;

  const document = await scraper.scrapeMatch(options.ref, {
    offline: Boolean(options.offline),
    includeHtml: !options.noHtml,
    scorecardHtml,
    ballByBallHtml,
    infoHtml,
    liveOverlayJson
  });

  const output = JSON.stringify(document, null, 2) + '\n';
  if (options.out) {
    const target = path.resolve(options.out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomBytes(6).toString('hex')}.next`;
    try {
      fs.writeFileSync(temporary, output, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, target);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  return { document, output };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseFullMatchArgs(process.argv.slice(2));
    const { document, output } = await runFullMatchScrape(options);
    if (!options.out) {
      process.stdout.write(output);
    } else {
      const c = document.coverage;
      const t = document.teams.map(x => `${x.code || x.name} ${x.runs}/${x.wickets} (${x.overs})`).join(' vs ');
      console.log(`Saved full match data -> ${path.resolve(options.out)}`);
      console.log(`Match: Club ${document.clubId} / Match #${document.matchId} (${document.league}) · ${t || 'Loaded'}`);
      if (document.match.result) console.log(`Result: ${document.match.result}`);
      console.log(`Coverage: liveOverlay=${c.liveOverlay}, scorecardHtml=${c.scorecardHtml}, innings=${c.innings} (${c.reconciledInnings} reconciled), batters=${c.battingRows}, bowlers=${c.bowlingRows}, fow=${c.fallOfWickets}, partnerships=${c.partnerships}, balls=${c.ballByBall}, squads=${c.squadPlayers}`);
      if (document.sources.scorecardHtml?.status === 'blocked') {
        console.log(`Note: ${document.sources.scorecardHtml.message}`);
      }
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'SCRAPE_FAILED', error: error.message }));
    process.exitCode = 2;
  }
}
