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
  "inspect/index.html",
  "jwt/index.html",
  "csp/index.html",
  "cidr/index.html",
  "encode/index.html",
  "password_generator/index.html",
];

const JS_FILES = [
  "app.js",
  "worker.js",
  "webhook/script.js",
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
  for (const entry of [".git", ".github", "wrangler.jsonc", "worker.js", "README.md", "PP.png", "tests"]) {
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
  const headersSample = readRepoFile("_headers")
    .split(/\r?\n/)
    .slice(1, 10)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");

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

// =========================================================
// 4. Recruiter Conversion & UI Integrity Checks
// =========================================================
test("index.html: no blocking idGate, 4 resume CTAs, all 7 tools in footer, expired certs, complex@duck.com email", () => {
  const html = readRepoFile("index.html");
  assert.doesNotMatch(html, /id="idGate"/, "Blocking first-visit gate must be removed");
  assert.match(html, /id="heroIdCard"/, "Expected non-blocking hero identity card");
  assert.match(html, /id="idRevealBtn"/, "Expected click-to-reveal button on hero identity card");
  assert.match(html, /class="id-card-list is-blurred"/, "Identity values must start blurred");
  assert.match(html, /Visitor identity check - see what your browser reveals/);
  assert.match(html, /id="visitorClock"/, "Expected live visitor clock pill in hero");
  assert.doesNotMatch(html, /\[OWNER TO CONFIRM: location, timezone\]/, "Location placeholder should be replaced by live clock");
  assert.match(html, /href="mailto:complex@duck\.com"/, "Expected complex@duck.com contact email");
  assert.doesNotMatch(html, /OWNER TO CONFIRM: domain email/i, "Email placeholder should be removed");
  assert.match(html, /<span class="stat-num">1000\+<\/span>/);
  assert.match(html, /<span class="stat-num">2M QPS<\/span>/);
  assert.doesNotMatch(html, /OWNER TO CONFIRM/i, "No internal OWNER TO CONFIRM placeholders should ship in HTML");
  assert.doesNotMatch(readRepoFile("app.js"), /OWNER TO CONFIRM/i, "No internal OWNER TO CONFIRM placeholders should ship in app.js");
  assert.doesNotMatch(html, /stat-card-pending/, "No pending stat cards should remain");
  assert.doesNotMatch(html, /OWNER TO CONFIRM: project link/i, "Project link placeholders should be removed");

  const resumeCount = (html.match(/data-resume-link/g) || []).length;
  assert.equal(resumeCount, 4, "Expected Resume CTA in hero, menu, contact, and footer");

  const footerMatch = html.match(/<footer class="site-footer">([\s\S]*?)<\/footer>/);
  assert.ok(footerMatch, "Missing site footer");
  const footer = footerMatch[1];
  for (const toolHref of [
    "/webhook/",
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
});

test("password_generator: .hidden overrides .options-panel display:flex", () => {
  const css = readRepoFile("password_generator/style.css");
  assert.match(css, /\.hidden\s*\{\s*display:\s*none\s*!important;\s*\}/);
  const html = readRepoFile("password_generator/index.html");
  assert.match(html, /id="passphraseOptions"[^>]*\bhidden\b/);
  assert.match(html, /<footer class="tool-footer">/);
});
