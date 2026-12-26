"use strict";

const CONCURRENCY = 6;
const REQUEST_TIMEOUT = 30000;
const CACHE_VERSION = 1;
const ACTORS_PER_FILM = 12;

const $ = (id) => document.getElementById(id);

const state = {
  cancelled: false,
  controllers: [],
};

const PROXIES = [
  { name: "allorigins", build: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`, extract: async (r) => r.text() },
  { name: "codetabs", build: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`, extract: async (r) => r.text() },
  { name: "allorigins-json", build: (u) => `https://api.allorigins.win/get?url=${encodeURIComponent(u)}`, extract: async (r) => (await r.json()).contents },
];
let preferredProxy = 0;

async function proxyFetch(url, validate) {
  const order = [...PROXIES.keys()].sort((a, b) =>
    (a === preferredProxy ? -1 : 0) - (b === preferredProxy ? -1 : 0)
  );
  let lastError = null;
  for (const idx of order) {
    const p = PROXIES[idx];
    const ctrl = new AbortController();
    state.controllers.push(ctrl);
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
    try {
      const res = await fetch(p.build(url), { signal: ctrl.signal });
      if (!res.ok) throw new Error(`relais ${p.name} : HTTP ${res.status}`);
      const text = await p.extract(res);
      if (!text || !validate(text)) throw new Error(`relais ${p.name} : réponse invalide`);
      preferredProxy = idx;
      return text;
    } catch (e) {
      lastError = e;
    } finally {
      clearTimeout(timer);
      state.controllers = state.controllers.filter((c) => c !== ctrl);
    }
  }
  throw lastError || new Error("tous les relais ont échoué");
}

function cacheKey(slug) {
  return `lbx_film_v${CACHE_VERSION}_${slug}`;
}

function cacheGet(slug) {
  try {
    const raw = localStorage.getItem(cacheKey(slug));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function cacheSet(slug, film) {
  try {
    localStorage.setItem(cacheKey(slug), JSON.stringify(film));
  } catch {
    /* quota dépassé : on ignore */
  }
}

function isFilmPage(html) {
  return html.includes("application/ld+json");
}

function parseFilmPage(html) {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error("JSON-LD introuvable");
  let raw = m[1];
  raw = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  const d = JSON.parse(raw);
  const yearMatch = html.match(/\/films\/year\/(\d{4})\//);
  let genres = d.genre || [];
  if (typeof genres === "string") genres = [genres];
  const names = (arr) => (Array.isArray(arr) ? arr : arr ? [arr] : []).map((x) => x && x.name).filter(Boolean);
  return {
    name: d.name || null,
    year: yearMatch ? Number(yearMatch[1]) : null,
    genres,
    directors: names(d.director),
    actors: names(d.actor),
    avgRating: d.aggregateRating ? d.aggregateRating.ratingValue : null,
  };
}

async function fetchFilm(slug) {
  const cached = cacheGet(slug);
  if (cached) return cached;
  const html = await proxyFetch(`https://letterboxd.com/film/${slug}/`, isFilmPage);
  const film = parseFilmPage(html);
  cacheSet(slug, film);
  return film;
}

function slugsFromRss(rss) {
  const out = [];
  const seen = new Set();
  const re = /<link>(https:\/\/letterboxd\.com\/[^<]*?\/film\/([^/]+)[^<]*)<\/link>/g;
  let m;
  while ((m = re.exec(rss)) !== null) {
    if (!seen.has(m[2])) {
      seen.add(m[2]);
      out.push(m[2]);
    }
  }
  return out;
}

function slugsFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("CSV vide ou invalide");
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ""));
  const uriCol = header.findIndex((h) => h === "letterboxd uri" || h === "uri" || h === "url");
  if (uriCol === -1) {
    throw new Error(
      'Colonne "Letterboxd URI" introuvable. Utilisez un fichier de l\'export Letterboxd (watched.csv, ratings.csv, diary.csv…).'
    );
  }
  const out = [];
  const seen = new Set();
  for (let i = 1; i < rows.length; i++) {
    const uri = (rows[i][uriCol] || "").trim();
    const m = uri.match(/letterboxd\.com\/(?:.+\/)?film\/([^/]+)/);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  return out;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function runAnalysis(slugs, label, subtitle) {
  state.cancelled = false;
  $("results").classList.add("hidden");
  $("error-card").classList.add("hidden");
  $("progress-card").classList.remove("hidden");
  $("btn-cancel").classList.remove("hidden");
  $("progress-note").classList.add("hidden");
  $("progress-label").textContent = `Récupération des détails des films…`;
  $("progress-count").textContent = `0 / ${slugs.length}`;
  $("progress-fill").style.width = "0%";

  const films = [];
  let done = 0;
  let failures = 0;
  const queue = [...slugs];

  const worker = async () => {
    while (queue.length && !state.cancelled) {
      const slug = queue.shift();
      try {
        films.push(await fetchFilm(slug));
      } catch {
        failures++;
      }
      done++;
      $("progress-count").textContent = `${done} / ${slugs.length}`;
      $("progress-fill").style.width = `${Math.round((done / slugs.length) * 100)}%`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, slugs.length) }, worker));

  $("progress-card").classList.add("hidden");
  $("btn-cancel").classList.add("hidden");

  if (state.cancelled) return;
  if (!films.length) {
    showError(
      "Aucun film n'a pu être récupéré. Les relais CORS gratuits sont peut-être indisponibles — réessayez dans quelques minutes."
    );
    return;
  }

  renderStats(films, label, subtitle, failures);
}

function renderStats(films, label, subtitle, failures) {
  $("results").classList.remove("hidden");
  $("results-title").textContent = label;
  $("results-subtitle").innerHTML = subtitle;

  const actors = new Map();
  const directors = new Map();
  const genres = new Map();
  const ratingBuckets = new Map();
  let yearSum = 0;
  let yearCount = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  for (const f of films) {
    for (const a of f.actors.slice(0, ACTORS_PER_FILM)) actors.set(a, (actors.get(a) || 0) + 1);
    for (const d of f.directors) directors.set(d, (directors.get(d) || 0) + 1);
    for (const g of f.genres) genres.set(g, (genres.get(g) || 0) + 1);
    if (f.year) {
      yearSum += f.year;
      yearCount++;
    }
    if (f.avgRating) {
      ratingSum += f.avgRating;
      ratingCount++;
      const b = Math.round(f.avgRating * 2) / 2;
      ratingBuckets.set(b, (ratingBuckets.get(b) || 0) + 1);
    }
  }

  const avgYear = yearCount ? Math.round(yearSum / yearCount) : null;
  const avgRating = ratingCount ? ratingSum / ratingCount : null;
  const topGenre = [...genres.entries()].sort((a, b) => b[1] - a[1])[0];

  $("stat-films").textContent = films.length;
  $("stat-year").textContent = avgYear ?? "—";
  $("stat-rating").textContent = avgRating ? avgRating.toFixed(2) + " ★" : "—";
  $("stat-genre").textContent = topGenre ? topGenre[0] : "—";

  renderTopList("top-actors", [...actors.entries()], "films");
  renderTopList("top-directors", [...directors.entries()], "films");
  renderTopList("top-genres", [...genres.entries()].slice(0, 10), "films");

  const bucketsOl = $("top-ratings");
  bucketsOl.innerHTML = "";
  if (ratingCount) {
    const buckets = [...ratingBuckets.entries()].sort((a, b) => b[0] - a[0]);
    const max = Math.max(...buckets.map((b) => b[1]));
    for (const [score, count] of buckets) {
      const li = document.createElement("li");
      li.innerHTML = `<span>${"★".repeat(Math.round(score))}${score % 1 ? "½" : ""} <span class="count">${score.toFixed(1)}</span></span><span class="count">${count} films (${Math.round((count / ratingCount) * 100)}%)</span>`;
      li.style.borderBottom = `none`;
      bucketsOl.appendChild(li);
    }
  } else {
    bucketsOl.innerHTML = "<li><span>Aucune note de la communauté</span></li>";
  }

  if (failures) {
    const note = $("progress-note");
    note.textContent = `⚠️ ${failures} film(s) n'ont pas pu être récupérés (relais indisponible) — les statistiques portent sur ${films.length} films.`;
    note.classList.remove("hidden");
    $("progress-card").classList.remove("hidden");
    $("progress-fill").style.width = "100%";
    $("progress-label").textContent = "Analyse terminée avec avertissements";
    $("progress-count").textContent = `${films.length} / ${slugsCount}`;
  }

  $("results").scrollIntoView({ behavior: "smooth" });
}

let slugsCount = 0;

function renderTopList(id, entries, unit) {
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const ol = $(id);
  ol.innerHTML = "";
  if (!entries.length) {
    ol.innerHTML = "<li><span>Aucune donnée</span></li>";
    return;
  }
  entries.slice(0, 10).forEach(([name, count], i) => {
    const li = document.createElement("li");
    if (i === 0) li.className = "rank-1";
    const span = document.createElement("span");
    span.textContent = name;
    const c = document.createElement("span");
    c.className = "count";
    c.textContent = `${count} ${unit}`;
    li.append(span, c);
    ol.appendChild(li);
  });
}

function showError(msg) {
  $("error-card").classList.remove("hidden");
  $("error-message").textContent = msg;
}

async function startUsername(username) {
  username = username.trim().replace(/^@/, "").replace(/.*letterboxd\.com\//, "").replace(/\/.*$/, "");
  if (!username) return;
  $("results").classList.add("hidden");
  $("progress-card").classList.remove("hidden");
  $("btn-cancel").classList.remove("hidden");
  $("progress-label").textContent = `Recherche de l'utilisateur « ${username} »…`;
  $("progress-count").textContent = "";
  $("progress-fill").style.width = "0%";
  try {
    const rss = await proxyFetch(`https://letterboxd.com/${username}/rss/`, (t) => t.includes("<rss") || t.includes("<item"));
    if (rss.includes("<letterboxd:errorMessage")) {
      throw new Error("Cet utilisateur n'existe pas ou son profil n'est pas public.");
    }
    const slugs = slugsFromRss(rss);
    if (!slugs.length) {
      throw new Error("Aucun film trouvé dans le journal public de cet utilisateur.");
    }
    slugsCount = slugs.length;
    await runAnalysis(
      slugs,
      `@${username}`,
      `Statistiques basées sur les <strong>${slugs.length} derniers films</strong> du journal public (flux RSS) — les pages de profil Letterboxd bloquent l'accès automatisé complet. Pour toutes vos stats, importez le CSV d'export.`
    );
  } catch (e) {
    $("progress-card").classList.add("hidden");
    showError(
      `Échec : ${e.message}. Les relais CORS gratuits sont parfois indisponibles ou Letterboxd est momentanément inaccessible — réessayez.`
    );
  }
}

function startCsv(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const slugs = slugsFromCsv(String(reader.result));
      if (!slugs.length) throw new Error("Aucun film trouvé dans ce fichier.");
      slugsCount = slugs.length;
      await runAnalysis(
        slugs,
        file.name.replace(/\.csv$/i, ""),
        `Import CSV : statistiques sur <strong>${slugs.length} films</strong> de votre export Letterboxd.`
      );
    } catch (e) {
      showError(`Échec : ${e.message}`);
    }
  };
  reader.readAsText(file);
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    $("pane-username").classList.toggle("hidden", tab.dataset.mode !== "username");
    $("pane-csv").classList.toggle("hidden", tab.dataset.mode !== "csv");
  });
});

$("username-form").addEventListener("submit", (e) => {
  e.preventDefault();
  startUsername($("username").value);
});

$("csv-file").addEventListener("change", (e) => {
  $("btn-csv").disabled = !e.target.files.length;
});

$("csv-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const file = $("csv-file").files[0];
  if (file) startCsv(file);
});

$("btn-cancel").addEventListener("click", () => {
  state.cancelled = true;
  state.controllers.forEach((c) => c.abort());
  $("progress-card").classList.add("hidden");
});
