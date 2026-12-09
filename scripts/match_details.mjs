// Hämtar match_info.php för varje ligamatch i data/league.json som saknar detaljer
// och sparar hela svaret (tolkat till JSON) i data/match/<id>.json.
// Spelade matcher hämtas en gång. Kommande matcher hoppas över.
// Användning: node scripts/match_details.mjs [--force]
import { readFile, writeFile, mkdir, access, readdir } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const config = JSON.parse(await readFile(path("config.json"), "utf8"));
const { sport_id = 1 } = config;
const force = process.argv.includes("--force");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  isArray: (name) => ["Team", "Player", "Goal", "Event", "Card", "Substitution", "Stat"].includes(name),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);

const league = JSON.parse(await readFile(path("data/league.json"), "utf8"));
await mkdir(path("data/match/"), { recursive: true });

let saved = 0;
for (const m of league) {
  if (!m.result) continue; // inte spelad än
  const file = path(`data/match/${m.id}.json`);
  if (!force && (await exists(file))) continue;
  const res = await fetch(`https://www.managerzone.com/xml/match_info.php?sport_id=${sport_id}&match_id=${m.id}`,
    { headers: { "User-Agent": "mz-team-page" } });
  if (!res.ok) { console.log(`  ${m.id}: HTTP ${res.status}`); continue; }
  const doc = parser.parse(await res.text());
  const match = doc?.ManagerZone?.Match;
  if (!match) { console.log(`  ${m.id}: inget Match-element`, JSON.stringify(doc).slice(0, 200)); continue; }
  await writeFile(file, JSON.stringify(match, null, 2) + "\n");
  saved++;
  console.log(`  ${m.id} ${m.date} ${m.opponent}: sparad`);
  await sleep(400);
}
// Slå ihop till en kompakt fil som sidan läser: data/match_details.json
const num = (v) => Number(v ?? 0) || 0;
const compact = {};
for (const f of (await readdir(path("data/match/"))).filter((f) => f.endsWith(".json"))) {
  const m = JSON.parse(await readFile(path(`data/match/${f}`), "utf8"));
  compact[m.id] = {
    date: m.date, spectators: num(m.spectators),
    teams: (m.Team ?? []).map((t) => ({
      id: num(t.id), name: t.name, short: t.shortname ?? null, field: t.field, goals: num(t.goals),
      players: (t.Player ?? []).map((p) => ({
        id: num(p.id), name: p.name, shirt: num(p.shirtno),
        goals: num(p.Goals?.pro), own: num(p.Goals?.own),
        yellow: num(p.Cards?.yellow), red: num(p.Cards?.red),
      })),
    })),
  };
}
await writeFile(path("data/match_details.json"), JSON.stringify(compact) + "\n");
console.log(`✔ Sparade detaljer för ${saved} matcher (totalt ${Object.keys(compact).length} i match_details.json)`);
