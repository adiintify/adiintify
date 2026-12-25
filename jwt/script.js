(() => {
  "use strict";

  const jwtInput = document.getElementById("jwtInput");
  const sampleBtn = document.getElementById("sampleBtn");
  const clearBtn = document.getElementById("clearBtn");
  const jwtNotice = document.getElementById("jwtNotice");
  const headerOut = document.getElementById("headerOut");
  const payloadOut = document.getElementById("payloadOut");
  const metaAlg = document.getElementById("metaAlg");
  const metaIat = document.getElementById("metaIat");
  const metaNbf = document.getElementById("metaNbf");
  const metaExp = document.getElementById("metaExp");
  const metaSig = document.getElementById("metaSig");
  const findingsList = document.getElementById("findingsList");

  const SENSITIVE_KEY_RE = /(password|passwd|secret|token|api[_-]?key|private[_-]?key|ssn|credit|card)/i;

  function b64UrlToBytes(input) {
    let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4;
    if (pad === 2) base64 += "==";
    else if (pad === 3) base64 += "=";
    else if (pad !== 0) throw new Error("Invalid Base64URL length");
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function decodeJsonPart(part) {
    const bytes = b64UrlToBytes(part);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text);
  }

  function formatUnix(sec) {
    if (typeof sec !== "number" || !Number.isFinite(sec)) return "Not set";
    const d = new Date(sec * 1000);
    const diffSec = Math.round(sec - Date.now() / 1000);
    const absMin = Math.round(Math.abs(diffSec) / 60);
    const rel =
      absMin < 1
        ? "just now"
        : absMin < 120
          ? `${absMin}m ${diffSec >= 0 ? "from now" : "ago"}`
          : `${Math.round(absMin / 60)}h ${diffSec >= 0 ? "from now" : "ago"}`;
    return `${d.toISOString()} (${rel})`;
  }

  function addFinding(level, text) {
    const row = document.createElement("div");
    row.className = "finding";
    const pill = document.createElement("span");
    pill.className = `pill pill-${level}`;
    pill.textContent = level === "pass" ? "OK" : level === "warn" ? "WARN" : "RISK";
    const msg = document.createElement("span");
    msg.textContent = text;
    row.appendChild(pill);
    row.appendChild(msg);
    findingsList.appendChild(row);
  }

  function resetOutputs() {
    headerOut.textContent = "{}";
    payloadOut.textContent = "{}";
    metaAlg.textContent = "-";
    metaIat.textContent = "-";
    metaNbf.textContent = "-";
    metaExp.textContent = "-";
    metaSig.textContent = "-";
    findingsList.textContent = "";
  }

  function analyze(raw) {
    const token = raw.trim().replace(/^Bearer\s+/i, "");
    resetOutputs();

    if (!token) {
      jwtNotice.textContent = "";
      const p = document.createElement("p");
      p.className = "notice";
      p.textContent = "Paste a JWT above to run offline security checks.";
      findingsList.appendChild(p);
      return;
    }

    const parts = token.split(".");
    if (parts.length !== 3) {
      jwtNotice.className = "notice notice-bad";
      jwtNotice.textContent = `Expected 3 dot-separated segments, found ${parts.length}.`;
      return;
    }

    let header;
    let payload;
    let sigBytes = 0;

    try {
      header = decodeJsonPart(parts[0]);
      payload = decodeJsonPart(parts[1]);
      sigBytes = parts[2] ? b64UrlToBytes(parts[2]).length : 0;
    } catch (err) {
      jwtNotice.className = "notice notice-bad";
      jwtNotice.textContent = err instanceof Error ? `Decode error: ${err.message}` : "Could not decode token.";
      return;
    }

    jwtNotice.className = "notice notice-ok";
    jwtNotice.textContent = "Decoded locally. Signature verification requires the issuer's key.";

    headerOut.textContent = JSON.stringify(header, null, 2);
    payloadOut.textContent = JSON.stringify(payload, null, 2);

    const alg = String(header.alg || "(missing)");
    metaAlg.textContent = alg;
    metaIat.textContent = formatUnix(payload.iat);
    metaNbf.textContent = formatUnix(payload.nbf);
    metaExp.textContent = formatUnix(payload.exp);
    metaSig.textContent = sigBytes > 0 ? `${sigBytes} bytes` : "None (unsigned)";

    // Security checks
    if (alg.toLowerCase() === "none" || !header.alg) {
      addFinding("fail", "Algorithm is 'none' or missing. Never accept unsigned JWTs in production.");
    } else if (alg.startsWith("HS")) {
      addFinding("warn", `Symmetric algorithm (${alg}). Ensure strong random secrets (>= 256 bits) and never share the key with verifying services that shouldn't sign.`);
    } else if (alg.startsWith("RS") || alg.startsWith("ES") || alg.startsWith("PS") || alg === "EdDSA") {
      addFinding("pass", `Asymmetric algorithm (${alg}). Verify against an explicit server-side allowlist.`);
    } else {
      addFinding("warn", `Uncommon algorithm (${alg}). Confirm your JWT library validates it explicitly.`);
    }

    if (sigBytes === 0) {
      addFinding("fail", "Token carries no signature bytes.");
    }

    if (header.jwk || header.jku || header.x5u) {
      addFinding("fail", "Header contains embedded key/URL parameter (jwk/jku/x5u). Never trust attacker-controlled key locations.");
    }

    if (typeof payload.exp !== "number") {
      addFinding("fail", "Missing 'exp' claim. Tokens without expiration live forever if leaked.");
    } else {
      const nowSec = Date.now() / 1000;
      if (payload.exp < nowSec) {
        addFinding("warn", "Token is already expired.");
      } else {
        addFinding("pass", "Token is within its expiration window.");
      }
      if (typeof payload.iat === "number") {
        const lifeHours = (payload.exp - payload.iat) / 3600;
        if (lifeHours > 24) {
          addFinding("warn", `Long lifetime (${Math.round(lifeHours)} hours). Consider short-lived access tokens with refresh rotation.`);
        }
      }
    }

    if (!payload.iss) addFinding("warn", "Missing 'iss' (issuer) claim. Validate expected issuer when verifying.");
    if (!payload.aud) addFinding("warn", "Missing 'aud' (audience) claim. Validate audience to prevent cross-service token replay.");

    const suspiciousKeys = Object.keys(payload).filter((k) => SENSITIVE_KEY_RE.test(k));
    if (suspiciousKeys.length > 0) {
      addFinding("fail", `Payload contains potentially sensitive keys (${suspiciousKeys.join(", ")}). JWT payloads are encoded, not encrypted.`);
    } else {
      addFinding("pass", "No obviously sensitive key names found in the top-level payload.");
    }

    if (token.length > 2048) {
      addFinding("warn", `Large token (${token.length} chars). Watch out for HTTP header/cookie size limits.`);
    }
  }

  function makeSampleJwt() {
    const enc = (obj) =>
      btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "HS256", typ: "JWT" };
    const payload = {
      sub: "user_demo_123",
      name: "Demo Visitor",
      role: "reader",
      iss: "https://adiintify.com",
      iat: now - 300,
      exp: now + 3600 * 72,
      api_key: "redacted-example",
    };
    return `${enc(header)}.${enc(payload)}.demoSignatureNotCryptographicallyValid`;
  }

  jwtInput.addEventListener("input", () => analyze(jwtInput.value));
  sampleBtn.addEventListener("click", () => {
    jwtInput.value = makeSampleJwt();
    analyze(jwtInput.value);
  });
  clearBtn.addEventListener("click", () => {
    jwtInput.value = "";
    analyze("");
  });

  analyze("");
})();
