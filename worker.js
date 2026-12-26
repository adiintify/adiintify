const MAX_BODY_BYTES = 16384;
const MAX_CONTACT_BODY_BYTES = 16384;
const MAX_INGEST_BODY_BYTES = 65536;
const MAX_INSPECT_BODY_BYTES = 65536;
const INTERNAL_HEADER = "x-adiintify-internal";
const MAX_BIN_EVENTS = 50;
const BIN_TTL_MS = 24 * 60 * 60 * 1000;
const WEBHOOK_CREATE_LIMIT = 10;
const WEBHOOK_CREATE_WINDOW_MS = 60 * 60 * 1000;
const CONTACT_RATE_LIMIT = 5;
const CONTACT_RATE_WINDOW_MS = 60 * 60 * 1000;
const CONTACT_REASONS = new Set([
  "Résumé request",
  "Role opportunity",
  "Speaking",
  "Collaboration",
  "Other",
]);
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/;
const SENSITIVE_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sanitizeHeaderValue(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

// Read a request body with a hard cap. Rejects early on Content-Length and
// stops streaming as soon as the cap is exceeded, so oversized bodies are
// never fully buffered in memory.
async function readBodyCapped(request, capBytes) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > capBytes) {
    return { bytes: null, tooLarge: true };
  }
  if (!request.body) return { bytes: new Uint8Array(0), tooLarge: false };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > capBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return { bytes: null, tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, tooLarge: false };
}

function encodeMimeHeaderWord(text) {
  const clean = sanitizeHeaderValue(text);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function formatTimestamps(date = new Date()) {
  const utc = date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
  const ist = `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(date)} IST`;
  return { ist, utc };
}

function buildContactMime({ from, to, replyToEmail, replyToName, subject, textBody, date }) {
  const safeFrom = sanitizeHeaderValue(from);
  const safeTo = sanitizeHeaderValue(to);
  const safeReplyEmail = sanitizeHeaderValue(replyToEmail);
  const safeReplyName = encodeMimeHeaderWord(sanitizeHeaderValue(replyToName).replace(/["<>]/g, ""));
  const encodedSubject = encodeMimeHeaderWord(subject);
  const msgId = `<${crypto.randomUUID()}@adiintify.com>`;

  const headers = [
    `From: adiintify.com contact <${safeFrom}>`,
    `To: <${safeTo}>`,
    `Reply-To: "${safeReplyName}" <${safeReplyEmail}>`,
    `Subject: ${encodedSubject}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: ${msgId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  return `${headers.join("\r\n")}\r\n\r\n${textBody}`;
}

async function checkRateLimit(env, bucket, ip, limit, windowMs) {
  if (!env.WEBHOOK_BIN) return { allowed: true, retryAfter: 0 };
  const ipHash = await sha256Hex(`rl:${bucket}:${ip || "unknown"}`);
  const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(`__ratelimit__:${bucket}`));
  const res = await stub.fetch("https://internal/__ratelimit", {
    method: "POST",
    headers: { "Content-Type": "application/json", [INTERNAL_HEADER]: "1" },
    body: JSON.stringify({ key: ipHash, limit, windowMs }),
  });
  return res.json();
}

async function verifyTurnstile(token, ip, secretKey) {
  if (!token || !secretKey) return false;
  const form = new URLSearchParams();
  form.set("secret", secretKey);
  form.set("response", token);
  if (ip && ip !== "Unavailable") form.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.success);
  } catch {
    return false;
  }
}

async function sendContactEmail(env, payload) {
  const toEmail = sanitizeHeaderValue(env.CONTACT_TO);
  const fromEmail = sanitizeHeaderValue(env.CONTACT_FROM);
  if (!env.CONTACT_EMAIL || typeof env.CONTACT_EMAIL.send !== "function" || !toEmail || !fromEmail) {
    return { ok: false, unconfigured: true };
  }

  const now = new Date();
  const { ist, utc } = formatTimestamps(now);
  const subject = sanitizeHeaderValue(`adiintify.com contact: ${payload.reason} from ${payload.name}`);
  const lines = [
    `Name: ${payload.name}`,
    `Company / Organisation: ${payload.company || "(not provided)"}`,
    `Email: ${payload.email}`,
    `Reason: ${payload.reason}`,
    `Submitted (IST): ${ist}`,
    `Submitted (UTC): ${utc}`,
    "",
    "Message:",
    payload.message,
  ];
  const rawMime = buildContactMime({
    from: fromEmail,
    to: toEmail,
    replyToEmail: payload.email,
    replyToName: payload.name,
    subject,
    textBody: lines.join("\r\n"),
    date: now,
  });

  try {
    const cfEmail = await import("cloudflare:email");
    const msg = new cfEmail.EmailMessage(fromEmail, toEmail, rawMime);
    await env.CONTACT_EMAIL.send(msg);
  } catch (err) {
    // Allow dependency-injected mock binding in Node.js unit tests without cloudflare:email
    if (err && err.code === "ERR_UNSUPPORTED_ESM_URL_SCHEME") {
      await env.CONTACT_EMAIL.send({
        from: fromEmail,
        to: toEmail,
        replyTo: payload.email,
        subject,
        raw: rawMime,
      });
    } else {
      return { ok: false, unconfigured: false };
    }
  }

  return { ok: true, unconfigured: false };
}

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
      CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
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

    // Internal routes are reachable only from the Worker router, which sets
    // INTERNAL_HEADER and strips any client-supplied copy. Anything else is 404.
    if (internalPath.startsWith("/__") && request.headers.get(INTERNAL_HEADER) !== "1") {
      return jsonResponse({ error: "Not Found" }, 404, { "X-Robots-Tag": "noindex, nofollow" });
    }

    // 0. Internal sliding-window rate limiter (used by /api/webhook/create and /api/contact)
    if (internalPath === "/__ratelimit" && request.method === "POST") {
      const { key, limit, windowMs } = await request.json();
      const now = Date.now();
      const rows = this.sql
        .exec("SELECT count, reset_at FROM rate_limits WHERE key = ?", String(key))
        .toArray();
      if (rows.length === 0 || Number(rows[0].reset_at) <= now) {
        const resetAt = now + Number(windowMs);
        this.sql.exec(
          "INSERT INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at",
          String(key),
          1,
          resetAt
        );
        return jsonResponse({ allowed: true, remaining: Math.max(0, Number(limit) - 1), retryAfter: 0 });
      }
      const currentCount = Number(rows[0].count);
      const resetAt = Number(rows[0].reset_at);
      if (currentCount >= Number(limit)) {
        return jsonResponse({
          allowed: false,
          remaining: 0,
          retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)),
        });
      }
      this.sql.exec(
        "UPDATE rate_limits SET count = ? WHERE key = ?",
        currentCount + 1,
        String(key)
      );
      return jsonResponse({
        allowed: true,
        remaining: Math.max(0, Number(limit) - currentCount - 1),
        retryAfter: 0,
      });
    }

    // 1. Initialize a new bin (called only by Worker POST /api/webhook/create)
    if (internalPath === "/__init" && request.method === "POST") {
      if (this.getMeta("token_hash")) {
        return jsonResponse({ error: "Bin already initialized." }, 409);
      }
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

    // 7. Public ingest (router forwards to fixed /__ingest; original subpath in __subpath)
    if (internalPath !== "/__ingest") {
      return jsonResponse({ error: "Not Found" }, 404, { "X-Robots-Tag": "noindex, nofollow" });
    }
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
    delete headers[INTERNAL_HEADER];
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
        const capped = await readBodyCapped(request, MAX_INGEST_BODY_BYTES);
        if (capped.tooLarge) {
          return jsonResponse({ error: "Request body is too large." }, 413, corsHeaders);
        }
        const rawBytes = capped.bytes;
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

    // --- Contact Form Configuration & Submission (Cloudflare Email Routing + send_email) ---
    if (path === "/api/contact/config") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET, HEAD" });
      }
      const siteKey = String(env.TURNSTILE_SITE_KEY || "").trim();
      const deliveryReady = Boolean(
        env.CONTACT_EMAIL &&
        typeof env.CONTACT_EMAIL.send === "function" &&
        sanitizeHeaderValue(env.CONTACT_TO) &&
        sanitizeHeaderValue(env.CONTACT_FROM) &&
        String(env.TURNSTILE_SECRET_KEY || "").trim() &&
        siteKey
      );
      return jsonResponse(
        { configured: deliveryReady, turnstileSiteKey: siteKey },
        200,
        {},
        request.method === "HEAD"
      );
    }

    if (path === "/api/contact") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "POST" });
      }

      // Same-origin enforcement
      const origin = request.headers.get("origin");
      if (!origin || origin !== url.origin) {
        return jsonResponse({ error: "Cross-origin submissions are not permitted." }, 403);
      }

      const contentType = (request.headers.get("content-type") || "").toLowerCase();
      if (!contentType.includes("application/json")) {
        return jsonResponse({ error: "Expected application/json request body." }, 415);
      }

      const clientIp = request.headers.get("cf-connecting-ip") || "unknown";

      let rawBytes;
      try {
        const capped = await readBodyCapped(request, MAX_CONTACT_BODY_BYTES);
        if (capped.tooLarge) {
          return jsonResponse({ error: "Request body is too large." }, 413);
        }
        rawBytes = capped.bytes;
      } catch {
        return jsonResponse({ error: "Could not read request body." }, 400);
      }

      let body;
      try {
        body = JSON.parse(new TextDecoder("utf-8").decode(rawBytes));
      } catch {
        return jsonResponse({ error: "Invalid JSON request body." }, 400);
      }
      if (!body || typeof body !== "object") {
        return jsonResponse({ error: "Invalid JSON payload." }, 400);
      }

      // Honeypot check: silently drop bot submissions without sending or logging
      if (String(body.website || "").trim().length > 0) {
        return jsonResponse({ ok: true, message: "Message sent. Thank you for reaching out." }, 200);
      }

      const name = sanitizeHeaderValue(body.name);
      const company = sanitizeHeaderValue(body.company);
      const email = sanitizeHeaderValue(body.email);
      const reason = sanitizeHeaderValue(body.reason);
      const message = String(body.message || "").trim();
      const turnstileToken = String(body.turnstileToken || "").trim();

      if (name.length < 2 || name.length > 100) {
        return jsonResponse({ error: "Please enter your name (2 to 100 characters)." }, 400);
      }
      if (company.length > 100) {
        return jsonResponse({ error: "Company name must be under 100 characters." }, 400);
      }
      if (email.length > 254 || !EMAIL_RE.test(email)) {
        return jsonResponse({ error: "Please enter a valid email address." }, 400);
      }
      if (!CONTACT_REASONS.has(reason)) {
        return jsonResponse({ error: "Please choose a valid reason." }, 400);
      }
      if (message.length < 10 || message.length > 5000) {
        return jsonResponse({ error: "Message must be between 10 and 5000 characters." }, 400);
      }

      const secretKey = String(env.TURNSTILE_SECRET_KEY || "").trim();
      if (
        !secretKey ||
        !env.CONTACT_EMAIL ||
        typeof env.CONTACT_EMAIL.send !== "function" ||
        !sanitizeHeaderValue(env.CONTACT_TO) ||
        !sanitizeHeaderValue(env.CONTACT_FROM)
      ) {
        return jsonResponse(
          { error: "Contact form delivery is not configured yet. Please reach out on LinkedIn or GitHub." },
          503
        );
      }

      const turnstileOk = await verifyTurnstile(turnstileToken, clientIp, secretKey);
      if (!turnstileOk) {
        return jsonResponse({ error: "Verification check failed. Please complete Turnstile and retry." }, 403);
      }

      const rl = await checkRateLimit(env, "contact-v2", clientIp, CONTACT_RATE_LIMIT, CONTACT_RATE_WINDOW_MS);
      if (!rl.allowed) {
        return jsonResponse(
          { error: "Too many messages sent. Please wait before trying again." },
          429,
          { "Retry-After": String(rl.retryAfter || 60) }
        );
      }

      const delivery = await sendContactEmail(env, { name, company, email, reason, message });
      if (!delivery.ok) {
        return jsonResponse(
          { error: "Message could not be delivered right now. Please try again later or reach out on LinkedIn." },
          502
        );
      }

      return jsonResponse({ ok: true, message: "Message sent. Thank you for reaching out." }, 200);
    }

    // --- Webhook Bin Creation (rate limited per hashed IP) ---
    if (path === "/api/webhook/create") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "POST" });
      }
      if (!env.WEBHOOK_BIN) {
        return jsonResponse({ error: "Webhook storage binding unavailable." }, 503);
      }
      const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
      const rl = await checkRateLimit(
        env,
        "webhook-create",
        clientIp,
        WEBHOOK_CREATE_LIMIT,
        WEBHOOK_CREATE_WINDOW_MS
      );
      if (!rl.allowed) {
        return jsonResponse(
          { error: "Too many bins created recently. Please wait before creating another." },
          429,
          { "Retry-After": String(rl.retryAfter || 60) }
        );
      }
      const binId = crypto.randomUUID();
      const readToken = randomTokenHex(32);
      const tokenHash = await sha256Hex(readToken);
      const expiresAt = Date.now() + BIN_TTL_MS;

      const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(binId));
      await stub.fetch("https://internal/__init", {
        method: "POST",
        headers: { "Content-Type": "application/json", [INTERNAL_HEADER]: "1" },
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
      headers.delete(INTERNAL_HEADER);
      headers.set(INTERNAL_HEADER, "1");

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
      // Internal DO routes must never be reachable through the public ingest
      // path. Reject before touching the Durable Object.
      if (subPath === "/__" || subPath.startsWith("/__")) {
        return jsonResponse({ error: "Webhook bin not found" }, 404, {
          "X-Robots-Tag": "noindex, nofollow",
        });
      }
      const stub = env.WEBHOOK_BIN.get(env.WEBHOOK_BIN.idFromName(binId));
      // Forward to a FIXED internal path; the original subpath travels only
      // as data in __subpath, never as the routed pathname.
      const forwardUrl = new URL("https://internal/__ingest");
      for (const [k, v] of url.searchParams.entries()) {
        if (k !== "__subpath") forwardUrl.searchParams.append(k, v);
      }
      forwardUrl.searchParams.set("__subpath", subPath);

      let bodyData;
      if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS") {
        const capped = await readBodyCapped(request, MAX_INGEST_BODY_BYTES);
        if (capped.tooLarge) {
          return jsonResponse({ error: "Request body is too large." }, 413, {
            "Access-Control-Allow-Origin": "*",
            "X-Robots-Tag": "noindex, nofollow",
          });
        }
        bodyData = capped.bytes;
      }

      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.delete(INTERNAL_HEADER);
      forwardHeaders.delete("x-internal-edge");
      forwardHeaders.set(INTERNAL_HEADER, "1");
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
          const capped = await readBodyCapped(request, MAX_INSPECT_BODY_BYTES);
          if (capped.tooLarge) {
            return jsonResponse({ error: "Request body is too large." }, 413);
          }
          const text = new TextDecoder("utf-8", { fatal: false }).decode(capped.bytes);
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
