(() => {
  "use strict";

  const tabAudit = document.getElementById("tabAudit");
  const tabBuild = document.getElementById("tabBuild");
  const panelAudit = document.getElementById("panelAudit");
  const panelBuild = document.getElementById("panelBuild");

  const headersInput = document.getElementById("headersInput");
  const loadSampleGood = document.getElementById("loadSampleGood");
  const loadSampleWeak = document.getElementById("loadSampleWeak");
  const gradeBox = document.getElementById("gradeBox");
  const auditFindings = document.getElementById("auditFindings");

  const formatSelect = document.getElementById("formatSelect");
  const configOutput = document.getElementById("configOutput");
  const copyConfigBtn = document.getElementById("copyConfigBtn");

  const builderIds = [
    "optDefaultNone",
    "optScriptSelf",
    "optStyleSelf",
    "optFontSelf",
    "optImgSelfData",
    "optConnectNone",
    "optFrameNone",
    "optUpgradeHttps",
    "optHsts",
    "optCoopCorp",
  ];

  const SAMPLE_GOOD = [
    "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    "Content-Security-Policy: default-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; upgrade-insecure-requests",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy: same-origin",
    "Cross-Origin-Resource-Policy: same-origin",
  ].join("\n");

  const SAMPLE_WEAK = [
    "Server: nginx/1.18.0",
    "X-Powered-By: Express",
    "Content-Security-Policy: default-src * 'unsafe-inline' 'unsafe-eval'",
    "X-Frame-Options: ALLOWALL",
  ].join("\n");

  function setTab(mode) {
    const isAudit = mode === "audit";
    tabAudit.classList.toggle("active", isAudit);
    tabAudit.setAttribute("aria-selected", String(isAudit));
    tabBuild.classList.toggle("active", !isAudit);
    tabBuild.setAttribute("aria-selected", String(!isAudit));
    panelAudit.classList.toggle("hidden", !isAudit);
    panelBuild.classList.toggle("hidden", isAudit);
  }

  function addFinding(level, label, text) {
    const row = document.createElement("div");
    row.className = "finding";
    const pill = document.createElement("span");
    pill.className = `pill pill-${level}`;
    pill.textContent = label;
    const msg = document.createElement("span");
    msg.textContent = text;
    row.appendChild(pill);
    row.appendChild(msg);
    auditFindings.appendChild(row);
  }

  function parseHeaders(raw) {
    const map = Object.create(null);
    raw.split(/\r?\n/).forEach((line) => {
      const idx = line.indexOf(":");
      if (idx <= 0) return;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      if (key) map[key] = map[key] ? `${map[key]}, ${val}` : val;
    });
    return map;
  }

  function auditHeaders() {
    const raw = headersInput.value.trim();
    auditFindings.textContent = "";

    if (!raw) {
      gradeBox.textContent = "-";
      gradeBox.className = "grade-box grade-mid";
      const p = document.createElement("p");
      p.className = "notice";
      p.textContent = "Paste response headers above to run the audit.";
      auditFindings.appendChild(p);
      return;
    }

    const h = parseHeaders(raw);
    let score = 100;

    const csp = h["content-security-policy"] || "";
    if (!csp) {
      score -= 30;
      addFinding("fail", "MISS", "Content-Security-Policy is missing. Add a strict CSP to limit XSS impact.");
    } else if (csp.includes("'unsafe-inline'") || csp.includes("'unsafe-eval'")) {
      score -= 18;
      addFinding("warn", "WEAK", "CSP contains 'unsafe-inline' or 'unsafe-eval', which weakens XSS protection.");
    } else if (/default-src\s+\*/.test(csp)) {
      score -= 18;
      addFinding("warn", "WEAK", "CSP uses wildcard default-src *.");
    } else {
      addFinding("pass", "PASS", "Content-Security-Policy is present without unsafe-inline or unsafe-eval.");
    }

    const hsts = h["strict-transport-security"] || "";
    if (!hsts) {
      score -= 20;
      addFinding("fail", "MISS", "Strict-Transport-Security (HSTS) is missing.");
    } else {
      const match = hsts.match(/max-age=(\d+)/i);
      const maxAge = match ? parseInt(match[1], 10) : 0;
      if (maxAge < 15768000) {
        score -= 8;
        addFinding("warn", "WEAK", `HSTS max-age is low (${maxAge}s). Aim for 31536000 (1 year).`);
      } else {
        addFinding("pass", "PASS", "HSTS is configured with a strong max-age.");
      }
    }

    if ((h["x-content-type-options"] || "").toLowerCase() === "nosniff") {
      addFinding("pass", "PASS", "X-Content-Type-Options: nosniff prevents MIME sniffing.");
    } else {
      score -= 10;
      addFinding("fail", "MISS", "Missing X-Content-Type-Options: nosniff.");
    }

    const xfo = (h["x-frame-options"] || "").toUpperCase();
    const hasFrameAncestors = /frame-ancestors\s+/i.test(csp);
    if (xfo === "DENY" || xfo === "SAMEORIGIN" || hasFrameAncestors) {
      addFinding("pass", "PASS", "Clickjacking protection is present (X-Frame-Options or CSP frame-ancestors).");
    } else {
      score -= 10;
      addFinding("fail", "MISS", "Missing clickjacking protection (set frame-ancestors 'none' or X-Frame-Options: DENY).");
    }

    if (h["referrer-policy"]) {
      addFinding("pass", "PASS", `Referrer-Policy set (${h["referrer-policy"]}).`);
    } else {
      score -= 6;
      addFinding("warn", "MISS", "Missing Referrer-Policy (recommended: strict-origin-when-cross-origin).");
    }

    if (h["permissions-policy"]) {
      addFinding("pass", "PASS", "Permissions-Policy restricts unused browser capabilities.");
    } else {
      score -= 6;
      addFinding("warn", "MISS", "Missing Permissions-Policy.");
    }

    if (h["cross-origin-opener-policy"]) {
      addFinding("pass", "PASS", `Cross-Origin-Opener-Policy set (${h["cross-origin-opener-policy"]}).`);
    } else {
      score -= 4;
      addFinding("warn", "INFO", "Consider adding Cross-Origin-Opener-Policy: same-origin.");
    }

    if (h["cross-origin-resource-policy"]) {
      addFinding("pass", "PASS", `Cross-Origin-Resource-Policy set (${h["cross-origin-resource-policy"]}).`);
    } else {
      score -= 4;
      addFinding("warn", "INFO", "Consider adding Cross-Origin-Resource-Policy: same-origin.");
    }

    if (h["x-powered-by"]) {
      score -= 5;
      addFinding("warn", "LEAK", `X-Powered-By discloses stack info (${h["x-powered-by"]}). Consider removing it.`);
    }
    if (h["server"] && /\d+\.\d+/.test(h["server"])) {
      score -= 5;
      addFinding("warn", "LEAK", `Server header reveals a version number (${h["server"]}).`);
    }

    score = Math.max(0, Math.min(100, score));
    let grade = "F";
    let cls = "grade-bad";
    if (score >= 95) { grade = "A+"; cls = "grade-good"; }
    else if (score >= 85) { grade = "A"; cls = "grade-good"; }
    else if (score >= 70) { grade = "B"; cls = "grade-mid"; }
    else if (score >= 55) { grade = "C"; cls = "grade-mid"; }
    else if (score >= 40) { grade = "D"; cls = "grade-bad"; }

    gradeBox.textContent = grade;
    gradeBox.className = `grade-box ${cls}`;
  }

  function buildConfig() {
    const on = (id) => Boolean(document.getElementById(id)?.checked);
    const directives = [];
    if (on("optDefaultNone")) directives.push("default-src 'none'");
    directives.push("base-uri 'self'", "form-action 'self'");
    if (on("optFrameNone")) directives.push("frame-ancestors 'none'");
    if (on("optScriptSelf")) directives.push("script-src 'self'");
    if (on("optStyleSelf")) directives.push("style-src 'self'");
    if (on("optFontSelf")) directives.push("font-src 'self'");
    if (on("optImgSelfData")) directives.push("img-src 'self' data:");
    directives.push(on("optConnectNone") ? "connect-src 'none'" : "connect-src 'self'");
    directives.push("object-src 'none'");
    if (on("optUpgradeHttps")) directives.push("upgrade-insecure-requests");

    const pairs = [
      ["Content-Security-Policy", directives.join("; ")],
      ["X-Content-Type-Options", "nosniff"],
      ["X-Frame-Options", "DENY"],
      ["Referrer-Policy", "strict-origin-when-cross-origin"],
      ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"],
    ];

    if (on("optHsts")) {
      pairs.unshift(["Strict-Transport-Security", "max-age=31536000; includeSubDomains"]);
    }
    if (on("optCoopCorp")) {
      pairs.push(["Cross-Origin-Opener-Policy", "same-origin"]);
      pairs.push(["Cross-Origin-Resource-Policy", "same-origin"]);
    }

    const fmt = formatSelect.value;
    if (fmt === "cloudflare") {
      configOutput.textContent = "/*\n" + pairs.map(([k, v]) => `  ${k}: ${v}`).join("\n");
    } else if (fmt === "nginx") {
      configOutput.textContent = pairs
        .map(([k, v]) => `add_header ${k} "${v}" always;`)
        .join("\n");
    } else {
      configOutput.textContent = pairs.map(([k, v]) => `${k}: ${v}`).join("\n");
    }
  }

  tabAudit.addEventListener("click", () => setTab("audit"));
  tabBuild.addEventListener("click", () => setTab("build"));
  headersInput.addEventListener("input", auditHeaders);
  loadSampleGood.addEventListener("click", () => {
    headersInput.value = SAMPLE_GOOD;
    auditHeaders();
  });
  loadSampleWeak.addEventListener("click", () => {
    headersInput.value = SAMPLE_WEAK;
    auditHeaders();
  });

  builderIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", buildConfig);
  });
  formatSelect.addEventListener("change", buildConfig);
  copyConfigBtn.addEventListener("click", async () => {
    const prev = copyConfigBtn.textContent;
    try {
      await navigator.clipboard.writeText(configOutput.textContent || "");
      copyConfigBtn.textContent = "Copied!";
    } catch {
      copyConfigBtn.textContent = "Failed";
    }
    window.setTimeout(() => {
      copyConfigBtn.textContent = prev;
    }, 1300);
  });

  buildConfig();
})();
