// Läser JSON-filerna i data/ (skapade av scripts/fetch.mjs) och ritar upp sidan.
const MZ = "https://www.managerzone.com";
const state = { players: [], sortKey: "shirtNo", sortDir: 1, query: "", currency: "", subtitle: "" };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nf = new Intl.NumberFormat("sv-SE");
const money = (v) => (v == null ? "–" : `${nf.format(v)}${state.currency ? " " + state.currency : ""}`);
const compact = (v) => new Intl.NumberFormat("sv-SE", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const fmtDate = (d) => {
  if (!d) return "";
  const dt = new Date(d.replace(" ", "T"));
  return isNaN(dt) ? d : dt.toLocaleDateString("sv-SE", { weekday: "short", day: "numeric", month: "short" }) +
    " " + dt.toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
};
const shortDate = (d) => {
  const dt = new Date(String(d).replace(" ", "T"));
  return isNaN(dt) ? "" : dt.toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
};
const flag = (cc) => (cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) + " " : "") + (cc ?? "");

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
  const minAge = config.min_age ?? 0;
  const type = config.match_type ?? "league";
  const seasonStart = config.season_start || "";

  // Seniortrupp: bara spelare som är minst min_age år.
  const players = allPlayers.filter((p) => (p.age ?? 0) >= minAge);

  // Ligamatcher denna säsong: från arkivet (league.json), annars från senaste listan.
  const pool = (league ?? [...allMatches.played, ...allMatches.upcoming])
    .filter((m) => m.type === type && (!seasonStart || String(m.date) >= seasonStart));
  const matches = {
    played: pool.filter((m) => m.result).sort((a, b) => String(b.date).localeCompare(String(a.date))),
    upcoming: pool.filter((m) => !m.result).sort((a, b) => String(a.date).localeCompare(String(b.date))),
  };

  state.players = players;
  state.currency = team.currency ?? "";
  state.subtitle = [minAge ? `Seniortrupp (${minAge}+ år)` : null, team.series].filter(Boolean).join(" · ");

  renderHeader(team, players, matches);
  renderPlayers();
  if (team.series) {
    $("#played-title").textContent = `${team.series} – spelade`;
    $("#upcoming-title").textContent = `${team.series} – kommande`;
  }
  renderMatches(matches);
  setupTabs(() => renderCharts(players, matches, history));
  setupTable();
}

function renderHeader(team, players, matches) {
  document.title = `${team.name ?? "Mitt lag"} – ManagerZone`;
  $("#team-name").textContent = team.name ?? "Mitt lag";
  $("#meta").textContent = ["ManagerZone · Fotboll", state.subtitle, team.country && flag(team.country)]
    .filter(Boolean).join(" · ");

  const total = players.reduce((s, p) => s + (p.value ?? 0), 0);
  const ages = players.map((p) => p.age).filter((a) => a != null);
  const last5 = (matches.played ?? []).slice(0, 5).map((m) => m.result ?? "–").join(" ");
  const kpis = [
    ["Spelare", players.length],
    ["Truppvärde", compact(total) + (state.currency ? " " + state.currency : "")],
    ["Snittålder", ages.length ? (ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1) : "–"],
    ["Ranking", team.rank ?? "–"],
    ["Form (senaste 5)", last5 || "–"],
  ];
  $("#kpis").innerHTML = kpis.map(([l, v]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");

  if (team.source === "fixtures") {
    const n = $("#notice");
    n.hidden = false;
    n.textContent = "Visar exempeldata. Kör GitHub Action-flödet ”Uppdatera MZ-data” för att hämta lagets riktiga data.";
  }
  const updated = team.updated ? new Date(team.updated).toLocaleString("sv-SE") : "okänt";
  $("#footer").innerHTML = `Senast uppdaterad ${esc(updated)} · Data från <a href="${MZ}/?p=team&tid=${esc(team.teamId)}">ManagerZone</a>`;
}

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
  $("#players tbody").innerHTML = rows.map((p) => `
    <tr>
      <td class="num">${esc(p.shirtNo ?? "")}</td>
      <td><a href="${MZ}/?p=players&pid=${esc(p.id)}" target="_blank" rel="noopener" style="color:inherit">${esc(p.name)}</a>${
        p.junior ? '<span class="tag">Junior</span>' : ""}${p.injuryWeeks > 0 ? `<span class="tag inj">Skadad ${esc(p.injuryWeeks)} v</span>` : ""}</td>
      <td class="num">${esc(p.age ?? "–")}</td>
      <td>${esc(flag(p.country))}</td>
      <td class="num">${esc(money(p.value))}</td>
      <td class="num">${esc(money(p.salary))}</td>
    </tr>`).join("");
  $("#player-count").textContent = `${rows.length} av ${state.players.length} spelare`;
  document.querySelectorAll("#players th").forEach((th) => {
    th.setAttribute("aria-sort", th.dataset.key === state.sortKey ? (state.sortDir > 0 ? "ascending" : "descending") : "none");
  });
}

function setupTable() {
  document.querySelectorAll("#players th").forEach((th) =>
    th.addEventListener("click", () => {
      const k = th.dataset.key;
      state.sortDir = state.sortKey === k ? -state.sortDir : (k === "name" || k === "country" || k === "shirtNo" ? 1 : -1);
      state.sortKey = k;
      renderPlayers();
    }));
  $("#search").addEventListener("input", (e) => { state.query = e.target.value; renderPlayers(); });
}

function matchItem(m, upcoming) {
  const score = upcoming ? shortDate(m.date) : `${m.goalsFor ?? "–"}–${m.goalsAgainst ?? "–"}`;
  const badge = upcoming ? `<span class="badge next">${m.home ? "H" : "B"}</span>` : `<span class="badge ${esc(m.result)}">${esc(m.result ?? "?")}</span>`;
  return `<li><a href="${MZ}/?p=match&sub=result&mid=${esc(m.id)}" target="_blank" rel="noopener">
    ${badge}
    <div><div class="opp">${m.home ? "" : "@ "}${esc(m.opponent)}</div>
    <div class="sub">${esc(fmtDate(m.date))} · ${esc(m.typeName ?? "")}</div></div>
    <span class="score">${esc(score)}</span></a></li>`;
}

function renderMatches({ played = [], upcoming = [] }) {
  $("#played").innerHTML = played.map((m) => matchItem(m, false)).join("") || '<li class="muted">Inga spelade ligamatcher sparade än.</li>';
  $("#upcoming").innerHTML = upcoming.map((m) => matchItem(m, true)).join("") || '<li class="muted">Inga kommande ligamatcher i listan.</li>';
}

function setupTabs(onStats) {
  let drawn = false;
  const tabs = document.querySelectorAll(".tabs button");
  const show = (id) => {
    tabs.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
    document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== id));
    if (id === "statistik" && !drawn && window.Chart) { drawn = true; onStats(); }
    history.replaceState(null, "", `#${id}`);
  };
  tabs.forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  const initial = location.hash.slice(1);
  show(["trupp", "matcher", "statistik"].includes(initial) ? initial : "trupp");
}

function renderCharts(players, matches, history) {
  const css = getComputedStyle(document.documentElement);
  const c = (v) => css.getPropertyValue(v).trim();
  Chart.defaults.color = c("--muted");
  Chart.defaults.borderColor = c("--line");
  Chart.defaults.font.family = "system-ui, sans-serif";
  const accent = c("--accent");

  if (history.length < 2) {
    $("#chart-value").closest(".card").querySelector("figcaption").insertAdjacentHTML("beforeend",
      ' <span class="muted" style="font-weight:400">– fylls på med en punkt per dag</span>');
  }
  new Chart($("#chart-value"), {
    type: "line",
    data: {
      labels: history.map((h) => h.date),
      datasets: [{ label: "Truppvärde", data: history.map((h) => h.totalValue), borderColor: accent,
        backgroundColor: accent + "22", fill: true, tension: .25, pointRadius: history.length > 30 ? 0 : 3 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (x) => money(x.parsed.y) } } },
      scales: { y: { ticks: { callback: (v) => compact(v) } } },
    },
  });

  const agesList = players.map((p) => p.age).filter((a) => a != null);
  const minA = Math.min(...agesList), maxA = Math.max(...agesList);
  const buckets = agesList.length ? Array.from({ length: maxA - minA + 1 }, (_, i) => String(minA + i)) : [];
  const counts = buckets.map((a) => agesList.filter((x) => String(x) === a).length);
  new Chart($("#chart-age"), {
    type: "bar",
    data: { labels: buckets, datasets: [{ label: "Spelare", data: counts, backgroundColor: c("--accent-2"), borderRadius: 4, maxBarThickness: 48 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { precision: 0 } } } },
  });

  const last = (matches.played ?? []).filter((m) => m.result).slice(0, 10).reverse();
  new Chart($("#chart-form"), {
    type: "bar",
    data: {
      labels: last.map((m) => m.opponent),
      datasets: [
        { label: "Gjorda mål", data: last.map((m) => m.goalsFor), backgroundColor: c("--win"), borderRadius: 4, maxBarThickness: 48 },
        { label: "Insläppta mål", data: last.map((m) => -m.goalsAgainst), backgroundColor: c("--accent-2"), borderRadius: 4, maxBarThickness: 48 },
      ],
    },
    options: {
      maintainAspectRatio: false,
      scales: { x: { stacked: true, ticks: { display: false } }, y: { stacked: true, ticks: { precision: 0, callback: (v) => Math.abs(v) } } },
      plugins: {
        legend: { position: "bottom" },
        tooltip: { callbacks: {
          title: (i) => `${last[i[0].dataIndex].result} mot ${last[i[0].dataIndex].opponent}`,
          label: (x) => `${x.dataset.label}: ${Math.abs(x.parsed.y)}`,
        } },
      },
    },
  });
}

main();
