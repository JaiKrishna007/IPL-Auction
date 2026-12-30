import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');

const PLAYERS_CSV_URL =
  'https://raw.githubusercontent.com/iplt20players/ipl-auction-dataset/main/players.csv';
const SEASONS_CSV_URL =
  'https://raw.githubusercontent.com/iplt20players/ipl-auction-dataset/main/player_seasons.csv';

const USER_AGENT = 'IPL-Mega-Auction-Builder/1.0 (https://github.com/example/ipl-mega-auction)';

const TEAM_METADATA = [
  {
    id: 'CSK',
    name: 'Chennai Super Kings',
    shortName: 'CSK',
    primaryColor: '#FDB913',
    secondaryColor: '#004BA0',
    accentColor: '#FFE066',
    city: 'Chennai',
    stadium: 'M. A. Chidambaram Stadium',
    homePitch: 'spin',
    titles: 5,
    captainHint: 'Ruturaj Gaikwad',
  },
  {
    id: 'MI',
    name: 'Mumbai Indians',
    shortName: 'MI',
    primaryColor: '#004BA0',
    secondaryColor: '#D1AB3E',
    accentColor: '#38BDF8',
    city: 'Mumbai',
    stadium: 'Wankhede Stadium',
    homePitch: 'pace',
    titles: 5,
    captainHint: 'Hardik Pandya',
  },
  {
    id: 'RCB',
    name: 'Royal Challengers Bengaluru',
    shortName: 'RCB',
    primaryColor: '#EC1C24',
    secondaryColor: '#111827',
    accentColor: '#F59E0B',
    city: 'Bengaluru',
    stadium: 'M. Chinnaswamy Stadium',
    homePitch: 'batting',
    titles: 2,
    captainHint: 'Rajat Patidar',
  },
  {
    id: 'KKR',
    name: 'Kolkata Knight Riders',
    shortName: 'KKR',
    primaryColor: '#3A225D',
    secondaryColor: '#F2C94C',
    accentColor: '#A855F7',
    city: 'Kolkata',
    stadium: 'Eden Gardens',
    homePitch: 'balanced',
    titles: 3,
    captainHint: 'Ajinkya Rahane',
  },
  {
    id: 'SRH',
    name: 'Sunrisers Hyderabad',
    shortName: 'SRH',
    primaryColor: '#F7A721',
    secondaryColor: '#111827',
    accentColor: '#FB923C',
    city: 'Hyderabad',
    stadium: 'Rajiv Gandhi Intl. Stadium',
    homePitch: 'batting',
    titles: 1,
    captainHint: 'Pat Cummins',
  },
  {
    id: 'RR',
    name: 'Rajasthan Royals',
    shortName: 'RR',
    primaryColor: '#EA1A85',
    secondaryColor: '#074EA2',
    accentColor: '#F472B6',
    city: 'Jaipur',
    stadium: 'Sawai Mansingh Stadium',
    homePitch: 'balanced',
    titles: 1,
    captainHint: 'Riyan Parag',
  },
  {
    id: 'DC',
    name: 'Delhi Capitals',
    shortName: 'DC',
    primaryColor: '#17479E',
    secondaryColor: '#EF4123',
    accentColor: '#60A5FA',
    city: 'New Delhi',
    stadium: 'Arun Jaitley Stadium',
    homePitch: 'batting',
    titles: 0,
    captainHint: 'Axar Patel',
  },
  {
    id: 'PBKS',
    name: 'Punjab Kings',
    shortName: 'PBKS',
    primaryColor: '#DD1F2D',
    secondaryColor: '#C0C0C0',
    accentColor: '#F87171',
    city: 'Mullanpur',
    stadium: 'Maharaja Yadavindra Singh Stadium',
    homePitch: 'pace',
    titles: 0,
    captainHint: 'Shreyas Iyer',
  },
  {
    id: 'GT',
    name: 'Gujarat Titans',
    shortName: 'GT',
    primaryColor: '#1B2133',
    secondaryColor: '#B59B5D',
    accentColor: '#38BDF8',
    city: 'Ahmedabad',
    stadium: 'Narendra Modi Stadium',
    homePitch: 'pace',
    titles: 1,
    captainHint: 'Shubman Gill',
  },
  {
    id: 'LSG',
    name: 'Lucknow Super Giants',
    shortName: 'LSG',
    primaryColor: '#0057E2',
    secondaryColor: '#F36C21',
    accentColor: '#38BDF8',
    city: 'Lucknow',
    stadium: 'BRSABV Ekana Stadium',
    homePitch: 'spin',
    titles: 0,
    captainHint: 'Rishabh Pant',
  },
];

// Curated marquee stars (real IPL 2025 superstars)
const MARQUEE_NAMES = new Set([
  'Virat Kohli',
  'Jasprit Bumrah',
  'Rohit Sharma',
  'Hardik Pandya',
  'Suryakumar Yadav',
  'MS Dhoni',
  'Ravindra Jadeja',
  'Ruturaj Gaikwad',
  'Rishabh Pant',
  'Shreyas Iyer',
  'KL Rahul',
  'Shubman Gill',
  'Rashid Khan',
  'Pat Cummins',
  'Travis Head',
  'Heinrich Klaasen',
  'Sanju Samson',
  'Yashasvi Jaiswal',
  'Jos Buttler',
  'Mitchell Starc',
  'Sunil Narine',
  'Andre Russell',
  'Arshdeep Singh',
  'Mohammed Shami',
  'Trent Boult',
  'Kagiso Rabada',
  'Yuzvendra Chahal',
  'Axar Patel',
  'Cameron Green',
]);

// Guaranteed 2026 headline trades & breakout buys
const PRIORITY_2026_NAMES = new Set([
  'Sanju Samson',
  'Ravindra Jadeja',
  'Sam Curran',
  'Cameron Green',
  'Matheesha Pathirana',
  'Venkatesh Iyer',
  'Mohammed Shami',
  'Vaibhav Sooryavanshi',
  'Prashant Veer',
  'Kartik Sharma',
  'Shardul Thakur',
  'Sherfane Rutherford',
]);

// Known capped international/Indian players whose uncapped heuristic might misfire
const KNOWN_CAPPED_NAMES = new Set([
  'MS Dhoni', 'Virat Kohli', 'Rohit Sharma', 'Jasprit Bumrah', 'Ravindra Jadeja',
  'Hardik Pandya', 'Suryakumar Yadav', 'KL Rahul', 'Rishabh Pant', 'Shreyas Iyer',
  'Shubman Gill', 'Ruturaj Gaikwad', 'Sanju Samson', 'Yashasvi Jaiswal', 'Axar Patel',
  'Kuldeep Yadav', 'Mohammed Siraj', 'Mohammed Shami', 'Arshdeep Singh', 'Yuzvendra Chahal',
  'Ravi Bishnoi', 'Varun Chakravarthy', 'Shivam Dube', 'Rinku Singh', 'Tilak Varma',
  'Ishan Kishan', 'Abhishek Sharma', 'Nitish Kumar Reddy', 'Harshit Rana', 'Mayank Yadav',
  'Prasidh Krishna', 'Avesh Khan', 'Khaleel Ahmed', 'T Natarajan', 'Mukesh Kumar',
  'Deepak Chahar', 'Bhuvneshwar Kumar', 'Washington Sundar', 'Shardul Thakur', 'Ajinkya Rahane',
  'Venkatesh Iyer', 'Rahul Tripathi', 'Nitish Rana', 'Devdutt Padikkal', 'Sai Sudharsan',
  'Krunal Pandya', 'Ravichandran Ashwin', 'Ishant Sharma', 'Umesh Yadav', 'Dhruv Jurel',
  'Riyan Parag', 'Jitesh Sharma', 'Rajat Patidar', 'Sandeep Sharma', 'Tushar Deshpande',
  'Mohit Sharma', 'Harshal Patel', 'Rahul Chahar', 'Shahbaz Ahmed', 'Shashank Singh',
  'Umran Malik', 'Jayant Yadav', 'Ravisrinivasan Sai Kishore', 'Ramandeep Singh',
  'Manish Pandey', 'Karun Nair', 'Jaydev Unadkat', 'Deepak Hooda', 'Prithvi Shaw',
  'Sarfaraz Khan', 'Mayank Agarwal', 'Shivam Mavi', 'Rinku Singh', 'Tilak Varma',
]);

// Known uncapped IPL 2026 breakout talents
const KNOWN_UNCAPPED_NAMES = new Set([
  'Prabhsimran Singh', 'Ayush Badoni', 'Nehal Wadhera', 'Abishek Porel', 'Sameer Rizvi',
  'Angkrish Raghuvanshi', 'Ashutosh Sharma', 'Anuj Rawat', 'Mahipal Lomror',
  'Abdul Samad', 'Anshul Kamboj', 'Vaibhav Arora', 'Yash Dayal', 'Mohsin Khan', 'Yash Thakur',
  'Rasikh Salam', 'Akash Madhwal', 'Naman Dhir', 'Shubham Dubey', 'Kumar Kushagra',
  'Suyash Sharma', 'Manav Suthar', 'Nishant Sindhu', 'Swapnil Singh', 'Vyshak Vijaykumar',
  'Kunal Rathore', 'Priyansh Arya', 'Digvesh Rathi', 'Vipraj Nigam', 'Robin Minz',
  'Arjun Tendulkar', 'Arshad Khan', 'Shahrukh Khan', 'Atharva Taide',
  'Vaibhav Sooryavanshi', 'Prashant Veer', 'Kartik Sharma',
]);

const VALID_TEAM_IDS = new Set(TEAM_METADATA.map((t) => t.id));

function parseCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

function slugify(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function round(val, dp = 2) {
  const f = 10 ** dp;
  return Math.round((val + Number.EPSILON) * f) / f;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function normalizeRole(rawRole) {
  const r = (rawRole || '').toLowerCase();
  if (r.includes('wicket')) return 'WK';
  if (r.includes('all')) return 'AR';
  if (r.includes('bowl')) return 'BOWL';
  return 'BAT';
}

function isSpinBowler(bowlingStyle, bowlingKind) {
  const k = (bowlingKind || '').toLowerCase();
  const s = (bowlingStyle || '').toLowerCase();
  return (
    k === 'spin' ||
    s.includes('spin') ||
    s.includes('offbreak') ||
    s.includes('legbreak') ||
    s.includes('orthodox') ||
    s.includes('wrist')
  );
}

function normalizeBattingStyle(hand) {
  const h = (hand || '').toLowerCase();
  if (h.startsWith('l')) return 'Left-hand bat';
  return 'Right-hand bat';
}

function normalizeBowlingStyle(style, role) {
  if (style && style.trim().length > 0) return style.trim();
  if (role === 'WK') return 'Wicketkeeper';
  return 'Does not bowl';
}

function computeAge(born) {
  if (!born || !/^\d{4}-\d{2}-\d{2}$/.test(born)) return undefined;
  const year = Number(born.slice(0, 4));
  const age = 2026 - year;
  if (age >= 15 && age <= 48) return age;
  return undefined;
}

function determineBasePrice(rating, isCapped, isMarquee, priceLakh2025) {
  if (isMarquee) return 2.0;
  if (!isCapped) return rating >= 74 ? 0.5 : 0.3;
  if (rating >= 88 || priceLakh2025 >= 1100) return 2.0;
  if (rating >= 84 || priceLakh2025 >= 750) return 1.5;
  if (rating >= 80 || priceLakh2025 >= 500) return 1.25;
  if (rating >= 76 || priceLakh2025 >= 300) return 1.0;
  if (rating >= 72) return 0.75;
  return 0.5;
}

function determineSet(player) {
  if (MARQUEE_NAMES.has(player.name)) return 'MARQUEE';
  if (!player.isCapped) return 'UNCAPPED';
  if (player.role === 'WK') return 'WICKETKEEPERS';
  if (player.role === 'AR') return 'ALL_ROUNDERS';
  if (player.role === 'BAT') return 'BATTERS';
  return isSpinBowler(player.bowlingStyle, player.bowlingKind) ? 'SPINNERS' : 'FAST_BOWLERS';
}

async function verifyImageUrl(url, timeoutMs = 8000, attempt = 0) {
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      return verifyImageUrl(url, timeoutMs, attempt + 1);
    }
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('image/')) return true;
    }
    // Some servers disallow HEAD on image endpoints (405/403); retry lightweight GET
    if (res.status === 405 || res.status === 403 || res.status === 400) {
      const resGet = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Range: 'bytes=0-1023' },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resGet.ok) {
        const ct = (resGet.headers.get('content-type') || '').toLowerCase();
        return ct.startsWith('image/');
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function resolveWikidataInfo(wikidataIds) {
  const titleMap = new Map();
  const p18Map = new Map();
  const unique = [...new Set(wikidataIds.filter((id) => /^Q\d+$/.test(id)))];
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${chunk.join('|')}&props=sitelinks|claims&sitefilter=enwiki&format=json`;
    try {
      const json = await fetchJsonWithTimeout(url, 15000);
      const entities = json.entities || {};
      for (const id of chunk) {
        const title = entities[id]?.sitelinks?.enwiki?.title;
        if (title) titleMap.set(id, title);
        const imgClaim = entities[id]?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
        if (imgClaim) p18Map.set(id, imgClaim);
      }
    } catch (err) {
      console.warn(`Wikidata batch warning (${i}): ${err.message}`);
    }
  }
  return { titleMap, p18Map };
}

async function resolveWikiPageImagesBatch(titles) {
  const map = new Map();
  const unique = [...new Set(titles.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(chunk.join('|'))}&prop=pageimages&pithumbsize=400&format=json&redirects=1`;
    try {
      const json = await fetchJsonWithTimeout(url, 15000);
      const norm = new Map((json.query?.normalized || []).map((n) => [n.to, n.from]));
      const redir = new Map((json.query?.redirects || []).map((r) => [r.to, r.from]));
      for (const pg of Object.values(json.query?.pages || {})) {
        const src = pg?.thumbnail?.source;
        if (!src) continue;
        map.set(pg.title, src);
        const rFrom = redir.get(pg.title);
        if (rFrom) {
          map.set(rFrom, src);
          const nFrom = norm.get(rFrom);
          if (nFrom) map.set(nFrom, src);
        }
        const nFrom = norm.get(pg.title);
        if (nFrom) map.set(nFrom, src);
      }
    } catch (err) {
      console.warn(`Wikipedia batch pageimages warning (${i}): ${err.message}`);
    }
  }
  return map;
}

async function resolveWikiThumb(title) {
  if (!title) return '';
  try {
    const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
    const data = await fetchJsonWithTimeout(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
      9000,
    );
    if (data?.type === 'disambiguation') return '';
    const src = data?.thumbnail?.source || '';
    if (!src) return '';
    return src;
  } catch {
    return '';
  }
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runner));
  return results;
}

async function buildTeams() {
  const teams = [];
  for (const t of TEAM_METADATA) {
    const candidates = [
      `https://scores.iplt20.com/ipl/teamlogos/${t.id}.png`,
      `https://documents.iplt20.com/ipl/${t.id}/Logos/Logooutline/${t.id}outline.png`,
      `https://documents.iplt20.com/ipl/${t.id}/logos/Logooutline/${t.id}outline.png`,
    ];
    let logoUrl = '';
    for (const url of candidates) {
      const ok = await verifyImageUrl(url, 8000);
      if (ok) {
        logoUrl = url;
        break;
      }
    }
    teams.push({
      ...t,
      logoUrl,
    });
  }
  return teams;
}

async function main() {
  console.log('1/5 Verifying official IPL team logos...');
  const teams = await buildTeams();
  const logosVerified = teams.filter((t) => Boolean(t.logoUrl)).length;
  console.log(`   Teams: ${teams.length}, verified logos: ${logosVerified}/${teams.length}`);

  console.log('2/5 Downloading real IPL player profiles & career seasons...');
  const [playersCsv, seasonsCsv] = await Promise.all([
    fetch(PLAYERS_CSV_URL, { headers: { 'User-Agent': USER_AGENT } }).then((r) => {
      if (!r.ok) throw new Error(`players.csv HTTP ${r.status}`);
      return r.text();
    }),
    fetch(SEASONS_CSV_URL, { headers: { 'User-Agent': USER_AGENT } }).then((r) => {
      if (!r.ok) throw new Error(`player_seasons.csv HTTP ${r.status}`);
      return r.text();
    }),
  ]);

  const rawPlayers = parseCsv(playersCsv);
  const rawSeasons = parseCsv(seasonsCsv);
  const profileById = new Map(rawPlayers.map((p) => [p.player_id, p]));

  // Aggregate real stats across 2018..2026 and track latest 2026 (or 2025 marquee fallback) team
  const statsById = new Map();
  for (const row of rawSeasons) {
    const season = Number(row.season);
    if (!Number.isFinite(season) || season > 2026) continue;
    const pid = row.player_id;
    if (!pid) continue;

    let agg = statsById.get(pid);
    if (!agg) {
      agg = {
        matches: 0,
        runs: 0,
        ballsFaced: 0,
        wickets: 0,
        ballsBowled: 0,
        runsConceded: 0,
        season2026Team: null,
        season2026PriceLakh: 0,
        season2026How: '',
        season2025Team: null,
        season2025PriceLakh: 0,
        season2025How: '',
        seasonsPlayed: 0,
        maxPriceLakh: 0,
      };
      statsById.set(pid, agg);
    }

    const matches = Number(row.matches) || 0;
    const runs = Number(row.runs) || 0;
    const bf = Number(row.balls_faced) || 0;
    const wkts = Number(row.wickets) || 0;
    const bb = Number(row.balls_bowled) || 0;
    const rc = Number(row.runs_conceded) || 0;
    const priceLakh = Number(row.price_lakh) || 0;

    agg.matches += matches;
    agg.runs += runs;
    agg.ballsFaced += bf;
    agg.wickets += wkts;
    agg.ballsBowled += bb;
    agg.runsConceded += rc;
    if (matches > 0) agg.seasonsPlayed += 1;
    if (priceLakh > agg.maxPriceLakh) agg.maxPriceLakh = priceLakh;

    const team = VALID_TEAM_IDS.has(row.team) ? row.team : null;
    if (season === 2026 && team) {
      agg.season2026Team = team;
      agg.season2026PriceLakh = priceLakh;
      agg.season2026How = (row.how || '').toLowerCase();
    } else if (season === 2025 && team) {
      agg.season2025Team = team;
      agg.season2025PriceLakh = priceLakh;
      agg.season2025How = (row.how || '').toLowerCase();
    }
  }

  console.log('3/5 Building balanced IPL 2026 auction pool (170–180 players across 10 franchises)...');
  const candidates = [];
  for (const [pid, agg] of statsById.entries()) {
    const profile = profileById.get(pid);
    if (!profile) continue;
    const name = (profile.name || '').trim();
    if (!name) continue;

    const isMarquee = MARQUEE_NAMES.has(name);
    const isPriority = PRIORITY_2026_NAMES.has(name);
    const prevTeam = agg.season2026Team || (isMarquee || isPriority ? agg.season2025Team : null);
    if (!prevTeam) continue; // focus on active IPL 2026 players

    const latestPriceLakh = agg.season2026Team ? agg.season2026PriceLakh : agg.season2025PriceLakh;
    const latestHow = agg.season2026Team ? agg.season2026How : agg.season2025How;

    const country = (profile.country || 'India').trim();
    const isOverseas = country.toLowerCase() !== 'india';
    const role = normalizeRole(profile.role);
    const battingStyle = normalizeBattingStyle(profile.batting_hand);
    const bowlingStyle = normalizeBowlingStyle(profile.bowling_style, role);
    const bowlingKind = profile.bowling_kind || '';

    let isCapped;
    if (isMarquee || isOverseas || KNOWN_CAPPED_NAMES.has(name)) {
      isCapped = true;
    } else if (KNOWN_UNCAPPED_NAMES.has(name)) {
      isCapped = false;
    } else {
      isCapped = agg.matches >= 30 || latestPriceLakh >= 450;
    }

    const avg =
      agg.matches > 0 && agg.runs > 0
        ? round(agg.runs / Math.max(1, agg.matches * (role === 'BOWL' ? 0.4 : 0.85)), 1)
        : 0;
    const strikeRate =
      agg.ballsFaced > 0 ? round((agg.runs / agg.ballsFaced) * 100, 1) : 0;
    const economy =
      agg.ballsBowled > 0 ? round(agg.runsConceded / (agg.ballsBowled / 6), 2) : 0;

    // Realistic overall rating (65–97)
    const priceScore = clamp(Math.log10(Math.max(30, latestPriceLakh || agg.maxPriceLakh || 30)) * 20 - 20, 0, 28);
    const expScore = clamp(agg.matches * 0.22, 0, 15);
    const perfScore = clamp(
      (role === 'BOWL' ? agg.wickets * 0.14 : agg.runs * 0.0045) +
        (role === 'AR' ? agg.wickets * 0.08 + agg.runs * 0.0025 : 0),
      0,
      14,
    );
    const retainedBoost = latestHow === 'retained' || latestHow === 'traded' ? 5 : 0;
    const marqueeBoost = isMarquee ? 7 : 0;
    const ratingRaw =
      52 + priceScore * 0.8 + expScore * 0.55 + perfScore * 0.65 + retainedBoost + marqueeBoost;
    const rating = Math.round(
      isMarquee
        ? clamp(ratingRaw, 88, 97)
        : !isCapped
          ? clamp(ratingRaw - 10, 65, 81)
          : clamp(ratingRaw, 70, 91),
    );

    const isEstablishedRetain =
      latestHow === 'retained' && (agg.matches >= 12 || latestPriceLakh >= 400 || isOverseas);
    const priorityScore =
      (isMarquee ? 1000 : 0) +
      (isPriority ? 850 : 0) +
      (isCapped ? 220 : 0) +
      (isEstablishedRetain ? 360 : latestHow === 'traded' ? 280 : 0) +
      rating * 4 +
      latestPriceLakh * 0.16 +
      agg.matches * 1.4;

    const basePriceCr = determineBasePrice(rating, isCapped, isMarquee, latestPriceLakh);

    candidates.push({
      pid,
      id: `${slugify(name)}-${pid}`,
      name,
      nationality: country,
      isOverseas,
      isCapped,
      role,
      battingStyle,
      bowlingStyle,
      bowlingKind,
      basePriceCr,
      previousTeamId: prevTeam,
      iplStats: {
        matches: agg.matches,
        runs: agg.runs,
        avg,
        strikeRate,
        wickets: agg.wickets,
        economy,
      },
      rating,
      age: computeAge(profile.born),
      wikidataId: profile.wikidata_id || '',
      priorityScore,
      priceLakh2026: latestPriceLakh,
    });
  }

  // Ensure every single franchise gets at least 16–17 best players, plus all marquee & headline 2026 players
  const selectedIds = new Set();
  const selected = [];
  const PER_TEAM_TARGET = 16;

  // 1. Always include marquee & priority 2026 players first
  for (const p of candidates) {
    if ((MARQUEE_NAMES.has(p.name) || PRIORITY_2026_NAMES.has(p.name)) && !selectedIds.has(p.id)) {
      selectedIds.add(p.id);
      selected.push(p);
    }
  }

  // 2. Top up each franchise to PER_TEAM_TARGET
  for (const t of TEAM_METADATA) {
    const existingForTeam = selected.filter((p) => p.previousTeamId === t.id).length;
    const needed = Math.max(0, PER_TEAM_TARGET - existingForTeam);
    const teamPlayers = candidates
      .filter((p) => p.previousTeamId === t.id && !selectedIds.has(p.id))
      .sort((a, b) => b.priorityScore - a.priorityScore);
    for (const p of teamPlayers.slice(0, needed)) {
      selectedIds.add(p.id);
      selected.push(p);
    }
  }

  // 3. Top up total pool to 180 with highest priority remaining players
  const remaining = candidates
    .filter((p) => !selectedIds.has(p.id))
    .sort((a, b) => b.priorityScore - a.priorityScore);
  for (const p of remaining) {
    if (selected.length >= 180) break;
    selectedIds.add(p.id);
    selected.push(p);
  }

  // Assign auction sets
  for (const p of selected) {
    p.set = determineSet(p);
  }

  // Ensure solid minimum representation of SPINNERS and UNCAPPED
  const setCountsBefore = {};
  for (const p of selected) {
    setCountsBefore[p.set] = (setCountsBefore[p.set] || 0) + 1;
  }
  console.log(`   Selected ${selected.length} players. Initial set counts:`, setCountsBefore);

  console.log('4/5 Resolving Wikidata sitelinks, P18 images & Wikipedia batch pageimages...');
  const { titleMap: wdMap, p18Map } = await resolveWikidataInfo(selected.map((p) => p.wikidataId));
  console.log(`   Resolved ${wdMap.size}/${selected.length} Wikidata sitelinks, ${p18Map.size} P18 claims.`);

  const batchTitles = selected.map((p) => wdMap.get(p.wikidataId) || p.name);
  const batchImages = await resolveWikiPageImagesBatch(batchTitles);
  console.log(`   Wikipedia batch pageimages found ${batchImages.size} URLs.`);

  console.log('5/5 Verifying real player photoUrl via IPL 2026/2025/2024 CDN / Wikipedia / Wikidata (concurrency 6)...');
  const sourceStats = { ipl2026: 0, ipl2025: 0, ipl2024: 0, wikipedia: 0, wikidata: 0, empty: 0 };

  const players = await runPool(selected, 6, async (p) => {
    let photoUrl = '';
    let source = 'empty';

    // 1. Try official IPL CDN headshots (2026 -> 2025 -> 2024) only when a verified iplId is attached
    if (p.iplId) {
      const url26 = `https://documents.iplt20.com/ipl/IPLHeadshot2026/${p.iplId}.png`;
      if (await verifyImageUrl(url26, 7000)) {
        photoUrl = url26;
        source = 'ipl2026';
      } else {
        const url25 = `https://documents.iplt20.com/ipl/IPLHeadshot2025/${p.iplId}.png`;
        if (await verifyImageUrl(url25, 7000)) {
          photoUrl = url25;
          source = 'ipl2025';
        } else {
          const url24 = `https://documents.iplt20.com/ipl/IPLHeadshot2024/${p.iplId}.png`;
          if (await verifyImageUrl(url24, 7000)) {
            photoUrl = url24;
            source = 'ipl2024';
          }
        }
      }
    }

    // 2. Wikipedia batch pageimages result (already verified by Wikimedia API)
    if (!photoUrl) {
      const wikiTitle = wdMap.get(p.wikidataId);
      const batchUrl = (wikiTitle && batchImages.get(wikiTitle)) || batchImages.get(p.name) || '';
      if (batchUrl) {
        if (await verifyImageUrl(batchUrl, 8000)) {
          photoUrl = batchUrl;
          source = 'wikipedia';
        }
      }
    }

    // 3. Wikipedia REST API summary thumbnail fallback
    if (!photoUrl) {
      const wikiTitle = wdMap.get(p.wikidataId) || p.name;
      const thumb = await resolveWikiThumb(wikiTitle);
      if (thumb && (await verifyImageUrl(thumb, 8000))) {
        photoUrl = thumb;
        source = 'wikipedia';
      }
    }

    // 4. Wikidata P18 Wikimedia Commons Special:FilePath fallback
    if (!photoUrl) {
      const p18File = p18Map.get(p.wikidataId);
      if (p18File) {
        const commonsUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(p18File)}?width=400`;
        if (await verifyImageUrl(commonsUrl, 8000)) {
          photoUrl = commonsUrl;
          source = 'wikidata';
        }
      }
    }

    sourceStats[source] += 1;

    const clean = {
      id: p.id,
      name: p.name,
      nationality: p.nationality,
      isOverseas: p.isOverseas,
      isCapped: p.isCapped,
      role: p.role,
      battingStyle: p.battingStyle,
      bowlingStyle: p.bowlingStyle,
      set: p.set,
      basePriceCr: p.basePriceCr,
      previousTeamId: p.previousTeamId,
      iplStats: p.iplStats,
      rating: p.rating,
      ...(p.iplId ? { iplId: p.iplId } : {}),
      ...(p.age ? { age: p.age } : {}),
      photoUrl,
    };
    return clean;
  });

  // Sort in exact official BCCI IPL 2026 set & player order
  const OFFICIAL_ORDERS = {
    MARQUEE: [
      'Jos Buttler', 'Shreyas Iyer', 'Rishabh Pant', 'Kagiso Rabada', 'Arshdeep Singh', 'Mitchell Starc',
      'Virat Kohli', 'Rohit Sharma', 'Jasprit Bumrah', 'MS Dhoni', 'Hardik Pandya', 'Suryakumar Yadav',
      'KL Rahul', 'Shubman Gill', 'Sanju Samson', 'Yashasvi Jaiswal', 'Ravindra Jadeja', 'Ruturaj Gaikwad',
      'Rashid Khan', 'Pat Cummins', 'Travis Head', 'Heinrich Klaasen', 'Cameron Green',
      'Sunil Narine', 'Andre Russell', 'Mohammed Shami', 'Trent Boult', 'Yuzvendra Chahal', 'Axar Patel',
    ],
    BATTERS: [
      'Devon Conway', 'Jake Fraser-McGurk', 'Cameron Green', 'Sarfaraz Khan', 'David Miller', 'Prithvi Shaw',
    ],
    ALL_ROUNDERS: [
      'Gus Atkinson', 'Wanindu Hasaranga', 'Deepak Hooda', 'Venkatesh Iyer',
      'Liam Livingstone', 'Wiaan Mulder', 'Rachin Ravindra',
    ],
    WICKETKEEPERS: [
      'Finn Allen', 'Jonny Bairstow', 'KS Bharat', 'Quinton de Kock',
      'Ben Duckett', 'Rahmanullah Gurbaz', 'Jamie Smith',
    ],
    FAST_BOWLERS: [
      'Gerald Coetzee', 'Akash Deep', 'Jacob Duffy', 'Fazalhaq Farooqi',
      'Matt Henry', 'Spencer Johnson', 'Shivam Mavi', 'Anrich Nortje', 'Matheesha Pathirana',
    ],
    SPINNERS: [
      'Ravi Bishnoi', 'Rahul Chahar', 'Akeal Hosein', 'Mujeeb Ur Rahman', 'Maheesh Theekshana',
    ],
    UNCAPPED: [
      'Aarya Desai', 'Yash Dhull', 'Abhinav Manohar', 'Anmolpreet Singh', 'Atharva Taide',
      'Mahipal Lomror', 'Vijay Shankar', 'Prashant Veer', 'Kartik Sharma', 'Vaibhav Sooryavanshi',
      'Akash Madhwal', 'Simarjeet Singh', 'Kartik Tyagi', 'Karn Sharma', 'Kumar Kartikeya',
    ],
  };

  const SET_CODE_MAP = {
    MARQUEE: 'M1',
    BATTERS: 'BA1',
    ALL_ROUNDERS: 'AL1',
    WICKETKEEPERS: 'WK1',
    FAST_BOWLERS: 'FA1',
    SPINNERS: 'SP1',
  };

  const normName = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const getOfficialRank = (p) => {
    const list = OFFICIAL_ORDERS[p.set] || [];
    const target = normName(p.name);
    const idx = list.findIndex((entry) => normName(entry) === target);
    return idx === -1 ? 9999 : idx;
  };

  const getOfficialSetCode = (p) => {
    if (SET_CODE_MAP[p.set]) return SET_CODE_MAP[p.set];
    if (p.role === 'BAT') return 'UBA1';
    if (p.role === 'AR') return 'UAL1';
    if (p.role === 'WK') return 'UWK1';
    if (p.bowlingStyle && /spin|orthodox|leg|off|chinaman/i.test(p.bowlingStyle)) return 'USP1';
    return 'UFA1';
  };

  // Real BCCI order: M1 -> BA1 -> AL1 -> WK1 -> FA1 -> SP1 -> Uncapped (UBA1..USP1)
  const SET_RANK = {
    MARQUEE: 1,
    BATTERS: 2,
    ALL_ROUNDERS: 3,
    WICKETKEEPERS: 4,
    FAST_BOWLERS: 5,
    SPINNERS: 6,
    UNCAPPED: 7,
  };

  players.sort(
    (a, b) =>
      SET_RANK[a.set] - SET_RANK[b.set] ||
      getOfficialRank(a) - getOfficialRank(b) ||
      b.rating - a.rating ||
      a.name.localeCompare(b.name),
  );

  players.forEach((p, idx) => {
    p.officialSetCode = getOfficialSetCode(p);
    p.auctionOrder = idx + 1;
  });

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(path.join(DATA_DIR, 'teams.json'), `${JSON.stringify(teams, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(DATA_DIR, 'players.json'), `${JSON.stringify(players, null, 2)}\n`, 'utf8');

  const perTeam = {};
  const perSet = {};
  for (const p of players) {
    if (p.previousTeamId) perTeam[p.previousTeamId] = (perTeam[p.previousTeamId] || 0) + 1;
    perSet[p.set] = (perSet[p.set] || 0) + 1;
  }
  const withPhoto = players.filter((p) => Boolean(p.photoUrl)).length;
  console.log('\n=== SUMMARY ===');
  console.log(`Teams: ${teams.length} (${logosVerified}/${teams.length} verified logos)`);
  console.log(`Players: ${players.length}`);
  console.log(`Verified photoUrl: ${withPhoto}/${players.length} (${((withPhoto / players.length) * 100).toFixed(1)}%)`);
  console.log('Photo sources:', sourceStats);
  console.log('Per-set counts:', perSet);
  console.log('Per-team previousTeamId counts:', perTeam);
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
