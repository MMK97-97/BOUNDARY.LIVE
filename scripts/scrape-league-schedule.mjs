#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { CRICCLUBS_LEAGUES, knownLeague } from '../web/cricclubs-reference.mjs';
import { CricClubsLeagueScraper, leagueScheduleReference, parseCricClubsLeagueSchedule } from '../relay/lib/cricclubs-schedule-scraper.mjs';

export function parseLeagueScrapeArgs(args) {
  const o = {}, flags = { '--url': 'url', '--club': 'clubId', '--league': 'league', '--route': 'route', '--out': 'out', '--html': 'html' };
  for (let i = 0; i < args.length; i++) {
    const name = flags[args[i]], value = args[++i];
    if (!name || !value || value.startsWith('--') || o[name] != null) {
      throw new Error('Use --url, or --league / --club (FWCWL/300, TPL/TampaCricket/1507, TCL/157), with optional --html and --out.');
    }
    o[name] = value;
  }
  if (o.url && (o.clubId || o.league)) {
    throw new Error('Provide --url or separate --league / --club identifiers, not both.');
  }
  let clubId = o.clubId || '';
  let league = o.league || '';
  if (!o.url) {
    if (/^tpl$/i.test(league)) { league = 'TampaCricket'; if (!clubId) clubId = '1507'; }
    if (!clubId && league) {
      const byLeague = CRICCLUBS_LEAGUES.find(l => l.league.toLowerCase() === league.toLowerCase());
      if (byLeague) clubId = byLeague.clubId;
    }
    if (!clubId) clubId = '300';
    if (!league) league = knownLeague(clubId)?.league || '';
  }
  const ref = leagueScheduleReference(o.url || { clubId, league, ...(o.route ? { route: o.route } : {}) });
  return { ...o, ref };
}

export async function scrapeLeagueSchedule(options, scraper = new CricClubsLeagueScraper()) {
  let document;
  if (options.html) {
    const stat = fs.statSync(options.html);
    if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Saved HTML must be a file of at most 2 MB.');
    document = { ...parseCricClubsLeagueSchedule(fs.readFileSync(options.html), options.ref), origin: 'saved-html', parsedAt: Date.now() };
  } else {
    document = await scraper.scrape(options.ref);
  }
  const output = JSON.stringify(document, null, 2) + '\n';
  if (options.out) {
    const target = path.resolve(options.out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomBytes(6).toString('hex')}.next`;
    try { fs.writeFileSync(temporary, output, { mode: 0o600, flag: 'wx' }); fs.renameSync(temporary, target); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return { document, output };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseLeagueScrapeArgs(process.argv.slice(2));
    const { document, output } = await scrapeLeagueSchedule(options);
    if (!options.out) process.stdout.write(output);
    else console.log(`Saved ${document.counts.total} fixtures (${document.counts.live} live, ${document.counts.scheduled} scheduled, ${document.counts.complete} completed) for ${document.league} (Club ${document.clubId}).`);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'SCRAPE_FAILED', error: error.message }));
    process.exitCode = 2;
  }
}
