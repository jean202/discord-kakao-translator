import http from "node:http";

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function buildStatusHtml(statusUiUrl) {
  const title = "Discord-Kakao Bridge";

  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <style>
      :root {
        --paper: #f6f2ea;
        --ink: #1d1f23;
        --muted: #6d7077;
        --line: rgba(29, 31, 35, 0.12);
        --card: rgba(255, 255, 255, 0.74);
        --shadow: 0 20px 50px rgba(34, 30, 23, 0.12);
        --good: #147d4b;
        --warn: #a06112;
        --bad: #b42318;
        --accent: #0b6f81;
      }

      * { box-sizing: border-box; }

      body {
        margin: 0;
        min-height: 100vh;
        color: var(--ink);
        font-family: "Avenir Next", "Segoe UI Variable", "Helvetica Neue", sans-serif;
        background:
          radial-gradient(circle at top left, rgba(11, 111, 129, 0.16), transparent 34%),
          radial-gradient(circle at top right, rgba(210, 152, 59, 0.18), transparent 28%),
          linear-gradient(180deg, #fbf7ef 0%, #efe7da 100%);
      }

      .shell {
        width: min(1120px, calc(100vw - 32px));
        margin: 28px auto 48px;
      }

      .hero {
        padding: 24px 28px;
        border: 1px solid var(--line);
        border-radius: 28px;
        background: linear-gradient(135deg, rgba(255,255,255,0.78), rgba(255,255,255,0.52));
        box-shadow: var(--shadow);
        backdrop-filter: blur(14px);
      }

      .eyebrow {
        margin: 0 0 10px;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.18em;
        text-transform: uppercase;
        color: var(--accent);
      }

      h1 {
        margin: 0;
        font-size: clamp(28px, 5vw, 46px);
        line-height: 1.02;
      }

      .sub {
        margin: 12px 0 0;
        color: var(--muted);
        font-size: 15px;
      }

      .grid {
        display: grid;
        grid-template-columns: repeat(12, minmax(0, 1fr));
        gap: 16px;
        margin-top: 18px;
      }

      .card {
        border: 1px solid var(--line);
        border-radius: 24px;
        background: var(--card);
        box-shadow: var(--shadow);
        backdrop-filter: blur(14px);
        padding: 20px;
      }

      .span-4 { grid-column: span 4; }
      .span-6 { grid-column: span 6; }
      .span-8 { grid-column: span 8; }
      .span-12 { grid-column: span 12; }

      .label {
        margin: 0 0 8px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        color: var(--muted);
      }

      .big {
        font-size: clamp(24px, 4vw, 34px);
        font-weight: 700;
        line-height: 1.05;
      }

      .mono {
        font-family: "SF Mono", "IBM Plex Mono", "Menlo", monospace;
      }

      .pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 9px 14px;
        border-radius: 999px;
        font-size: 13px;
        font-weight: 700;
      }

      .pill.good { background: rgba(20, 125, 75, 0.12); color: var(--good); }
      .pill.warn { background: rgba(160, 97, 18, 0.14); color: var(--warn); }
      .pill.bad { background: rgba(180, 35, 24, 0.12); color: var(--bad); }

      .stats {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 14px;
      }

      .stat {
        padding: 14px;
        border-radius: 18px;
        background: rgba(255, 255, 255, 0.58);
        border: 1px solid rgba(29, 31, 35, 0.08);
      }

      .stat-value {
        font-size: 28px;
        font-weight: 700;
      }

      .list {
        display: grid;
        gap: 10px;
      }

      .event {
        padding: 14px 16px;
        border-radius: 18px;
        background: rgba(255,255,255,0.62);
        border: 1px solid rgba(29, 31, 35, 0.08);
      }

      .event-top {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 8px;
        font-size: 13px;
      }

      .event-type {
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.08em;
      }

      .muted {
        color: var(--muted);
      }

      .kv {
        display: grid;
        gap: 6px;
        font-size: 14px;
      }

      a {
        color: var(--accent);
        text-decoration: none;
      }

      @media (max-width: 900px) {
        .span-4, .span-6, .span-8 {
          grid-column: span 12;
        }
      }
    </style>
  </head>
  <body>
    <main class="shell">
      <section class="hero">
        <p class="eyebrow">Local Status</p>
        <h1>${escapeHtml(title)}</h1>
        <p class="sub">로컬 상태 페이지입니다. 3초마다 자동 갱신됩니다. JSON 상태는 <a href="/api/status" class="mono">/api/status</a> 에서 볼 수 있습니다.</p>
      </section>

      <section class="grid">
        <article class="card span-4">
          <p class="label">Bridge State</p>
          <div id="phase" class="pill warn">Loading</div>
          <p id="identity" class="sub mono" style="margin-top:12px;"></p>
          <p id="started" class="sub"></p>
          <p id="readyAt" class="sub"></p>
          <p class="sub">UI 주소: <a href="${escapeHtml(statusUiUrl)}" class="mono">${escapeHtml(statusUiUrl)}</a></p>
        </article>

        <article class="card span-8">
          <p class="label">Counters</p>
          <div class="stats">
            <div class="stat"><div class="muted">Observed</div><div id="observed" class="stat-value">0</div></div>
            <div class="stat"><div class="muted">Forwarded</div><div id="forwarded" class="stat-value">0</div></div>
            <div class="stat"><div class="muted">Suppressed</div><div id="suppressed" class="stat-value">0</div></div>
            <div class="stat"><div class="muted">Errors</div><div id="errors" class="stat-value">0</div></div>
            <div class="stat"><div class="muted">Filtered</div><div id="filtered" class="stat-value">0</div></div>
            <div class="stat"><div class="muted">Queue</div><div id="pendingQueue" class="stat-value">0</div></div>
          </div>
        </article>

        <article class="card span-6">
          <p class="label">Config Summary</p>
          <div class="kv">
            <div>Guild filters: <strong id="guildFilters">0</strong></div>
            <div>Channel filters: <strong id="channelFilters">0</strong></div>
            <div>Allow DM: <strong id="allowDm">true</strong></div>
            <div>Self users: <strong id="selfUsers">0</strong></div>
            <div>Active users: <strong id="activeUsers">0</strong></div>
            <div>Active window: <strong id="activeWindow">0 ms</strong></div>
          </div>
        </article>

        <article class="card span-6">
          <p class="label">Recent Times</p>
          <div class="kv">
            <div>Last forwarded: <strong id="lastForwarded">-</strong></div>
            <div>Last suppressed: <strong id="lastSuppressed">-</strong></div>
            <div>Last error: <strong id="lastError">-</strong></div>
          </div>
        </article>

        <article class="card span-12">
          <p class="label">Recent Events</p>
          <div id="events" class="list"></div>
        </article>
      </section>
    </main>

    <script>
      const elements = {
        phase: document.getElementById("phase"),
        identity: document.getElementById("identity"),
        started: document.getElementById("started"),
        readyAt: document.getElementById("readyAt"),
        observed: document.getElementById("observed"),
        forwarded: document.getElementById("forwarded"),
        suppressed: document.getElementById("suppressed"),
        errors: document.getElementById("errors"),
        filtered: document.getElementById("filtered"),
        pendingQueue: document.getElementById("pendingQueue"),
        guildFilters: document.getElementById("guildFilters"),
        channelFilters: document.getElementById("channelFilters"),
        allowDm: document.getElementById("allowDm"),
        selfUsers: document.getElementById("selfUsers"),
        activeUsers: document.getElementById("activeUsers"),
        activeWindow: document.getElementById("activeWindow"),
        lastForwarded: document.getElementById("lastForwarded"),
        lastSuppressed: document.getElementById("lastSuppressed"),
        lastError: document.getElementById("lastError"),
        events: document.getElementById("events"),
      };

      function formatTime(value) {
        if (!value) {
          return "-";
        }

        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
          return value;
        }

        return date.toLocaleString();
      }

      function phaseClass(phase) {
        if (phase === "ready") return "pill good";
        if (phase === "stopped") return "pill bad";
        return "pill warn";
      }

      function renderEvents(events) {
        if (!Array.isArray(events) || events.length === 0) {
          elements.events.innerHTML = '<div class="event muted">아직 이벤트가 없습니다.</div>';
          return;
        }

        elements.events.innerHTML = events.map((event) => {
          const pieces = [];
          if (event.location) pieces.push(event.location);
          if (event.authorName) pieces.push(event.authorName);
          if (event.reason) pieces.push("reason: " + event.reason);
          if (event.message) pieces.push(event.message);
          if (event.preview) pieces.push('preview: "' + event.preview + '"');

          return '<article class="event">' +
            '<div class="event-top">' +
              '<span class="event-type">' + event.type + '</span>' +
              '<span class="muted">' + formatTime(event.at) + '</span>' +
            '</div>' +
            '<div class="kv">' +
              pieces.map((piece) => '<div>' + piece.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + '</div>').join('') +
            '</div>' +
          '</article>';
        }).join('');
      }

      async function refresh() {
        try {
          const response = await fetch('/api/status', { cache: 'no-store' });
          const data = await response.json();

          elements.phase.className = phaseClass(data.phase);
          elements.phase.textContent = data.phase;
          elements.identity.textContent = data.discordUserTag || 'Discord login pending';
          elements.started.textContent = 'Started: ' + formatTime(data.startedAt);
          elements.readyAt.textContent = 'Ready: ' + formatTime(data.readyAt);
          elements.observed.textContent = data.counters.observed;
          elements.forwarded.textContent = data.counters.forwarded;
          elements.suppressed.textContent = data.counters.suppressed;
          elements.errors.textContent = data.counters.errors;
          elements.filtered.textContent = data.counters.filtered;
          elements.pendingQueue.textContent = data.pendingQueue;
          elements.guildFilters.textContent = data.config.guildFilterCount;
          elements.channelFilters.textContent = data.config.channelFilterCount;
          elements.allowDm.textContent = String(data.config.allowDm);
          elements.selfUsers.textContent = data.config.selfUserCount;
          elements.activeUsers.textContent = data.config.activeUserCount;
          elements.activeWindow.textContent = data.config.activeWindowMs + ' ms';
          elements.lastForwarded.textContent = formatTime(data.lastForwardedAt);
          elements.lastSuppressed.textContent = formatTime(data.lastSuppressedAt);
          elements.lastError.textContent = formatTime(data.lastErrorAt);
          renderEvents(data.recentEvents);
        } catch (error) {
          elements.phase.className = 'pill bad';
          elements.phase.textContent = 'offline';
          elements.identity.textContent = String(error);
        }
      }

      refresh();
      setInterval(refresh, 3000);
    </script>
  </body>
</html>`;
}

export async function startStatusServer(config, statusTracker) {
  if (!config.enabled) {
    return null;
  }

  const server = http.createServer((request, response) => {
    if (!request.url) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    const url = new URL(request.url, `http://${config.host}:${config.port}`);
    if (url.pathname === "/api/status") {
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(`${JSON.stringify(statusTracker.getSnapshot(), null, 2)}\n`);
      return;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(buildStatusHtml(`http://${config.host}:${config.port}`));
      return;
    }

    response.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
    });
    response.end("Not found");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });

  return server;
}
