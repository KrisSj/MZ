// Hämtar alla matcher i lagets serie (inte bara lagets egna) till serietabellen på Statistik.
// Seriens matcher har match-id nära varandra, så vi går igenom intervallet kring lagets ligamatcher
// (data/league.json) och behåller matcher där båda lagen hör till serien.
// Spelade matcher hämtas en gång; kommande hämtas om tills de är spelade. Id som inte hör till serien
// sparas i "skip" så att de inte frågas igen.
// Sparar data/league_all.json. Körs av .github/workflows/league-table.yml.
// Användning: node scripts/league_table.mjs [--force]
import { readFile, writeFile } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const config = JSON.parse(await readFile(path("config.json"), "utf8"));
const { sport_id = 1, team_id, match_type = "league", season_start = "" } = config;
const force = process.argv.includes("--force");
const OUT = path("data/league_all.json");

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", isArray: (n) => n === "Team" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function matchInfo(id) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://www.managerzone.com/xml/match_info.php?sport_id=${sport_id}&match_id=${id}`,
        { headers: { "User-Agent": "mz-team-page" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parser.parse(await res.text())?.ManagerZone?.Match ?? null;
    } catch {
      await sleep(2000);
    }
  }
  return undefined; // nätverksfel: försök igen nästa körning
}

// Seriens lag och id-intervall, från lagets egna ligamatcher denna säsong.
const own = JSON.parse(await readFile(path("data/league.json"), "utf8"))
  .filter((m) => m.type === match_type && (!season_start || String(m.date) >= season_start));
if (!own.length) { console.log("Inga ligamatcher i data/league.json, hoppar över."); process.exit(0); }
const teams = new Set([Number(team_id), ...own.map((m) => Number(m.opponentId))]);
const ids = own.map((m) => Number(m.id));
const from = Math.min(...ids) - 8, to = Math.max(...ids) + 8;

let store = { matches: {}, skip: [] };
try { if (!force) store = JSON.parse(await readFile(OUT, "utf8")); } catch {}
// Börjar en ny säsong (nytt intervall) så börjar vi om.
const known = Object.keys(store.matches).map(Number);
if (known.length && (Math.max(...known) < from || Math.min(...known) > to)) store = { matches: {}, skip: [] };
const skip = new Set(store.skip);

// Ospelad om den inte är minst 3 timmar gammal (MZ anger 0 mål för ospelade matcher).
const isPlayed = (date) => Date.parse(String(date).replace(" ", "T") + "+01:00") < Date.now() - 3 * 3600e3;

let fetched = 0;
for (let id = from; id <= to; id++) {
  if (skip.has(id) || store.matches[id]?.played) continue;
  const m = await matchInfo(id);
  await sleep(300);
  if (m === undefined) { console.log(`  ${id}: kunde inte hämtas`); continue; }
  const t = m?.Team ?? [];
  const home = t.find((x) => x.field === "home"), away = t.find((x) => x.field === "away");
  // Ospelade matcher saknar lag i match_info: fråga igen nästa gång i stället för att hoppa över dem.
  if (!home || !away) continue;
  if (!teams.has(Number(home.id)) || !teams.has(Number(away.id))) { skip.add(id); continue; }
  const played = isPlayed(m.date);
  store.matches[id] = {
    date: m.date, played,
    home: { id: Number(home.id), name: home.name }, away: { id: Number(away.id), name: away.name },
    hg: played ? Number(home.goals) : null, ag: played ? Number(away.goals) : null,
  };
  fetched++;
}

store.skip = [...skip].sort((a, b) => a - b);
store.updated = new Date().toISOString();
await writeFile(OUT, JSON.stringify(store) + "\n");
const all = Object.values(store.matches);
console.log(`✔ Serien: ${all.length} matcher (${all.filter((m) => m.played).length} spelade), ${fetched} hämtade nu, lag: ${teams.size}`);
