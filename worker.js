const MAX_BODY_BYTES = 16384;
const SENSITIVE_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie"]);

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
  return {
    ip: request.headers.get("cf-connecting-ip") || "Unavailable",
    asn: cf.asn ? `AS${cf.asn}` : "Unknown",
    asOrganization: cf.asOrganization || "Unknown network",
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

function collectHeaders(request) {
  const headers = {};
  const redacted = [];
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (SENSITIVE_HEADERS.has(lower)) {
      headers[lower] = "[redacted]";
      redacted.push(lower);
    } else {
      headers[lower] = value;
    }
  }
  return { headers, redacted };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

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
