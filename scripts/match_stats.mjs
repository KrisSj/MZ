// Hämtar matchviewerns statistikfil (getMatchFiles.php?type=stats) för varje spelad ligamatch
// i data/league.json och sparar en kompakt version i data/match/<id>-stats.json.
// Slår sedan ihop allt till data/match_stats.json, som sidan läser.
// Användning: node scripts/match_stats.mjs [--force]
//             node scripts/match_stats.mjs --file <xml>   (tolka en lokal fil, för test)
import { readFile, writeFile, mkdir, access, readdir } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const force = process.argv.includes("--force");

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "", parseAttributeValue: false,
  isArray: (name) => ["Team", "Player", "Goal", "Substitution", "Tactic", "Save", "Miss"].includes(name),
});
const num = (v) => Number(String(v ?? 0).replace(",", ".")) || 0;
const secs = (t) => { const [m, s] = String(t).split(":"); return Number(m) * 60 + Number(s); };

// Gör om MZ:s XML till det sidan behöver: lagstatistik, spelarstatistik och händelser med matchminut.
export function compactStats(xml) {
  const root = parser.parse(xml)?.SoccerStatistics;
  if (!root?.Team) return null;
  const minute = (clock) => Math.floor(secs(clock) / 60) + 1;
  const out = { teams: {}, players: {}, events: [] };
  const pairs = []; // (speltid, matchklocka) för att räkna om taktikbyten till matchminut
  const assists = {};
  for (const t of root.Team) {
    const s = t.Statistics ?? {};
    out.teams[t.id] = {
      possession: num(s.possession), shotsOnGoal: num(s.shotsOnGoal), shotsWide: num(s.shotsWide),
      saves: num(s.saves), goodPasses: num(s.goodPasses), interceptedPasses: num(s.interceptedPasses),
      tacklesWon: num(s.tacklesWon), freekicks: num(s.freekicks), corners: num(s.corners),
      distance: Math.round(num(s.distancesCovered)),
      shirt: t.shirtPriRgb ?? null, shirt2: t.shirtSecRgb ?? null,
    };
    out.best ??= {};
    out.best[t.id] = t.MetaData?.highlight_player_id ?? null;
  }
  for (const p of [...(root.Player ?? []), ...root.Team.flatMap((t) => t.Player ?? [])]) {
    {
      const s2 = p.Statistics ?? {};
      out.players[p.id] = {
        team: p.teamId, gk: p.goalkeeper === "1" ? 1 : 0, goals: num(s2.goals),
        passes: num(s2.goodPasses), lost: num(s2.interceptedPasses), saves: num(s2.saves), assists: 0,
      };
      for (const g of p.Goal ?? []) {
        out.events.push({ min: minute(g.clock), type: "goal", team: g.team, pid: p.id, assist: g.assister ?? null });
        if (g.assister) assists[g.assister] = (assists[g.assister] ?? 0) + 1;
        pairs.push([secs(g.time), secs(g.clock)]);
      }
      for (const e of [...(p.Save ?? []), ...(p.Miss ?? [])]) if (e.time && e.clock) pairs.push([secs(e.time), secs(e.clock)]);
    }
  }
  for (const [pid, n] of Object.entries(assists)) if (out.players[pid]) out.players[pid].assists = n;
  const subs = root.Events?.Substitution ?? root.Substitution ?? [];
  for (const s of subs) {
    out.events.push({ min: num(s.minute), type: "sub", team: s.teamId, pid: s.playerId, out: s.substitutedId });
    if (s.time && s.clock) pairs.push([secs(s.time), secs(s.clock)]);
  }
  const tactics = root.Events?.Tactic ?? root.Tactic ?? [];
  for (const t of tactics) {
    const ts = secs(t.time);
    const near = pairs.sort((a, b) => Math.abs(a[0] - ts) - Math.abs(b[0] - ts))[0] ?? [ts, ts];
    out.events.push({ min: Math.max(1, Math.floor((ts - (near[0] - near[1])) / 60) + 1), type: "tactic", team: t.teamId, setting: t.new_setting });
  }
  out.events.sort((a, b) => a.min - b.min || (a.type === "goal" ? -1 : 1));
  return out;
}

// Lokalt test: skriv ut den kompakta versionen av en sparad fil.
const fi = process.argv.indexOf("--file");
if (fi > 0) {
  const xml = await readFile(process.argv[fi + 1], "utf8");
  const id = xml.match(/matchId="(\d+)"/)?.[1];
  console.log(JSON.stringify({ [id]: compactStats(xml) }));
  process.exit(0);
}

const league = JSON.parse(await readFile(path("data/league.json"), "utf8"));
await mkdir(path("data/match/"), { recursive: true });
let saved = 0;
for (const m of league) {
  if (!m.result) continue;
  const file = path(`data/match/${m.id}-stats.json`);
  if (!force && (await exists(file))) continue;
  // Svaret är ibland tomt eller ofullständigt: försök upp till tre gånger med paus emellan.
  let stats = null, last = "";
  for (let attempt = 1; attempt <= 3 && !stats; attempt++) {
    if (attempt > 1) await sleep(3000 * attempt);
    const res = await fetch(`https://www.managerzone.com/matchviewer/getMatchFiles.php?type=stats&mid=${m.id}&sport=soccer`,
      { headers: { "User-Agent": "mz-team-page" } });
    const body = await res.text();
    last = `HTTP ${res.status}, ${body.length} tecken: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
    if (res.ok) stats = compactStats(body);
  }
  if (!stats) { console.log(`  ${m.id}: ingen statistik i svaret (${last})`); continue; }
  await writeFile(file, JSON.stringify(stats) + "\n");
  saved++;
  console.log(`  ${m.id} ${m.date} ${m.opponent}: statistik sparad`);
  await sleep(1500);
}
const all = {};
for (const f of (await readdir(path("data/match/"))).filter((f) => f.endsWith("-stats.json"))) {
  all[f.replace("-stats.json", "")] = JSON.parse(await readFile(path(`data/match/${f}`), "utf8"));
}
await writeFile(path("data/match_stats.json"), JSON.stringify(all) + "\n");
console.log(`✔ Sparade statistik för ${saved} matcher (totalt ${Object.keys(all).length} i match_stats.json)`);
