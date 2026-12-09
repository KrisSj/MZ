// Läser JSON-filerna i data/ (skapade av scripts/fetch.mjs) och ritar upp sidan.
const MZ = "https://www.managerzone.com";
const VIEWS = ["start", "resultat", "truppen", "statistik"];
const TITLES = { resultat: "Resultat", truppen: "Truppen", statistik: "Statistik" };
const state = { players: [], sortKey: "shirtNo", sortDir: 1, mode: "kontrakt", skills: new Map(), query: "", currency: "", team: {}, charts: null };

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
const flag = (cc) => (cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) + " " : "") + (cc ?? "").toUpperCase();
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
  const [config, team, allPlayers, allMatches, league, history] = await Promise.all([
    getJSON("../config.json", {}),
    getJSON("team.json", {}),
    getJSON("players.json", []),
    getJSON("matches.json", { played: [], upcoming: [] }),
    getJSON("league.json", null),
    getJSON("history.json", []),
  ]);
  state.details = await getJSON("match_details.json", {});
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

  Object.assign(state, { players, currency: team.currency ?? "", team, minAge });
  state.season = seasonPlayers(playedAsc, team.teamId ?? config.team_id);
  const data = { team, players, playedAsc, upcoming, history };

  renderChrome(team);
  renderStart(data);
  renderResults(data);
  setupMatchToggles(() => { renderStart(data); renderResults(data); });
  renderPlayers();
  setupTable();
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
  $("#head-meta").textContent = view === "start" ? state.headMeta
    : view === "truppen" ? `Seniortrupp${state.minAge ? ` · ${state.minAge}+ år` : ""}`
    : state.team.series ?? "";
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

/* ---------- Truppen ---------- */
const SHORT = ["Sna", "Kon", "Spu", "Pas", "Sko", "Nic", "Mål", "Tek", "Tac", "Inl", "Fas", "Rut", "Frm"];
const COLUMNS = {
  kontrakt: [
    { key: "shirtNo", label: "#", num: true },
    { key: "name", label: "Namn" },
    { key: "age", label: "Ålder", num: true },
    { key: "country", label: "Land" },
    { key: "value", label: "Värde", num: true },
    { key: "salary", label: "Lön", num: true },
  ],
  fardigheter: [
    { key: "shirtNo", label: "#", num: true },
    { key: "name", label: "Namn" },
    { key: "age", label: "Ålder", num: true },
    ...SKILLS.map((label, i) => ({ key: `sk${i}`, label: SHORT[i], title: label, skill: i })),
    { key: "total", label: "Σ", title: "Summa färdigheter (utan Rutin och Form)", num: true },
  ],
};
const TEXT_KEYS = ["name", "country", "shirtNo"];

const CARD_SHORT = { Speluppfattning: "Speluppf.", "Fasta situationer": "Fasta sit." };
const BALL = (cls) => `<svg viewBox="0 0 16 16" class="ball ${cls}"><circle cx="8" cy="8" r="6.6"/><path d="M8 5.2 10.7 7.1 9.7 10.2H6.3L5.3 7.1Z"/></svg>`;

function seasonLine(p) {
  const r = state.season?.get(p.id);
  if (!r) return "";
  return `<div class="pcard-season"><span>Allsvenskan</span>
    <b>${r.apps}</b> matcher · <b>${r.goals}</b> mål${r.yellow ? ` · ${card("yellow")}${r.yellow}` : ""}${r.red ? ` · ${card("red")}${r.red}` : ""}</div>`;
}

function renderCard(p) {
  const s = state.skills?.get(p.id);
  const age = s?.age ?? p.age;
  const rows = [
    ["Värde", money(s?.value ?? p.value)],
    ["Lön", money(s?.salary ?? p.salary)],
    ["ID", p.id],
  ];
  const skills = s
    ? s.skills.map((k) => {
        const kind = NEVER_MAX.has(k.label) || k.max == null ? "neutral" : k.max ? "max" : "open";
        const balls = Array.from({ length: 10 }, (_, i) => BALL(i < k.value ? `on ${kind}` : "")).join("");
        return `<div class="skill" title="${esc(`${k.label}: ${k.value}${kind === "max" ? " (maxat)" : kind === "open" ? " (kan tränas)" : ""}`)}">
          <span class="sk-name">${esc(CARD_SHORT[k.label] ?? k.label)}</span><span class="balls">${balls}</span></div>`;
      }).join("") + `<div class="skill total"><span class="sk-name">Färdighetsbollar</span><b>${
        s.total}</b></div>`
    : '<p class="sk-missing">Attribut saknas för den här spelaren.</p>';
  return `<div class="pcard">
    <div class="pcard-head">
      <div class="pcard-title">${esc(p.shirtNo ?? "")}. ${esc(p.name)}${age != null ? ` (${esc(age)})` : ""} ${esc(flag(p.country).split(" ")[0])}</div>
      <dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      <div class="jersey"><img src="assets/troja.png" alt=""><span>${esc(p.shirtNo ?? "")}</span></div>
    </div>
    <div class="pcard-skills">${skills}</div>
    ${seasonLine(p)}
  </div>`;
}

function sortValue(p, key) {
  const s = state.skills.get(p.id);
  if (key === "total") return s?.total;
  if (key.startsWith("sk")) return s?.skills[Number(key.slice(2))].value;
  return p[key];
}

function cell(p, col) {
  if (col.skill == null) {
    const v = { name: null, country: flag(p.country), value: money(p.value), salary: money(p.salary) }[col.key] ?? p[col.key] ?? "–";
    if (col.key === "name") return `<td><button class="pname" data-pid="${esc(p.id)}" aria-expanded="${state.open === p.id}">${esc(p.name)}</button>${
      p.injuryWeeks > 0 ? `<span class="ptag">Skadad ${esc(p.injuryWeeks)} v</span>` : ""}</td>`;
    if (col.key === "total") { const t = state.skills.get(p.id)?.total; return `<td class="num total">${t ?? "–"}</td>`; }
    return `<td class="${col.num ? "num" : ""}${col.key === "shirtNo" ? " shirt" : ""}">${esc(v)}</td>`;
  }
  const k = state.skills.get(p.id)?.skills[col.skill];
  if (!k) return `<td class="sk none">–</td>`;
  const cls = ["sk", NEVER_MAX.has(k.label) ? "extra" : "", k.max ? "maxed" : ""].filter(Boolean).join(" ");
  const tip = `${k.label}: ${k.value}${k.max === true ? " (maxad)" : k.max === false ? " (kan tränas)" : ""}`;
  return `<td class="${cls}" style="--v:${k.value}" title="${esc(tip)}">${k.value}</td>`;
}

function renderPlayers() {
  const cols = COLUMNS[state.mode];
  $("#players").className = state.mode;
  $("#players thead").innerHTML = `<tr>${cols.map((c) =>
    `<th data-key="${c.key}" class="${c.num ? "num" : ""}${c.skill != null ? " sk" : ""}"${c.title ? ` title="${esc(c.title)}"` : ""} aria-sort="${
      c.key === state.sortKey ? (state.sortDir > 0 ? "ascending" : "descending") : "none"}">${esc(c.label)}</th>`).join("")}</tr>`;
  const q = state.query.toLowerCase();
  const rows = state.players
    .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.country ?? "").toLowerCase().includes(q))
    .sort((a, b) => {
      const x = sortValue(a, state.sortKey), y = sortValue(b, state.sortKey);
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y, "sv") : x - y) * state.sortDir || a.shirtNo - b.shirtNo;
    });
  $("#players tbody").innerHTML = rows.map((p) => {
    const open = state.open === p.id;
    return `<tr class="${open ? "is-open" : ""}">${cols.map((c) => cell(p, c)).join("")}</tr>${
      open ? `<tr class="card-row"><td colspan="${cols.length}">${renderCard(p)}</td></tr>` : ""}`;
  }).join("");
  $("#player-count").textContent = rows.length === state.players.length ? `${rows.length} spelare` : `${rows.length} av ${state.players.length} spelare`;
  const anyMax = [...state.skills.values()].some((s) => s.skills.some((k) => k.max != null));
  $("#skill-legend").hidden = state.mode !== "fardigheter";
  $("#skill-legend .maxed-key").hidden = !anyMax;
  document.querySelectorAll("#squad-mode button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === state.mode));
}

function setupTable() {
  $("#players thead").addEventListener("click", (e) => {
    const k = e.target.closest("th")?.dataset.key;
    if (!k) return;
    state.sortDir = state.sortKey === k ? -state.sortDir : (TEXT_KEYS.includes(k) ? 1 : -1);
    state.sortKey = k;
    renderPlayers();
  });
  $("#squad-mode").addEventListener("click", (e) => {
    const mode = e.target.closest("button")?.dataset.mode;
    if (!mode || mode === state.mode) return;
    state.mode = mode;
    if (!COLUMNS[mode].some((c) => c.key === state.sortKey)) { state.sortKey = "shirtNo"; state.sortDir = 1; }
    renderPlayers();
  });
  $("#search").addEventListener("input", (e) => { state.query = e.target.value; renderPlayers(); });
  $("#players tbody").addEventListener("click", (e) => {
    const btn = e.target.closest(".pname");
    if (!btn) return;
    const pid = Number(btn.dataset.pid);
    state.open = state.open === pid ? null : pid;
    renderPlayers();
    if (state.open) document.querySelector(`.pname[data-pid="${pid}"]`)?.focus();
  });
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
function renderStats({ players, playedAsc, history }) {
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
  $("#boards").innerHTML =
    board("Skytteliga", top("goals"), (r) => r.goals) +
    board("Flest matcher", top("apps"), (r) => r.apps) +
    board("Kort", cardsList, (r) => `${r.yellow ? card("yellow") + r.yellow : ""}${r.red ? " " + card("red") + r.red : ""}`);

  const css = getComputedStyle(document.documentElement);
  const c = (v) => css.getPropertyValue(v).trim();
  Chart.defaults.color = c("--muted");
  Chart.defaults.borderColor = c("--line");
  Chart.defaults.font.family = "system-ui, sans-serif";
  const green = c("--win"), orange = c("--orange");

  new Chart($("#chart-value"), {
    type: "line",
    data: {
      labels: history.map((h) => h.date),
      datasets: [{ data: history.map((h) => h.totalValue), borderColor: green, backgroundColor: green,
        tension: .25, pointRadius: history.length > 30 ? 0 : 3 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (x) => money(x.parsed.y) } } },
      scales: { y: { ticks: { callback: (v) => compact(v) } } },
    },
  });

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
