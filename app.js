// Läser JSON-filerna i data/ (skapade av scripts/fetch.mjs) och ritar upp sidan.
const MZ = "https://www.managerzone.com";
const VIEWS = ["start", "resultat", "truppen", "statistik"];
const TITLES = { resultat: "Resultat", truppen: "Truppen", statistik: "Statistik" };
const state = { players: [], sortKey: "shirtNo", sortDir: 1, query: "", currency: "", team: {}, charts: null };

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
  const data = { team, players, playedAsc, upcoming, history };

  renderChrome(team);
  renderStart(data);
  renderResults(data);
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
function matchItem(m, upcoming = false) {
  const right = upcoming
    ? `<span class="tag">${m.home ? "Hemma" : "Borta"}</span>`
    : `${esc(m.goalsFor)}–${esc(m.goalsAgainst)} <span class="tag ${esc(m.result)}">${esc(RESULT_TEXT[m.result] ?? "")}</span>`;
  return `<li class="${upcoming ? "next" : esc(m.result)}"><a href="${matchUrl(m)}" target="_blank" rel="noopener">
    <span class="round">Omg<b>${esc(m.round ?? "")}</b></span>
    <span><span class="opp">${m.home ? "" : "@ "}${esc(m.opponent)}</span><br>
      <span class="sub">${esc(fmtDate(m.date))}${upcoming ? "" : ` · ${m.home ? "Hemma" : "Borta"}`}</span></span>
    <span class="score">${right}</span></a></li>`;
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
  $("#last-match").innerHTML = last ? matchItem(last) : empty("Inga spelade seriematcher än.");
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

function parseSkills(text) {
  const out = new Map();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const pid = lines[i].match(/pid=(\d+)/);
    if (!pid) continue;
    const name = (lines[i].match(/\[([^\]]+)\]/) ?? [])[1] ?? null;
    const shirt = i > 0 && /^\d+$/.test(lines[i - 1]) ? Number(lines[i - 1]) : null;
    const nums = [];
    for (let j = i + 1; j < lines.length && nums.length < 17 && !/pid=/.test(lines[j]); j++) {
      if (/SEK|EUR|USD|kr/i.test(lines[j]) || /^\d{1,3}( \d{3})+$/.test(lines[j])) { nums.push({ money: Number(lines[j].replace(/\D/g, "")) }); continue; }
      for (const [, v, star] of lines[j].matchAll(/(\d+)(\*?)/g)) nums.push({ v: Number(v), star: !!star });
    }
    const money = nums.filter((n) => "money" in n);
    const vals = nums.filter((n) => "v" in n);
    if (vals.length < 15) continue;
    out.set(Number(pid[1]), {
      name, shirt,
      value: money[0]?.money ?? null, salary: money[1]?.money ?? null,
      age: vals[0].v, birthSeason: vals[1].v,
      skills: SKILLS.map((label, k) => {
        const n = vals[2 + k];
        return { label, value: Math.min(10, n.v), max: !NEVER_MAX.has(label) && !n.star };
      }),
    });
  }
  return out;
}

const BALL = '<svg viewBox="0 0 16 16" class="ball"><circle cx="8" cy="8" r="7"/><path d="M8 4.6 11.2 6.9 10 10.6H6L4.8 6.9Z"/></svg>';
const SHIRT = (n) => `<svg viewBox="0 0 100 100" class="jersey" aria-hidden="true">
  <path d="M34 10 12 22l8 20 10-5v53h40V37l10 5 8-20-22-12c-2 8-8 12-16 12s-14-4-16-12Z"/>
  <text x="50" y="72" text-anchor="middle">${esc(n ?? "")}</text></svg>`;

function renderCard(p) {
  const s = state.skills?.get(p.id);
  const info = [
    ["Ålder", s?.age ?? p.age],
    ["Födelsesäsong", s?.birthSeason],
    ["Nationalitet", flag(p.country)],
    ["Värde", money(s?.value ?? p.value)],
    ["Lön", money(s?.salary ?? p.salary)],
    ["Bollar totalt", s ? s.skills.filter((k) => !NEVER_MAX.has(k.label)).reduce((a, k) => a + k.value, 0) : null],
  ].filter(([, v]) => v != null && v !== "");
  const skills = s
    ? s.skills.map((k) => `
      <div class="skill">
        <span class="sk-name">${esc(k.label)}</span>
        <span class="balls" aria-label="${k.value} av 10">${Array.from({ length: 10 }, (_, i) =>
          BALL.replace('class="ball"', `class="ball${i < k.value ? " on" : ""}"`)).join("")}</span>
        <span class="sk-val${k.max ? " max" : ""}" title="${k.max ? "Maxat" : "Kan tränas vidare"}">${k.value}</span>
      </div>`).join("")
    : '<p class="muted">Attribut saknas för den här spelaren.</p>';
  return `<div class="pcard">
    <div class="pcard-head"><span>${esc(p.shirtNo ?? "")}. ${esc(p.name)}</span><span class="pid">id: ${esc(p.id)}</span></div>
    <div class="pcard-body">
      <div class="pcard-info">
        ${SHIRT(p.shirtNo)}
        <dl>${info.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      </div>
      <div class="pcard-skills">${skills}</div>
    </div>
  </div>`;
}

/* ---------- Truppen ---------- */
function renderPlayers() {
  const q = state.query.toLowerCase();
  const rows = state.players
    .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.country ?? "").toLowerCase().includes(q))
    .sort((a, b) => {
      const x = a[state.sortKey], y = b[state.sortKey];
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y, "sv") : x - y) * state.sortDir;
    });
  $("#players tbody").innerHTML = rows.map((p) => {
    const open = state.open === p.id;
    return `
    <tr class="${open ? "is-open" : ""}">
      <td class="num shirt">${esc(p.shirtNo ?? "")}</td>
      <td><button class="pname" data-pid="${esc(p.id)}" aria-expanded="${open}">${esc(p.name)}</button>${
        p.injuryWeeks > 0 ? `<span class="ptag">Skadad ${esc(p.injuryWeeks)} v</span>` : ""}</td>
      <td class="num">${esc(p.age ?? "–")}</td>
      <td>${esc(flag(p.country))}</td>
      <td class="num">${esc(money(p.value))}</td>
      <td class="num">${esc(money(p.salary))}</td>
    </tr>${open ? `<tr class="card-row"><td colspan="6">${renderCard(p)}</td></tr>` : ""}`;
  }).join("");
  $("#player-count").textContent = rows.length === state.players.length ? `${rows.length} spelare` : `${rows.length} av ${state.players.length} spelare`;
  document.querySelectorAll("#players th").forEach((th) => {
    th.setAttribute("aria-sort", th.dataset.key === state.sortKey ? (state.sortDir > 0 ? "ascending" : "descending") : "none");
  });
}

function setupTable() {
  document.querySelectorAll("#players th").forEach((th) =>
    th.addEventListener("click", () => {
      const k = th.dataset.key;
      state.sortDir = state.sortKey === k ? -state.sortDir : (["name", "country", "shirtNo"].includes(k) ? 1 : -1);
      state.sortKey = k;
      renderPlayers();
    }));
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

  const last = playedAsc.slice(-12);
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
