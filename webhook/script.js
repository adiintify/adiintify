(() => {
  "use strict";

  const STORAGE_KEY = "adiintify_webhook_bin_v1";

  const connBadge = document.getElementById("connBadge");
  const expiryLabel = document.getElementById("expiryLabel");
  const ingestUrlInput = document.getElementById("ingestUrlInput");
  const copyUrlBtn = document.getElementById("copyUrlBtn");
  const copyCurlBtn = document.getElementById("copyCurlBtn");
  const sendTestBtn = document.getElementById("sendTestBtn");
  const refreshBtn = document.getElementById("refreshBtn");
  const clearBtn = document.getElementById("clearBtn");
  const newBinBtn = document.getElementById("newBinBtn");
  const deleteBinBtn = document.getElementById("deleteBinBtn");
  const statusNotice = document.getElementById("statusNotice");

  const eventCount = document.getElementById("eventCount");
  const eventList = document.getElementById("eventList");
  const detailTitle = document.getElementById("detailTitle");
  const copyDetailBtn = document.getElementById("copyDetailBtn");
  const detailEmpty = document.getElementById("detailEmpty");
  const detailContent = document.getElementById("detailContent");
  const detailSummary = document.getElementById("detailSummary");
  const detailHeaders = document.getElementById("detailHeaders");
  const detailQueryWrap = document.getElementById("detailQueryWrap");
  const detailQuery = document.getElementById("detailQuery");
  const detailBodyMeta = document.getElementById("detailBodyMeta");
  const detailBody = document.getElementById("detailBody");
  const detailEdge = document.getElementById("detailEdge");

  let bin = null;
  let events = [];
  let selectedId = null;
  let ws = null;
  let pollTimer = 0;

  function setStatus(text, type = "") {
    statusNotice.textContent = text;
    statusNotice.className = type ? `notice notice-${type}` : "notice";
  }

  function setBadge(text, amber = false) {
    connBadge.textContent = text;
    connBadge.className = amber ? "badge badge-amber" : "badge";
  }

  function saveBin(data) {
    bin = data;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage errors
    }
  }

  function loadSavedBin() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.binId || !parsed.readToken) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function clearSavedBin() {
    bin = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  function stopLiveConnections() {
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = 0;
    }
  }

  function formatExpiry(iso) {
    if (!iso) return "";
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return "Expired";
    const hrs = Math.floor(ms / 3600000);
    const mins = Math.floor((ms % 3600000) / 60000);
    return `Expires in ${hrs}h ${mins}m`;
  }

  function formatTime(iso) {
    try {
      return new Date(iso).toLocaleTimeString([], { hour12: false });
    } catch {
      return iso;
    }
  }

  function addKvRow(container, key, val) {
    const row = document.createElement("div");
    row.className = "kv-row";
    const dt = document.createElement("dt");
    dt.textContent = key;
    const dd = document.createElement("dd");
    dd.textContent = val;
    row.appendChild(dt);
    row.appendChild(dd);
    container.appendChild(row);
  }

  function methodClass(method) {
    const m = String(method || "").toLowerCase();
    if (m === "get") return "method-get";
    if (m === "post") return "method-post";
    if (m === "put" || m === "patch") return "method-put";
    if (m === "delete") return "method-delete";
    return "";
  }

  function prettyBody(raw) {
    if (!raw) return "(empty)";
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }

  function renderEventList() {
    eventCount.textContent = String(events.length);
    eventList.textContent = "";

    if (events.length === 0) {
      const p = document.createElement("p");
      p.className = "empty-state";
      p.textContent = "Waiting for incoming requests...";
      eventList.appendChild(p);
      detailEmpty.classList.remove("hidden");
      detailContent.classList.add("hidden");
      detailTitle.textContent = "Request Details";
      copyDetailBtn.disabled = true;
      return;
    }

    if (!selectedId || !events.some((e) => e.id === selectedId)) {
      selectedId = events[0].id;
    }

    events.forEach((ev) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = ev.id === selectedId ? "event-item active" : "event-item";

      const top = document.createElement("div");
      top.className = "event-item-top";

      const pill = document.createElement("span");
      pill.className = `method-pill ${methodClass(ev.method)}`;
      pill.textContent = ev.method;

      const time = document.createElement("span");
      time.className = "event-time";
      time.textContent = formatTime(ev.receivedAt);

      top.appendChild(pill);
      top.appendChild(time);

      const pathEl = document.createElement("div");
      pathEl.className = "event-path";
      pathEl.textContent = `${ev.path || "/"}  (${ev.bodyBytes || 0} B)`;

      btn.appendChild(top);
      btn.appendChild(pathEl);
      btn.addEventListener("click", () => {
        selectedId = ev.id;
        renderEventList();
      });

      eventList.appendChild(btn);
    });

    const active = events.find((e) => e.id === selectedId);
    if (active) renderDetail(active);
  }

  function renderDetail(ev) {
    detailEmpty.classList.add("hidden");
    detailContent.classList.remove("hidden");
    detailTitle.textContent = `${ev.method} ${ev.path || "/"}`;
    copyDetailBtn.disabled = false;

    detailSummary.textContent = "";
    addKvRow(detailSummary, "Event ID", ev.id);
    addKvRow(detailSummary, "Received", ev.receivedAt);
    addKvRow(detailSummary, "Method", ev.method);
    addKvRow(detailSummary, "Path", ev.path || "/");

    detailHeaders.textContent = "";
    const headerKeys = Object.keys(ev.headers || {}).sort();
    headerKeys.forEach((k) => addKvRow(detailHeaders, k, String(ev.headers[k])));

    const queryKeys = Object.keys(ev.query || {});
    if (queryKeys.length > 0) {
      detailQueryWrap.classList.remove("hidden");
      detailQuery.textContent = JSON.stringify(ev.query, null, 2);
    } else {
      detailQueryWrap.classList.add("hidden");
    }

    detailBodyMeta.textContent = ev.bodyTruncated
      ? `(${ev.bodyBytes} bytes, truncated at 16 KB)`
      : `(${ev.bodyBytes || 0} bytes)`;
    detailBody.textContent = prettyBody(ev.body);

    detailEdge.textContent = "";
    const edge = ev.edge || {};
    addKvRow(detailEdge, "Source IP", edge.ip || "Unavailable");
    addKvRow(detailEdge, "ASN / Network", [edge.asn, edge.asOrganization].filter(Boolean).join(" | ") || "Unavailable");
    addKvRow(detailEdge, "Location", [edge.city, edge.region, edge.country].filter(Boolean).join(", ") || "Unavailable");
    addKvRow(detailEdge, "Edge / TLS", [edge.colo, edge.httpProtocol, edge.tlsVersion].filter(Boolean).join(" | ") || "Unavailable");
  }

  function updateBinHeader() {
    if (!bin) return;
    ingestUrlInput.value = bin.ingestUrl;
    expiryLabel.textContent = formatExpiry(bin.expiresAt);
  }

  function startLiveStream() {
    stopLiveConnections();
    if (!bin) return;

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${location.host}/api/webhook/${bin.binId}/ws?token=${encodeURIComponent(bin.readToken)}`;

    try {
      ws = new WebSocket(wsUrl);
      ws.addEventListener("open", () => {
        setBadge("Live (WebSocket)");
      });
      ws.addEventListener("message", (msg) => {
        try {
          const data = JSON.parse(msg.data);
          if (data.type === "event" && data.event) {
            events.unshift(data.event);
            if (events.length > 50) events.length = 50;
            selectedId = data.event.id;
            renderEventList();
            setStatus(`Captured ${data.event.method} ${data.event.path}`, "ok");
          } else if (data.type === "cleared") {
            events = [];
            selectedId = null;
            renderEventList();
            setStatus("Logs cleared.");
          }
        } catch {
          // ignore malformed message
        }
      });
      ws.addEventListener("close", () => {
        ws = null;
        if (!bin) return;
        setBadge("Polling (5s)", true);
        if (!pollTimer) {
          pollTimer = window.setInterval(() => fetchEvents(true), 5000);
        }
      });
      ws.addEventListener("error", () => {
        setBadge("Polling (5s)", true);
      });
    } catch {
      setBadge("Polling (5s)", true);
      pollTimer = window.setInterval(() => fetchEvents(true), 5000);
    }
  }

  async function fetchEvents(silent = false) {
    if (!bin) return false;
    try {
      const res = await fetch(`/api/webhook/${bin.binId}/events`, {
        headers: { "X-Bin-Token": bin.readToken },
        cache: "no-store",
      });
      if (res.status === 404 || res.status === 401) {
        return false;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      bin.expiresAt = data.expiresAt || bin.expiresAt;
      events = Array.isArray(data.events) ? data.events : [];
      updateBinHeader();
      renderEventList();
      if (!silent) setStatus(`Loaded ${events.length} request(s).`, "ok");
      return true;
    } catch {
      if (!silent) setStatus("Could not fetch events.", "bad");
      return false;
    }
  }

  async function createNewBin() {
    stopLiveConnections();
    events = [];
    selectedId = null;
    renderEventList();
    setBadge("Creating...", true);
    ingestUrlInput.value = "Creating bin...";

    try {
      const res = await fetch("/api/webhook/create", { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      saveBin(data);
      updateBinHeader();
      setStatus("New webhook bin ready. Send any HTTP request to your URL.", "ok");
      startLiveStream();
    } catch {
      const isLocal = location.hostname === "127.0.0.1" || location.hostname === "localhost";
      if (isLocal) {
        setBadge("Local preview mode", true);
        ingestUrlInput.value = "https://adiintify.com/wh/<generated-on-live-deploy>";
        expiryLabel.textContent = "24h TTL on Cloudflare";
        setStatus("Previewing UI locally. Push to Cloudflare Workers to create real SQLite Durable Object bins.");
      } else {
        setBadge("Unavailable", true);
        ingestUrlInput.value = "Error creating bin";
        setStatus("Could not create a webhook bin right now.", "bad");
      }
    }
  }

  async function copyText(text, btn) {
    const prev = btn.textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied!";
    } catch {
      btn.textContent = "Failed";
    }
    window.setTimeout(() => {
      btn.textContent = prev;
    }, 1300);
  }

  copyUrlBtn.addEventListener("click", () => {
    if (bin) copyText(bin.ingestUrl, copyUrlBtn);
  });

  copyCurlBtn.addEventListener("click", () => {
    if (!bin) return;
    const cmd = `curl -X POST -H "Content-Type: application/json" -d '{"hello":"webhook"}' ${bin.ingestUrl}`;
    copyText(cmd, copyCurlBtn);
  });

  copyDetailBtn.addEventListener("click", () => {
    const active = events.find((e) => e.id === selectedId);
    if (active) copyText(JSON.stringify(active, null, 2), copyDetailBtn);
  });

  sendTestBtn.addEventListener("click", async () => {
    if (!bin) {
      setStatus("Create a live bin on Cloudflare Workers first.", "bad");
      return;
    }
    try {
      const res = await fetch(`${bin.ingestUrl}/test?source=ui`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Demo-Header": "adiintify-webhook-bin",
        },
        body: JSON.stringify({ event: "test.ping", timestamp: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus("Test POST sent.", "ok");
      if (!ws) await fetchEvents(true);
    } catch {
      setStatus("Failed to send test request.", "bad");
    }
  });

  refreshBtn.addEventListener("click", () => fetchEvents(false));

  clearBtn.addEventListener("click", async () => {
    if (!bin) return;
    try {
      const res = await fetch(`/api/webhook/${bin.binId}/events`, {
        method: "DELETE",
        headers: { "X-Bin-Token": bin.readToken },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      events = [];
      selectedId = null;
      renderEventList();
      setStatus("Logs cleared.", "ok");
    } catch {
      setStatus("Could not clear logs.", "bad");
    }
  });

  newBinBtn.addEventListener("click", () => createNewBin());

  deleteBinBtn.addEventListener("click", async () => {
    if (!bin) return;
    stopLiveConnections();
    try {
      await fetch(`/api/webhook/${bin.binId}`, {
        method: "DELETE",
        headers: { "X-Bin-Token": bin.readToken },
      });
    } catch {
      // continue to clear locally
    }
    clearSavedBin();
    setStatus("Bin deleted. Creating a fresh one...");
    await createNewBin();
  });

  async function init() {
    const saved = loadSavedBin();
    if (saved) {
      bin = saved;
      updateBinHeader();
      const ok = await fetchEvents(true);
      if (ok) {
        setStatus("Restored your active webhook bin.", "ok");
        startLiveStream();
        return;
      }
      clearSavedBin();
    }
    await createNewBin();
  }

  init();
})();
