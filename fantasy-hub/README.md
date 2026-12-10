# Fantasy Hub

A single place for your Sleeper league: standings and matchups, waiver and trade
advice tailored to your roster, advanced usage metrics, auto-generated scouting
reports, and aggregated news and highlight videos.

## Run it

Requires Node 18+. The only dependency is the Anthropic SDK (used only for the optional AI-written Gazette).

```bash
cd fantasy-hub
npm install
npm start            # http://localhost:3000 with live Sleeper data
npm run demo         # same app with built-in fake data, no network needed (username: demo)
npm test
```

Open the site, type your **Sleeper username**, and pick a league. You don't
need a password or API key, because Sleeper's API is public and read-only. The
site saves your choice in the browser, and **switch** in the header changes it.

## Host it for your league (Render, free)

1. **Find your league ID.** Open your league on sleeper.com; it's the number in
   the URL (`sleeper.com/leagues/<LEAGUE_ID>/...`). In the app it's under
   League → Settings → General.
2. **Get this code on your default branch.** Render deploys from a branch, so
   merge `claude/fervent-tesla-tvfrle` into `main` (or pick that branch in Render).
3. Sign in at [render.com](https://render.com) with GitHub → **New + →
   Blueprint** → choose this repository. Render reads `render.yaml` at the repo
   root and creates a free web service from the `fantasy-hub/` folder.
4. When prompted, set **`LEAGUE_ID`**. Optionally set **`SITE_PASSWORD`** to
   keep the site private (visitors enter it once; any username works).
5. Deploy, then share the `https://fantasy-hub-xxxx.onrender.com` URL in your
   league chat. Everyone just picks their team; no Sleeper login needed.

Pushes to the branch redeploy automatically. On the **free** plan the site
sleeps after ~15 minutes idle, so the first visit afterward takes ~30–60 s to
wake. Render's $7/mo Starter plan keeps it always on. A custom domain can be
added in the service's Settings.

**Other hosts:** `fantasy-hub/Dockerfile` runs anywhere that takes a container
(Fly.io, Railway, Google Cloud Run). Set the same `LEAGUE_ID` / `SITE_PASSWORD`
environment variables, plus `PORT` if the platform requires it.

| Variable | Purpose |
|---|---|
| `LEAGUE_ID` | Lock the site to one league; visitors pick their team instead of searching usernames |
| `SITE_PASSWORD` | Optional shared password (HTTP Basic auth) |
| `PORT` | Port to listen on (default 3000; Render sets it) |
| `CFBD_API_KEY` | Optional free key from [collegefootballdata.com](https://collegefootballdata.com/key): adds college stats and dominator ratings to rookie profiles |
| `ANTHROPIC_API_KEY` | Optional. Claude (Opus 5.5) writes the weekly League Gazette instead of the built-in joke writer. One request per completed week, cached; roughly a few cents per edition |
| `GAZETTE_NAME` | Optional newspaper name (default: "The <league name> Gazette") |
| `GAZETTE_AI` | Set to `0` to keep using the built-in writer even when a key is set |
| `KTC_ENABLED` | Set to `0` to stop reading KeepTradeCut |
| `ROOKIE_NOTES` | Path to your own rookie notes JSON (default `data/rookies.json`; see `data/rookies.example.json`) |

## How Sleeper is connected

Everything goes through the server (`lib/sleeper.js`), which calls
`https://api.sleeper.app/v1` and caches the responses:

| Data | Endpoint | Cache |
|---|---|---|
| User → leagues | `/user/{name}`, `/user/{id}/leagues/nfl/{season}` | 6h / 5m |
| League, rosters, users, matchups, transactions | `/league/{id}/...` | 5m |
| Player database (~5 MB) | `/players/nfl` | 24h on disk (Sleeper asks for at most once a day) |
| Trending adds | `/players/nfl/trending/add` | 5m |
| Past seasons, playoff brackets, traded picks | `previous_league_id`, `/winners_bracket`, `/traded_picks` | finished seasons: 7 days on disk |
| Weekly stats / projections | `/stats/nfl/regular/{season}/{week}`, `/projections/...` | 24h for past weeks |

Scoring always uses **your league's `scoring_settings`**, so PPR, TE premium,
6-pt pass TDs and similar rules are reflected everywhere.

## What each page does

- **League Gazette**: a satirical weekly newspaper for every completed week, written from real results: blowouts, nail-biters, upsets, bench blunders, top performers and duds, median-game heartbreak, streaks, luck, trades and FAAB splurges, plus a look ahead at next week's game of the week and the playoff race. Uses a built-in joke writer by default; with `ANTHROPIC_API_KEY` set, Claude writes each edition (scores and stats always come from the data; quotes are clearly satire). Archive of past weeks, and the latest headline on the dashboard.
- **Awards**: a Gazette special edition: Manager of the Year, the Points Machine, Bench Malpractice, Worst Lineup Call, Waiver Wire Wizard, Trade of the Year, the Generous Donor Award, Lucky Charm, Snakebitten, Draft Steal of the Year and more, each from real numbers with an acceptance speech in the winner's persona voice. "Midseason Awards" until the regular season ends.
- **Rivalries**: pick any two teams for the all-time head-to-head, a margin chart of every game, biggest wins and closest game, current streak, next scheduled meeting, every trade between them (with grades) and persona trash talk. Click any cell of the History head-to-head matrix to open one.
- **Season Wrapped**: one team at a time: best and worst week, MVP, most-trusted starter, most disrespectful win, heartbreaker, worst lineup call, points left on the bench, best waiver pickup, best and worst trade, and what happens next.
- **Draft Grades**: every completed draft (startup and rookie) re-graded at today's values. Each pick is compared with what its slot should have produced (the value of the k-th best player that draft yielded). Team grades, steals, busts and an "if we redrafted today" board.
- **Data Status** (sidebar link): every data source with ✓/⚠/✕, what it returned (players matched, pick values, prospects, articles), request counts and last errors.
- **Power Rankings**: projected season finish from 10,000 simulated seasons on the real remaining schedule (median games included): projected final wins with an 80% range, chance of each final standing, playoff, bye, final and title odds (the playoff bracket is simulated too). Plus *this season* (record 25% · all-play 35% · current best-lineup strength 40%) and *dynasty*: roster + draft-pick values projected 1–3 years ahead with position-specific age curves, a value-by-position chart with a year toggle, a contender/rebuilder quadrant, and tiers (Dynasty / Win now / Rising / Rebuild).
- **League History**: follows Sleeper's `previous_league_id` chain back through every season: champions, all-time standings, all-play and luck, finish-by-season heatmap, head-to-head matrix, and league records.
- **Trade Analyzer**: pick players and draft picks from any two teams and compare value across KeepTradeCut, FantasyCalc, DynastyProcess and the built-in production model: per-source edge, consensus verdict, whether sources agree, and weekly lineup impact for both teams. Picks are valued at their projected slot.
- **Trade Grades**: a report card for every league trade (including 3-team deals, picks and FAAB), newest first. Each team gets a letter grade from value (median edge across KTC, FantasyCalc and DynastyProcess, using today's values), the change in its best lineup versus the roster it would have without the trade, and fit (contenders credited for points now, rebuilders for picks and youth). Used draft picks count as the player they became. Shows results since the trade, per-source detail, and a season-long average grade per team. Each Gazette edition has a Trade Desk covering that week's trades (or the latest one).
- **Pitch Decks**: every trade in league history (all seasons, from either side) as a satirical investor presentation: cover, forward-looking-statements disclaimer, the transaction, a spotlight slide per key player received (stats as of the deal: the season so far, or the previous season for offseason trades), strategic rationale (hold vs. execute timeline), a case study when an asset from an earlier trade funded this one, the scoreboard for that chain of trades (by asset count, and honestly by today's market value), and analyst coverage (grades, per-source edge, persona quotes). Present full screen with the arrow keys, or save as a PDF. Each Trade Grades card links to both sides' decks. The Trade Analyzer makes a deck for a trade you're proposing ("Make the pitch deck"), with an offer-flavored disclaimer. Any deck with a next-draft pick has a **what-if** picker: choose a prospect (e.g. the 1.01 becomes Jeremiah Smith) and the deck re-values the pick as that player, using his KeepTradeCut devy value. That is a best case, since KTC's devy scale tops out near 10,000 like its NFL scale.
- **Trade Finder**: auto-suggested win-win trades (each opens in the analyzer).
- **Rookies**: the incoming class ranked by consensus of KTC and DynastyProcess/FantasyPros, a value-curve chart for spotting tier cliffs, position mix by tier, scouting profiles (size, age, market disagreement, optional college production), and a **mock rookie draft** in projected order (current standings, traded picks applied) that you can run **by team need** or **straight rankings**.
- **Dashboard**: your team at a glance, matchup win probability, scoring-by-week chart vs. league average, power rankings, standings with all-play, luck and recent form, this week's matchups, your top waiver targets, league transactions and the latest headlines.
- **My Team**: this-week start/sit (best lineup by this week's Sleeper projections vs. your Sleeper lineup, exact swaps, warnings for Out/Questionable/bye starters), then your optimal lineup by rest-of-season points (it flags players who are better than someone you're starting) and your positional strength ranked against every team in the league.
- **Waivers**: free agents ranked by how much they improve your best lineup, plus snap-share and target-share trends and Sleeper-wide add counts. It also suggests who to drop.
- **Trades**: an analyzer (lineup change for both teams, trade value, verdict) and a trade finder that searches every roster for 1-for-1 and 2-for-1 deals that improve **both** lineups at roughly even value.
- **Metrics**: sortable snap share, target share, air-yards share, WOPR, aDOT, yards/target, touches, YPC, red-zone opportunities and consistency.
- **Player pages**: an auto-written scouting report (outlook, strengths, concerns), usage profile, weekly chart, game log, matching news and highlights.
- **News & Highlights**: RSS from ESPN, CBS, Yahoo, PFT and RotoBaller, plus YouTube channel feeds. Edit the lists in `config.js`.

## League-adjusted values (an extra layer)

Trade-value sites assume a typical 12-team league. Next to the market numbers (never instead of them), the site shows a **league-adjusted** layer:

- **Replacement level:** count how many players at each position actually start in this league (every team's best lineup, flex and superflex included) vs. a typical 12-team league, and shift every player at the position by the value gap between the two replacement-level players. In an 8-team superflex league with two TE slots, QBs shift down and TEs up. KTC and DynastyProcess are shifted; FantasyCalc is already asked for the league's size and used as-is; the layer is the median of the three.
- **Consolidation:** in trades, pieces beyond the number the other side sends count at a discount that scales with league size (60% at 8 teams, none at 12+).
- **Where it shows:** Trade Analyzer (separate "League-adjusted view" panel and column), Trade Grades ("Adj" grade beside each grade), Power Rankings dynasty sections (Market / League-adjusted toggle with a "how it works" table) and the rookie board (toggle).

**Next year's picks are linked to prospects** (adjusted layer only): each pick's chance of landing in each slot comes from the season simulation (draft order = reverse regular-season standings), each slot is matched to the prospect at that overall pick on the league-adjusted rookie board, and the expected value is blended with KTC's market value for the pick (50/50 until the NFL Draft, 90/10 after). Once a pick's slot is locked (the regular season is over), the prospect counts 85% even before the NFL Draft. Pick rows show the likely outcome, e.g. "→ 1.01 Jeremiah Smith (85%)", or "(locked)".

**Your own prospect values.** Set `value` (KTC's 0–10,000 scale) and `draftYear` for a prospect in `data/rookies.json`, and that number prices rookie picks ahead of KeepTradeCut. The site marks it as "yours"; market values for the pick stay visible next to it. KTC's devy values are scaled within college prospects only (the #1 prospect is always near 10,000), so a hand-set value is usually the more honest one for the top of a class. The league file sets values for the top 24 prospects of the 2027 class (3 rounds × 8 teams), with Jeremiah Smith at 7,500; the file explains how they were set.

Draft picks are valued by **overall pick number** for every source (an 8-team 2.05 is overall pick 13, priced like a 12-team 2.01); FantasyCalc is asked for the league's size directly.

## Data sources and caveats

- Trade values come from [FantasyCalc](https://fantasycalc.com) (redraft or dynasty, 1QB or superflex, PPR, team count, all matched to your league). If FantasyCalc is unreachable, values are derived from production instead.
- Sleeper's `/stats` and `/projections` endpoints are not in its official docs. They have been stable for years, but if they change, metrics degrade and the rest of the app keeps working.
- Sleeper reports air yards only on completed catches, so air-yards share and WOPR understate deep targets; the metrics page shows yards per catch instead of aDOT.
- Running behind a corporate/HTTPS proxy? Start with `NODE_USE_ENV_PROXY=1` (Node ≥ 22.21) so Node's fetch uses `HTTPS_PROXY`. Not needed on Render.
- Target share and air-yards share use each player's *current* team, so they're approximate for players traded mid-season.
- **KeepTradeCut has no public API.** The server reads the player list embedded in KTC's public rankings pages at most every 12 hours. If KTC changes its page, that source shows as unavailable and everything else keeps working. Set `KTC_ENABLED=0` to turn it off. Players are matched to Sleeper by name and position; DynastyProcess uses its published Sleeper ID map.
- Rookie classes depend on what the ranking sites list. Early in the cycle (before the college season ends) the class may be short; add prospects or your own notes in `data/rookies.json`. The mock draft order is projected from current standings; leagues using a lottery or max-PF order will differ.
- Dynasty values always use FantasyCalc's *dynasty* market, even in redraft leagues. Age curves are generic (RBs decline fastest, QBs slowest), so treat 2–3-year projections as directional. If FantasyCalc has no pick values, picks are estimated from the player value curve.
- A news feed that fails is skipped, and the News page lists it as unavailable.

## Layout

```
server.js        HTTP server + JSON API
config.js        feeds, ports, cache TTLs
lib/sleeper.js   Sleeper client
lib/metrics.js   scoring + advanced metrics
lib/lineup.js    optimal-lineup solver
lib/advice.js    waiver + trade logic
lib/history.js   multi-season history, records, head-to-head
lib/dynasty.js   dynasty values, pick ownership, age-curve projections
lib/power.js     season power rankings, win probability
lib/sources.js   KeepTradeCut, FantasyCalc, DynastyProcess adapters
lib/valuehub.js  per-league value table + trade comparison
lib/picks.js     pick ownership, projected draft order, pick valuation
lib/rookies.js   rookie board, scouting reports, college stats, mock draft
lib/gazette.js   weekly facts + built-in satirical writer
lib/gazette-ai.js optional Claude writer (structured output, refusal fallback)
lib/leagueadjust.js league-adjusted layer (replacement level, consolidation)
lib/picklink.js  next-draft picks valued by the prospects they're likely to become
lib/odds.js      season simulation (playoff odds, projected finish)
lib/health.js    per-source request log for the status page
lib/tradegrades.js trade report cards (value, lineup impact, fit, results)
lib/seasonstats.js per-team season stats (Season Wrapped, Awards)
lib/rivalry.js   two-team head-to-head pages
lib/draftgrades.js draft re-grades at today's values
lib/awards.js    the Awards issue
lib/tradedecks.js trade pitch decks (all seasons, either side)
data/            optional rookie notes
lib/values.js    FantasyCalc / fallback trade values
lib/scouting.js  rule-based scouting reports
lib/feeds.js     RSS/Atom aggregation
lib/mock.js      fake data for `npm run demo` and tests
public/          single-page front end (charts.js = small SVG chart kit)
```
