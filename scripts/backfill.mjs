// Hämtar äldre ligamatcher via match_info.php genom att gå igenom ett intervall av match-id.
// MZ:s matchlista räcker bara några veckor bakåt, men seriens matcher har id nära varandra.
// Användning: node scripts/backfill.mjs <från-id> <till-id> [känt-liga-id]
import { readFile, writeFile } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const config = JSON.parse(await readFile(path("config.json"), "utf8"));
const { sport_id = 1, team_id, season_start = "" } = config;
const [from, to, knownId] = process.argv.slice(2).map(Number);
if (!from || !to || to < from) throw new Error("Ange från-id och till-id");

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", isArray: (n) => n === "Team" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function matchInfo(id) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://www.managerzone.com/xml/match_info.php?sport_id=${sport_id}&match_id=${id}`,
        { headers: { "User-Agent": "mz-team-page" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parser.parse(await res.text())?.ManagerZone?.Match ?? null;
    } catch (e) {
      await sleep(2000);
    }
  }
  return null;
}

// Vilken "type" har en ligamatch i match_info? Läs den från en känd ligamatch.
const league = JSON.parse(await readFile(path("data/league.json"), "utf8"));
const refId = knownId || league.find((m) => m.result)?.id;
const ref = refId ? await matchInfo(refId) : null;
if (!ref) throw new Error("Kunde inte läsa referensmatchen " + refId);
const leagueType = String(ref.type);
const typeName = league.find((m) => m.id === refId)?.typeName ?? "Allsvenskan";
console.log(`Referens ${refId}: type=${leagueType} (${typeName})`);

const found = [];
let checked = 0;
for (let id = from; id <= to; id++) {
  const m = await matchInfo(id);
  checked++;
  await sleep(250); // var snäll mot MZ
  if (!m) continue;
  const teams = m.Team ?? [];
  const us = teams.find((t) => String(t.id) === String(team_id));
  if (!us || String(m.type) !== leagueType) continue;
  const date = String(m.date ?? "").slice(0, 16);
  if (season_start && date < season_start) continue;
  const them = teams.find((t) => t !== us) ?? {};
  const gf = Number(us.goals), ga = Number(them.goals);
  const played = date && new Date(date.replace(" ", "T") + "Z") < new Date() && us.goals !== undefined;
  found.push({
    id, date, type: "league", typeName,
    home: us.field === "home",
    opponent: them.name ?? "?", opponentId: Number(them.id) || null,
    goalsFor: played ? gf : null, goalsAgainst: played ? ga : null,
    result: played ? (gf > ga ? "V" : gf < ga ? "F" : "O") : null,
  });
  console.log(`  ${id} ${date} ${us.field === "home" ? "H" : "B"} ${them.name} ${played ? `${gf}-${ga}` : "(kommande)"}`);
}

// Slå ihop med arkivet. Befintliga poster från matchlistan har företräde.
const byId = new Map(found.map((m) => [m.id, m]));
for (const m of league) byId.set(m.id, { ...byId.get(m.id), ...m });
const merged = [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
await writeFile(path("data/league.json"), JSON.stringify(merged, null, 2) + "\n");
console.log(`✔ Gick igenom ${checked} id, hittade ${found.length} ligamatcher. Arkivet har nu ${merged.length}.`);
