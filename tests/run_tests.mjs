import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import worker, { WebhookBin } from "../worker.js";

const ROOT = path.resolve(import.meta.dirname, "..");

const HTML_FILES = [
  "index.html",
  "404.html",
  "webhook/index.html",
  "certwatch/index.html",
  "inspect/index.html",
  "jwt/index.html",
  "csp/index.html",
  "cidr/index.html",
  "encode/index.html",
  "password_generator/index.html",
];

const JS_FILES = [
  "app.js",
  "tool-footer.js",
  "worker.js",
  "webhook/script.js",
  "certwatch/script.mjs",
  "inspect/script.js",
  "jwt/script.js",
  "csp/script.js",
  "cidr/script.js",
  "encode/script.js",
  "password_generator/script.js",
];

const CSS_FILES = [
  "styles.css",
  "tool.css",
  "fonts.css",
  "webhook/style.css",
  "certwatch/style.css",
  "password_generator/style.css",
];

function readRepoFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function makeCfRequest(url, options = {}) {
  const req = new Request(url, options);
  Object.defineProperty(req, "cf", {
    value: {
      asn: 13335,
      asOrganization: "Cloudflare, Inc.,",
      city: "Bengaluru",
      region: "Karnataka",
      country: "IN",
      timezone: "Asia/Kolkata",
      colo: "BLR",
      httpProtocol: "HTTP/3",
      tlsVersion: "TLSv1.3",
      tlsCipher: "AEAD-AES128-GCM-SHA256",
    },
    configurable: true,
  });
  return req;
}

const mockEnv = {
  ASSETS: {
    fetch: async (req) => new Response(`ASSET:${new URL(req.url).pathname}`, { status: 200 }),
  },
};

// =========================================================
// 1. Worker API Tests
// =========================================================
test("worker: GET /api/whoami returns edge telemetry and strict headers", async () => {
  const req = makeCfRequest("https://adiintify.com/api/whoami", {
    headers: { "cf-connecting-ip": "203.0.113.7" },
  });
  const res = await worker.fetch(req, mockEnv);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store, private");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.match(res.headers.get("content-security-policy") || "", /default-src 'none'/);

  const body = await res.json();
  assert.equal(body.ip, "203.0.113.7");
  assert.equal(body.asn, "AS13335");
  assert.equal(body.asOrganization, "Cloudflare, Inc.");
  assert.equal(body.city, "Bengaluru");
  assert.equal(body.colo, "BLR");
  assert.equal(body.tlsVersion, "TLSv1.3");
});

test("worker: HEAD /api/whoami returns empty body and POST returns 405", async () => {
  const headRes = await worker.fetch(makeCfRequest("https://adiintify.com/api/whoami", { method: "HEAD" }), mockEnv);
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), "");

  const postRes = await worker.fetch(makeCfRequest("https://adiintify.com/api/whoami", { method: "POST" }), mockEnv);
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get("allow"), "GET, HEAD");
});

test("worker: /api/inspect echoes repeated query params and redacts sensitive headers", async () => {
  const req = makeCfRequest("https://adiintify.com/api/inspect?tag=sec&tag=cloud&ok=1", {
    method: "POST",
    headers: {
      "cf-connecting-ip": "198.51.100.5",
      authorization: "Bearer secret-token",
      cookie: "session=supersecret",
      "x-custom-test": "hello",
    },
    body: JSON.stringify({ hello: "world" }),
  });
  const res = await worker.fetch(req, mockEnv);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.method, "POST");
  assert.deepEqual(data.query.tag, ["sec", "cloud"]);
  assert.equal(data.query.ok, "1");
  assert.equal(data.headers.authorization, "[redacted]");
  assert.equal(data.headers.cookie, "[redacted]");
  assert.equal(data.headers["x-custom-test"], "hello");
  assert.ok(data.redactedHeaders.includes("authorization"));
  assert.ok(data.redactedHeaders.includes("cookie"));
  assert.equal(data.bodyTruncated, false);
});

test("worker: /api/inspect truncates bodies over 16KB", async () => {
  const bigBody = "A".repeat(20000);
  const req = makeCfRequest("https://adiintify.com/api/inspect", {
    method: "POST",
    body: bigBody,
  });
  const res = await worker.fetch(req, mockEnv);
  const data = await res.json();
  assert.equal(data.bodyTruncated, true);
  assert.equal(data.body.length, 16384);
});

test("worker: /api/headers and /api/uuid work properly", async () => {
  const hRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/headers", {
      headers: { cookie: "a=b", "x-ok": "yes" },
    }),
    mockEnv
  );
  const hData = await hRes.json();
  assert.equal(hData.headers.cookie, "[redacted]");
  assert.equal(hData.headers["x-ok"], "yes");

  const uRes = await worker.fetch(makeCfRequest("https://adiintify.com/api/uuid"), mockEnv);
  const uData = await uRes.json();
  assert.match(uData.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test("worker: /api/status handles valid, bodyless, and invalid status codes", async () => {
  for (const code of [200, 403, 429, 500]) {
    const r = await worker.fetch(makeCfRequest(`https://adiintify.com/api/status/${code}`), mockEnv);
    assert.equal(r.status, code);
  }
  for (const code of [204, 205, 304]) {
    const r = await worker.fetch(makeCfRequest(`https://adiintify.com/api/status/${code}`), mockEnv);
    assert.equal(r.status, code);
    assert.equal(await r.text(), "");
  }
  for (const bad of ["101", "999", "abc", "2000"]) {
    const r = await worker.fetch(makeCfRequest(`https://adiintify.com/api/status/${bad}`), mockEnv);
    assert.equal(r.status, 400);
  }
});

test("worker: delegates non-API requests to ASSETS binding", async () => {
  const res = await worker.fetch(makeCfRequest("https://adiintify.com/styles.css"), mockEnv);
  assert.equal(await res.text(), "ASSET:/styles.css");
});

// =========================================================
// 2. Security, Style & Asset Integrity Tests
// =========================================================
test("hygiene: zero em dashes, zero inline handlers/styles, zero external fonts, zero innerHTML code", () => {
  const allFiles = [...HTML_FILES, ...JS_FILES, ...CSS_FILES, "_headers", "README.md"];
  for (const rel of allFiles) {
    const content = readRepoFile(rel);
    assert.doesNotMatch(content, /—|&mdash;/, `${rel} contains an em dash`);
    assert.doesNotMatch(content, /googleapis|gstatic/i, `${rel} references external Google Fonts`);
  }

  for (const rel of HTML_FILES) {
    const html = readRepoFile(rel);
    assert.doesNotMatch(html, /\bonclick=/i, `${rel} contains inline onclick`);
    assert.doesNotMatch(html, /\sstyle=/i, `${rel} contains inline style attribute`);
    const blankLinks = html.match(/<a\b[^>]*target="_blank"[^>]*>/gi) || [];
    for (const tag of blankLinks) {
      assert.match(tag, /rel="noopener noreferrer"/, `${rel} missing rel=noopener noreferrer on: ${tag}`);
    }
  }

  for (const rel of JS_FILES) {
    const js = readRepoFile(rel);
    assert.doesNotMatch(js, /\.innerHTML\s*=/, `${rel} assigns to innerHTML`);
    assert.doesNotMatch(js, /document\.write\s*\(/, `${rel} uses document.write`);
  }
});

test("security headers: strict CSP, self-only fonts/styles, connect-src none on offline tools", () => {
  const headers = readRepoFile("_headers");
  assert.doesNotMatch(headers, /unsafe-inline|unsafe-eval|interest-cohort/);
  assert.doesNotMatch(headers, /googleapis|gstatic/);

  for (const route of ["/password_generator/*", "/jwt/*", "/csp/*", "/cidr/*", "/encode/*"]) {
    const sectionRe = new RegExp(`${route.replace(/[/*]/g, "\\$&")}[\\s\\S]*?connect-src 'none'`);
    assert.match(headers, sectionRe, `Missing connect-src 'none' for ${route}`);
  }
});

test("assetsignore: hides internal files and tests", () => {
  const ignore = readRepoFile(".assetsignore").split(/\r?\n/).map((s) => s.trim());
  for (const entry of [".git", ".github", "wrangler.jsonc", "worker.js", "README.md", "PP.png", "tests", "scripts"]) {
    assert.ok(ignore.includes(entry), `.assetsignore missing ${entry}`);
  }
});

test("wrangler.jsonc: valid config with existing entry point and assets directory", () => {
  const cfg = JSON.parse(readRepoFile("wrangler.jsonc"));
  assert.equal(cfg.name, "adiintify");
  assert.ok(fs.existsSync(path.join(ROOT, cfg.main)), "worker entry missing");
  assert.equal(cfg.assets.not_found_handling, "404-page");
  assert.ok(Array.isArray(cfg.assets.run_worker_first));
  assert.ok(cfg.assets.run_worker_first.includes("/wh/*"), "run_worker_first must include /wh/*");
  assert.ok(cfg.assets.run_worker_first.includes("/api/*"), "run_worker_first must include /api/*");
});

test("internal links & assets: every local href/src resolves on disk", () => {
  for (const rel of HTML_FILES) {
    const html = readRepoFile(rel);
    const dir = path.dirname(path.join(ROOT, rel));
    const matches = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);

    for (const ref of matches) {
      if (/^(https?:|mailto:|#)/i.test(ref)) continue;
      const clean = ref.split("#")[0].split("?")[0];
      if (!clean) continue;

      const resolved = clean.startsWith("/")
        ? path.join(ROOT, clean.slice(1))
        : path.join(dir, clean);

      const exists =
        fs.existsSync(resolved) &&
        (fs.statSync(resolved).isFile() || fs.existsSync(path.join(resolved, "index.html")));
      assert.ok(exists, `${rel}: broken local reference "${ref}" -> ${resolved}`);
    }
  }
});

test("sitemap.xml: every URL corresponds to an existing page", () => {
  const xml = readRepoFile("sitemap.xml");
  const locs = [...xml.matchAll(/<loc>https:\/\/adiintify\.com(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length >= 7, "Expected all public pages in sitemap.xml");
  for (const loc of locs) {
    const target = loc === "/" ? path.join(ROOT, "index.html") : path.join(ROOT, loc.slice(1), "index.html");
    assert.ok(fs.existsSync(target), `Sitemap URL missing on disk: ${loc}`);
  }
});

test("index.html: JSON-LD valid and nav sections match data-spy ids", () => {
  const html = readRepoFile("index.html");
  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, "Missing JSON-LD");
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld["@type"], "Person");
  assert.equal(ld.name, "Aditya Nama");

  const spyIds = new Set([...html.matchAll(/id="([^"]+)"\s+data-spy/g)].map((m) => m[1]));
  const navTargets = [...html.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(navTargets.length > 0);
  for (const id of navTargets) {
    assert.ok(spyIds.has(id), `Nav links to missing data-spy section #${id}`);
  }

  // Every hash link href="#..." must match a real id="..." on the page
  const hashTargets = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  for (const id of hashTargets) {
    assert.match(html, new RegExp(`id="${id}"`), `Broken anchor link #${id}`);
  }

  // Guard against content-visibility breaking smooth anchor-scroll offsets
  const styles = readRepoFile("styles.css");
  assert.doesNotMatch(styles, /content-visibility\s*:\s*auto/, "content-visibility: auto breaks anchor scroll offsets");
});

test("no stale /bot/ references remain in HTML pages or README", () => {
  for (const rel of [...HTML_FILES, "README.md", "sitemap.xml"]) {
    const content = readRepoFile(rel);
    assert.doesNotMatch(content, /href="\/bot\/"|adiintify\.com\/bot\//i, `${rel} still links to removed /bot/`);
  }
});

// =========================================================
// 3. Tool Logic & Edge-Case Tests
// =========================================================
test("password_generator: uses CSPRNG only and has 256 unique words", () => {
  const js = readRepoFile("password_generator/script.js");
  assert.doesNotMatch(js, /Math\.random\s*\(/);
  assert.match(js, /getRandomValues/);

  const match = js.match(/const WORD_LIST = \[([\s\S]*?)\];/);
  assert.ok(match);
  const words = match[1].match(/"[a-z]+"/g) || [];
  assert.equal(words.length, 256);
  assert.equal(new Set(words).size, 256);
});

test("csp tool: hardened _headers scores A+ and weak sample scores poorly", () => {
  const raw = readRepoFile("_headers").split(/\r?\n/);
  const globalHeaders = raw.slice(1, 8).map((l) => l.trim()).filter(Boolean);
  const cspLine = raw.find((l) => l.trim().startsWith("Content-Security-Policy:") && l.includes("connect-src 'none'")).trim();
  const headersSample = [cspLine, ...globalHeaders].join("\n");

  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: "",
      textContent: "",
      className: "",
      checked: true,
      children: [],
      listeners: {},
      classList: {
        toggle() {},
      },
      setAttribute() {},
      appendChild(c) { this.children.push(c); },
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    };
    elements.set(id, el);
    return el;
  };
  [
    "tabAudit", "tabBuild", "panelAudit", "panelBuild", "headersInput",
    "loadSampleGood", "loadSampleWeak", "gradeBox", "auditFindings",
    "formatSelect", "configOutput", "copyConfigBtn",
    "optDefaultNone", "optScriptSelf", "optStyleSelf", "optFontSelf",
    "optImgSelfData", "optConnectNone", "optFrameNone", "optUpgradeHttps",
    "optHsts", "optCoopCorp",
  ].forEach(makeEl);
  elements.get("formatSelect").value = "cloudflare";

  const ctx = vm.createContext({
    document: {
      getElementById: (id) => elements.get(id) || makeEl(id),
      createElement: () => makeEl("tmp"),
    },
    navigator: { clipboard: { writeText: async () => {} } },
    window: { setTimeout },
    console,
  });

  vm.runInContext(readRepoFile("csp/script.js"), ctx);

  // Test our real _headers
  elements.get("headersInput").value = headersSample;
  elements.get("headersInput").listeners.input();
  assert.equal(elements.get("gradeBox").textContent, "A+");

  // Test weak sample
  elements.get("loadSampleWeak").listeners.click();
  assert.match(elements.get("gradeBox").textContent, /^[DF]$/);
});

test("cidr tool: accurate calculations for /24, /31, /32, and /0", () => {
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: "10.0.1.0/24",
      textContent: "",
      className: "",
      listeners: {},
      getAttribute(k) { return this[k]; },
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    };
    elements.set(id, el);
    return el;
  };
  [
    "cidrInput", "cidrNotice", "outNetwork", "outBroadcast", "outMask",
    "outWildcard", "outTotal", "outScope", "outFirst", "outLast", "outUsable",
    "aws0", "aws1", "aws2", "aws3", "awsB", "awsUsable", "outBinary",
  ].forEach(makeEl);

  const ctx = vm.createContext({
    document: {
      getElementById: (id) => elements.get(id) || makeEl(id),
      querySelectorAll: () => [],
    },
    console,
  });
  vm.runInContext(readRepoFile("cidr/script.js"), ctx);

  assert.equal(elements.get("outNetwork").textContent, "10.0.1.0/24");
  assert.equal(elements.get("outBroadcast").textContent, "10.0.1.255");
  assert.equal(elements.get("outUsable").textContent, "254");
  assert.equal(elements.get("awsUsable").textContent, "251");
  assert.equal(elements.get("outScope").textContent, "Private (RFC1918)");

  // /32
  elements.get("cidrInput").value = "192.168.1.5/32";
  elements.get("cidrInput").listeners.input();
  assert.equal(elements.get("outUsable").textContent, "1");
  assert.match(elements.get("awsUsable").textContent, /N\/A/);

  // /31 RFC3021
  elements.get("cidrInput").value = "10.0.0.0/31";
  elements.get("cidrInput").listeners.input();
  assert.match(elements.get("outUsable").textContent, /^2/);

  // /0 overflow edge case
  elements.get("cidrInput").value = "0.0.0.0/0";
  elements.get("cidrInput").listeners.input();
  assert.equal(elements.get("outMask").textContent, "0.0.0.0");
  assert.equal(elements.get("outBroadcast").textContent, "255.255.255.255");

  // Invalid CIDR
  elements.get("cidrInput").value = "999.0.0.1/24";
  elements.get("cidrInput").listeners.input();
  assert.match(elements.get("cidrNotice").textContent, /Octets/);
});

test("jwt tool: decodes valid token and catches alg:none + sensitive keys", () => {
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: "",
      textContent: "",
      className: "",
      children: [],
      listeners: {},
      appendChild(c) { this.children.push(c); },
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    };
    elements.set(id, el);
    return el;
  };
  [
    "jwtInput", "sampleBtn", "clearBtn", "jwtNotice", "headerOut", "payloadOut",
    "metaAlg", "metaIat", "metaNbf", "metaExp", "metaSig", "findingsList",
  ].forEach(makeEl);

  const ctx = vm.createContext({
    document: {
      getElementById: (id) => elements.get(id) || makeEl(id),
      createElement: () => makeEl("tmp"),
    },
    TextDecoder,
    atob,
    btoa,
    Date,
    console,
  });
  vm.runInContext(readRepoFile("jwt/script.js"), ctx);

  // Trigger sample JWT
  elements.get("sampleBtn").listeners.click();
  assert.equal(elements.get("metaAlg").textContent, "HS256");
  const allFindings = elements.get("findingsList").children.map((r) => r.children[1]?.textContent || "").join("\n");
  assert.match(allFindings, /Symmetric algorithm/);
  assert.match(allFindings, /sensitive keys/i);

  // Test alg:none + missing exp
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  elements.get("jwtInput").value = `${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: "alice" })}.`;
  elements.get("jwtInput").listeners.input();
  const noneFindings = elements.get("findingsList").children.map((r) => r.children[1]?.textContent || "").join("\n");
  assert.match(noneFindings, /'none'/);
  assert.match(noneFindings, /Missing 'exp'/);
});

test("encode tool: UTF-8 round-trip for Base64, Base64URL, URL, Hex, HTML, and SHA-256", async () => {
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: "",
      textContent: "",
      className: "",
      listeners: {},
      classList: { toggle() {} },
      setAttribute() {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    };
    elements.set(id, el);
    return el;
  };
  [
    "tabEncode", "tabHash", "panelEncode", "panelHash", "codecSelect",
    "encodeIn", "encodeOut", "encodeBtn", "decodeBtn", "copyEncodeBtn",
    "swapBtn", "encodeNotice", "hashIn", "hmacKey", "outSha1", "outSha256",
    "outSha384", "outSha512", "lbl1", "lbl2", "lbl3", "lbl4", "hashNotice",
  ].forEach(makeEl);

  const ctx = vm.createContext({
    document: { getElementById: (id) => elements.get(id) || makeEl(id) },
    navigator: { clipboard: { writeText: async () => {} } },
    TextEncoder,
    TextDecoder,
    crypto: webcrypto,
    window: { crypto: webcrypto, setTimeout },
    atob,
    btoa,
    console,
  });
  vm.runInContext(readRepoFile("encode/script.js"), ctx);

  const sample = `Hello <script>"'& security 🔒`;
  for (const codec of ["base64", "base64url", "url", "hex", "html"]) {
    elements.get("codecSelect").value = codec;
    elements.get("encodeIn").value = sample;
    elements.get("encodeBtn").listeners.click();
    const encoded = elements.get("encodeOut").value;
    assert.ok(encoded.length > 0 && encoded !== sample, `${codec} should encode`);
    elements.get("encodeIn").value = encoded;
    elements.get("decodeBtn").listeners.click();
    assert.equal(elements.get("encodeOut").value, sample, `${codec} failed round-trip`);
  }

  // Known SHA-256 vector for "abc"
  elements.get("hashIn").value = "abc";
  await elements.get("hashIn").listeners.input();
  assert.equal(
    elements.get("outSha256").textContent,
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );

  // Double-entity decode safety (&amp;lt; must become &lt;, not <)
  elements.get("codecSelect").value = "html";
  elements.get("encodeIn").value = "&amp;lt;";
  elements.get("decodeBtn").listeners.click();
  assert.equal(elements.get("encodeOut").value, "&lt;");
});

test("password_generator runtime: generates strong passwords, honors no-repeat, restores custom toggles", () => {
  const elements = new Map();
  const makeEl = (id, init = {}) => {
    const el = {
      id,
      value: "",
      textContent: "",
      checked: false,
      disabled: false,
      listeners: {},
      classList: {
        classes: new Set(),
        add(c) { this.classes.add(c); },
        toggle(c, f) { f ? this.classes.add(c) : this.classes.delete(c); },
      },
      setAttribute() {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
      ...init,
    };
    elements.set(id, el);
    return el;
  };
  makeEl("lengthSlider", { value: "20" });
  makeEl("lengthValue", { textContent: "20" });
  makeEl("includeUppercase", { checked: true });
  makeEl("includeLowercase", { checked: true });
  makeEl("includeNumbers", { checked: true });
  makeEl("includeSymbols", { checked: true });
  makeEl("includeSpaces", { checked: false });
  makeEl("requireEachType", { checked: true });
  makeEl("excludeSimilarCharacters", { checked: false });
  makeEl("excludeAmbiguousCharacters", { checked: false });
  makeEl("noRepeatCharacters", { checked: false });
  makeEl("customCharacterSet", { value: "" });
  makeEl("wordCountSlider", { value: "5" });
  makeEl("wordCountValue", { textContent: "5" });
  makeEl("separatorSelect", { value: "-" });
  makeEl("capitalizeWords", { checked: true });
  makeEl("includeNumberWord", { checked: false });
  [
    "passwordDisplay", "copyBtn", "regenBtn", "resetBtn", "passwordGeneratorForm",
    "modePasswordBtn", "modePassphraseBtn", "passwordOptions", "passphraseOptions",
    "strengthFill", "strengthLabel", "entropyValue", "statusNotice",
  ].forEach((id) => makeEl(id));

  const ctx = vm.createContext({
    document: { getElementById: (id) => elements.get(id) || makeEl(id) },
    window: { crypto: webcrypto, setTimeout },
    navigator: { clipboard: { writeText: async () => {} } },
    console,
  });
  vm.runInContext(readRepoFile("password_generator/script.js"), ctx);

  const pwd = elements.get("passwordDisplay").textContent;
  assert.equal(pwd.length, 20);
  assert.match(pwd, /[A-Z]/);
  assert.match(pwd, /[a-z]/);
  assert.match(pwd, /[0-9]/);
  assert.match(pwd, /[^A-Za-z0-9]/);
  assert.equal(elements.get("strengthLabel").textContent, "Very strong");

  // No-repeat check
  elements.get("noRepeatCharacters").checked = true;
  elements.get("lengthSlider").value = "32";
  elements.get("lengthSlider").listeners.input();
  const nr = elements.get("passwordDisplay").textContent;
  assert.equal(nr.length, 32);
  assert.equal(new Set(nr).size, 32);

  // Custom charset disable & restore
  elements.get("includeNumbers").checked = false;
  elements.get("customCharacterSet").value = "abc";
  elements.get("customCharacterSet").listeners.input();
  assert.equal(elements.get("includeUppercase").disabled, true);
  elements.get("customCharacterSet").value = "";
  elements.get("customCharacterSet").listeners.input();
  assert.equal(elements.get("includeUppercase").disabled, false);
  assert.equal(elements.get("includeUppercase").checked, true);
  assert.equal(elements.get("includeNumbers").checked, false);

  // Passphrase mode (5 words x 8 bits = 40 bits)
  elements.get("modePassphraseBtn").listeners.click();
  const phrase = elements.get("passwordDisplay").textContent;
  assert.equal(phrase.split("-").length, 5);
  assert.equal(elements.get("entropyValue").textContent, "40 bits");
});

test("worker: HEAD on /api/inspect, /api/headers, /api/status return empty bodies", async () => {
  for (const url of [
    "https://adiintify.com/api/inspect",
    "https://adiintify.com/api/headers",
    "https://adiintify.com/api/status/403",
  ]) {
    const res = await worker.fetch(makeCfRequest(url, { method: "HEAD" }), mockEnv);
    assert.equal(await res.text(), "", `HEAD ${url} should have empty body`);
  }
});

// Minimal in-memory SQLite-like mock matching Cloudflare Durable Object ctx.storage.sql API
function createMockWebhookEnv() {
  const instances = new Map();
  function makeStorage() {
    const meta = new Map();
    const rateLimits = new Map();
    let seq = 0;
    let events = [];
    let alarmAt = null;
    let schemaReady = false;
    const sql = {
      exec(query, ...params) {
        const q = query.trim();
        if (q.startsWith("CREATE TABLE")) { schemaReady = true; return { toArray: () => [] }; }
        if (!schemaReady) throw new Error("no such table: meta");
        if (q.startsWith("SELECT value FROM meta")) {
          const val = meta.get(params[0]);
          return { toArray: () => (val === undefined ? [] : [{ value: val }]) };
        }
        if (q.startsWith("INSERT INTO meta")) {
          meta.set(params[0], params[1]);
          return { toArray: () => [] };
        }
        if (q.startsWith("SELECT count, reset_at FROM rate_limits")) {
          const row = rateLimits.get(params[0]);
          return { toArray: () => (row ? [row] : []) };
        }
        if (q.startsWith("INSERT INTO rate_limits")) {
          rateLimits.set(params[0], { count: params[1], reset_at: params[2] });
          return { toArray: () => [] };
        }
        if (q.startsWith("UPDATE rate_limits SET count")) {
          const existing = rateLimits.get(params[1]);
          if (existing) existing.count = params[0];
          return { toArray: () => [] };
        }
        if (q.startsWith("INSERT INTO events")) {
          seq++;
          events.push({
            seq,
            id: params[0],
            received_at: params[1],
            method: params[2],
            path: params[3],
            query_json: params[4],
            headers_json: params[5],
            body: params[6],
            body_truncated: params[7],
            body_bytes: params[8],
            edge_json: params[9],
          });
          return { toArray: () => [] };
        }
        if (q.startsWith("DELETE FROM events WHERE seq NOT IN")) {
          const limit = params[0];
          events.sort((a, b) => b.seq - a.seq);
          events = events.slice(0, limit);
          return { toArray: () => [] };
        }
        if (q.startsWith("DELETE FROM events")) {
          events = [];
          return { toArray: () => [] };
        }
        if (q.startsWith("SELECT id, received_at")) {
          const limit = params[0];
          const sorted = [...events].sort((a, b) => b.seq - a.seq).slice(0, limit);
          return { toArray: () => sorted };
        }
        throw new Error("Unhandled mock SQL: " + q);
      },
    };
    return {
      sql,
      setAlarm: async (ts) => { alarmAt = ts; },
      deleteAlarm: async () => { alarmAt = null; },
      deleteAll: async () => { meta.clear(); events = []; schemaReady = false; },
      getAlarm: () => alarmAt,
    };
  }
  return {
    ASSETS: mockEnv.ASSETS,
    WEBHOOK_BIN: {
      idFromName: (name) => name,
      get: (id) => {
        if (!instances.has(id)) {
          const storage = makeStorage();
          instances.set(id, {
            storage,
            obj: new WebhookBin({ storage, getWebSockets: () => [] }, {}),
          });
        }
        return {
          fetch: (reqOrUrl, init) => {
            const req = typeof reqOrUrl === "string" ? new Request(reqOrUrl, init) : reqOrUrl;
            return instances.get(id).obj.fetch(req);
          },
          alarm: () => instances.get(id).obj.alarm(),
        };
      },
    },
  };
}

test("webhook: full lifecycle (create, reject unauth, ingest, list, clear, delete, alarm expiry)", async () => {
  const env = createMockWebhookEnv();

  // Unknown valid UUID must return 404 (prevents spam creating arbitrary bins)
  const ghost = await worker.fetch(
    makeCfRequest("https://adiintify.com/wh/11111111-1111-4111-8111-111111111111", { method: "POST", body: "hi" }),
    env
  );
  assert.equal(ghost.status, 404);

  // Create bin
  const createRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/webhook/create", { method: "POST" }),
    env
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(created.binId && created.readToken);

  // Unauthenticated read must return 401
  const unauthRes = await worker.fetch(
    makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}/events`, {
      headers: { "X-Bin-Token": "wrong-token" },
    }),
    env
  );
  assert.equal(unauthRes.status, 401);

  // CORS preflight on /wh/
  const optRes = await worker.fetch(
    makeCfRequest(`${created.ingestUrl}/stripe`, { method: "OPTIONS" }),
    env
  );
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get("access-control-allow-origin"), "*");

  // Ingest POST with subpath, query param, custom header, and JSON body
  const postRes = await worker.fetch(
    makeCfRequest(`${created.ingestUrl}/stripe/hook?mode=live`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Sig": "abc123" },
      body: JSON.stringify({ event: "invoice.paid" }),
    }),
    env
  );
  assert.equal(postRes.status, 200);

  // Owner lists events
  const listRes = await worker.fetch(
    makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}/events`, {
      headers: { "X-Bin-Token": created.readToken },
    }),
    env
  );
  assert.equal(listRes.status, 200);
  const listed = await listRes.json();
  assert.equal(listed.events.length, 1);
  assert.equal(listed.events[0].method, "POST");
  assert.equal(listed.events[0].path, "/stripe/hook");
  assert.equal(listed.events[0].query.mode, "live");
  assert.equal(listed.events[0].headers["x-sig"], "abc123");
  assert.equal(listed.events[0].headers["x-internal-edge"], undefined);
  assert.equal(listed.events[0].edge.colo, "BLR");
  assert.equal(JSON.parse(listed.events[0].body).event, "invoice.paid");

  // Clear logs
  const clearRes = await worker.fetch(
    makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}/events`, {
      method: "DELETE",
      headers: { "X-Bin-Token": created.readToken },
    }),
    env
  );
  assert.equal(clearRes.status, 200);
  const afterClear = await (
    await worker.fetch(
      makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}/events`, {
        headers: { "X-Bin-Token": created.readToken },
      }),
      env
    )
  ).json();
  assert.equal(afterClear.events.length, 0);

  // Delete bin -> subsequent ingest returns 404
  const delRes = await worker.fetch(
    makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}`, {
      method: "DELETE",
      headers: { "X-Bin-Token": created.readToken },
    }),
    env
  );
  assert.equal(delRes.status, 200);

  const afterDel = await worker.fetch(
    makeCfRequest(created.ingestUrl, { method: "POST", body: "late" }),
    env
  );
  assert.equal(afterDel.status, 404);
});

test("webhook: invalid binId returns 404 on ingest and 400 on API", async () => {
  const env = createMockWebhookEnv();
  const badIngest = await worker.fetch(makeCfRequest("https://adiintify.com/wh/not-a-uuid"), env);
  assert.equal(badIngest.status, 404);
  const badApi = await worker.fetch(makeCfRequest("https://adiintify.com/api/webhook/not-a-uuid/events"), env);
  assert.equal(badApi.status, 400);
});

test("security: internal DO routes are not reachable via public ingest path", async () => {
  const env = createMockWebhookEnv();
  const createRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/webhook/create", { method: "POST" }), env);
  assert.equal(createRes.status, 201);
  const created = await createRes.json();

  // Ingest one legitimate event on a subpath first
  const okRes = await worker.fetch(
    makeCfRequest(`${created.ingestUrl}/orders/123?src=test`, { method: "POST", body: "{}" }), env);
  assert.equal(okRes.status, 200);

  // Takeover attempts: every internal route via /wh/ must 404, even with a
  // forged internal header, and must not change ownership.
  for (const p of ["/__init", "/__events", "/__bin", "/__ratelimit", "/__ws", "/__ingest"]) {
    const attack = await worker.fetch(
      makeCfRequest(`${created.ingestUrl}${p}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-adiintify-internal": "1" },
        body: JSON.stringify({ binId: created.binId, tokenHash: "0".repeat(64), expiresAt: Date.now() + 86400000 }),
      }), env);
    assert.equal(attack.status, 404, `expected 404 for ${p}`);
  }

  // Creating a bin through the ingest path must fail (rate-limit bypass)
  const ghostInit = await worker.fetch(
    makeCfRequest("https://adiintify.com/wh/22222222-2222-4222-8222-222222222222/__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ binId: "x", tokenHash: "0".repeat(64), expiresAt: Date.now() + 86400000 }),
    }), env);
  assert.equal(ghostInit.status, 404);

  // Original owner still owns the bin and sees only the legitimate event
  const listRes = await worker.fetch(
    makeCfRequest(`https://adiintify.com/api/webhook/${created.binId}/events`, {
      headers: { "X-Bin-Token": created.readToken },
    }), env);
  assert.equal(listRes.status, 200);
  const listed = await listRes.json();
  assert.equal(listed.events.length, 1);
  assert.equal(listed.events[0].path, "/orders/123");
  assert.equal(listed.events[0].query.src, "test");
  assert.equal(listed.events[0].headers["x-adiintify-internal"], undefined);
});

test("security: oversized bodies are rejected with 413 (ingest, inspect, contact)", async () => {
  const env = createMockWebhookEnv();
  const createRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/webhook/create", { method: "POST" }), env);
  const created = await createRes.json();
  const big = "x".repeat(70000);

  const ingestRes = await worker.fetch(
    makeCfRequest(created.ingestUrl, { method: "POST", body: big }), env);
  assert.equal(ingestRes.status, 413);

  const inspectRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/inspect", { method: "POST", body: big }), env);
  assert.equal(inspectRes.status, 413);

  const contactRes = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: { Origin: "https://adiintify.com", "Content-Type": "application/json" },
      body: JSON.stringify({ message: "y".repeat(20000) }),
    }), env);
  assert.equal(contactRes.status, 413);
});

// =========================================================
// 4. Recruiter Conversion & UI Integrity Checks
// =========================================================
test("index.html: no blocking idGate, 4 Request resume links, contact form, all 7 tools in footer, expired certs, 6 min read", () => {
  const html = readRepoFile("index.html");
  assert.doesNotMatch(html, /id="idGate"/, "Blocking first-visit gate must be removed");
  assert.match(html, /id="heroIdCard"/, "Expected non-blocking identity widget");
  assert.match(html, /id="idRevealBtn"/, "Expected click-to-reveal button");
  assert.match(html, /class="id-card-list is-blurred"/, "Identity values must start blurred");
  assert.match(html, /Visitor identity check - see what your browser reveals/);
  assert.match(html, /id="visitorClock"/, "Expected live visitor clock pill in hero");
  assert.doesNotMatch(html, /\[OWNER TO CONFIRM: location, timezone\]/, "Location placeholder should be replaced by live clock");
  assert.doesNotMatch(html, /complex@duck\.com/i, "Raw email should be removed in favor of contact form");
  assert.doesNotMatch(html, /coming soon/i, "Must not show coming soon resume toast");
  assert.match(html, /id="contactForm"/, "Expected contact form");
  assert.match(html, /name="website"/, "Expected honeypot field");
  assert.match(html, /Your details are only used to reply to this message\./);
  assert.match(html, /Feb 7, 2024 &middot; 6 min read/, "First writing card should show 6 min read");
  assert.match(html, /<span class="stat-num">1000\+<\/span>/);
  assert.match(html, /<span class="stat-num">2M QPS<\/span>/);
  assert.doesNotMatch(html, /OWNER TO CONFIRM/i, "No internal OWNER TO CONFIRM placeholders should ship in HTML");
  assert.doesNotMatch(readRepoFile("app.js"), /OWNER TO CONFIRM/i, "No internal OWNER TO CONFIRM placeholders should ship in app.js");
  assert.doesNotMatch(html, /stat-card-pending/, "No pending stat cards should remain");
  assert.doesNotMatch(html, /OWNER TO CONFIRM: project link/i, "Project link placeholders should be removed");

  const resumeCount = (html.match(/data-request-resume/g) || []).length;
  assert.equal(resumeCount, 4, "Expected Request resume CTA in hero, menu, contact, and footer");

  const footerMatch = html.match(/<footer class="site-footer">([\s\S]*?)<\/footer>/);
  assert.ok(footerMatch, "Missing site footer");
  const footer = footerMatch[1];
  for (const toolHref of [
    "/webhook/",
    "/certwatch/",
    "/inspect/",
    "/jwt/",
    "/csp/",
    "/cidr/",
    "/encode/",
    "/password_generator/",
  ]) {
    assert.ok(footer.includes(`href="${toolHref}"`), `Footer missing link to ${toolHref}`);
  }

  const expiredBadges = (html.match(/class="badge-expired">Expired</g) || []).length;
  assert.equal(expiredBadges, 2, "Both AWS certifications must show Expired badge");
  assert.doesNotMatch(html, /renewal in progress/i, "Must not claim renewal in progress");
  assert.doesNotMatch(html, /open to work/i, "Must not add open to work language");

  assert.ok(fs.existsSync(path.join(ROOT, "images/og-card.png")), "OG card image missing");

  // Confirm no phone number appears on site or README
  for (const rel of ["index.html", "README.md", "app.js", "worker.js"]) {
    assert.doesNotMatch(readRepoFile(rel), /(\+?\d[\d\s\-()]{8,}\d)/, `${rel} may contain a phone number`);
  }
});

test("tool-footer.js: every tool page renders Home + exactly the other 7 tools", () => {
  const toolPaths = [
    "/webhook/",
    "/certwatch/",
    "/inspect/",
    "/jwt/",
    "/csp/",
    "/cidr/",
    "/encode/",
    "/password_generator/",
  ];
  const src = readRepoFile("tool-footer.js");
  for (const p of toolPaths) {
    const links = [];
    const footerEl = {
      textContent: "",
      setAttribute() {},
      appendChild(el) { links.push(el.href); },
    };
    const ctx = vm.createContext({
      window: { location: { pathname: p } },
      document: {
        querySelectorAll: () => [footerEl],
        createElement: () => ({ href: "", textContent: "" }),
      },
    });
    vm.runInContext(src, ctx);
    assert.equal(links.length, 8, `${p} footer should have Home + 7 other tools`);
    assert.ok(links.includes("/"), `${p} footer missing Home`);
    assert.ok(!links.includes(p), `${p} footer should not link to itself`);
    for (const other of toolPaths) {
      if (other !== p) assert.ok(links.includes(other), `${p} footer missing ${other}`);
    }
  }
});

test("webhook: does not auto-create bin on load when localStorage and hash are empty", async () => {
  let fetchCalls = 0;
  const elements = new Map();
  const makeEl = (id) => {
    const el = {
      id,
      value: "",
      textContent: "",
      className: "",
      disabled: false,
      listeners: {},
      classList: {
        add() {},
        remove() {},
        toggle() {},
      },
      setAttribute() {},
      appendChild() {},
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
    };
    elements.set(id, el);
    return el;
  };
  const ctx = vm.createContext({
    document: {
      getElementById: (id) => elements.get(id) || makeEl(id),
      createElement: () => makeEl("tmp"),
    },
    window: { clearInterval() {}, setInterval() {}, setTimeout() {}, history: { replaceState() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash: "", pathname: "/webhook/", origin: "https://adiintify.com", host: "adiintify.com", protocol: "https:", hostname: "adiintify.com" },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => { fetchCalls += 1; throw new Error("should not auto-create"); },
    URLSearchParams,
    console,
  });
  vm.runInContext(readRepoFile("webhook/script.js"), ctx);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetchCalls, 0, "Webhook Bin must not auto-create on page load");
  assert.equal(elements.get("connBadge").textContent, "Ready");
  assert.equal(elements.get("copyUrlBtn").disabled, true);
});

test("webhook create: rate limits after 10 bins per IP", async () => {
  const env = createMockWebhookEnv();
  for (let i = 0; i < 10; i++) {
    const r = await worker.fetch(
      makeCfRequest("https://adiintify.com/api/webhook/create", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.42" },
      }),
      env
    );
    assert.equal(r.status, 201);
  }
  const blocked = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/webhook/create", {
      method: "POST",
      headers: { "cf-connecting-ip": "198.51.100.42" },
    }),
    env
  );
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
});

test("contact API: honest 503 when unconfigured, rejects cross-origin/invalid, silently drops honeypot, sends MIME with Reply-To + IST/UTC, rate limits at 5", async () => {
  const validPayload = {
    name: "Alice Smith",
    company: "Acme Security",
    email: "alice@example.com",
    reason: "Résumé request",
    message: "TEST-FORM-001: Interested in discussing a Staff Security Engineer role.",
    website: "",
    turnstileToken: "tok-123",
  };

  // Cross-origin rejected
  const uncfgEnv = createMockWebhookEnv();
  const resCross = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
        "cf-connecting-ip": "203.0.113.9",
      },
      body: JSON.stringify(validPayload),
    }),
    uncfgEnv
  );
  assert.equal(resCross.status, 403);

  // Oversized body rejected
  const resBig = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://adiintify.com",
        "cf-connecting-ip": "203.0.113.8",
      },
      body: JSON.stringify({ ...validPayload, message: "X".repeat(20000) }),
    }),
    uncfgEnv
  );
  assert.equal(resBig.status, 413);

  // Unconfigured returns 503 (never fake success)
  const res503 = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://adiintify.com",
        "cf-connecting-ip": "203.0.113.10",
      },
      body: JSON.stringify(validPayload),
    }),
    uncfgEnv
  );
  assert.equal(res503.status, 503);

  // Invalid email rejected with clear error
  const resBadEmail = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://adiintify.com",
        "cf-connecting-ip": "203.0.113.12",
      },
      body: JSON.stringify({ ...validPayload, email: "not-an-email" }),
    }),
    uncfgEnv
  );
  assert.equal(resBadEmail.status, 400);

  // Missing name rejected
  const resNoName = await worker.fetch(
    makeCfRequest("https://adiintify.com/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://adiintify.com",
        "cf-connecting-ip": "203.0.113.13",
      },
      body: JSON.stringify({ ...validPayload, name: "" }),
    }),
    uncfgEnv
  );
  assert.equal(resNoName.status, 400);

  // Configured + mocked send_email binding + Turnstile fetch
  const sent = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("turnstile/v0/siteverify")) {
      const ok = String(init.body).includes("tok-123");
      return new Response(JSON.stringify({ success: ok }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + url);
  };

  try {
    const cfgEnv = {
      ...createMockWebhookEnv(),
      CONTACT_EMAIL: {
        send: async (msg) => { sent.push(msg); },
      },
      CONTACT_TO: "complex@duck.com",
      CONTACT_FROM: "contact@adiintify.com",
      TURNSTILE_SITE_KEY: "site_key",
      TURNSTILE_SECRET_KEY: "secret_key",
    };

    // Honeypot filled -> silently dropped (200 OK, zero emails sent!)
    const resHp = await worker.fetch(
      makeCfRequest("https://adiintify.com/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://adiintify.com",
          "cf-connecting-ip": "203.0.113.11",
        },
        body: JSON.stringify({ ...validPayload, website: "https://spam.example" }),
      }),
      cfgEnv
    );
    assert.equal(resHp.status, 200);
    assert.equal(sent.length, 0, "Honeypot submission must not send email");

    // Bad Turnstile rejected
    const res403 = await worker.fetch(
      makeCfRequest("https://adiintify.com/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://adiintify.com",
          "cf-connecting-ip": "203.0.113.20",
        },
        body: JSON.stringify({ ...validPayload, turnstileToken: "bad" }),
      }),
      cfgEnv
    );
    assert.equal(res403.status, 403);

    // Valid TEST-FORM-001 submission succeeds with Reply-To, encoded Subject, IST + UTC
    const res200 = await worker.fetch(
      makeCfRequest("https://adiintify.com/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://adiintify.com",
          "cf-connecting-ip": "203.0.113.20",
        },
        body: JSON.stringify(validPayload),
      }),
      cfgEnv
    );
    assert.equal(res200.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "complex@duck.com");
    assert.equal(sent[0].from, "contact@adiintify.com");
    assert.equal(sent[0].replyTo, "alice@example.com");
    assert.match(sent[0].raw, /Reply-To: "Alice Smith" <alice@example\.com>/);
    assert.match(sent[0].raw, /Submitted \(IST\): .* IST/);
    assert.match(sent[0].raw, /Submitted \(UTC\): .* UTC/);
    assert.match(sent[0].raw, /TEST-FORM-001/);

    // Non-ASCII subject is RFC-2047 UTF-8 encoded without CR/LF injection
    assert.match(sent[0].raw, /Subject: =\?UTF-8\?B\?/);

    // Rate limit: 4 more valid sends succeed (total 5 from 203.0.113.20; bad Turnstile no longer consumes quota), 6th returns 429
    for (let i = 0; i < 4; i++) {
      const ok = await worker.fetch(
        makeCfRequest("https://adiintify.com/api/contact", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://adiintify.com",
            "cf-connecting-ip": "203.0.113.20",
          },
          body: JSON.stringify(validPayload),
        }),
        cfgEnv
      );
      assert.equal(ok.status, 200);
    }
    const res429 = await worker.fetch(
      makeCfRequest("https://adiintify.com/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://adiintify.com",
          "cf-connecting-ip": "203.0.113.20",
        },
        body: JSON.stringify(validPayload),
      }),
      cfgEnv
    );
    assert.equal(res429.status, 429);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("certwatch: data.json schema, categories and collector allowlist", () => {
  const data = JSON.parse(readRepoFile("certwatch/data.json"));
  assert.ok(data.generated_at, "certwatch data missing generated_at");
  assert.ok(Array.isArray(data.sites) && data.sites.length >= 110, "certwatch should track at least 110 sites");
  const categories = new Set(["Global", "India", "Banking", "Government"]);
  const hosts = new Set();
  for (const site of data.sites) {
    assert.ok(site.name && site.host, "certwatch entry missing name/host");
    assert.ok(categories.has(site.category), `bad certwatch category ${site.category}`);
    assert.ok(!hosts.has(site.host), `duplicate certwatch host ${site.host}`);
    hosts.add(site.host);
    assert.ok(["ok", "stale", "error"].includes(site.status), `bad certwatch status ${site.status}`);
    if (site.status !== "error") {
      assert.ok(site.expires_at && site.issuer, `certwatch ${site.host} missing expiry/issuer`);
      assert.equal(typeof site.days_left, "number");
    }
    assert.ok(site.domain, `certwatch ${site.host} missing registrable domain`);
    assert.ok(["restricted", "public"].includes(site.namespace), `bad certwatch namespace ${site.namespace}`);
    if (site.domain_expires_at) {
      assert.equal(typeof site.domain_days_left, "number");
      if (site.namespace === "public") {
        assert.ok(site.estimated_drop_at, `certwatch ${site.host} public domain missing estimated drop`);
      } else {
        assert.equal(site.estimated_drop_at, null, `certwatch ${site.host} restricted domain must have no drop date`);
      }
    }
  }
  assert.ok(data.sites.some((s) => s.host.endsWith(".bank.in")), "certwatch must track bank.in hosts");
  assert.ok(data.sites.some((s) => s.namespace === "restricted"), "certwatch must label restricted namespaces");
  const collector = readRepoFile("scripts/update_certwatch.py");
  assert.match(collector, /SITES = \[/, "collector must use a fixed allowlist");
  assert.doesNotMatch(collector, /sys\.argv|input\(/, "collector must not accept user-supplied hosts");
  const workflow = readRepoFile(".github/workflows/certwatch.yml");
  assert.match(workflow, /schedule:/, "certwatch workflow must run on a schedule");
  assert.match(workflow, /contents: write/, "certwatch workflow needs contents write to commit data");
  const headers = readRepoFile("_headers");
  assert.match(headers, /\/certwatch\/\*[\s\S]*?connect-src 'self' https:\/\/rdap\.org/, "certwatch CSP must allow RDAP search");
  assert.match(headers, /https:\/\/cloudflare-dns\.com/, "certwatch CSP must allow DNS-over-HTTPS");
  assert.match(headers, /https:\/\/api\.certspotter\.com/, "certwatch CSP must allow Cert Spotter");
  const page = readRepoFile("certwatch/index.html");
  assert.match(page, /id="windowSearch"/, "certwatch must offer Takeover Window search");
  assert.match(page, /Forgotten Subdomain Graveyard/, "certwatch must explain the Graveyard");
  assert.match(page, /id="csvDownload"/, "certwatch must offer CSV download for researchers");
  const script = readRepoFile("certwatch/script.mjs");
  assert.match(script, /rdap\.org\/domain\//, "search must query RDAP");
  assert.match(script, /cloudflare-dns\.com\/dns-query/, "search must query DNS-over-HTTPS");
  assert.match(script, /api\.certspotter\.com/, "search must query Certificate Transparency");
  assert.match(script, /searchParams\.set\("q"/, "search must be shareable via ?q=");
  assert.match(script, /AbortController/, "search requests must time out instead of hanging");
  assert.match(script, /graveyard candidate.*manual verification/, "verdict must incorporate graveyard candidates");
  assert.match(script, /Daily TLS check \(" \+ tracked\.host/, "tracked cert label must name the checked host");
  assert.match(script, /"Resolves"/, "DNS label must say Resolves, not unknown");
  assert.match(script, /"None"\)/, "restricted takeover window must read None");
  assert.match(page, /Status legend/, "leaderboard must explain status thresholds");
  assert.match(page, /script\.mjs\?v=5/, "script version must be bumped for immutable cache");
  assert.match(script, /Could not verify domain expiry/, "unknown RDAP must never render as safe");
  assert.match(script, /CertWatch daily check \(live RDAP unavailable/, "tracked domain fallback must be labelled");
  assert.match(script, /hostVariants/, "apex and www must match tracked live TLS readings");
  assert.match(page, /Stale<\/strong> means/, "legend must explain stale rows");
  assert.match(page, /Restricted<\/span> the public can never register/, "namespace definitions must be visible, not tooltip-only");
  assert.match(page, /id="statDomainClosest"/, "soonest domain expiry must be surfaced");
  assert.match(page, /id="certCount"/, "filtered row count must be shown");
  assert.match(script, /most recently certificated first/, "graveyard sampling must be explained");
  assert.match(script, /verdict pending until certificate and graveyard checks complete/, "verdict must be held until checks complete");
  assert.match(script, /Reserved namespace/, "reserved names must be labelled and never shown as claimable");
  assert.match(script, /renewal window \(" \+ certDays/, "verdict must reflect cert renewal window");
  assert.match(script, /Latest certificate /, "graveyard cert wording must handle future expiry");
  assert.match(script, /domain expiry unavailable: RDAP did not answer/, "missing domain expiry must be explained inline");
  assert.ok(data.sites.filter((s) => ["yesbank.in", "indianbank.in", "mygov.in"].includes(s.domain))
    .every((s) => s.namespace === "public"), "plain .in bank/gov lookalikes are public namespace");
  assert.ok(data.sites.filter((s) => s.status === "stale").every((s) => s.stale_since || s.last_ok_at),
    "stale rows must always carry a stale-since date");
  const collectorSites = collector.match(/\("[^"]+", "[^"]+", "(?:Global|India|Banking|Government)"\)/g) || [];
  assert.equal(collectorSites.length, data.sites.length, "collector allowlist and data.json must track the same count");
});

test("password_generator: .hidden overrides .options-panel display:flex", () => {
  const css = readRepoFile("password_generator/style.css");
  assert.match(css, /\.hidden\s*\{\s*display:\s*none\s*!important;\s*\}/);
  const html = readRepoFile("password_generator/index.html");
  assert.match(html, /id="passphraseOptions"[^>]*\bhidden\b/);
  assert.match(html, /<footer class="tool-footer" data-tool-footer>/);
});
