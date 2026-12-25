const MAX_BODY_BYTES = 16384;
const MAX_BIN_EVENTS = 50;
const BIN_TTL_MS = 24 * 60 * 60 * 1000;
const SENSITIVE_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(payload, status = 200, extraHeaders = {}, isHead = false) {
  return new Response(isHead ? null : JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, private",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extraHeaders,
    },
  });
}

function getEdgeInfo(request) {
  const cf = request.cf || {};
  const rawOrg = String(cf.asOrganization || "Unknown network");
  const cleanOrg = rawOrg.replace(/[,;\s]+$/, "").trim() || "Unknown network";
  return {
    ip: request.headers.get("cf-connecting-ip") || "Unavailable",
    asn: cf.asn ? `AS${cf.asn}` : "Unknown",
    asOrganization: cleanOrg,
    city: cf.city || "",
    region: cf.region || "",
    country: cf.country || "",
    timezone: cf.timezone || "",
    colo: cf.colo || "",
    httpProtocol: cf.httpProtocol || "",
    tlsVersion: cf.tlsVersion || "",
    tlsCipher: cf.tlsCipher || "",
  };
}

function collectHeaders(request, redactSensitive = true) {
  const headers = {};
  const redacted = [];
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (redactSensitive && SENSITIVE_HEADERS.has(lower)) {
      headers[lower] = "[redacted]";
      redacted.push(lower);
    } else {
      headers[lower] = value;
    }
  }
  return { headers, redacted };
}

function randomTokenHex(byteCount = 32) {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// =========================================================
// SQLite-backed Durable Object for isolated webhook bins
// =========================================================
export class WebhookBin {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.initSchema();
  }

  initSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        received_at TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        query_json TEXT NOT NULL,
        headers_json TEXT NOT NULL,
        body TEXT NOT NULL,
        body_truncated INTEGER NOT NULL,
        body_bytes INTEGER NOT NULL,
        edge_json TEXT NOT NULL
      );
    `);
  }

  getMeta(key) {
    const rows = this.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray();
    return rows.length > 0 ? rows[0].value : null;
  }

  setMeta(key, value) {
    this.sql.exec(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      String(value)
    );
  }

  isInitializedAndActive() {
    const expiresRaw = this.getMeta("expires_at");
    if (!expiresRaw) return false;
    const expiresAt = Number(expiresRaw);
    return Number.isFinite(expiresAt) && Date.now() < expiresAt;
  }

  async verifyToken(suppliedToken) {
    if (!suppliedToken) return false;
    const storedHash = this.getMeta("token_hash");
    if (!storedHash) return false;
    const suppliedHash = await sha256Hex(suppliedToken);
    return timingSafeEqualHex(storedHash, suppliedHash);
  }

  broadcast(messageObj) {
    if (typeof this.ctx.getWebSockets !== "function") return;
    const serialized = JSON.stringify(messageObj);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(serialized);
      } catch {
        try {
          ws.close(1011, "Send failed");
        } catch {
          // ignore close errors
        }
      }
    }
  }

  async closeAllSockets(reason = "Bin deleted") {
    if (typeof this.ctx.getWebSockets !== "function") return;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, reason);
      } catch {
        // ignore close errors
      }
    }
  }

  async alarm() {
    await this.closeAllSockets("Bin expired");
    await this.ctx.storage.deleteAll();
  }

  webSocketMessage() {
    // Read-only stream; ignore client messages.
  }

  webSocketClose(ws) {
    try {
      ws.close(1000, "Closed");
    } catch {
      // ignore
    }
  }

  listEvents() {
    const rows = this.sql
      .exec(
        "SELECT id, received_at, method, path, query_json, headers_json, body, body_truncated, body_bytes, edge_json FROM events ORDER BY seq DESC LIMIT ?",
        MAX_BIN_EVENTS
      )
      .toArray();
    return rows.map((r) => ({
      id: r.id,
      receivedAt: r.received_at,
      method: r.method,
      path: r.path,
      query: JSON.parse(r.query_json),
      headers: JSON.parse(r.headers_json),
      body: r.body,
      bodyTruncated: Boolean(r.body_truncated),
      bodyBytes: r.body_bytes,
      edge: JSON.parse(r.edge_json),
    }));
  }

  async fetch(request) {
    // Ensure schema exists even after storage.deleteAll() on a warm DO instance
    this.initSchema();
    const url = new URL(request.url);
    const internalPath = url.pathname;

    // 1. Initialize a new bin (called only by Worker POST /api/webhook/create)
    if (internalPath === "/__init" && request.method === "POST") {
      const { binId, tokenHash, expiresAt } = await request.json();
      this.setMeta("bin_id", binId);
      this.setMeta("token_hash", tokenHash);
      this.setMeta("expires_at", String(expiresAt));
      this.setMeta("created_at", String(Date.now()));
      if (typeof this.ctx.storage.setAlarm === "function") {
        await this.ctx.storage.setAlarm(expiresAt);
      }
      return jsonResponse({ ok: true, binId, expiresAt: new Date(expiresAt).toISOString() }, 201);
    }

    // 2. Reject uninitialized or expired bins before doing any work
    if (!this.isInitializedAndActive()) {
      return jsonResponse({ error: "Webhook bin not found or expired." }, 404, {
        "X-Robots-Tag": "noindex, nofollow",
      });
    }

    // 3. Owner: list events
    if (internalPath === "/__events" && request.method === "GET") {
      const ok = await this.verifyToken(request.headers.get("x-bin-token"));
      if (!ok) return jsonResponse({ error: "Unauthorized" }, 401);
      return jsonResponse({
        binId: this.getMeta("bin_id"),
        expiresAt: new Date(Number(this.getMeta("expires_at"))).toISOString(),
        maxEvents: MAX_BIN_EVENTS,
        events: this.listEvents(),
      });
    }

    // 4. Owner: clear events
    if (internalPath === "/__events" && request.method === "DELETE") {
      const ok = await this.verifyToken(request.headers.get("x-bin-token"));
      if (!ok) return jsonResponse({ error: "Unauthorized" }, 401);
      this.sql.exec("DELETE FROM events");
      this.broadcast({ type: "cleared" });
      return jsonResponse({ ok: true });
    }

    // 5. Owner: delete entire bin
    if (internalPath === "/__bin" && request.method === "DELETE") {
      const ok = await this.verifyToken(request.headers.get("x-bin-token"));
      if (!ok) return jsonResponse({ error: "Unauthorized" }, 401);
      await this.closeAllSockets("Bin deleted");
      if (typeof this.ctx.storage.deleteAlarm === "function") {
        await this.ctx.storage.deleteAlarm();
      }
      await this.ctx.storage.deleteAll();
      return jsonResponse({ ok: true });
    }

    // 6. Owner: WebSocket live stream
    if (internalPath === "/__ws" && request.method === "GET") {
      const ok = await this.verifyToken(url.searchParams.get("token"));
      if (!ok) return jsonResponse({ error: "Unauthorized" }, 401);
      if (request.headers.get("upgrade") !== "websocket") {
        return jsonResponse({ error: "Expected WebSocket upgrade" }, 426);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // 7. Public ingest (/wh/<binId>[/*])
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "X-Robots-Tag": "noindex, nofollow",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const query = {};
    for (const [k, v] of url.searchParams.entries()) {
      if (Object.prototype.hasOwnProperty.call(query, k)) {
        query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
      } else {
        query[k] = v;
      }
    }

    const internalEdgeRaw = request.headers.get("x-internal-edge");
    const { headers } = collectHeaders(request, false);
    delete headers["x-internal-edge"];
    let edgeInfo = getEdgeInfo(request);
    if (internalEdgeRaw) {
      try {
        edgeInfo = JSON.parse(internalEdgeRaw);
      } catch {
        // fallback to request.cf
      }
    }

    let body = "";
    let bodyBytes = 0;
    let bodyTruncated = false;

    if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        const rawBytes = new Uint8Array(await request.arrayBuffer());
        bodyBytes = rawBytes.byteLength;
        if (bodyBytes > MAX_BODY_BYTES) {
          body = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes.slice(0, MAX_BODY_BYTES));
          bodyTruncated = true;
        } else {
          body = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
        }
      } catch {
        body = "[unreadable body]";
      }
    }

    const event = {
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      method: request.method,
      path: url.searchParams.has("__subpath") ? url.searchParams.get("__subpath") : internalPath,
      query,
      headers,
      body,
      bodyTruncated,
      bodyBytes,
      edge: edgeInfo,
    };
    delete event.query.__subpath;

    this.sql.exec(
      `INSERT INTO events (id, received_at, method, path, query_json, headers_json, body, body_truncated, body_bytes, edge_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event.id,
      event.receivedAt,
      event.method,
      event.path,
      JSON.stringify(event.query),
      JSON.stringify(event.headers),
      event.body,
      event.bodyTruncated ? 1 : 0,
      event.bodyBytes,
      JSON.stringify(event.edge)
    );

    // Keep only the latest MAX_BIN_EVENTS rows
    this.sql.exec(
      `DELETE FROM events WHERE seq NOT IN (SELECT seq FROM events ORDER BY seq DESC LIMIT ?)`,
      MAX_BIN_EVENTS
    );

    this.broadcast({ type: "event", event });

    return jsonResponse(
      { ok: true, id: event.id, receivedAt: event.receivedAt },
      200,
      corsHeaders,
      request.method === "HEAD"
    );
  }
}

// =========================================================
// Main Worker Router
// =========================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // --- Webhook Bin Creation ---
    if (path === "/api/webhook/create") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "POST" });
      }
      if (!env.WEBHOOK_BIN) {
        return jsonResponse({ error: "Webhook storage binding unavailable." }, 503);
      }
      const binId = crypto.randomUUID();
      const readToken = randomTokenHex(32);
      const tokenHash = await sha256Hex(readToken);
      const expiresAt = Date.now() + BIN_TTL_MS;

      const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(binId));
      await stub.fetch("https://internal/__init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ binId, tokenHash, expiresAt }),
      });

      return jsonResponse(
        {
          binId,
          readToken,
          ingestUrl: `${url.origin}/wh/${binId}`,
          expiresAt: new Date(expiresAt).toISOString(),
          maxEvents: MAX_BIN_EVENTS,
          maxBodyBytes: MAX_BODY_BYTES,
        },
        201
      );
    }

    // --- Webhook Bin Owner API (/api/webhook/<binId>/{events|ws}) ---
    const binApiMatch = path.match(/^\/api\/webhook\/([^/]+)(?:\/(events|ws))?$/);
    if (binApiMatch) {
      const [, binId, action] = binApiMatch;
      if (!UUID_RE.test(binId)) {
        return jsonResponse({ error: "Invalid bin ID" }, 400);
      }
      if (!env.WEBHOOK_BIN) {
        return jsonResponse({ error: "Webhook storage binding unavailable." }, 503);
      }
      const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(binId));
      const headers = new Headers(request.headers);

      if (action === "events") {
        return stub.fetch(new Request("https://internal/__events", { method: request.method, headers }));
      }
      if (action === "ws") {
        const wsUrl = new URL("https://internal/__ws");
        const token = url.searchParams.get("token") || "";
        wsUrl.searchParams.set("token", token);
        return stub.fetch(new Request(wsUrl.toString(), { method: "GET", headers }));
      }
      if (!action && request.method === "DELETE") {
        return stub.fetch(new Request("https://internal/__bin", { method: "DELETE", headers }));
      }
      return jsonResponse({ error: "Not Found" }, 404);
    }

    // --- Webhook Public Ingest (/wh/<binId>[/subpath]) ---
    const ingestMatch = path.match(/^\/wh\/([^/]+)(\/.*)?$/);
    if (ingestMatch) {
      const binId = ingestMatch[1];
      const subPath = ingestMatch[2] || "/";
      if (!UUID_RE.test(binId)) {
        return jsonResponse({ error: "Webhook bin not found" }, 404, {
          "X-Robots-Tag": "noindex, nofollow",
        });
      }
      if (!env.WEBHOOK_BIN) {
        return jsonResponse({ error: "Webhook storage binding unavailable." }, 503);
      }
      const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(binId));
      const forwardUrl = new URL(`https://internal${subPath}${url.search}`);
      forwardUrl.searchParams.set("__subpath", subPath);

      const bodyData =
        request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS"
          ? undefined
          : await request.arrayBuffer();

      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.set("x-internal-edge", JSON.stringify(getEdgeInfo(request)));

      const forwardReq = new Request(forwardUrl.toString(), {
        method: request.method,
        headers: forwardHeaders,
        body: bodyData,
      });
      return stub.fetch(forwardReq);
    }

    // --- Existing Stateless Utility APIs ---
    if (path === "/api/whoami") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET, HEAD" });
      }
      return jsonResponse(getEdgeInfo(request), 200, {}, request.method === "HEAD");
    }

    if (path === "/api/headers") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET, HEAD" });
      }
      const { headers, redacted } = collectHeaders(request);
      return jsonResponse({ headers, redacted }, 200, {}, request.method === "HEAD");
    }

    if (path === "/api/uuid") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET" });
      }
      return jsonResponse({ uuid: crypto.randomUUID() });
    }

    if (path.startsWith("/api/status/")) {
      const raw = path.slice("/api/status/".length).replace(/\/+$/, "");
      const code = parseInt(raw, 10);
      if (!/^\d{3}$/.test(raw) || code < 200 || code > 599) {
        return jsonResponse({ error: "Provide a valid HTTP status code between 200 and 599." }, 400);
      }
      if (code === 204 || code === 205 || code === 304) {
        return new Response(null, {
          status: code,
          headers: {
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      return jsonResponse(
        {
          status: code,
          message: `Echoed HTTP status ${code}`,
          method: request.method,
          edge: getEdgeInfo(request).colo || "local",
        },
        code,
        {},
        request.method === "HEAD"
      );
    }

    if (path === "/api/inspect") {
      const { headers, redacted } = collectHeaders(request);
      const query = {};
      for (const [k, v] of url.searchParams.entries()) {
        if (Object.prototype.hasOwnProperty.call(query, k)) {
          query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
        } else {
          query[k] = v;
        }
      }

      let body = "";
      let bodyTruncated = false;
      if (request.method !== "GET" && request.method !== "HEAD") {
        try {
          const text = await request.text();
          if (text.length > MAX_BODY_BYTES) {
            body = text.slice(0, MAX_BODY_BYTES);
            bodyTruncated = true;
          } else {
            body = text;
          }
        } catch {
          body = "[unreadable body]";
        }
      }

      return jsonResponse(
        {
          method: request.method,
          path,
          query,
          headers,
          redactedHeaders: redacted,
          body,
          bodyTruncated,
          edge: getEdgeInfo(request),
          timestamp: new Date().toISOString(),
        },
        200,
        {},
        request.method === "HEAD"
      );
    }

    return env.ASSETS.fetch(request);
  },
};
