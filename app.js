// Läser JSON-filerna i data/ (skapade av scripts/fetch.mjs) och ritar upp sidan.
const MZ = "https://www.managerzone.com";
const VIEWS = ["start", "truppen", "resultat", "statistik"];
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
  state.mstats = await getJSON("match_stats.json", {});
  state.leagueAll = await getJSON("league_all.json", null);
  state.skills = parseSkills(await getText("spelare.txt"));
  state.purchase = parsePurchase(await getText("vid_kop.txt"));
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

  Object.assign(state, { players, currency: team.currency ?? "", team, minAge, positions: config.positions ?? {}, smGold: config.sm_gold ?? 0, retiring: config.retiring ?? [], seasonTitle: config.season_title, mvp: config.mvp ?? null });
  state.season = seasonPlayers(playedAsc, team.teamId ?? config.team_id);
  const data = { team, players, playedAsc, upcoming };

  renderChrome(team);
  renderStart(data);
  renderResults(data);
  // Spelarkortet: växla mellan "Nu" och "Vid köp" (bara en klass på kortet, inget ritas om).
  $("#squad").addEventListener("click", (e) => {
    const btn = e.target.closest(".pt-view button");
    if (!btn) return;
    const tile = btn.closest(".ptile");
    tile.classList.toggle("show-buy", btn.dataset.view === "buy");
    tile.querySelectorAll(".pt-view button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
  });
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
  $("#head-meta").textContent = state.seasonTitle ?? (view === "start" ? state.headMeta : state.team.series ?? "");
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
// Assist: en boll som passas iväg (boll till vänster, pil åt höger), centrerad i rutan.
const ASSIST_ICON = '<svg viewBox="0 0 16 16" class="ico-ast" aria-label="assist"><circle cx="4" cy="8" r="2.6"/><path d="M8 8h6M11.4 5.4 14 8l-2.6 2.6" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const GOAL_ICON = '<svg viewBox="0 0 16 16" class="ico-goal" aria-label="mål"><circle cx="8" cy="8" r="6.6"/><path d="M8 5.2 10.7 7.1 9.7 10.2H6.3L5.3 7.1Z"/></svg>';
const card = (c) => `<span class="ico-card ${c}" aria-label="${c === "red" ? "rött kort" : "gult kort"}"></span>`;

function renderMatchDetail(m) {
  const d = state.details[m.id];
  const ourId = state.team.teamId;
  const teams = [...d.teams].sort((a, b) => (a.field === "home" ? -1 : 1) - (b.field === "home" ? -1 : 1));
  const [home, away] = teams;
  const RESULT = { V: "Vinst", O: "Oavgjort", F: "Förlust" };
  // Målskyttar markeras i spelarlistan: grön rad, orange tröjnummer och en bricka med antal mål.
  const ms = state.mstats?.[m.id];
  const pst = (p) => ms?.players?.[String(p.id)];
  const isBest = (t, p) => ms && String(ms.best?.[String(t.id)]) === String(p.id);
  const lineup = (t) => [...t.players].sort((a, b) => a.shirt - b.shirt).map((p) => `
    <li class="${p.goals ? "scored" : ""}${isBest(t, p) ? " best" : ""}"><span class="no">${esc(p.shirt)}</span><span class="nm">${esc(p.name)}${
      isBest(t, p) ? '<em class="star" title="Matchens spelare enligt ManagerZone">★</em>' : ""}${
      p.own ? '<em class="og">självmål</em>' : ""}</span><span class="ic">${
      p.goals ? `<span class="gpill" aria-label="${p.goals} mål">${GOAL_ICON}${p.goals}</span>` : ""}${
      pst(p)?.assists ? `<span class="apill" title="${pst(p).assists} målgivande passning${pst(p).assists > 1 ? "ar" : ""}">${ASSIST_ICON}${pst(p).assists}</span>` : ""}${
      p.yellow ? card("yellow").repeat(p.yellow) : ""}${p.red ? card("red") : ""}</span></li>`).join("");
  const col = (t) => `
    <div class="mcol${t.id === ourId ? " ours" : ""}">
      <div class="mcol-head"><span class="mcol-name">${esc(t.name)}</span><span class="mcol-field">${t.field === "home" ? "Hemma" : "Borta"}</span></div>
      <div class="mcol-body">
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
    <div class="mcols">${col(home)}${col(away)}</div>
    ${ms ? matchStatsBlock(ms, home, away, ourId, d) : ""}
  </div>`;
}

// Motståndarens färg i staplarna: tröjfärgen från statistikfilen. Är den för lik vår gröna eller för ljus
// mot den krämvita bakgrunden prövas tröjans andra färg, annars blir det blått.
const OPP_FALLBACK = "#3f7fbf";
function opponentColor(t) {
  const rgb = (h) => (/^[0-9a-f]{6}$/i.test(h ?? "") ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null);
  const ours = rgb("0b6e4f");
  const ok = (c) => {
    if (!c) return false;
    const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
    const dist = Math.hypot(c[0] - ours[0], c[1] - ours[1], c[2] - ours[2]);
    return lum < 0.78 && dist > 110;
  };
  for (const h of [t?.shirt, t?.shirt2]) if (ok(rgb(h))) return `#${h}`;
  return OPP_FALLBACK;
}

// Lagstatistik (staplar) och händelser (tidslinje) från matchviewerns statistikfil.
function matchStatsBlock(ms, home, away, ourId, d) {
  const H = ms.teams[String(home.id)], A = ms.teams[String(away.id)];
  if (!H || !A) return "";
  const km = (v) => (v / 1000).toFixed(1).replace(".", ",");
  const rows = [
    ["Bollinnehav", H.possession, A.possession, "%"],
    ["Skott på mål", H.shotsOnGoal, A.shotsOnGoal],
    ["Skott utanför", H.shotsWide, A.shotsWide],
    ["Räddningar", H.saves, A.saves],
    ["Lyckade passningar", H.goodPasses, A.goodPasses],
    ["Bortslarvade passningar", H.interceptedPasses, A.interceptedPasses],
    ["Vunna tacklingar", H.tacklesWon, A.tacklesWon],
    ["Frisparkar", H.freekicks, A.freekicks],
    ["Löpt sträcka", km(H.distance), km(A.distance), " km", H.distance, A.distance],
  ];
  const side = (t) => (t.id === ourId ? "ours" : "them");
  const them = home.id === ourId ? A : H;
  const bars = rows.map(([label, h, a, unit = "", hn = h, an = a]) => {
    // Stapeln delas efter värdena (flex-grow). En sida med 0 ritas inte, 0–0 blir en neutral stapel.
    const seg = (t, v) => (v > 0 ? `<i class="${side(t)}" style="flex-grow:${v}"></i>` : "");
    const bar = hn + an > 0 ? seg(home, hn) + seg(away, an) : '<i class="none" style="flex-grow:1"></i>';
    return `<li><span class="sv${hn > an ? " lead" : ""}">${h}${unit}</span><span class="sl">${label}</span><span class="sv r${an > hn ? " lead" : ""}">${a}${unit}</span>
      <span class="sbar">${bar}</span></li>`;
  }).join("");
  const names = new Map(d.teams.flatMap((t) => t.players.map((p) => [String(p.id), p.name])));
  const name = (pid) => esc(names.get(String(pid)) ?? "–");
  const TACTIC = { offensive: "offensivt spel", defensive: "defensivt spel", normal: "normalt spel", shortpass: "kortpassningar",
    longball: "långbollar", wings: "kantspel", counter: "kontringar", passing: "passningsspel" };
  let hg = 0, ag = 0;
  const ev = ms.events.map((e) => {
    const isHome = String(e.team) === String(home.id);
    let txt;
    if (e.type === "goal") { isHome ? hg++ : ag++; txt = `<b>${hg}–${ag}</b> ${name(e.pid)}${e.assist ? ` <small>(${name(e.assist)})</small>` : ""}`; }
    else if (e.type === "sub") txt = `<span class="subio"><span class="in" title="In"><i aria-label="in">▲</i>${name(e.pid)}</span><span class="out" title="Ut"><i aria-label="ut">▼</i>${name(e.out)}</span></span>`;
    else txt = `<small>Byter till ${esc(TACTIC[e.setting] ?? e.setting)}</small>`;
    return `<li class="${isHome ? "h" : "a"} ${e.type}${String(e.team) === String(ourId) ? " ours" : ""}"><span class="tmin">${e.min}'</span><span class="ttxt">${txt}</span></li>`;
  }).join("");
  return `<div class="mstats" style="--them:${opponentColor(them)}">
    <div class="mpanel"><div class="mlabel">Matchstatistik</div>
      <div class="skey"><span class="${side(home)}"><i></i>${esc(home.name)}</span><span class="${side(away)}">${esc(away.name)}<i></i></span></div><ul class="sbars">${bars}</ul></div>
    <div class="mpanel"><div class="mlabel">Händelser</div><ol class="tline">${ev}</ol></div>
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
      const r = map.get(p.id) ?? { id: p.id, name: p.name, shirt: p.shirt, apps: 0, goals: 0, yellow: 0, red: 0,
        assists: 0, passes: 0, lost: 0, saves: 0, gk: false, clean: 0, ga: 0 };
      r.apps++; r.goals += p.goals; r.yellow += p.yellow; r.red += p.red;
      const x = state.mstats?.[m.id]?.players?.[String(p.id)];
      if (x) {
        r.assists += x.assists; r.passes += x.passes; r.lost += x.lost; r.saves += x.saves;
        // Målvakt som var med på planen: startade (de elva första i matchdatan är startelvan)
        // eller gjorde något efter ett inhopp. Bänkmålvakter räknas inte.
        const started = us.players.indexOf(p) < 11;
        if (x.gk && (started || x.passes + x.lost + x.saves > 0)) {
          r.gk = true;
          const them = d.teams.find((t) => t.id !== us.id);
          if (them && them.goals === 0) r.clean++;
          r.ga += them?.goals ?? 0;
        }
      }
      map.set(p.id, r);
    }
  }
  return map;
}

const empty = (t) => `<li class="empty">${esc(t)}</li>`;
// Nyckeltalsrutor (samma utseende på Start, Truppen, Resultat och Statistik).
const factTiles = (list) => list.map(([v, l]) => `<div class="fact"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");

const TROPHY = '<svg class="trophy" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v4a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 3.4M17 6h2.5a2.5 2.5 0 0 1-2.6 3.4"/><path d="M12 13v4M8.5 20h7M9.5 17h5v3h-5z"/></svg>';
const mvpPlayer = () => (state.mvp ? state.players.find((p) => p.shirtNo === state.mvp.shirt) ?? null : null);

/* ---------- Start ---------- */
function renderStart({ players, playedAsc, upcoming }) {
  const s = seasonStats(playedAsc);
  const stats = [
    [s.n, "Spelade matcher"],
    [`${s.V}-${s.O}-${s.F}`, "Vinst-oavgjort-förlust"],
    [`${s.gf}–${s.ga}`, "Målskillnad"],
    [s.points, "Poäng"],
  ];
  $("#summary").innerHTML = factTiles(stats);

  // Säsongens MVP (config.json "mvp": tröjnummer och motivering)
  const mvp = mvpPlayer();
  $("#mvp-row").hidden = !mvp;
  if (mvp) {
    const r = state.season?.get(mvp.id);
    $("#mvp-row").innerHTML = `<li class="mrow static"><span class="round">${TROPHY}</span>
      <span class="mvp-main"><b>Säsongens MVP: ${esc(mvp.shirtNo)}. ${esc(mvp.name)}</b>
      <small>${r ? `${esc(r.apps)} matcher i Allsvenskan · ` : ""}${esc(state.mvp.text ?? "")}</small></span></li>`;
  }

  const last = playedAsc.at(-1);
  $("#last-match").innerHTML = last ? matchItem(last, false, "s") : empty("Inga spelade seriematcher än.");
  $("#next-match").innerHTML = upcoming[0] ? matchItem(upcoming[0], true)
    : empty(playedAsc.length ? "Säsongen är slut – alla omgångar är spelade." : "Ingen kommande seriematch i listan.");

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
  const rec = (list) => { const c = { V: 0, O: 0, F: 0 }; list.forEach((m) => c[m.result]++); return `${c.V}-${c.O}-${c.F}`; };
  const crowd = playedAsc.filter((m) => m.home).map((m) => state.details?.[m.id]?.spectators).filter((x) => x > 0);
  $("#results-facts").innerHTML = factTiles([
    [rec(playedAsc.filter((m) => m.home)), "Hemma, vinst-oavgjort-förlust"],
    [rec(playedAsc.filter((m) => !m.home)), "Borta, vinst-oavgjort-förlust"],
    [crowd.length ? Math.round(crowd.reduce((a, b) => a + b, 0) / crowd.length).toLocaleString("sv-SE") : "–", "Publik per hemmamatch"],
    [state.smGold, "Antal vunna SM-guld"],
  ]);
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

// Läser data/vid_kop.txt: hur spelare såg ut när de köptes. Samma format som spelare.txt men utan
// länk, så varje block är tröjnummer, namn, värde, lön och sedan ålder, födelsesäsong och 13 attribut,
// och eventuellt en rad "Köpt för <pris> SEK".
// Kopplas till dagens spelare via namnet (tröjnumret kan ha ändrats sedan köpet).
function parsePurchase(text) {
  const out = new Map();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i + 4 < lines.length; i++) {
    if (!/^\d{1,3}$/.test(lines[i]) || /\d/.test(lines[i + 1])) continue;
    const money = (l) => Number(l.replace(/\D/g, ""));
    const vals = [...lines[i + 4].matchAll(/\d+/g)].map((m) => Number(m[0]));
    if (vals.length < 15) continue;
    const skills = SKILLS.map((label, k) => ({ label, value: Math.min(10, vals[2 + k]), max: null }));
    out.set(lines[i + 1].toLowerCase(), {
      shirt: Number(lines[i]), value: money(lines[i + 2]), salary: money(lines[i + 3]), age: vals[0], skills,
      total: skills.filter((k) => !NEVER_MAX.has(k.label)).reduce((a, k) => a + k.value, 0),
      // Valfri rad efter attributen: "Köpt för 5 387 575 SEK".
      price: /^köpt för/i.test(lines[i + 5] ?? "") ? money(lines[i + 5]) : null,
    });
    i += 4;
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
  const hasStats = Object.keys(state.mstats ?? {}).length > 0;
  // Målvakter: räddningsprocent = räddningar / (räddningar + insläppta mål) i matcherna de spelade.
  if (r?.gk) {
    const shots = r.saves + r.ga;
    return `<span>Allsvenskan <b>${r.apps}</b> matcher · <b>${shots ? Math.round((100 * r.saves) / shots) : 0} %</b> räddningar</span>`;
  }
  return `<span>Allsvenskan <b>${r?.apps ?? 0}</b> matcher · <b>${r?.goals ?? 0}</b> mål${hasStats ? ` · <b>${r?.assists ?? 0}</b> assist` : ""}</span>`;
}

function skillRows(s) {
  if (!s) return '<p class="sk-missing">Attribut saknas för den här spelaren.</p>';
  return s.skills.map((k) => `<div class="skill" title="${esc(`${k.label}: ${k.value}`)}">
      <span class="sk-name">${esc(CARD_SHORT[k.label] ?? k.label)}</span><span class="balls" role="img" aria-label="${esc(`${k.label} ${k.value}`)}">${BALL.repeat(k.value)}</span><span class="sk-val">${k.value}</span></div>`).join("");
}

function playerTile(p) {
  const s = state.skills.get(p.id);
  const buy = state.purchase?.get(String(p.name).toLowerCase());
  const cur = state.currency ? " " + state.currency : "";
  // Pensioneras efter säsongen (config.json "retiring", tröjnummer): liten röd flik ovanför numret.
  const retiring = state.retiring.includes(p.shirtNo)
    ? '<span class="pt-retire" title="Pensioneras efter säsongen" aria-label="Pensioneras efter säsongen">P</span>' : "";
  const mvp = mvpPlayer()?.id === p.id
    ? '<span class="pt-mvp" title="Säsongens MVP">MVP</span>' : "";
  return `<article class="ptile${mvp ? " is-mvp" : ""}${buy ? " has-buy" : ""}">${retiring}${mvp}
    <header class="pt-head">
      <span class="pt-no">${esc(p.shirtNo ?? "")}</span>
      <div class="pt-name">
        <b title="${esc(p.name)}">${esc(p.name)}</b>
        <small class="v-now">${flagIcon(p.country)}${esc(p.age ?? "–")} år · ${esc(p.value != null ? compact(p.value) + cur : "–")}${
          p.injuryWeeks > 0 ? `<span class="ptag">Skadad ${esc(p.injuryWeeks)} v</span>` : ""}</small>
        ${buy ? `<small class="v-buy">${flagIcon(p.country)}${esc(buy.age)} år · ${esc(compact(buy.value) + cur)}</small>` : ""}
      </div>
      ${s ? `<span class="pt-total v-now" title="Färdighetsbollar (utan Rutin och Form)">${s.total}</span>` : ""}
      ${buy ? `<span class="pt-total v-buy" title="Färdighetsbollar vid köpet (utan Rutin och Form)">${buy.total}${
        s && s.total > buy.total ? `<em class="pt-gain" title="Färdighetsbollar som tillkommit sedan köpet">+${s.total - buy.total}</em>` : ""}</span>` : ""}
    </header>
    <div class="pt-skills v-now">${skillRows(s)}</div>
    ${buy ? `<div class="pt-skills v-buy">${skillRows(buy)}</div>` : ""}
    <footer class="pt-foot">
      <span class="pt-footrow"><span class="v-now">Lön <b>${esc(money(p.salary))}</b></span>${buy ? `<span class="v-buy">${buy.price != null ? `Inköpspris <b>${esc(money(buy.price))}</b>` : `Lön vid köp <b>${esc(money(buy.salary))}</b>`}</span>
        <span class="pt-view" role="group" aria-label="Visa"><button type="button" data-view="now" aria-pressed="true">Nu</button><button type="button" data-view="buy" aria-pressed="false">Vid köp</button></span>` : ""}</span>
      <span class="v-now">${seasonLine(p).replace(/^<span>|<\/span>$/g, "")}</span>
      ${buy ? `<span class="v-buy">Köpt som ${esc(buy.age)}-åring${buy.shirt !== p.shirtNo ? ` · bar nummer <b>${esc(buy.shirt)}</b>` : ""}</span>` : ""}
    </footer>
  </article>`;
}

function renderPlayers() {
  const shown = [...state.players].sort((a, b) => (a.shirtNo ?? 999) - (b.shirtNo ?? 999));
  const roleOf = (p) => ROLES.find(([key]) => (state.positions[key] ?? []).includes(p.shirtNo))?.[0] ?? "other";
  const groups = [...ROLES, ["other", "Övriga"]]
    // Ordningen i config.json → positions styr ordningen inom rollen; "Övriga" sorteras efter tröjnummer.
    .map(([key, title]) => {
      const order = state.positions[key] ?? [];
      const list = shown.filter((p) => roleOf(p) === key);
      return [title, key === "other" ? list : list.sort((a, b) => order.indexOf(a.shirtNo) - order.indexOf(b.shirtNo))];
    })
    .filter(([, list]) => list.length);
  const sum = (k) => state.players.reduce((a, p) => a + (p[k] ?? 0), 0);
  const ages = state.players.map((p) => p.age).filter((a) => a != null);
  const cur = state.currency ? " " + state.currency : "";
  $("#squad-facts").innerHTML = factTiles([
    [state.players.length, "Spelare"],
    [ages.length ? (ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1).replace(".", ",") : "–", "Snittålder"],
    [compact(sum("value")) + cur, "Truppens värde"],
    [compact(sum("salary")) + cur, "Total lön"],
    [new Set(state.players.map((p) => p.country).filter(Boolean)).size, "Nationaliteter"],
  ]);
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
  // Egen tryckhantering: på Android kan ett tryck under pågående scroll
  // (eller när adressraden ändras) sväljas utan att länken klickas.
  const nav = document.querySelector(".nav");
  let start = null, handledAt = 0;
  nav.addEventListener("pointerdown", (e) => {
    start = e.pointerType === "mouse" ? null : { x: e.clientX, y: e.clientY, a: e.target.closest("a[data-view]") };
  });
  nav.addEventListener("pointercancel", () => (start = null));
  nav.addEventListener("pointerup", (e) => {
    const s = start; start = null;
    if (!s || !s.a || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) return;
    handledAt = Date.now();
    if (location.hash.slice(1) !== s.a.dataset.view) location.hash = s.a.dataset.view;
    else window.scrollTo(0, 0);
  });
  nav.addEventListener("click", (e) => {
    if (Date.now() - handledAt < 500) e.preventDefault();
  });
  show();
}

/* ---------- Statistik ---------- */
// Serietabell för alla lag i serien (data/league_all.json, se scripts/league_table.mjs).
// Sortering: poäng, målskillnad, gjorda mål, namn.
function leagueTable(all) {
  const teams = new Map();
  const team = (t) => teams.get(t.id) ?? teams.set(t.id, { id: t.id, name: t.name, played: 0, gf: 0, ga: 0, pts: 0 }).get(t.id);
  const add = (t, gf, ga) => { t.played++; t.gf += gf; t.ga += ga; t.pts += gf > ga ? 3 : gf === ga ? 1 : 0; };
  for (const m of Object.values(all?.matches ?? {}).filter((m) => m.played)) {
    add(team(m.home), m.hg, m.ag);
    add(team(m.away), m.ag, m.hg);
  }
  return [...teams.values()].map((t) => ({ ...t, gd: t.gf - t.ga }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.name.localeCompare(b.name, "sv"));
}

function leagueBoard(table) {
  const own = Number(state.team.teamId);
  const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
  // Zoner (index från 0): 1 guld, 2–3 cupplats, 8–9 kval, 10–12 nedflyttning.
  // "line-*" ritar gränslinjen under raden.
  const zone = (i) => (i === 0 ? "z-gold line-gold" : i === 1 ? "z-cup" : i === 2 ? "z-cup line-cup"
    : i === 6 ? "line-kval" : i === 7 ? "z-kval" : i === 8 ? "z-kval line-down" : i >= 9 ? "z-down" : "");
  const rows = table.map((r, i) => `<li class="${r.id === own ? "own " : ""}${zone(i)}"><span class="no">${i + 1}</span>
    <span class="nm" title="${esc(r.name)}">${esc(r.name)}</span><span>${r.played}</span><span>${sign(r.gd)}</span><b>${r.pts}</b></li>`).join("");
  return `<div class="board league"><h3>Serietabell</h3><ol>${table.length
    ? `<li class="lhead"><span></span><span></span><span>S</span><span>+/−</span><span>P</span></li>${rows}`
    : '<li class="muted">Tabellen hämtas vid nästa datauppdatering.</li>'}</ol></div>`;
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
  $("#facts").innerHTML = factTiles(facts);

  const rows = [...(state.season?.values() ?? [])];
  const top = (key, n = 8) => rows.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key] || b.apps - a.apps || a.shirt - b.shirt).slice(0, n);
  // Rubrikraden gör att första spelarraden hamnar i höjd med serietabellens första lag.
  const board = (title, head, list, val) => `<div class="board"><h3>${esc(title)}</h3><ol>${
    list.length ? `<li class="lhead"><span></span><span></span><span>${head}</span></li>` : ""}${
    list.map((r) => `<li><span class="no">${esc(r.shirt)}</span><span class="nm">${esc(r.name)}</span><b>${val(r)}</b></li>`).join("")
    || '<li class="muted">Ingen data än.</li>'}</ol></div>`;
  const cardsList = rows.filter((r) => r.yellow || r.red).sort((a, b) => (b.red * 3 + b.yellow) - (a.red * 3 + a.yellow)).slice(0, 8);
  $("#boards").innerHTML =
    board("Skytteliga", "Mål", top("goals"), (r) => r.goals) +
    leagueBoard(leagueTable(state.leagueAll)) +
    board("Kort", "Kort", cardsList, (r) => `${r.yellow ? card("yellow") + r.yellow : ""}${r.red ? " " + card("red") + r.red : ""}`) +
    board("Assistliga", "Assist", top("assists"), (r) => r.assists) +
    board("Poängliga", "M+A", rows.map((r) => ({ ...r, pts: r.goals + r.assists })).filter((r) => r.pts)
      .sort((a, b) => b.pts - a.pts || b.goals - a.goals).slice(0, 8), (r) => `${r.pts} <small class="muted">${r.goals}+${r.assists}</small>`) +
    board("Passningssäkerhet", "%", rows.filter((r) => !r.gk && r.passes + r.lost >= 20)
      .map((r) => ({ ...r, pp: (100 * r.passes) / (r.passes + r.lost) })).sort((a, b) => b.pp - a.pp).slice(0, 8), (r) => `${Math.round(r.pp)} %`);

  const css = getComputedStyle(document.documentElement);
  const c = (v) => css.getPropertyValue(v).trim();
  Chart.defaults.color = c("--muted");
  Chart.defaults.borderColor = c("--line");
  Chart.defaults.font.family = "system-ui, sans-serif";
  const green = c("--win"), orange = c("--orange");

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
