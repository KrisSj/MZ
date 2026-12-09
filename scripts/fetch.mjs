// Hämtar ManagerZones XML-flöden, gör om dem till JSON och sparar i data/.
// Körs av GitHub Actions. Lokalt: `node scripts/fetch.mjs --fixtures` läser test/fixtures/ i stället.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("..", import.meta.url);
const path = (p) => new URL(p, ROOT);
const useFixtures = process.argv.includes("--fixtures");

const config = JSON.parse(await readFile(path("config.json"), "utf8"));
const { sport_id = 1, team_id, username, min_age = 0, match_type = "league" } = config;
const BASE = "https://www.managerzone.com/xml";

const sources = {
  manager: [`${BASE}/manager_data.php?sport_id=${sport_id}&username=${encodeURIComponent(username)}`, "manager_data.xml"],
  players: [`${BASE}/team_playerlist.php?sport_id=${sport_id}&team_id=${team_id}`, "team_playerlist.xml"],
  played: [`${BASE}/team_matchlist.php?sport_id=${sport_id}&team_id=${team_id}&match_status=1&limit=500`, "team_matchlist_played.xml"],
  upcoming: [`${BASE}/team_matchlist.php?sport_id=${sport_id}&team_id=${team_id}&match_status=2&limit=500`, "team_matchlist_upcoming.xml"],
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  isArray: (name) => ["Player", "Match", "Team"].includes(name),
});

async function load(key) {
  const [url, fixture] = sources[key];
  if (useFixtures) return readFile(path(`test/fixtures/${fixture}`), "utf8");
  const res = await fetch(url, { headers: { "User-Agent": "mz-team-page" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}

// Hjälpare: läs första förekommande attribut av flera möjliga namn.
const pick = (obj, ...keys) => {
  for (const k of keys) if (obj?.[k] !== undefined && obj[k] !== "") return obj[k];
  return undefined;
};
const num = (v) => (v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));

// Leta rekursivt efter alla noder med visst namn (MZ:s XML-format är inte dokumenterat).
function findAll(node, name, out = []) {
  if (!node || typeof node !== "object") return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === name) out.push(...(Array.isArray(v) ? v : [v]));
    else if (typeof v === "object") (Array.isArray(v) ? v : [v]).forEach((c) => findAll(c, name, out));
  }
  return out;
}

function parseTeam(xml) {
  const doc = parser.parse(xml);
  const teams = findAll(doc, "Team");
  const t = teams.find((x) => String(pick(x, "teamId", "id")) === String(team_id)) ??
    teams.find((x) => /soccer|football/i.test(x.sport ?? "")) ?? teams[0] ?? {};
  const user = findAll(doc, "UserData")[0] ?? {};
  return {
    teamId: num(pick(t, "teamId", "id")) ?? team_id,
    name: pick(t, "teamName", "name") ?? "Mitt lag",
    shortName: pick(t, "teamShortName", "shortName") ?? null,
    country: pick(t, "countryShortname", "country") ?? pick(user, "countryShortname") ?? null,
    series: pick(t, "seriesName", "series") ?? null,
    seriesId: num(pick(t, "seriesId")),
    rank: num(pick(t, "rankPos", "rank")),
    rankPoints: num(pick(t, "rankPoints")),
    manager: pick(user, "username") ?? username,
  };
}

function parsePlayers(xml) {
  const doc = parser.parse(xml);
  const root = doc.TeamPlayers ?? {};
  const currency = root.teamCurrency ?? null;
  const players = findAll(doc, "Player").map((p) => ({
    id: num(p.id),
    name: pick(p, "name") ?? "?",
    shirtNo: num(pick(p, "shirtNo", "number")),
    age: num(p.age),
    country: pick(p, "countryShortname", "country") ?? null,
    value: num(p.value),
    salary: num(p.salary),
    injuryWeeks: num(pick(p, "injuryWeeks", "injury")) ?? 0,
    junior: pick(p, "junior") === "1",
  }));
  return { currency, players };
}

function parseMatches(xml, upcoming = false) {
  const doc = parser.parse(xml);
  return findAll(doc, "Match").map((m) => {
    const teams = m.Team ?? [];
    const us = teams.find((t) => String(t.teamId) === String(team_id)) ?? teams[0] ?? {};
    const them = teams.find((t) => t !== us) ?? {};
    const home = teams.find((t) => t.field === "home") ?? teams[0] ?? {};
    // Ospelade matcher har goals="0" i MZ:s XML, så de får inget resultat.
    const gf = upcoming ? null : num(us.goals), ga = upcoming ? null : num(them.goals);
    let result = null;
    if (gf !== null && ga !== null) result = gf > ga ? "V" : gf < ga ? "F" : "O";
    return {
      id: num(m.id),
      date: m.date ?? null,
      type: m.type ?? null,
      typeName: m.typeName ?? m.type ?? null,
      home: home === us,
      opponent: them.teamName ?? "?",
      opponentId: num(them.teamId),
      goalsFor: gf,
      goalsAgainst: ga,
      result,
    };
  });
}

const byDate = (dir) => (a, b) => dir * String(a.date).localeCompare(String(b.date));

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(path(file), "utf8")); } catch { return fallback; }
}

const now = new Date().toISOString();
await mkdir(path("data/"), { recursive: true });

const team = parseTeam(await load("manager"));
const { currency, players } = parsePlayers(await load("players"));
const played = parseMatches(await load("played")).sort(byDate(-1));
const upcoming = parseMatches(await load("upcoming"), true).sort(byDate(1));

// Exempeldata ska inte blandas med riktig data.
const prevTeam = await readJSON("data/team.json", {});
const fresh = !useFixtures && prevTeam.source === "fixtures";

// Ligaarkiv: laget spelar många matcher per dag, så ligamatcherna försvinner snabbt ur
// MZ:s lista. Vi sparar dem i data/league.json mellan körningarna (nyckel = match-id).
const league = new Map((fresh ? [] : await readJSON("data/league.json", [])).map((m) => [m.id, m]));
for (const m of [...upcoming, ...played]) if (m.type === match_type) league.set(m.id, m); // spelad skriver över kommande
const leagueList = [...league.values()].sort(byDate(-1));

// Historik: en punkt per dag med seniortruppens värde och snittålder.
const history = fresh ? [] : await readJSON("data/history.json", []);
const today = now.slice(0, 10);
const seniors = players.filter((p) => (p.age ?? 0) >= min_age);
const totalValue = seniors.reduce((s, p) => s + (p.value ?? 0), 0);
const ages = seniors.map((p) => p.age).filter((a) => a !== null);
const snapshot = {
  date: today,
  totalValue,
  avgAge: ages.length ? +(ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1) : null,
  players: seniors.length,
};
const filtered = history.filter((h) => h.date !== today);
filtered.push(snapshot);
filtered.sort((a, b) => a.date.localeCompare(b.date));

const write = (f, d) => writeFile(path(`data/${f}`), JSON.stringify(d, null, 2) + "\n");
await write("team.json", { ...team, currency, updated: now, source: useFixtures ? "fixtures" : "managerzone" });
await write("players.json", players);
await write("matches.json", { played, upcoming });
await write("history.json", filtered);
await write("league.json", leagueList);

console.log(`✔ ${team.name}: ${players.length} spelare, ${played.length} spelade, ${upcoming.length} kommande matcher, ${leagueList.length} ligamatcher i arkivet`);
