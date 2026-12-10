// Läser JSON-filerna i data/ (skapade av scripts/fetch.mjs) och ritar upp sidan.
const MZ = "https://www.managerzone.com";
const VIEWS = ["start", "resultat", "truppen", "statistik"];
const TITLES = { resultat: "Resultat", truppen: "Truppen", statistik: "Statistik" };
const state = { players: [], skills: new Map(), positions: {}, currency: "", team: {}, charts: null };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nf = new Intl.NumberFormat("sv-SE");
const money = (v) => (v == null ? "–" : `${nf.format(v)}${state.currency ? " " + state.currency : ""}`);
const compact = (v) => new Intl.NumberFormat("sv-SE", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const toDate = (d) => new Date(String(d).replace(" ", "T"));
const fmtDate = (d) => {
  const dt = toDate(d);
  return isNaN(dt) ? d ?? "" : dt.toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "short" }) +
    " · " + dt.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
};
// Flaggbild (assets/flags, från flag-icons, MIT). Emojiflaggor visas som bokstäver i bl.a. Windows.
const flagIcon = (cc) => (cc && /^[a-z]{2}$/i.test(cc)
  ? `<img class="flag" src="assets/flags/${cc.toLowerCase()}.svg" alt="${esc(cc.toUpperCase())}" title="${esc(cc.toUpperCase())}" width="20" height="15" onerror="this.remove()">`
  : "");
const RESULT_TEXT = { V: "Vinst", O: "Oavgjort", F: "Förlust" };
const matchUrl = (m) => `${MZ}/?p=match&sub=result&mid=${encodeURIComponent(m.id)}`;

async function getText(name) {
  try {
    const r = await fetch(`data/${name}?t=${Date.now()}`);
    return r.ok ? await r.text() : "";
  } catch { return ""; }
}

async function getJSON(name, fallback) {
  try {
    const r = await fetch(`data/${name}?t=${Date.now()}`);
    return r.ok ? await r.json() : fallback;
  } catch { return fallback; }
}

async function main() {
  const [config, team, allPlayers, allMatches, league] = await Promise.all([
    getJSON("../config.json", {}),
    getJSON("team.json", {}),
    getJSON("players.json", []),
    getJSON("matches.json", { played: [], upcoming: [] }),
    getJSON("league.json", null),
  ]);
  state.details = await getJSON("match_details.json", {});
  state.leagueAll = await getJSON("league_all.json", null);
  state.skills = parseSkills(await getText("spelare.txt"));
  setupTheme(config);
  const minAge = config.min_age ?? 0;
  const type = config.match_type ?? "league";
  const seasonStart = config.season_start || "";

  // Seniortrupp: bara spelare som är minst min_age år.
  const players = allPlayers.filter((p) => (p.age ?? 0) >= minAge);

  // Ligamatcher denna säsong: från arkivet (league.json), annars från senaste listan.
  const pool = (league ?? [...allMatches.played, ...allMatches.upcoming])
    .filter((m) => m.type === type && (!seasonStart || String(m.date) >= seasonStart));
  const asc = (a, b) => String(a.date).localeCompare(String(b.date));
  const playedAsc = pool.filter((m) => m.result).sort(asc);
  playedAsc.forEach((m, i) => (m.round = i + 1)); // omgång = löpnummer efter datum
  const upcoming = pool.filter((m) => !m.result).sort(asc);
  upcoming.forEach((m, i) => (m.round = playedAsc.length + i + 1));

  Object.assign(state, { players, currency: team.currency ?? "", team, minAge, positions: config.positions ?? {}, squadTitle: config.squad_title, seasonTitle: config.season_title });
  state.season = seasonPlayers(playedAsc, team.teamId ?? config.team_id);
  const data = { team, players, playedAsc, upcoming };

  renderChrome(team);
  renderStart(data);
  renderResults(data);
  setupMatchToggles(() => { renderStart(data); renderResults(data); });
  renderPlayers();
  setupNav(() => renderStats(data));
}

/* ---------- Tema ---------- */
const THEMES = ["skog", "gron-meny", "kramvit", "orange", "natt", "svart", "morkgron", "kol-orange"];
function setupTheme(config) {
  const forced = new URLSearchParams(location.search).get("tema");
  if (forced && THEMES.includes(forced)) return; // satt av skriptet i <head>
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const t = dark.matches ? config.theme_dark ?? "natt" : config.theme_light ?? "skog";
    document.documentElement.dataset.theme = THEMES.includes(t) ? t : dark.matches ? "natt" : "skog";
  };
  apply();
  dark.addEventListener("change", () => { apply(); if (state.charts) location.reload(); });
}

/* ---------- Ram: rubrik, notis, sidfot ---------- */
function renderChrome(team) {
  const name = team.name ?? "Mitt lag";
  document.title = `${name} – ManagerZone`;
  state.headMeta = [team.series, team.rank && `Ranking ${team.rank}`].filter(Boolean).join(" · ");
  if (team.source === "fixtures") {
    $("#notice").hidden = false;
    $("#notice").textContent = "Visar exempeldata. Kör GitHub Action-flödet ”Uppdatera MZ-data” för att hämta lagets riktiga data.";
  }
  const updated = team.updated ? new Date(team.updated).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" }) : "okänt";
  $("#footer").innerHTML = `Uppdaterad ${esc(updated)} · Data från <a href="${MZ}/?p=team&tid=${esc(team.teamId)}" target="_blank" rel="noopener">ManagerZone</a>`;
}

function setHead(view) {
  const name = state.team.name ?? "Mitt lag";
  $("#team-name").textContent = view === "start" ? name : TITLES[view];
  $("#head-meta").textContent = view === "truppen" ? state.squadTitle ?? ""
    : state.seasonTitle ?? (view === "start" ? state.headMeta : state.team.series ?? "");
}

/* ---------- Säsongssiffror ---------- */
function seasonStats(played) {
  const s = { n: played.length, V: 0, O: 0, F: 0, gf: 0, ga: 0, clean: 0, streak: 0, best: null };
  let run = 0;
  for (const m of played) {
    s[m.result]++;
    s.gf += m.goalsFor ?? 0;
    s.ga += m.goalsAgainst ?? 0;
    if (m.goalsAgainst === 0) s.clean++;
    run = m.result === "V" ? run + 1 : 0;
    s.streak = Math.max(s.streak, run);
    const diff = (m.goalsFor ?? 0) - (m.goalsAgainst ?? 0);
    if (m.result === "V" && (!s.best || diff > s.best.diff)) s.best = { ...m, diff };
  }
  s.points = s.V * 3 + s.O;
  return s;
}

/* ---------- Matchrad (som en artikel i listan) ---------- */
function matchItem(m, upcoming = false, ctx = "") {
  const right = upcoming
    ? `<span class="tag">${m.home ? "Hemma" : "Borta"}</span>`
    : `${esc(m.goalsFor)}–${esc(m.goalsAgainst)} <span class="tag ${esc(m.result)}">${esc(RESULT_TEXT[m.result] ?? "")}</span>`;
  const hasDetail = !upcoming && state.details?.[m.id];
  const open = hasDetail && state.openMatch === `${ctx}${m.id}`;
  const inner = `
    <span class="round">Omg<b>${esc(m.round ?? "")}</b></span>
    <span><span class="opp">${m.home ? "" : "@ "}${esc(m.opponent)}</span><br>
      <span class="sub">${esc(fmtDate(m.date))}${upcoming ? "" : ` · ${m.home ? "Hemma" : "Borta"}`}</span></span>
    <span class="score">${right}</span>`;
  const row = hasDetail
    ? `<button class="mrow" data-mid="${esc(m.id)}" data-ctx="${esc(ctx)}" aria-expanded="${open}">${inner}</button>`
    : `<div class="mrow static">${inner}</div>`;
  return `<li class="${upcoming ? "next" : esc(m.result)}${open ? " is-open" : ""}">${row}${open ? renderMatchDetail(m) : ""}</li>`;
}

/* ---------- Matchdetaljer (från match_info.php) ---------- */
const GOAL_ICON = '<svg viewBox="0 0 16 16" class="ico-goal" aria-label="mål"><circle cx="8" cy="8" r="6.6"/><path d="M8 5.2 10.7 7.1 9.7 10.2H6.3L5.3 7.1Z"/></svg>';
const card = (c) => `<span class="ico-card ${c}" aria-label="${c === "red" ? "rött kort" : "gult kort"}"></span>`;

function renderMatchDetail(m) {
  const d = state.details[m.id];
  const ourId = state.team.teamId;
  const teams = [...d.teams].sort((a, b) => (a.field === "home" ? -1 : 1) - (b.field === "home" ? -1 : 1));
  const [home, away] = teams;
  const RESULT = { V: "Vinst", O: "Oavgjort", F: "Förlust" };
  // Mål: egna mål räknas för motståndaren.
  const scorers = (t, other) => [
    ...t.players.filter((p) => p.goals).map((p) => ({ name: p.name, shirt: p.shirt, n: p.goals, own: false })),
    ...other.players.filter((p) => p.own).map((p) => ({ name: p.name, shirt: p.shirt, n: p.own, own: true })),
  ].sort((a, b) => b.n - a.n);
  const goalList = (t, other) => scorers(t, other).map((g) => `
    <li><span class="gballs">${GOAL_ICON.repeat(Math.min(g.n, 5))}</span>
      <span class="gname">${esc(g.name)}${g.own ? ' <em>självmål</em>' : ""}</span>
      ${g.n > 1 ? `<span class="gcount">${g.n}</span>` : ""}</li>`).join("")
    || '<li class="nogoals">Inga mål</li>';
  const lineup = (t) => [...t.players].sort((a, b) => a.shirt - b.shirt).map((p) => `
    <li class="${p.goals ? "scored" : ""}"><span class="no">${esc(p.shirt)}</span><span class="nm">${esc(p.name)}</span><span class="ic">${
      p.goals > 3 ? `${GOAL_ICON}<b class="gx">×${p.goals}</b>` : GOAL_ICON.repeat(p.goals)}${p.yellow ? card("yellow").repeat(p.yellow) : ""}${p.red ? card("red") : ""}</span></li>`).join("");
  const col = (t, other) => `
    <div class="mcol${t.id === ourId ? " ours" : ""}">
      <div class="mcol-head"><span class="mcol-name">${esc(t.name)}</span><span class="mcol-field">${t.field === "home" ? "Hemma" : "Borta"}</span></div>
      <div class="mcol-body">
        <div class="mlabel">Målskyttar</div>
        <ul class="goals">${goalList(t, other)}</ul>
        <div class="mlabel">Spelare <span>${t.players.length}</span></div>
        <ul class="lineup">${lineup(t)}</ul>
      </div>
    </div>`;
  const teamName = (t) => `<span class="mteam${t.id === ourId ? " ours" : ""}">${esc(t.name)}</span>`;
  return `<div class="mdetail">
    <div class="mboard ${esc(m.result ?? "")}">
      <div class="mboard-top"><span>Allsvenskan · Omgång ${esc(m.round ?? "")}</span>${m.result ? `<span class="mchip">${RESULT[m.result]}</span>` : ""}</div>
      <div class="mhead">
        ${teamName(home)}
        <span class="mscore"><b>${home.goals}</b><i>–</i><b>${away.goals}</b></span>
        ${teamName(away)}
      </div>
      <div class="msub">
        <span>${esc(fmtDate(m.date))}</span>
        <span>${nf.format(d.spectators)} åskådare</span>
        <a href="${matchUrl(m)}" target="_blank" rel="noopener">Öppna på ManagerZone ↗</a>
      </div>
    </div>
    <div class="mcols">${col(home, away)}${col(away, home)}</div>
  </div>`;
}

function setupMatchToggles(rerender) {
  for (const sel of ["#results-played", "#last-match"]) {
    $(sel).addEventListener("click", (e) => {
      const btn = e.target.closest(".mrow[data-mid]");
      if (!btn) return;
      const key = `${btn.dataset.ctx}${btn.dataset.mid}`;
      state.openMatch = state.openMatch === key ? null : key;
      rerender();
    });
  }
}

/* ---------- Säsongen per spelare (vårt lag) ---------- */
function seasonPlayers(played, ourId) {
  const map = new Map();
  for (const m of played) {
    const d = state.details?.[m.id];
    const us = d?.teams.find((t) => t.id === Number(ourId));
    if (!us) continue;
    for (const p of us.players) {
      const r = map.get(p.id) ?? { id: p.id, name: p.name, shirt: p.shirt, apps: 0, goals: 0, yellow: 0, red: 0 };
      r.apps++; r.goals += p.goals; r.yellow += p.yellow; r.red += p.red;
      map.set(p.id, r);
    }
  }
  return map;
}

const empty = (t) => `<li class="empty">${esc(t)}</li>`;

/* ---------- Start ---------- */
function renderStart({ players, playedAsc, upcoming }) {
  const s = seasonStats(playedAsc);
  const stats = [
    [s.n, "Spelade matcher"],
    [`${s.V}-${s.O}-${s.F}`, "Vinst-oavgjort-förlust"],
    [`${s.gf}–${s.ga}`, "Målskillnad"],
    [s.points, "Poäng"],
  ];
  $("#summary").innerHTML = stats.map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");

  const last = playedAsc.at(-1);
  $("#last-match").innerHTML = last ? matchItem(last, false, "s") : empty("Inga spelade seriematcher än.");
  $("#next-match").innerHTML = upcoming[0] ? matchItem(upcoming[0], true) : empty("Ingen kommande seriematch i listan.");

  const form = playedAsc.slice(-5);
  $("#form-row").innerHTML = form.length
    ? form.map((m) => `<a class="pill ${esc(m.result)}" href="${matchUrl(m)}" target="_blank" rel="noopener"
        title="${esc(`${RESULT_TEXT[m.result]} ${m.goalsFor}–${m.goalsAgainst} mot ${m.opponent}`)}">${esc(m.result)}</a>`).join("")
    : '<span class="count">Inga matcher än.</span>';

  const total = players.reduce((a, p) => a + (p.value ?? 0), 0);
  const ages = players.map((p) => p.age).filter((a) => a != null);
  const avg = ages.length ? (ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1).replace(".", ",") : "–";
  $("#squad-line").textContent = `${players.length} spelare · snittålder ${avg} år · värde ${compact(total)}${state.currency ? " " + state.currency : ""}`;
}

/* ---------- Resultat ---------- */
function renderResults({ playedAsc, upcoming }) {
  const s = seasonStats(playedAsc);
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  $("#results-count").textContent = `${n(s.n, "match", "matcher")} · ${n(s.V, "vinst", "vinster")}, ${n(s.O, "oavgjord", "oavgjorda")}, ${n(s.F, "förlust", "förluster")} · ${n(s.points, "poäng", "poäng")}`;
  $("#results-played").innerHTML = [...playedAsc].reverse().map((m) => matchItem(m)).join("") || empty("Inga spelade seriematcher sparade än.");
  $("#upcoming-wrap").hidden = !upcoming.length;
  $("#results-upcoming").innerHTML = upcoming.map((m) => matchItem(m, true)).join("");
}

/* ---------- Spelarattribut (data/spelare.txt) ----------
   Klistras in från MZ: tröjnummer, [Namn](länk med pid=...), värde, lön,
   sedan ålder, födelsesäsong och 13 attribut. "*" efter ett attribut = inte maxat. */
const SKILLS = ["Snabbhet", "Kondition", "Speluppfattning", "Passning", "Skott", "Nick", "Målvakt",
  "Teknik", "Tackling", "Inlägg", "Fasta situationer", "Rutin", "Form"];
const NEVER_MAX = new Set(["Rutin", "Form"]);

// Läser data/spelare.txt (inklistrat från MZ:s spelarlista). En stjärna efter ett värde (t.ex. "4*")
// betyder att färdigheten kan tränas. Saknas stjärnor helt i filen vet vi inte vad som är maxat.
function parseSkills(text) {
  const out = new Map();
  const hasStars = /\d\*/.test(text);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const pid = lines[i].match(/pid=(\d+)/);
    if (!pid) continue;
    const nums = [];
    for (let j = i + 1; j < lines.length && nums.length < 17 && !/pid=/.test(lines[j]); j++) {
      if (/SEK|EUR|USD|kr/i.test(lines[j]) || /^\d{1,3}( \d{3})+$/.test(lines[j])) { nums.push({ money: Number(lines[j].replace(/\D/g, "")) }); continue; }
      for (const [, v, star] of lines[j].matchAll(/(\d+)(\*?)/g)) nums.push({ v: Number(v), star: !!star });
    }
    const vals = nums.filter((n) => "v" in n);
    if (vals.length < 15) continue;
    const skills = SKILLS.map((label, k) => {
      const n = vals[2 + k];
      return { label, value: Math.min(10, n.v), max: hasStars && !NEVER_MAX.has(label) ? !n.star : null };
    });
    out.set(Number(pid[1]), { skills, total: skills.filter((k) => !NEVER_MAX.has(k.label)).reduce((a, k) => a + k.value, 0) });
  }
  return out;
}

/* ---------- Truppen: spelare per roll (roller per tröjnummer i config.json → positions) ---------- */
const ROLES = [
  ["gk", "Målvakt"],
  ["def", "Backar"],
  ["mid", "Mittfältare"],
  ["fwd", "Anfallare och yttrar"],
];
const CARD_SHORT = { Speluppfattning: "Speluppf.", "Fasta situationer": "Fasta sit." };
const BALL = '<img src="assets/ball.png" alt="" width="10" height="10">';

function seasonLine(p) {
  const r = state.season?.get(p.id);
  return `<span>Allsvenskan <b>${r?.apps ?? 0}</b> matcher · <b>${r?.goals ?? 0}</b> mål</span>`;
}

function skillRows(s) {
  if (!s) return '<p class="sk-missing">Attribut saknas för den här spelaren.</p>';
  return s.skills.map((k) => `<div class="skill" title="${esc(`${k.label}: ${k.value}`)}">
      <span class="sk-name">${esc(CARD_SHORT[k.label] ?? k.label)}</span><span class="balls" role="img" aria-label="${esc(`${k.label} ${k.value}`)}">${BALL.repeat(k.value)}</span><span class="sk-val">${k.value}</span></div>`).join("");
}

function playerTile(p) {
  const s = state.skills.get(p.id);
  const cur = state.currency ? " " + state.currency : "";
  return `<article class="ptile">
    <header class="pt-head">
      <span class="pt-no">${esc(p.shirtNo ?? "")}</span>
      <div class="pt-name">
        <b title="${esc(p.name)}">${esc(p.name)}</b>
        <small>${flagIcon(p.country)}${esc(p.age ?? "–")} år · ${esc(p.value != null ? compact(p.value) + cur : "–")}${
          p.injuryWeeks > 0 ? `<span class="ptag">Skadad ${esc(p.injuryWeeks)} v</span>` : ""}</small>
      </div>
      ${s ? `<span class="pt-total" title="Färdighetsbollar (utan Rutin och Form)">${s.total}</span>` : ""}
    </header>
    <div class="pt-skills">${skillRows(s)}</div>
    <footer class="pt-foot"><span>Lön <b>${esc(money(p.salary))}</b></span>${seasonLine(p)}</footer>
  </article>`;
}

function renderPlayers() {
  const shown = [...state.players].sort((a, b) => (a.shirtNo ?? 999) - (b.shirtNo ?? 999));
  const roleOf = (p) => ROLES.find(([key]) => (state.positions[key] ?? []).includes(p.shirtNo))?.[0] ?? "other";
  const groups = [...ROLES, ["other", "Övriga"]]
    .map(([key, title]) => [title, shown.filter((p) => roleOf(p) === key)])
    .filter(([, list]) => list.length);
  $("#squad").innerHTML = groups.map(([title, list]) => `
    <section class="role">
      <h2>${esc(title)} <span class="count">${list.length}</span></h2>
      <div class="ptiles">${list.map(playerTile).join("")}</div>
    </section>`).join("") || '<p class="empty">Inga spelare.</p>';
}


/* ---------- Navigering (#start, #resultat, #truppen, #statistik) ---------- */
function setupNav(onStats) {
  let drawn = false;
  const show = () => {
    const id = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "start";
    document.querySelectorAll(".nav a").forEach((a) =>
      a.dataset.view === id ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${id}`));
    setHead(id);
    if (id === "statistik" && !drawn && window.Chart) { drawn = state.charts = true; onStats(); }
    window.scrollTo(0, 0);
  };
  window.addEventListener("hashchange", show);
  show();
}

/* ---------- Statistik ---------- */
// Tabellplacering per omgång för alla lag i serien (data/league_all.json, se scripts/league_table.mjs).
// Omgång n = lagets n:te spelade match. Placering: poäng, målskillnad, gjorda mål, namn.
function leaguePositions(all) {
  const played = Object.values(all?.matches ?? {}).filter((m) => m.played)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const teams = new Map();
  const team = (t) => teams.get(t.id) ?? teams.set(t.id, { id: t.id, name: t.name, games: [] }).get(t.id);
  const sum = (g) => {
    const gf = g.reduce((a, x) => a + x.gf, 0), ga = g.reduce((a, x) => a + x.ga, 0);
    return { played: g.length, gf, gd: gf - ga, pts: g.reduce((a, x) => a + (x.gf > x.ga ? 3 : x.gf === x.ga ? 1 : 0), 0) };
  };
  const byRank = (a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.name.localeCompare(b.name, "sv");
  for (const m of played) {
    team(m.home).games.push({ gf: m.hg, ga: m.ag });
    team(m.away).games.push({ gf: m.ag, ga: m.hg });
  }
  const list = [...teams.values()];
  const rounds = list.length ? Math.min(...list.map((t) => t.games.length)) : 0;
  list.forEach((t) => (t.pos = []));
  for (let r = 1; r <= rounds; r++) {
    const table = list.map((t) => ({ t, name: t.name, ...sum(t.games.slice(0, r)) })).sort(byRank);
    table.forEach((row, i) => row.t.pos.push({ pos: i + 1, pts: row.pts }));
  }
  // Aktuell tabell med alla spelade matcher (stämmer även mitt i en omgång).
  const table = list.map((t) => ({ id: t.id, name: t.name, ...sum(t.games) })).sort(byRank);
  // Sortera lagen efter senaste placering (som legenden i MZ).
  return { rounds, table, teams: list.sort((a, b) => (a.pos.at(-1)?.pos ?? 99) - (b.pos.at(-1)?.pos ?? 99)) };
}

const TEAM_COLORS = ["#e2c33a", "#8b7cf6", "#f3a15b", "#ef5a6f", "#17866d", "#2f3440", "#7aaee0", "#8fe0d2",
  "#4d7fd1", "#3b3b3b", "#e8334a", "#8ad86a", "#b07a3c", "#c06fd6"];

function leagueBoard(table) {
  const own = Number(state.team.teamId);
  const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
  const rows = table.map((r, i) => `<li class="${r.id === own ? "own" : ""}"><span class="no">${i + 1}</span>
    <span class="nm" title="${esc(r.name)}">${esc(r.name)}</span><span>${r.played}</span><span>${sign(r.gd)}</span><b>${r.pts}</b></li>`).join("");
  return `<div class="board league"><h3>Serietabell</h3><ol>${table.length
    ? `<li class="lhead"><span></span><span></span><span>S</span><span>+/−</span><span>P</span></li>${rows}`
    : '<li class="muted">Tabellen hämtas vid nästa datauppdatering.</li>'}</ol></div>`;
}

function drawPositions(ownColor, { rounds, teams }) {
  const box = $("#chart-positions").parentElement;
  if (rounds < 1) {
    box.outerHTML = '<p class="empty">Tabellplaceringen hämtas vid nästa datauppdatering.</p>';
    return;
  }
  const ownId = Number(state.team.teamId);
  const n = teams.length;
  new Chart($("#chart-positions"), {
    type: "line",
    data: {
      labels: Array.from({ length: rounds }, (_, i) => i + 1),
      datasets: teams.map((t, i) => {
        const own = t.id === ownId;
        const color = own ? ownColor : TEAM_COLORS[i % TEAM_COLORS.length];
        return {
          label: t.name, data: t.pos.map((p) => p.pos), pts: t.pos.map((p) => p.pts),
          borderColor: color, backgroundColor: color, borderWidth: own ? 4 : 2,
          pointRadius: own ? 3.5 : 2.5, pointHoverRadius: 6, tension: 0, order: own ? 0 : 1,
        };
      }),
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: "nearest", intersect: true },
      scales: {
        x: { title: { display: true, text: "Omgång" }, grid: { display: false } },
        y: { reverse: true, min: 1, max: n, ticks: { stepSize: 1, precision: 0 } },
      },
      plugins: {
        legend: { position: window.innerWidth < 760 ? "bottom" : "right", labels: { boxWidth: 12, usePointStyle: true } },
        tooltip: { callbacks: {
          title: (i) => `Omgång ${i[0].label}`,
          label: (x) => `${x.parsed.y}. ${x.dataset.label} (${x.dataset.pts[x.dataIndex]} p)`,
        } },
      },
    },
  });
}

function renderStats({ players, playedAsc }) {
  const s = seasonStats(playedAsc);
  const facts = [
    [s.best ? `${s.best.goalsFor}–${s.best.goalsAgainst}` : "–", s.best ? `Största vinst, mot ${s.best.opponent}` : "Största vinst"],
    [s.streak, "Längsta vinstsvit"],
    [s.clean, "Hållna nollor"],
    [s.n ? (s.gf / s.n).toFixed(1).replace(".", ",") : "–", "Gjorda mål per match"],
    [s.n ? (s.ga / s.n).toFixed(1).replace(".", ",") : "–", "Insläppta mål per match"],
  ];
  $("#facts").innerHTML = facts.map(([v, l]) => `<div class="fact"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");

  const rows = [...(state.season?.values() ?? [])];
  const top = (key, n = 8) => rows.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key] || b.apps - a.apps || a.shirt - b.shirt).slice(0, n);
  const board = (title, list, val) => `<div class="board"><h3>${esc(title)}</h3><ol>${
    list.map((r) => `<li><span class="no">${esc(r.shirt)}</span><span class="nm">${esc(r.name)}</span><b>${val(r)}</b></li>`).join("")
    || '<li class="muted">Ingen data än.</li>'}</ol></div>`;
  const cardsList = rows.filter((r) => r.yellow || r.red).sort((a, b) => (b.red * 3 + b.yellow) - (a.red * 3 + a.yellow)).slice(0, 8);
  const league = leaguePositions(state.leagueAll);
  $("#boards").innerHTML =
    board("Skytteliga", top("goals"), (r) => r.goals) +
    leagueBoard(league.table) +
    board("Kort", cardsList, (r) => `${r.yellow ? card("yellow") + r.yellow : ""}${r.red ? " " + card("red") + r.red : ""}`);

  const css = getComputedStyle(document.documentElement);
  const c = (v) => css.getPropertyValue(v).trim();
  Chart.defaults.color = c("--muted");
  Chart.defaults.borderColor = c("--line");
  Chart.defaults.font.family = "system-ui, sans-serif";
  const green = c("--win"), orange = c("--orange");

  drawPositions(green, league);

  const last = playedAsc;
  new Chart($("#chart-form"), {
    type: "bar",
    data: {
      labels: last.map((m) => `Omg ${m.round}`),
      datasets: [
        { label: "Gjorda", data: last.map((m) => m.goalsFor), backgroundColor: green, borderRadius: 3, maxBarThickness: 28 },
        { label: "Insläppta", data: last.map((m) => m.goalsAgainst), backgroundColor: orange, borderRadius: 3, maxBarThickness: 28 },
      ],
    },
    options: {
      maintainAspectRatio: false,
      scales: { y: { ticks: { precision: 0 } } },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 12 } },
        tooltip: { callbacks: { title: (i) => `Omg ${last[i[0].dataIndex].round} mot ${last[i[0].dataIndex].opponent}` } },
      },
    },
  });

  const ages = players.map((p) => p.age).filter((a) => a != null);
  const minA = Math.min(...ages), maxA = Math.max(...ages);
  const labels = ages.length ? Array.from({ length: maxA - minA + 1 }, (_, i) => String(minA + i)) : [];
  new Chart($("#chart-age"), {
    type: "bar",
    data: { labels, datasets: [{ data: labels.map((a) => ages.filter((x) => String(x) === a).length), backgroundColor: green, borderRadius: 3, maxBarThickness: 28 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { precision: 0 } } } },
  });
}

main();
