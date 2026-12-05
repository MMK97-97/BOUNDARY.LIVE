import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { CricClubsLeagueScraper, leagueScheduleReference, parseCricClubsLeagueSchedule } from '../lib/cricclubs-schedule-scraper.mjs';
import { parseLeagueScheduleInput, leagueFixturesUrl } from '../../web/cricclubs-schedule.mjs';
import { parseLeagueScrapeArgs, scrapeLeagueSchedule } from '../../scripts/scrape-league-schedule.mjs';

const SAMPLE_FIXTURES_HTML = `<!doctype html>
<html>
<head><title>TPL Fixtures</title></head>
<body>
  <input type="hidden" name="clubId" value="1507" />
  <table>
    <thead>
      <tr><th>Date</th><th>Time</th><th>Division</th><th>Team 1</th><th>Team 2</th><th>Ground</th><th>Status</th></tr>
    </thead>
    <tbody>
      <tr data-fixture-id="8801">
        <td>12/12/2026</td><td>09:00 AM</td><td>Super</td>
        <td><a href="/TampaCricket/fixtureInfo.do?fixtureId=8801&amp;clubId=1507">Tampa Bay Titans</a></td>
        <td>Rhinos</td><td>Evans Park</td><td>Upcoming</td>
      </tr>
      <tr>
        <td>12/05/2026</td><td>01:00 PM</td><td>Elite</td>
        <td><a href="/TampaCricket/viewScorecard.do?matchId=3945&amp;clubId=1507">Tampa Pirates 84/10 (14)</a></td>
        <td>Eagles XI 18/1 (2)</td><td>Rodney Park</td><td>Live</td>
      </tr>
      <tr>
        <td>11/29/2026</td><td>09:00 AM</td><td>Super</td>
        <td><a href="/TampaCricket/viewScorecard.do?matchId=3939&amp;clubId=1507">Elite Hawks 86/8 (16)</a></td>
        <td>Rhinos 88/6 (15.1)</td><td>Central Field</td><td>RHN won by 4 Wickets</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

test('leagueScheduleReference validates known leagues and rejects hostile or invalid URLs', () => {
  assert.equal(leagueScheduleReference({ clubId: '300' }).fixturesUrl, 'https://cricclubs.com/FWCWL/fixtures.do?clubId=300');
  assert.equal(leagueScheduleReference({ clubId: '1507' }).fixturesUrl, 'https://cricclubs.com/TampaCricket/fixtures.do?clubId=1507');
  assert.equal(leagueScheduleReference({ clubId: '157' }).fixturesUrl, 'https://cricclubs.com/TCL/fixtures.do?clubId=157');
  assert.equal(leagueFixturesUrl('1507'), 'https://cricclubs.com/TampaCricket/fixtures.do?clubId=1507');
  assert.equal(leagueScheduleReference('https://cricclubs.com/TCL/fixtures.do?clubId=157').clubId, '157');

  for (const bad of [
    'http://cricclubs.com/FWCWL/fixtures.do?clubId=300',
    'https://evil.test/FWCWL/fixtures.do?clubId=300',
    'https://cricclubs.com/FWCWL/fixture.do?clubId=300',
    'https://user:pass@cricclubs.com/FWCWL/fixtures.do?clubId=300',
    { clubId: '999', league: '../bad' }
  ]) {
    assert.throws(() => leagueScheduleReference(bad));
  }
});

test('parseCricClubsLeagueSchedule extracts upcoming fixtures, live matches, and completed results from HTML', () => {
  const parsed = parseCricClubsLeagueSchedule(SAMPLE_FIXTURES_HTML, { clubId: '1507', league: 'TampaCricket' });
  assert.equal(parsed.counts.total, 3);
  assert.equal(parsed.counts.live, 1);
  assert.equal(parsed.counts.scheduled, 1);
  assert.equal(parsed.counts.complete, 1);
  assert.deepEqual(parsed.matches.map(m => [m.matchId, m.status, m.fixtureOnly]), [
    ['3945', 'live', false],
    ['fixture-8801', 'scheduled', true],
    ['3939', 'complete', false]
  ]);
  assert.equal(parsed.matches[1].team1, 'Tampa Bay Titans');
  assert.equal(parsed.matches[1].team2, 'Rhinos');
  assert.equal(parsed.matches[1].date, '12/12/2026 · 09:00 AM');
  assert.equal(parsed.matches[1].ground, 'Evans Park');

  assert.throws(() => parseCricClubsLeagueSchedule('<title>Just a moment...</title>', { clubId: '1507' }), e => e.code === 'ACCESS_BLOCKED');
  assert.throws(() => parseCricClubsLeagueSchedule(SAMPLE_FIXTURES_HTML, { clubId: '300', league: 'FWCWL' }), e => e.code === 'WRONG_LEAGUE');
});

test('CricClubsLeagueScraper obeys robots.txt, caches per league, and stops immediately on HTTP 403 without bypassing', async () => {
  let calls = 0;
  const robots = () => new Response('User-agent: *\nDisallow: /*/fixture.do\n', { status: 200, headers: { 'content-type': 'text/plain' } });
  const okScraper = new CricClubsLeagueScraper({
    fetchFn: async url => {
      calls++;
      if (String(url).endsWith('robots.txt')) return robots();
      return new Response(SAMPLE_FIXTURES_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
  });
  const first = await okScraper.scrape({ clubId: '1507', league: 'TampaCricket' });
  const second = await okScraper.scrape({ clubId: '1507', league: 'TampaCricket' });
  assert.equal(first.counts.total, 3);
  assert.equal(second.counts.total, 3);
  assert.equal(calls, 2); // robots + 1 cached HTML fetch

  let blockedCalls = 0;
  const blockedScraper = new CricClubsLeagueScraper({
    fetchFn: async url => {
      blockedCalls++;
      if (String(url).endsWith('robots.txt')) return robots();
      return new Response('<title>Just a moment...</title>', { status: 403, headers: { 'content-type': 'text/html' } });
    }
  });
  await assert.rejects(blockedScraper.scrape({ clubId: '300', league: 'FWCWL' }), e => e.code === 'ACCESS_BLOCKED');
  await assert.rejects(blockedScraper.scrape({ clubId: '300', league: 'FWCWL' }), e => e.code === 'ACCESS_BLOCKED');
  assert.equal(blockedCalls, 2); // never retries after ACCESS_BLOCKED
});

test('client parseLeagueScheduleInput parses copied CricClubs schedule rows without Match IDs and rejects Cloudflare HTML', () => {
  const copied = `
    12/12/2026 09:00 AM | Super | Tampa Bay Titans vs Rhinos | Evans Park
    12/19/2026 01:00 PM | Division I | Lions XI vs Nightfury RJ | Rodney Park
  `;
  const parsed = parseLeagueScheduleInput(copied, { clubId: '1507', league: 'TampaCricket' });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].team1, 'Tampa Bay Titans');
  assert.equal(parsed[0].team2, 'Rhinos');
  assert.equal(parsed[0].fixtureOnly, true);
  assert.match(parsed[0].date, /12\/12\/2026/);
  assert.equal(parsed[1].team1, 'Lions XI');
  assert.throws(() => parseLeagueScheduleInput('<title>Just a moment...</title>', { clubId: '1507' }), /Cloudflare/i);
});

test('scrape-league-schedule CLI resolves TPL alias and parses saved league HTML offline', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk97-league-cli-'));
  try {
    const htmlPath = path.join(dir, 'fixtures.html');
    const outPath = path.join(dir, 'schedule.json');
    fs.writeFileSync(htmlPath, SAMPLE_FIXTURES_HTML);
    const args = parseLeagueScrapeArgs(['--league', 'TPL', '--html', htmlPath, '--out', outPath]);
    assert.equal(args.ref.clubId, '1507');
    assert.equal(args.ref.league, 'TampaCricket');
    const { document } = await scrapeLeagueSchedule(args, { scrape: () => { throw new Error('offline only'); } });
    assert.equal(document.counts.total, 3);
    assert.equal(JSON.parse(fs.readFileSync(outPath, 'utf8')).counts.scheduled, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('relay POST /api/league/schedule merges scraped fixtures and POST /api/league/schedule/import parses saved HTML', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk97-league-http-'));
  const origin = 'https://mk97-league-fixture.onrender.com';
  const secret = 'synthetic-league-schedule-scraper-test-secret';
  let relay;
  try {
    const mockPath = path.join(dir, 'mock-fetch.mjs');
    fs.writeFileSync(mockPath, `
      const fixturesHtml = ${JSON.stringify(SAMPLE_FIXTURES_HTML)};
      globalThis.fetch = async url => {
        const s = String(url);
        if (s.endsWith('/robots.txt')) return new Response('User-agent: *\\nDisallow: /*/fixture.do\\n', { status: 200, headers: { 'content-type': 'text/plain' } });
        if (s.includes('/TampaCricket/fixtures.do')) return new Response(fixturesHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
        if (s.includes('/FWCWL/fixtures.do')) return new Response('<title>Just a moment...</title>', { status: 403, headers: { 'content-type': 'text/html' } });
        const u = new URL(s);
        const m = u.searchParams.get('matchId');
        if (m === '3945') return new Response(JSON.stringify({ view: 1, values: { clubId: '1507', matchId: '3945', t1Name: 'Tampa Pirates', t2Name: 'Eagles XI', t1Total: '84', t1Wickets: '10', t1Overs: '14', t2Total: '24', t2Wickets: '1', t2Overs: '3', isMatchEnded: '0', batsman1Name: 'Opener' } }), { status: 200 });
        return new Response('{}', { status: 200 });
      };
    `);
    relay = spawn(process.execPath, ['--import', pathToFileURL(mockPath).href, fileURLToPath(new URL('../server.mjs', import.meta.url))], {
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', RELAY_TOKEN: secret, RENDER_EXTERNAL_URL: origin, PUBLIC_URL: '', ALLOWED_ORIGINS: '', CRICCLUBS_SCORECARD_ENABLED: 'true' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const base = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Startup timeout')), 12000);
      relay.stdout.on('data', d => { const m = d.toString().match(/MK97 relay: (http:\/\/[^\s]+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
      relay.once('exit', c => { clearTimeout(t); reject(new Error('Exited ' + c)); });
    });
    const call = async (route, bodyObj, bearer) => {
      const r = await fetch(base + route, {
        method: 'POST',
        headers: { Origin: origin, 'X-MK97-Origin': origin, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj)
      });
      return { status: r.status, data: await r.json() };
    };
    const { data: sess } = await call('/api/session', {}, secret);
    const { status, data: tpl } = await call('/api/league/schedule', { clubId: '1507', league: 'TampaCricket', force: true }, sess.sessionToken);
    assert.equal(status, 200);
    assert.equal(tpl.scheduleScrape.state, 'ok');
    assert.ok(tpl.matches.some(m => m.matchId === 'fixture-8801' && m.status === 'scheduled' && m.date.includes('12/12/2026')));
    assert.ok(tpl.matches.some(m => m.matchId === '3945' && m.status === 'live'));

    const { data: fwcwl } = await call('/api/league/schedule', { clubId: '300', league: 'FWCWL', force: true }, sess.sessionToken);
    assert.equal(fwcwl.scheduleScrape.state, 'blocked');
    assert.equal(fwcwl.scheduleScrape.code, 'ACCESS_BLOCKED');

    const { status: impStatus, data: imported } = await call('/api/league/schedule/import', { clubId: '1507', league: 'TampaCricket', html: SAMPLE_FIXTURES_HTML }, sess.sessionToken);
    assert.equal(impStatus, 200);
    assert.equal(imported.counts.total, 3);
    assert.equal(imported.counts.scheduled, 1);
  } finally {
    if (relay && relay.exitCode === null) { relay.kill(); await new Promise(r => relay.once('exit', r)); }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
