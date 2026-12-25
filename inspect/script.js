(() => {
  "use strict";

  const edgeIp = document.getElementById("edgeIp");
  const edgeAsn = document.getElementById("edgeAsn");
  const edgeLoc = document.getElementById("edgeLoc");
  const edgeProto = document.getElementById("edgeProto");
  const edgeCipher = document.getElementById("edgeCipher");
  const inspectNotice = document.getElementById("inspectNotice");
  const responseMeta = document.getElementById("responseMeta");
  const responseOutput = document.getElementById("responseOutput");
  const refreshBtn = document.getElementById("refreshBtn");
  const copyJsonBtn = document.getElementById("copyJsonBtn");
  const copyCurlBtn = document.getElementById("copyCurlBtn");
  const curlExamples = document.getElementById("curlExamples");

  async function callEndpoint(path, method = "GET") {
    const start = performance.now();
    responseMeta.className = "notice";
    responseMeta.textContent = `${method} ${path} ...`;

    const init = {
      method,
      cache: "no-store",
      headers: { Accept: "application/json" },
    };

    if (method === "POST") {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify({ sample: "adiintify-inspect", sentAt: new Date().toISOString() });
    }

    try {
      const res = await fetch(path, init);
      const ms = Math.round(performance.now() - start);
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave plain text as-is
      }
      responseMeta.className = res.ok ? "notice notice-ok" : "notice notice-bad";
      responseMeta.textContent = `HTTP ${res.status} (${ms} ms) | ${method} ${path}`;
      responseOutput.textContent = formatted || "(empty body)";
      return { ok: true, res, text };
    } catch {
      const isLocal = location.hostname === "127.0.0.1" || location.hostname === "localhost";
      responseMeta.className = "notice";
      responseMeta.textContent = isLocal
        ? "Local preview mode: /api/* endpoints run live after deploying to Cloudflare Workers."
        : "Request failed or endpoint unreachable.";
      if (isLocal) {
        responseOutput.textContent = JSON.stringify(
          {
            note: "Local preview simulation",
            method,
            path,
            edge: { ip: "127.0.0.1", asn: "AS0", colo: "LOCAL", tlsVersion: "N/A" },
          },
          null,
          2
        );
      }
      return { ok: false };
    }
  }

  async function loadSummary() {
    inspectNotice.textContent = "";
    try {
      const res = await fetch("/api/inspect", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const e = data.edge || {};

      edgeIp.textContent = e.ip || "Unavailable";
      edgeAsn.textContent = [e.asn, e.asOrganization].filter(Boolean).join(" | ") || "Unavailable";
      edgeLoc.textContent = [e.city, e.region, e.country].filter(Boolean).join(", ") || "Unavailable";
      edgeProto.textContent =
        [e.colo ? `Colo ${e.colo}` : "", e.httpProtocol, e.tlsVersion].filter(Boolean).join(" | ") || "HTTPS";
      edgeCipher.textContent = e.tlsCipher || "Unavailable";

      responseMeta.className = "notice notice-ok";
      responseMeta.textContent = `HTTP ${res.status} | GET /api/inspect`;
      responseOutput.textContent = JSON.stringify(data, null, 2);
    } catch {
      const isLocal = location.hostname === "127.0.0.1" || location.hostname === "localhost";
      edgeIp.textContent = isLocal ? "127.0.0.1 (localhost)" : "Unavailable";
      edgeAsn.textContent = isLocal ? "AS0 | Live on Cloudflare deploy" : "Unavailable";
      edgeLoc.textContent = isLocal ? "Local machine" : "Unavailable";
      edgeProto.textContent = isLocal ? "HTTP preview" : location.protocol.replace(":", "").toUpperCase();
      edgeCipher.textContent = isLocal ? "Live on HTTPS deploy" : "Unavailable";
      inspectNotice.textContent = isLocal
        ? "Previewing locally via static server. Push to Cloudflare Workers for live request.cf telemetry."
        : "Could not reach /api/inspect.";
    }
  }

  document.querySelectorAll("[data-endpoint]").forEach((btn) => {
    btn.addEventListener("click", () => {
      callEndpoint(btn.getAttribute("data-endpoint"), btn.getAttribute("data-method") || "GET");
    });
  });

  if (refreshBtn) refreshBtn.addEventListener("click", loadSummary);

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

  if (copyJsonBtn) {
    copyJsonBtn.addEventListener("click", () => copyText(responseOutput.textContent || "", copyJsonBtn));
  }
  if (copyCurlBtn && curlExamples) {
    copyCurlBtn.addEventListener("click", () => copyText(curlExamples.textContent || "", copyCurlBtn));
  }

  loadSummary();
})();
