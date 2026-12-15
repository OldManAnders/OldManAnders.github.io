(function () {
  "use strict";

  const y = document.getElementById("y");
  if (y) y.textContent = new Date().getFullYear();

  // Tiny DOM helpers.
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  // -------------------------------------------------------------------------
  // 1. Detail pop-ups — only present on cv.html.
  // -------------------------------------------------------------------------
  // Native <dialog>: Esc-to-close, focus trap and focus restore come free.
  $$("[data-modal]").forEach((btn) => {
    const dlg = document.getElementById(btn.dataset.modal);
    if (dlg) btn.addEventListener("click", () => dlg.showModal());
  });

  $$("dialog.modal").forEach((dlg) => {
    const close = $(".modal-close", dlg);
    if (close) close.addEventListener("click", () => dlg.close());
    // Backdrop clicks target the dialog itself; padding lives on .modal-body,
    // so this can't fire for clicks on the content.
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  });

  // The CV avatar is optional: hide the empty frame when the image is missing.
  $$("img.cv-avatar").forEach((img) => {
    const hide = () => { img.style.display = "none"; };
    img.addEventListener("error", hide);
    if (img.complete && img.naturalWidth === 0) hide();
  });

  // -------------------------------------------------------------------------
  // 2. GitHub activity — weekly bars (index.html)
  // -------------------------------------------------------------------------
  // Built from GET /users/{user}/repos?sort=pushed (the most recently pushed
  // REPO_LIMIT repos), then GET /repos/{owner}/{repo}/stats/commit_activity
  // per repo. That endpoint returns ~52 weeks of per-day default-branch commit
  // counts. Needs no auth, but GitHub only allows 60 requests/hour/IP, so the
  // request count is bounded, results are cached in localStorage for an hour,
  // and the page renders from cache while refreshing in the background.
  const USERNAME = "OldManAnders";
  const stripBox = $("#contributions");
  const CACHE_KEY = "gh-activity-v5";
  const CACHE_TTL = 60 * 60 * 1000;   // ms a cached response counts as fresh
  const REPO_LIMIT = 5;               // repos fetched and polled; worst case 21 requests
  const WEEKS = 52;
  const COMPACT_WEEKS = 4;            // below 700px: one bar per 4 weeks (13 bars)
  const POLL_MAX = 4;                 // tries while commit_activity returns 202
  const POLL_DELAY = 2000;            // ms between 202 polls
  const FETCH_TIMEOUT = 8000;         // ms before a stalled request is aborted
  const BAR_BASE = 7;                 // px floor for a non-zero week
  const BAR_RANGE = 36;               // px added at the busiest week
  const BAR_CURVE = 0.6;              // <1 lifts quiet weeks so they stay visible
  const HOT_RATIO = 0.55;             // share of peak at which a bar turns "hot"

  function isValidData(data) {
    return !!data && Array.isArray(data.repos) && data.repos.every(
      (repo) => repo && Array.isArray(repo.weeks) &&
        repo.weeks.every((week) => week && Array.isArray(week.days))
    );
  }

  const readCache = () => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.at !== "number" || !isValidData(parsed.data)) return null;
      return { data: parsed.data, at: parsed.at };
    } catch (_) { return null; }
  };
  const saveCache = (data) => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
    } catch (err) {
      console.warn("GitHub activity cache could not be saved", err);
    }
  };

  async function fetchJSON(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // commit_activity returns 202 {} while GitHub generates the stats. Poll
  // briefly (every 202 still counts toward the rate limit) then give up on
  // the repo. Network errors just return null.
  async function fetchStats(name) {
    const url = `https://api.github.com/repos/${USERNAME}/${name}/stats/commit_activity`;
    for (let i = 0; i < POLL_MAX; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (res.status === 202) {
          // still computing: fall through to the delay below
        } else if (!res.ok) {
          return null;
        } else {
          return await res.json();
        }
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
      if (i < POLL_MAX - 1) {
        await new Promise((r) => setTimeout(r, (i + 1) * POLL_DELAY));
      }
    }
    return null;
  }

  async function fetchActivity() {
    const repos = await fetchJSON(
      `https://api.github.com/users/${USERNAME}/repos?per_page=${REPO_LIMIT}&sort=pushed`
    );
    if (!Array.isArray(repos) || !repos.length) return null;

    // Weekly commit counts for the most recently pushed repos only. This
    // bounds the request count and is where the activity is.
    const stats = (await Promise.all(
      repos.slice(0, REPO_LIMIT).map(async (repo) => {
        const weeks = await fetchStats(repo.name);
        return Array.isArray(weeks) && weeks.length ? { name: repo.name, weeks } : null;
      })
    )).filter(Boolean);
    if (!stats.length) return null;

    return { repos: stats };
  }

  const monthFmt = new Intl.DateTimeFormat("en", { month: "short" });

  // Sum per-day counts across repos into weekly totals for the last 52 weeks.
  // GitHub weeks run Sunday-Saturday; shorter histories align to the most
  // recent week. Pure apart from reading `today`.
  function aggregate(data, today) {
    const sunday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
    const weekStart = (i) => {
      const d = new Date(sunday);
      d.setDate(d.getDate() - (WEEKS - 1 - i) * 7);
      return d;
    };
    const totals = Array.from({ length: WEEKS }, () => 0);
    let total = 0;
    for (const { weeks } of data.repos) {
      const ws = (weeks || []).slice(-WEEKS);
      const start = WEEKS - ws.length;
      ws.forEach((week, i) => {
        const sum = (week.days || []).reduce((a, b) => a + (Number(b) || 0), 0);
        totals[start + i] += sum;
        total += sum;
      });
    }
    return { totals, total, weekStart };
  }

  // Weekly totals -> bar markup. Compact mode sums COMPACT_WEEKS per bar so
  // phones get 13 readable bars instead of 52 slivers.
  function buildBars(totals, weekStart, compact) {
    const step = compact ? COMPACT_WEEKS : 1;
    const blocks = [];
    for (let i = 0; i < WEEKS; i += step) {
      blocks.push({
        i,
        value: totals.slice(i, i + step).reduce((a, b) => a + b, 0),
      });
    }
    const max = Math.max(1, ...blocks.map((b) => b.value));
    return blocks.map(({ i, value }) => {
      const h = value ? (BAR_BASE + BAR_RANGE * Math.pow(value / max, BAR_CURVE)) : 3;
      const cls = value ? (value / max > HOT_RATIO ? "hot" : "on") : "off";
      const d = weekStart(i);
      const span = step === 1
        ? `Week of ${d.getDate()} ${monthFmt.format(d)}`
        : `${step} weeks from ${d.getDate()} ${monthFmt.format(d)}`;
      const label = `${span} — ${value} public commit${value === 1 ? "" : "s"}`;
      return `<i class="${cls}" style="height:${h.toFixed(1)}px" title="${label}"></i>`;
    }).join("");
  }

  const narrowMq = window.matchMedia("(max-width: 699px)");
  let lastView = null;

  function renderStrip(data, updatedAt, failed) {
    if (!stripBox || !isValidData(data)) return;
    lastView = { data, updatedAt, failed };

    const { totals, total, weekStart } = aggregate(data, new Date());
    const compact = narrowMq.matches;
    const step = compact ? COMPACT_WEEKS : 1;
    const bars = buildBars(totals, weekStart, compact);
    const first = weekStart(0);
    const last = weekStart(WEEKS - 1);
    const range = `${first.getDate()} ${monthFmt.format(first)} ${first.getFullYear()} ` +
      `to ${last.getDate()} ${monthFmt.format(last)} ${last.getFullYear()}`;
    const ariaLabel = `Bar chart: ${total} public commits over the 52 weeks from ${range}, ` +
      `shown as ${WEEKS / step} bars.`;

    stripBox.innerHTML =
      `<p class="strip-total"><b>${total}</b>public commits in the last 52 weeks</p>` +
      `<div class="strip" role="img" aria-label="${ariaLabel}">${bars}</div>` +
      `<div class="strip-labels" aria-hidden="true"><span>${monthFmt.format(first)} ${first.getFullYear()}</span>` +
      `<span>${monthFmt.format(last)} ${last.getFullYear()}</span></div>` +
      `<p class="strip-note">Source: GitHub commit activity on default branches of up to ${REPO_LIMIT} recently pushed public repos` +
      (updatedAt ? ` · read ${new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "") +
      (failed ? " · refresh failed, showing cache" : "") + `</p>`;
  }

  // Shown when GitHub can't be reached and nothing is cached.
  function renderError() {
    if (stripBox) stripBox.innerHTML =
      `<p class="strip-note">GitHub activity is unavailable right now — the API may be rate-limited or offline. The strip returns when the limit resets.</p>`;
  }

  const onViewportChange = () => {
    if (lastView) renderStrip(lastView.data, lastView.updatedAt, lastView.failed);
  };
  if (narrowMq.addEventListener) narrowMq.addEventListener("change", onViewportChange);
  else if (narrowMq.addListener) narrowMq.addListener(onViewportChange);

  async function loadActivity() {
    if (!USERNAME || !stripBox) return;
    try {
      const cached = readCache();
      if (cached) {
        renderStrip(cached.data, cached.at, false);
        if (Date.now() - cached.at < CACHE_TTL) return; // fresh enough, skip network
      }
      const data = await fetchActivity();
      if (isValidData(data)) {
        saveCache(data);
        renderStrip(data, Date.now(), false);
      } else if (cached) {
        renderStrip(cached.data, cached.at, true);
      } else {
        renderError();
      }
    } catch (_) {
      const cached = readCache();
      if (cached) renderStrip(cached.data, cached.at, true);
      else renderError();
    }
  }

  loadActivity();
})();
