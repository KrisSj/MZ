// Hämtar äldre ligamatcher via match_info.php genom att gå igenom ett intervall av match-id.
// MZ:s matchlista räcker bara några veckor bakåt, men seriens matcher har id nära varandra.
// Användning: node scripts/backfill.mjs <från-id> <till-id> [känt-liga-id]
//          eller node scripts/backfill.mjs --ids 1628445123,1628445456,...  (exakta match-id, inget typfilter)
import { readFile, writeFile } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const config = JSON.parse(await readFile(path("config.json"), "utf8"));
const { sport_id = 1, team_id, season_start = "" } = config;
const argv = process.argv.slice(2);
const idsArg = argv[0] === "--ids" ? argv[1] ?? "" : "";
const idList = idsArg.split(/[\s,;]+/).map(Number).filter(Boolean);
const [from, to, knownId] = idList.length ? [] : argv.map(Number);
if (!idList.length && (!from || !to || to < from)) throw new Error("Ange från-id och till-id, eller --ids");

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
if (!ref && !idList.length) throw new Error("Kunde inte läsa referensmatchen " + refId);
const leagueType = ref ? String(ref.type) : null;
const typeName = league.find((m) => m.id === refId)?.typeName ?? "Allsvenskan";
console.log(`Referens ${refId}: type=${leagueType} (${typeName})`);
const ids = idList.length ? idList : Array.from({ length: to - from + 1 }, (_, i) => from + i);
console.log(idList.length ? `Läser ${ids.length} angivna id` : `Söker igenom ${from}–${to}`);

const found = [];
let checked = 0;
for (const id of ids) {
  const m = await matchInfo(id);
  checked++;
  await sleep(250); // var snäll mot MZ
  if (!m) continue;
  const teams = m.Team ?? [];
  const us = teams.find((t) => String(t.id) === String(team_id));
  if (!us) { if (idList.length) console.log(`  ${id}: laget är inte med i matchen, hoppar över`); continue; }
  if (!idList.length && String(m.type) !== leagueType) continue;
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
