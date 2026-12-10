// Incoming rookie class: big board (KTC + DynastyProcess + optional notes file),
// rule-based scouting reports, optional college stats (CollegeFootballData), and
// a mock rookie draft in projected order (by team need or best available).
import fs from 'node:fs';
import { config } from '../config.js';
import { cached } from './cache.js';
import { fetchJson } from './http.js';
import { normName } from './sources.js';
import { getValueHub } from './valuehub.js';
import { draftSeason, leaguePicks } from './picks.js';
import { getDynastyRankings } from './dynasty.js';
import { shiftValue } from './leagueadjust.js';

const POS = new Set(['QB', 'RB', 'WR', 'TE']);
/** The value used to price a prospect (KTC's scale): your own value first, then KTC's. */
export const prospectValue = (r) => r?.sources?.Manual?.value ?? r?.sources?.KTC?.value ?? null;
export const slugify = (name) => normName(name).replace(/ /g, '-');

function readNotes() {
  try {
    const raw = JSON.parse(fs.readFileSync(config.rookieNotesFile, 'utf8'));
    return Array.isArray(raw) ? raw : raw.players || [];
  } catch { return []; }
}

/**
 * Tiers from the board's own drop-offs: within the draftable range (plus a margin), a new tier
 * starts wherever the score falls by more than ~2x the typical rank-to-rank gap. Up to 6 tiers;
 * everyone below the range is "Depth".
 */
export function assignTiers(board, draftable = 24) {
  const n = Math.min(board.length, Math.max(12, Math.round(draftable * 1.25)));
  const gaps = [];
  for (let i = 1; i < n; i++) gaps.push({ at: i, gap: board[i - 1].score - board[i].score });
  const sorted = gaps.map((g) => g.gap).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const threshold = Math.max(1.5, median * 2.2);
  const cuts = gaps.filter((g) => g.gap >= threshold).sort((a, b) => b.gap - a.gap).slice(0, 5).map((g) => g.at).sort((a, b) => a - b);
  let tier = 1;
  board.forEach((r, i) => {
    if (i >= n) { r.tier = 'Depth'; r.tierN = null; return; }
    if (cuts.includes(i)) tier++;
    r.tier = `Tier ${tier}`; r.tierN = tier;
  });
  return { cuts, draftable, range: n };
}

export function buildBoard({ season, ktcRookies = [], dpRookies = [], notes = [], draftable = 24, shifts = null }) {
  const map = new Map();
  const get = (name, pos) => {
    const k = normName(name);
    if (!map.has(k)) map.set(k, { slug: slugify(name), name, pos, sources: {} });
    const r = map.get(k);
    r.pos ||= pos;
    return r;
  };
  for (const r of ktcRookies.filter((x) => POS.has(x.pos) && (!x.draftYear || x.draftYear === season))) {
    Object.assign(get(r.name, r.pos), {
      college: r.college ?? undefined, hometown: r.hometown ?? undefined, age: r.age || undefined, team: r.team || undefined, sleeperId: r.sleeperId ?? undefined,
      height: r.heightFeet ? r.heightFeet * 12 + (r.heightInches || 0) : undefined, weight: r.weight ?? undefined,
    });
    get(r.name, r.pos).sources.KTC = { value: r.value, rank: r.rank, posRank: r.posRank, tier: r.tier, trend: r.trend };
  }
  for (const r of dpRookies.filter((x) => POS.has(x.pos) && x.draftYear === season)) {
    const row = get(r.name, r.pos);
    row.age ??= r.age ?? undefined; row.sleeperId ??= r.sleeperId ?? undefined;
    row.sources.DP = { value: r.value, ecr: r.ecr };
  }
  for (const n of notes) {
    if (!n?.name) continue;
    if (n.draftYear && Number(n.draftYear) !== Number(season)) continue;
    const row = get(n.name, n.pos);
    Object.assign(row, Object.fromEntries(Object.entries({ college: n.college, age: n.age, height: n.height, weight: n.weight }).filter(([, v]) => v != null)));
    row.notes = n.notes ?? null; row.comps = n.comps ?? null;
    row.manualStrengths = n.strengths ?? []; row.manualConcerns = n.concerns ?? [];
    if (n.rank != null) row.sources.Notes = { rank: n.rank };
    // Your own value, on KTC's 0-10,000 scale. It takes priority over the sites for pick values.
    if (Number(n.value) > 0) row.sources.Manual = { value: Number(n.value) };
  }
  const rows = [...map.values()];
  const SCORED = ['KTC', 'DP', 'Manual'];
  // Board value: each source scaled so its best rookie = 100, then averaged.
  const tops = {};
  for (const s of SCORED) tops[s] = Math.max(0, ...rows.map((r) => r.sources[s]?.value ?? 0));
  const noteRanks = rows.filter((r) => r.sources.Notes).length;
  for (const r of rows) {
    const vals = SCORED.filter((s) => r.sources[s]?.value && tops[s]).map((s) => (100 * r.sources[s].value) / tops[s]);
    if (!vals.length && r.sources.Notes) vals.push(100 * (1 - (r.sources.Notes.rank - 1) / Math.max(noteRanks, 1)));
    r.score = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : 0;
  }
  // League-adjusted layer: shift each source's value by this league's replacement level
  // at the position, rescale, average; ranked separately from the market board.
  if (shifts) {
    const shiftsOf = (src) => shifts[src === 'Manual' ? 'KTC' : src];
    const adjTops = {};
    for (const src of SCORED) adjTops[src] = Math.max(0, ...rows.map((r) => (r.sources[src]?.value ? shiftValue(r.sources[src].value, r.pos, shiftsOf(src)) : 0)));
    for (const r of rows) {
      const vals = SCORED.filter((src) => r.sources[src]?.value && adjTops[src]).map((src) => (100 * shiftValue(r.sources[src].value, r.pos, shiftsOf(src))) / adjTops[src]);
      r.adjScore = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
    }
    rows.filter((r) => r.adjScore != null).sort((a, b) => b.adjScore - a.adjScore).forEach((r, i) => { r.adjRank = i + 1; });
  }
  const board = rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  // Within-class rank per source, so sources can be compared like for like.
  for (const src of ['KTC', 'DP']) {
    rows.filter((r) => r.sources[src]?.value).sort((a, b) => b.sources[src].value - a.sources[src].value)
      .forEach((r, i) => { r.sources[src].classRank = i + 1; });
  }
  const posCount = {};
  board.forEach((r, i) => { r.rank = i + 1; posCount[r.pos] = (posCount[r.pos] || 0) + 1; r.posRank = posCount[r.pos]; });
  assignTiers(board, draftable);
  return board;
}

export function getRookieBoard(ctx) {
  return cached(`rookies:${ctx.league.league_id}`, 30 * 60e3, async () => {
    const hub = await getValueHub(ctx);
    const season = draftSeason(ctx.league);
    const { ktc, dp } = hub._raw;
    const draftable = (ctx.teams.length || 12) * (ctx.league.settings?.draft_rounds || 4);
    const board = buildBoard({ season, ktcRookies: ktc.ok ? ktc.rookies : [], dpRookies: dp.ok ? dp.rookies : [], notes: readNotes(), draftable, shifts: hub.adjust?.shifts });
    return {
      season, format: hub.format, draftable,
      sources: [
        { short: 'KTC', name: 'KeepTradeCut devy rankings (college prospects by draft year)', ok: ktc.ok && board.some((r) => r.sources.KTC), error: ktc.error ?? (ktc.ok && !board.some((r) => r.sources.KTC) ? `no ${season} prospects listed` : null) },
        { short: 'DP', name: 'DynastyProcess (FantasyPros rookie ECR)', ok: dp.ok && board.some((r) => r.sources.DP), error: dp.error ?? (dp.ok && !board.some((r) => r.sources.DP) ? `no ${season} class listed yet (appears closer to the NFL Draft)` : null) },
        { short: 'Notes', name: 'League notes file (data/rookies.json): your notes and your own prospect values', ok: readNotes().length > 0, error: null },
      ],
      board,
    };
  });
}

// ---------- college production (CollegeFootballData.com) ----------
const CFBD = 'https://api.collegefootballdata.com';
export async function collegeProfile(r, draftYear) {
  const key = config.cfbdKey || (config.mock ? 'mock' : null);
  if (!key) return null;
  const headers = { authorization: `Bearer ${key}` };
  const years = [draftYear - 1, draftYear - 2];
  try {
    // KTC school names include mascots ("Ohio State Buckeyes"); ask CFBD which team the player is on.
    const search = (term) => cached(`cfbd:s:${term.toLowerCase()}`, 7 * 24 * 3600e3, () => fetchJson(`${CFBD}/player/search?searchTerm=${encodeURIComponent(term)}`, headers)).catch(() => []);
    let found = await search(r.name);
    // CFBD's search is literal ("CJ Carr" misses "C.J. Carr"), so fall back to the last name.
    if (!(found || []).some((x) => normName(x.name) === normName(r.name))) {
      const last = normName(r.name).split(' ').filter(Boolean).pop();
      if (last) found = [...(found || []), ...((await search(last)) || [])];
    }
    // Common names return several players: prefer same school, then same position.
    const same = (found || []).filter((x) => normName(x.name) === normName(r.name));
    const schoolOk = (x) => r.college && x.team && r.college.toLowerCase().startsWith(String(x.team).toLowerCase());
    const hit = same.find((x) => schoolOk(x) && x.position === r.pos) || same.find(schoolOk) || same.find((x) => x.position === r.pos && (x.activeEndYear ?? 0) >= draftYear - 1);
    let school = hit?.team || null, cfbdName = hit?.name || r.name;
    if (!school && r.college) {
      // Last resort (nicknames, hyphenated names): find the school by trimming the mascot off KTC's
      // name ("Alabama Crimson Tide" → "Alabama"), then a unique same-last-name player at the position.
      const words = r.college.split(/\s+/);
      const lastName = normName(r.name).split(' ').pop();
      const statPos = r.pos === 'TE' ? ['TE'] : [r.pos];
      for (let n = words.length - 1; n >= 1 && !school; n--) {
        const team = words.slice(0, n).join(' ');
        const rows = await cached(`cfbd:p:${years[0]}:${team}`, 24 * 3600e3, () => fetchJson(`${CFBD}/stats/player/season?year=${years[0]}&team=${encodeURIComponent(team)}`, headers)).catch(() => []);
        if (!rows?.length) continue;
        const names = [...new Set(rows.filter((x) => normName(x.player).split(' ').includes(lastName) && (!x.position || statPos.includes(x.position))).map((x) => x.player))];
        if (names.length === 1) { school = team; cfbdName = names[0]; }
        else break; // found the school but no unique match
      }
    }
    if (!school) return null;
    r = { ...r, college: school, name: cfbdName };
    const perYear = await Promise.all(years.map(async (year) => {
      const [ps, ts] = await Promise.all([
        cached(`cfbd:p:${year}:${r.college}`, 24 * 3600e3, () => fetchJson(`${CFBD}/stats/player/season?year=${year}&team=${encodeURIComponent(r.college)}`, headers)),
        cached(`cfbd:t:${year}:${r.college}`, 24 * 3600e3, () => fetchJson(`${CFBD}/stats/season?year=${year}&team=${encodeURIComponent(r.college)}`, headers)),
      ]);
      const mine = (ps || []).filter((x) => normName(x.player) === normName(r.name));
      if (!mine.length) return null;
      const st = (cat, type) => Number(mine.find((x) => x.category === cat && x.statType === type)?.stat ?? 0);
      const team = (name) => Number((ts || []).find((x) => x.statName === name)?.statValue ?? 0);
      const s = {
        year, rec: st('receiving', 'REC'), recYds: st('receiving', 'YDS'), recTd: st('receiving', 'TD'),
        car: st('rushing', 'CAR'), rushYds: st('rushing', 'YDS'), rushTd: st('rushing', 'TD'),
        passAtt: st('passing', 'ATT'), passYds: st('passing', 'YDS'), passTd: st('passing', 'TD'), int: st('passing', 'INT'),
        teamPassYds: team('netPassingYards'), teamPassTd: team('passingTDs'), teamRushYds: team('rushingYards'), teamRushTd: team('rushingTDs'),
      };
      const share = (a, b) => (b > 0 ? a / b : null);
      s.dominator = r.pos === 'RB'
        ? avg(share(s.rushYds + s.recYds, s.teamRushYds + s.teamPassYds), share(s.rushTd + s.recTd, s.teamRushTd + s.teamPassTd))
        : r.pos === 'QB' ? null : avg(share(s.recYds, s.teamPassYds), share(s.recTd, s.teamPassTd));
      s.ypa = s.passAtt ? s.passYds / s.passAtt : null;
      s.ypc = s.car ? s.rushYds / s.car : null;
      s.ypr = s.rec ? s.recYds / s.rec : null;
      return s;
    }));
    const seasons = perYear.filter(Boolean);
    return seasons.length ? { source: 'CollegeFootballData.com', seasons } : null;
  } catch (err) {
    console.warn('[cfbd]', err.message);
    return null;
  }
}
function avg(a, b) { const v = [a, b].filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }

export function rookieReport(r, college, teams = 12) {
  const S = [], C = [], O = [];
  const pct = (x) => `${Math.round(x * 100)}%`;
  const rd = Math.ceil(r.rank / teams), slot = ((r.rank - 1) % teams) + 1;
  O.push(`Consensus #${r.rank}: roughly a ${rd}.${String(slot).padStart(2, '0')} value in your ${teams}-team rookie draft${r.tier && r.tier !== 'Depth' ? ` (${r.tier})` : ''}.`);
  O.push(`${r.pos}${r.posRank} in this class.`);
  const ktc = r.sources.KTC?.classRank, dp = r.sources.DP?.classRank;
  if (ktc && dp && Math.abs(ktc - dp) >= 4) O.push(`Markets disagree: rookie #${ktc} on KTC vs #${dp} on FantasyPros/DynastyProcess. KTC traders are ${ktc < dp ? 'higher' : 'lower'} on this prospect.`);
  if (r.sources.KTC?.trend > 0) O.push(`Rising on KTC (+${r.sources.KTC.trend} recently).`);
  if (r.sources.KTC?.trend < 0) O.push(`Falling on KTC (${r.sources.KTC.trend} recently).`);
  if (r.age != null) {
    if (['WR', 'RB'].includes(r.pos) && r.age <= 21.5) S.push(`Young for the class (${r.age}): early-declare producers hit at higher rates.`);
    if (r.age >= 23) C.push(`Older prospect (${r.age}): shorter runway and less projection left.`);
  }
  if (r.weight) {
    if (r.pos === 'RB' && r.weight >= 215) S.push(`Workhorse frame (${r.weight} lb).`);
    if (r.pos === 'RB' && r.weight < 195) C.push(`Light for a lead back (${r.weight} lb): may be a committee/receiving role.`);
    if (r.pos === 'WR' && r.weight < 175) C.push(`Slight build (${r.weight} lb).`);
    if (r.pos === 'TE' && r.weight < 235) C.push(`Undersized TE (${r.weight} lb): may play big-slot.`);
  }
  if (r.height) {
    if (r.pos === 'WR' && r.height >= 74) S.push(`Big-bodied receiver (${Math.floor(r.height / 12)}'${r.height % 12}").`);
    if (r.pos === 'QB' && r.height < 73) C.push(`Short for a QB (${Math.floor(r.height / 12)}'${r.height % 12}").`);
  }
  // Judge production on the most recent season with real volume; flag a thin latest season.
  const enough = (x) => (r.pos === 'QB' ? x.passAtt >= 100 : r.pos === 'RB' ? x.car + x.rec >= 60 : x.rec >= 20);
  const latest = college?.seasons?.[0];
  const last = college?.seasons?.find(enough);
  if (latest && !enough(latest)) {
    C.push(`Limited ${latest.year} sample (${r.pos === 'QB' ? `${latest.passAtt} attempts` : r.pos === 'RB' ? `${latest.car + latest.rec} touches` : `${latest.rec} catches`}): check for injury or role change.`);
  }
  if (last) {
    if (last.dominator != null) {
      if (last.dominator >= 0.3) S.push(`Dominant college producer: ${pct(last.dominator)} dominator rating in ${last.year} (share of team yards + TDs).`);
      else if (last.dominator < 0.18) C.push(`Modest college market share: ${pct(last.dominator)} dominator rating in ${last.year}.`);
    }
    if (r.pos === 'QB' && last.ypa) {
      if (last.ypa >= 9) S.push(`Efficient passer: ${last.ypa.toFixed(1)} yards per attempt in ${last.year}.`);
      if (last.passAtt && last.int / last.passAtt > 0.03) C.push(`Turnover-prone: ${last.int} INTs on ${last.passAtt} attempts in ${last.year}.`);
      if (last.rushYds >= 500) S.push(`Rushing upside: ${last.rushYds} rush yards in ${last.year}. Fantasy cheat code.`);
    }
    if (r.pos === 'RB' && last.rec >= 30) S.push(`Receiving role: ${last.rec} catches in ${last.year}.`);
    if (r.pos === 'RB' && last.ypc >= 6) S.push(`Explosive: ${last.ypc.toFixed(1)} yards per carry in ${last.year}.`);
  }
  if (!r.team || r.team === 'FA' || r.team === 'RFA') O.push('Landing spot unknown until the NFL Draft: draft capital and depth chart will move this ranking.');
  S.push(...(r.manualStrengths || [])); C.push(...(r.manualConcerns || []));
  return { outlook: O, strengths: S, concerns: C };
}

// ---------- mock draft ----------
export function teamNeeds(dynTeams, superflex) {
  const pos = ['QB', 'RB', 'WR', 'TE'];
  // Next year's projected value at each position (players age; picks excluded).
  const proj = Object.fromEntries(dynTeams.map((t) => {
    const players = t.total - t.byPos.Picks;
    const f = players ? (t.projected[1] - t.byPos.Picks) / players : 1;
    return [t.rosterId, Object.fromEntries(pos.map((p) => [p, t.byPos[p] * f]))];
  }));
  const avgPos = Object.fromEntries(pos.map((p) => [p, dynTeams.reduce((s, t) => s + proj[t.rosterId][p], 0) / dynTeams.length]));
  const needs = {};
  for (const t of dynTeams) {
    needs[t.rosterId] = Object.fromEntries(pos.map((p) => {
      let n = (avgPos[p] + 1) / (proj[t.rosterId][p] + 1);
      if (p === 'QB' && !superflex) n = 1 + (n - 1) * 0.5; // one starting QB: QB need matters less
      return [p, Math.min(1.8, Math.max(0.6, n))];
    }));
  }
  return needs;
}

export function runMock({ board, picks, needs, mode }) {
  const avail = [...board];
  const need = JSON.parse(JSON.stringify(needs));
  return picks.map((pk, i) => {
    if (!avail.length) return { ...pk, overall: i + 1, player: null };
    let idx = 0, why = 'Best player available';
    if (mode === 'need' && need[pk.owner]) {
      const pool = avail.slice(0, 8);
      let best = -1;
      pool.forEach((r, j) => {
        const s = r.score * need[pk.owner][r.pos] ** 0.6;
        if (s > best) { best = s; idx = j; }
      });
      const n = need[pk.owner][avail[idx].pos], bpa = avail[0];
      why = idx === 0 ? (n > 1.1 ? `BPA and fills a ${bpa.pos} need` : 'Best player available')
        : n >= 1.05 ? `Need pick: thin at ${avail[idx].pos} (need ×${n.toFixed(2)}) over #${bpa.rank} ${bpa.name}`
        : `Fit pick: already deep at ${bpa.pos}, passes on #${bpa.rank} ${bpa.name}`;
      need[pk.owner][avail[idx].pos] *= 0.75;
    }
    const player = avail.splice(idx, 1)[0];
    return { ...pk, overall: i + 1, player, why, delta: player.rank - (i + 1) };
  });
}

export function mockDraft(ctx, mode = 'need') {
  return cached(`mock:${ctx.league.league_id}:${mode}`, 10 * 60e3, () => runMockDraft(ctx, mode));
}

async function runMockDraft(ctx, mode) {
  const [{ board, season }, picks, dyn] = await Promise.all([getRookieBoard(ctx), leaguePicks(ctx, 1), getDynastyRankings(ctx)]);
  const cur = picks.filter((p) => p.season === season).sort((a, b) => a.round - b.round || a.slot - b.slot);
  const fmt = (await getValueHub(ctx)).format;
  const needs = teamNeeds(dyn.teams, fmt.superflex);
  const results = runMock({ board, picks: cur, needs, mode });
  return {
    season, mode,
    order: 'Projected from current standings (worst record picks first; ties broken by fewer points). Traded picks applied.',
    needs: Object.fromEntries(Object.entries(needs).map(([rid, n]) => [rid, Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([p, v]) => ({ pos: p, need: Math.round(v * 100) / 100 }))])),
    picks: results.map((r) => ({
      overall: r.overall, label: r.label, round: r.round, slot: r.slot, owner: r.owner, ownerName: r.ownerName,
      via: r.orig !== r.owner ? r.origName : null, why: r.why ?? null, delta: r.delta ?? null,
      player: r.player && { slug: r.player.slug, name: r.player.name, pos: r.player.pos, college: r.player.college ?? null, rank: r.player.rank, tier: r.player.tier },
    })),
  };
}
