(() => {
  "use strict";

  const rowsEl = document.getElementById("certRows");
  const emptyEl = document.getElementById("certEmpty");
  const updatedEl = document.getElementById("certUpdated");
  const aggregateEl = document.getElementById("certAggregate");
  const searchEl = document.getElementById("certSearch");
  const statTotal = document.getElementById("statTotal");
  const statSoon = document.getElementById("statSoon");
  const statClosest = document.getElementById("statClosest");
  const statDomainClosest = document.getElementById("statDomainClosest");
  const certCount = document.getElementById("certCount");
  const filterButtons = document.querySelectorAll(".cert-filter");
  const csvButton = document.getElementById("csvDownload");
  const windowInput = document.getElementById("windowSearch");
  const windowGo = document.getElementById("windowGo");
  const windowStatus = document.getElementById("windowStatus");
  const windowResult = document.getElementById("windowResult");
  const graveyardResult = document.getElementById("graveyardResult");

  let sites = [];
  let dataGeneratedAt = null;
  let activeCategory = "All";

  const MULTI_SUFFIXES = new Set([
    "bank.in", "gov.in", "nic.in", "ac.in", "co.in", "org.in", "net.in",
    "firm.in", "gen.in", "ind.in", "res.in", "edu.in", "mil.in",
    "co.uk", "org.uk", "com.au", "net.au", "co.nz", "com.sg", "co.jp",
  ]);
  // Only these suffixes are restricted. Plain .in is a public namespace:
// yesbank.in, indianbank.in and mygov.in are public names, not .bank.in/.gov.in.
  const RESTRICTED_SUFFIXES = ["bank.in", "gov.in", "nic.in", "ac.in", "mil.in", "edu.in", "res.in"];
  const SAAS_FINGERPRINTS = [
    "github.io", "herokuapp.com", "herokussl.com", "s3.amazonaws.com",
    "azurewebsites.net", "cloudapp.net", "cloudapp.azure.com",
    "netlify.app", "myshopify.com", "fastly.net", "zendesk.com",
    "tumblr.com", "elasticbeanstalk.com", "surge.sh", "bitbucket.io",
    "ghost.io", "readme.io", "helpscoutdocs.com", "wpengine.com",
  ];
  const DAY_MS = 86400000;

  function formatDate(iso) {
    if (!iso) return "-";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleDateString("en-IN", {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
  }

  function daysUntil(iso) {
    if (!iso) return null;
    const ms = new Date(iso).getTime() - Date.now();
    return Number.isNaN(ms) ? null : Math.floor(ms / DAY_MS);
  }

  function liveDaysLeft(site) {
    const live = daysUntil(site.expires_at);
    return live === null ? site.days_left : live;
  }

  function liveDomainDays(site) {
    const live = daysUntil(site.domain_expires_at);
    return live === null ? site.domain_days_left : live;
  }

  function daysText(days) {
    if (days === null || days === undefined) return "-";
    return days < 0 ? Math.abs(days) + "d ago" : days + "d";
  }

  function daysClass(days) {
    if (days === null || days === undefined) return "cert-days";
    if (days <= 7) return "cert-days cert-days-bad";
    if (days <= 30) return "cert-days cert-days-warn";
    return "cert-days cert-days-ok";
  }

  function statusFor(site, days) {
    if (site.status === "error" || days === null) {
      return { label: "Check failed", className: "pill pill-fail" };
    }
    if (days < 0) return { label: "Expired", className: "pill pill-fail" };
    if (days <= 7) return { label: "Critical", className: "pill pill-fail" };
    if (days <= 30) return { label: "Renewal window", className: "pill pill-warn" };
    return { label: "Healthy", className: "pill pill-pass" };
  }

  function cell(text, className) {
    const span = document.createElement("span");
    span.className = className;
    span.setAttribute("role", "cell");
    span.textContent = text;
    return span;
  }

  function render() {
    const query = searchEl.value.trim().toLowerCase();
    const visible = sites.filter((site) => {
      if (activeCategory !== "All" && site.category !== activeCategory) return false;
      if (!query) return true;
      return (
        site.name.toLowerCase().includes(query) ||
        site.host.toLowerCase().includes(query) ||
        (site.domain || "").toLowerCase().includes(query) ||
        (site.issuer || "").toLowerCase().includes(query)
      );
    });

    rowsEl.textContent = "";
    visible.forEach((site, index) => {
      const days = liveDaysLeft(site);
      const domainDays = liveDomainDays(site);
      const status = statusFor(site, days);
      const row = document.createElement("div");
      row.className = "cert-row";
      row.setAttribute("role", "row");
      row.appendChild(cell(String(index + 1), "cert-rank"));

      const siteCell = document.createElement("span");
      siteCell.className = "cert-site";
      siteCell.setAttribute("role", "cell");
      const name = document.createElement("strong");
      name.textContent = site.name;
      const host = document.createElement("small");
      host.textContent =
        site.host + " · " + site.category +
        (site.issuer ? " · cert by " + site.issuer : "") +
        (site.expires_at ? " · cert expires " + formatDate(site.expires_at) : "") +
        (site.status === "stale"
          ? " · stale since " + formatDate(site.stale_since || site.last_ok_at || dataGeneratedAt) +
            ": showing the last good reading, latest daily check could not read the live certificate"
          : "") +
        (!site.domain_expires_at
          ? " · domain expiry unavailable: RDAP did not answer for " + site.domain
          : "");
      siteCell.appendChild(name);
      siteCell.appendChild(host);
      row.appendChild(siteCell);

      row.appendChild(cell(daysText(days), daysClass(days)));
      const domainCell = cell(domainDays === null ? "n/a" : daysText(domainDays), daysClass(domainDays));
      domainCell.title = site.domain_expires_at
        ? site.domain + " registration expires " + formatDate(site.domain_expires_at) +
          (site.estimated_drop_at ? ", estimated drop " + formatDate(site.estimated_drop_at) : "")
        : "Domain expiry unavailable";
      row.appendChild(domainCell);

      const nsCell = document.createElement("span");
      nsCell.setAttribute("role", "cell");
      const nsPill = document.createElement("span");
      const restricted = site.namespace === "restricted";
      nsPill.className = restricted ? "pill pill-pass" : "pill pill-warn";
      nsPill.textContent = restricted ? "Restricted" : "Public";
      nsPill.title = restricted
        ? "Restricted namespace: the public cannot register this name, even after expiry"
        : "Public namespace: anyone could register this name after it drops";
      nsCell.appendChild(nsPill);
      row.appendChild(nsCell);

      const statusCell = document.createElement("span");
      statusCell.setAttribute("role", "cell");
      const pill = document.createElement("span");
      pill.className = status.className;
      pill.textContent = site.status === "stale" ? status.label + " (stale)" : status.label;
      if (site.status === "stale") {
        pill.title = "Stale since " + formatDate(site.stale_since || site.last_ok_at || dataGeneratedAt) +
          ": showing the last good reading because the latest daily check could not read the live certificate";
      }
      statusCell.appendChild(pill);
      row.appendChild(statusCell);
      rowsEl.appendChild(row);
    });
    certCount.textContent = "Showing " + visible.length + " of " + sites.length + " sites" +
      (activeCategory !== "All" ? " in " + activeCategory : "") + ".";
    emptyEl.textContent = visible.length === 0 ? "No sites match that filter." : "";
  }

  function renderStats() {
    const ok = sites.filter((site) => liveDaysLeft(site) !== null);
    statTotal.textContent = String(sites.length);
    statSoon.textContent = String(ok.filter((site) => liveDaysLeft(site) <= 30).length);
    const closest = ok.slice().sort((a, b) =>
      liveDaysLeft(a) - liveDaysLeft(b) || String(a.expires_at).localeCompare(String(b.expires_at)))[0];
    statClosest.textContent = closest ? closest.name + " (" + liveDaysLeft(closest) + "d)" : "-";
    const domainOk = sites.filter((site) => liveDomainDays(site) !== null);
    const closestDomain = domainOk.slice().sort((a, b) =>
      liveDomainDays(a) - liveDomainDays(b) ||
      String(a.domain_expires_at).localeCompare(String(b.domain_expires_at)))[0];
    statDomainClosest.textContent = closestDomain
      ? closestDomain.name + " (" + liveDomainDays(closestDomain) + "d)" : "-";
    const restricted = sites.filter((site) => site.namespace === "restricted").length;
    const domainSoon = sites.filter((site) => {
      const d = liveDomainDays(site);
      return d !== null && d <= 90;
    }).length;
    aggregateEl.textContent =
      restricted + " of " + sites.length + " tracked names sit in restricted namespaces " +
      "(.bank.in, .gov.in and similar) that the public can never register. " +
      domainSoon + " domain registrations expire within 90 days. " +
      "Restricted means the public can never register the name, even after expiry. " +
      "Public means anyone could register it after it drops.";
  }

  function downloadCsv() {
    const header = ["name", "host", "category", "cert_days_left", "cert_expires_at", "issuer",
      "domain", "namespace", "domain_days_left", "domain_expires_at", "estimated_drop_at", "registrar", "status"];
    const escape = (value) => {
      const text = value === null || value === undefined ? "" : String(value);
      return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    };
    const lines = [header.join(",")];
    sites.forEach((site) => {
      lines.push([
        site.name, site.host, site.category, liveDaysLeft(site), site.expires_at, site.issuer,
        site.domain, site.namespace, liveDomainDays(site), site.domain_expires_at,
        site.estimated_drop_at, site.registrar, site.status,
      ].map(escape).join(","));
    });
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "certwatch.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  }

  // ---------- Takeover Window search (passive public data only) ----------

  function cleanHostname(raw) {
    let value = (raw || "").trim().toLowerCase();
    value = value.replace(/^https?:\/\//, "").split("/")[0].split("?")[0].split("#")[0];
    value = value.split("@").pop().split(":")[0].replace(/\.$/, "");
    if (!/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(value)) return null;
    if (value.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-"))) return null;
    return value;
  }

  function registrableDomain(host) {
    const labels = host.split(".");
    if (labels.length >= 3 && MULTI_SUFFIXES.has(labels.slice(-2).join("."))) {
      return labels.slice(-3).join(".");
    }
    return labels.slice(-2).join(".");
  }

  function isRestricted(domain) {
    return RESTRICTED_SUFFIXES.some((suffix) => domain === suffix || domain.endsWith("." + suffix)) ||
      domain.endsWith(".sbi");
  }

  async function fetchJson(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, Object.assign({}, options || {}, { signal: controller.signal }));
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function doh(name, type) {
    return fetchJson(
      "https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(name) + "&type=" + type,
      { headers: { Accept: "application/dns-json" } }
    ).catch(() => null);
  }

  function answers(dns, type) {
    if (!dns || !Array.isArray(dns.Answer)) return [];
    return dns.Answer.filter((a) => a.type === type).map((a) => String(a.data).replace(/\.$/, ""));
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function timelineRow(label, dateIso, note, emptyText) {
    const row = el("div", "window-row");
    row.appendChild(el("strong", "window-label", label));
    row.appendChild(el("span", "window-date", dateIso ? formatDate(dateIso) + " (" + daysText(daysUntil(dateIso)) + ")" : (emptyText || "Not available")));
    row.appendChild(el("span", "window-note", note || ""));
    return row;
  }

  function addDays(iso, days) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return new Date(date.getTime() + days * DAY_MS).toISOString();
  }

  function verdictFor(ctx, graveyard) {
    const graveNote = graveyard && graveyard.count > 0
      ? " However, " + graveyard.count + " graveyard candidate" + (graveyard.count === 1 ? "" : "s") +
        (graveyard.count === 1 ? " needs" : " need") + " manual verification" +
        (graveyard.saasCount > 0
          ? ", including " + graveyard.saasCount + " dangling toward third-party services."
          : ".")
      : "";
    const certDays = daysUntil(ctx.liveCertExpiry || ctx.certExpiry);
    const renewalNote = certDays !== null && certDays >= 0 && certDays <= 30
      ? " Certificate is in its renewal window (" + certDays + "d left)."
      : certDays !== null && certDays < 0 ? " Certificate has expired." : "";
    if (ctx.reserved) {
      return {
        text: "Verdict: Reserved namespace. This name is registry-held and will not drop, so there is no takeover window." + renewalNote + graveNote,
        className: graveyard && graveyard.saasCount > 0 ? "notice notice-bad" : "notice notice-ok",
      };
    }
    if (ctx.restricted) {
      return {
        text: "Verdict: Restricted namespace. This name can never be registered by the public, even if it expires." + renewalNote + graveNote,
        className: graveyard && graveyard.saasCount > 0 ? "notice notice-bad" : "notice notice-ok",
      };
    }
    if (ctx.domainDays !== null && ctx.domainDays < 0 && ctx.dropDays !== null && ctx.dropDays <= 0) {
      return { text: "Verdict: Claimable risk now. Registration has lapsed past the estimated drop date. Verify manually." + graveNote, className: "notice notice-bad" };
    }
    if (ctx.domainDays !== null && ctx.domainDays <= 90) {
      return {
        text: "Verdict: Watch. Domain expires in " + ctx.domainDays + " days. Estimated takeover window opens " +
          formatDate(ctx.dropEstimate) + " if nobody renews." + graveNote,
        className: "notice notice-bad",
      };
    }
    if (ctx.danglingTarget && ctx.addresses.length === 0) {
      return {
        text: "Verdict: Watch. This host points at a third-party service (" + ctx.danglingTarget +
          ") with no address behind it. Possible dangling DNS, verify manually." + graveNote,
        className: "notice notice-bad",
      };
    }
    if (!ctx.domainExpiry) {
      return {
        text: "Verdict: Could not verify domain expiry. The registration record (RDAP) did not answer, " +
          "so this name cannot be called safe. Try again shortly." + graveNote,
        className: "notice notice-warn",
      };
    }
    if (graveyard && graveyard.saasCount > 0) {
      return {
        text: "Verdict: Watch. The main domain looks safe for now, but " + graveyard.saasCount +
          " subdomain candidate(s) dangle toward third-party services and need manual verification.",
        className: "notice notice-bad",
      };
    }
    if (graveyard && graveyard.count > 0) {
      return {
        text: "Verdict: Safe for now for the main domain." + renewalNote + " However, " + graveyard.count +
          " graveyard candidate" + (graveyard.count === 1 ? " needs" : "s need") + " manual verification.",
        className: "notice",
      };
    }
    if (renewalNote) {
      return { text: "Verdict: Watch." + renewalNote + " No dangling DNS signal in public records.", className: "notice" };
    }
    return { text: "Verdict: Safe for now. No near-term expiry or dangling DNS signal in public records.", className: "notice notice-ok" };
  }

  async function runWindowSearch(raw) {
    const host = cleanHostname(raw);
    windowResult.textContent = "";
    graveyardResult.textContent = "";
    if (!host) {
      windowStatus.textContent = "Enter a valid domain or subdomain, for example hdfcbank.com";
      windowStatus.className = "notice notice-bad";
      return;
    }
    const domain = registrableDomain(host);
    const restricted = isRestricted(domain);
    const url = new URL(window.location.href);
    url.searchParams.set("q", host);
    window.history.replaceState(null, "", url.toString());
    windowStatus.className = "notice";
    const done = { rdap: false, certs: false, dns: false };
    const progress = () => {
      const parts = [];
      parts.push((done.rdap ? "done" : "waiting") + ": registration (RDAP)");
      parts.push((done.certs ? "done" : "waiting") + ": certificates (CT logs)");
      parts.push((done.dns ? "done" : "waiting") + ": DNS");
      windowStatus.textContent = "Checking public records for " + host + " - " + parts.join(" · ") + " ...";
    };
    progress();
    const track = (promise, key) => promise.then((value) => { done[key] = true; progress(); return value; });
    const rdapPromise = track(fetchJson("https://rdap.org/domain/" + encodeURIComponent(domain)).catch(() => null), "rdap");
    const certsPromise = track(fetchJson(
      "https://api.certspotter.com/v1/issuances?domain=" + encodeURIComponent(domain) +
      "&include_subdomains=true&expand=dns_names&expand=issuer"
    ).catch(() => null), "certs");
    const dnsPromise = track(Promise.all([doh(host, "CNAME"), doh(host, "A")]), "dns");

    // Render the timeline as soon as registration + DNS answer; certificate
    // and graveyard fill in after, so slow CT logs never block the verdict.
    const [rdap, [cnameDns, aDns]] = await Promise.all([rdapPromise, dnsPromise]);

    let domainExpiry = null;
    let registrar = null;
    if (rdap && Array.isArray(rdap.events)) {
      const event = rdap.events.find((e) => e.eventAction === "expiration");
      if (event) domainExpiry = event.eventDate;
    }
    if (rdap && Array.isArray(rdap.entities)) {
      const entity = rdap.entities.find((e) => (e.roles || []).includes("registrar"));
      const fn = entity && entity.vcardArray && entity.vcardArray[1] &&
        entity.vcardArray[1].find((item) => item[0] === "fn");
      if (fn) registrar = String(fn[3]);
    }

    const reserved = Boolean(rdap && (
      (Array.isArray(rdap.status) && rdap.status.some((st) => /reserved/i.test(String(st)))) ||
      (registrar && /reserved/i.test(registrar))
    ));
    const cnames = answers(cnameDns, 5);
    const addresses = answers(aDns, 1);
    const danglingTarget = cnames.find((target) =>
      SAAS_FINGERPRINTS.some((fp) => target === fp || target.endsWith("." + fp))
    );
    const dnsLabel = addresses.length > 0 ? "Resolves" : (danglingTarget ? "Dangling" : "Does not resolve");

    // Live TLS date from the daily leaderboard, when this host is tracked.
    // Apex and www variants match each other, so searching hdfcbank.com
    // still finds the tracked www.hdfcbank.com live reading.
    await Promise.race([sitesReady, new Promise((resolve) => setTimeout(resolve, 3000))]);
    const hostVariants = [host, "www." + host, host.replace(/^www\./, "")];
    const tracked = sites.find((site) => hostVariants.includes(site.host));
    const liveCertExpiry = tracked ? tracked.expires_at : null;
    // P1 fallback: if live RDAP failed, use the tracked daily RDAP reading
    // for this registrable domain instead of calling the name safe.
    let domainSource = domainExpiry ? "From RDAP registry record" : null;
    if (!domainExpiry) {
      const trackedDomain = sites.find((site) => site.domain === domain && site.domain_expires_at);
      if (trackedDomain) {
        domainExpiry = trackedDomain.domain_expires_at;
        registrar = registrar || trackedDomain.registrar;
        domainSource = "CertWatch daily check (live RDAP unavailable right now)";
      }
    }

    const dropEstimate = !restricted && !reserved && domainExpiry ? addDays(domainExpiry, 75) : null;
    const ctx = {
      restricted, reserved, domainExpiry, certExpiry: null, liveCertExpiry, danglingTarget, addresses,
      dropEstimate, domainDays: daysUntil(domainExpiry), dropDays: daysUntil(dropEstimate),
    };

    const box = el("div", "window-box");
    box.appendChild(el("h3", "window-title", host + "  ·  registrable domain " + domain +
      (reserved ? "  ·  Reserved namespace" : restricted ? "  ·  Restricted namespace" : "  ·  Public namespace")));
    const certSlot = el("div", "");
    certSlot.appendChild(timelineRow("Certificate expires", liveCertExpiry,
      liveCertExpiry ? "Daily TLS check (" + tracked.host + ")" : "Checking certificate transparency logs...",
      liveCertExpiry ? null : "Checking..."));
    box.appendChild(certSlot);
    box.appendChild(timelineRow("Domain registration expires", domainExpiry,
      (registrar ? "Registrar: " + registrar + " · " : "") +
      (domainSource || "Registration record did not answer")));
    if (!restricted && !reserved && domainExpiry) {
      box.appendChild(timelineRow("Grace period ends (estimate)", addDays(domainExpiry, 30), "Owner can usually still renew at normal price"));
      box.appendChild(timelineRow("Redemption ends (estimate)", addDays(domainExpiry, 60), "Owner can usually still recover at a premium"));
      box.appendChild(timelineRow("Estimated drop / claimable", dropEstimate, "After pending delete, anyone could register it. Registrar dependent estimate"));
    }
    if (restricted) {
      box.appendChild(timelineRow("Takeover window", null, "Only eligible institutions can hold names in this namespace", "None"));
    }
    if (reserved) {
      box.appendChild(timelineRow("Takeover window", null, "Reserved, registry-held name: it will not drop or become claimable", "None"));
    }
    box.appendChild(timelineRow("DNS today", null,
      (cnames.length ? "CNAME to " + cnames.join(", ") : "No CNAME") +
      (addresses.length ? " · resolves to " + addresses.slice(0, 3).join(", ") : " · no A record"),
      dnsLabel));
    windowResult.appendChild(box);
    // Hold the verdict until certificate + graveyard checks complete, so a
    // screenshot mid-search can never show a premature "Safe".
    windowStatus.textContent = "Checking... verdict pending until certificate and graveyard checks complete.";
    windowStatus.className = "notice";

    const certs = await certsPromise;
    let certExpiry = null;
    const subdomains = new Map();
    if (Array.isArray(certs)) {
      certs.forEach((cert) => {
        (cert.dns_names || []).forEach((name) => {
          const clean = String(name).toLowerCase().replace(/^\*\./, "");
          if (clean === domain || clean.endsWith("." + domain)) {
            const prev = subdomains.get(clean);
            if (!prev || cert.not_before > prev.notBefore) {
              subdomains.set(clean, {
                notBefore: cert.not_before, notAfter: cert.not_after,
                issuer: (cert.issuer && (cert.issuer.friendly_name || cert.issuer.name)) || null,
              });
            }
          }
          if (clean === host && (!certExpiry || cert.not_after > certExpiry)) {
            certExpiry = cert.not_after;
          }
        });
      });
    }
    ctx.certExpiry = certExpiry;
    certSlot.textContent = "";
    if (liveCertExpiry) {
      certSlot.appendChild(timelineRow("Certificate expires", liveCertExpiry, "Daily TLS check (" + tracked.host + ")"));
      if (certExpiry && formatDate(certExpiry) !== formatDate(liveCertExpiry)) {
        certSlot.appendChild(timelineRow("Certificate in CT logs", certExpiry,
          "Latest certificate in public transparency logs covering this host (may be issued but not yet served)"));
      }
    } else {
      certSlot.appendChild(timelineRow("Certificate expires", certExpiry,
        certExpiry ? "Latest certificate in public transparency logs (CT) covering this host" : "No certificate found in transparency logs for this host"));
    }

    const graveyard = await renderGraveyard(domain, subdomains);
    const verdict = verdictFor(ctx, graveyard);
    windowStatus.textContent = verdict.text;
    windowStatus.className = verdict.className;
  }

  async function renderGraveyard(domain, subdomains) {
    // Most recently certificated names first, www/bare duplicates merged,
    // so the capped sample is the freshest slice of the graveyard.
    const byKey = new Map();
    subdomains.forEach((evidence, name) => {
      if (name === domain) return;
      const key = name.replace(/^www\./, "");
      const prev = byKey.get(key);
      if (!prev || evidence.notBefore > prev.evidence.notBefore) {
        byKey.set(key, { name: key, evidence });
      }
    });
    const names = Array.from(byKey.values())
      .sort((a, b) => String(b.evidence.notBefore).localeCompare(String(a.evidence.notBefore)));
    const checked = names.slice(0, 40);
    const totalNames = names.length;
    const heading = el("h3", "window-title", "Forgotten Subdomain Graveyard: " + domain);
    graveyardResult.appendChild(heading);
    if (checked.length === 0) {
      graveyardResult.appendChild(el("p", "cert-note",
        "No subdomains found in certificate transparency logs, or the log source is rate limited. Try again shortly."));
      return { count: 0, saasCount: 0, checked: 0 };
    }
    const note = el("p", "cert-note",
      "Checking " + checked.length + " of " + totalNames + " name" + (totalNames === 1 ? "" : "s") +
      " from certificate logs against live DNS, most recently certificated first...");
    graveyardResult.appendChild(note);
    const candidates = [];
    const queue = checked.slice();
    async function worker() {
      while (queue.length) {
        const item = queue.shift();
        const name = item.name;
        const evidence = item.evidence;
        const certNote = evidence && evidence.notAfter
          ? " Latest certificate " + (daysUntil(evidence.notAfter) < 0 ? "expired " : "expires ") +
            formatDate(evidence.notAfter) +
            (evidence.issuer ? " (" + String(evidence.issuer).replace(/\.$/, "") + ")" : "") + "."
          : "";
        const [cnameDns, aDns] = await Promise.all([doh(name, "CNAME"), doh(name, "A")]);
        const dnsStatus = aDns && aDns.Status === 3 ? "DNS: NXDOMAIN"
          : aDns && aDns.Status === 0 ? "DNS: NOERROR, no address" : "DNS: no answer";
        const cnames = answers(cnameDns, 5);
        const addresses = answers(aDns, 1);
        const saas = cnames.find((target) =>
          SAAS_FINGERPRINTS.some((fp) => target === fp || target.endsWith("." + fp)));
        if (saas && addresses.length === 0) {
          candidates.push({ name, saas: true, reason: "CNAME to " + saas + " with no address behind it. " + dnsStatus + "." + certNote });
        } else if (addresses.length === 0) {
          candidates.push({
            name, saas: false,
            reason: (cnames.length
              ? "CNAME to " + cnames.join(", ") + " but no address in public DNS today; may be retired or dangling"
              : "Had a certificate once, no address in public DNS today; may be internal, retired, or dangling") +
              ". " + dnsStatus + "." + certNote,
          });
        }
      }
    }
    await Promise.all(Array.from({ length: 10 }, () => worker()));
    const saasCount = candidates.filter((c) => c.saas).length;
    note.textContent =
      "Checked " + checked.length + " of " + totalNames + " name" + (totalNames === 1 ? "" : "s") +
      " from certificate logs against live DNS, most recently certificated first. Found " +
      candidates.length + " candidate" + (candidates.length === 1 ? "" : "s") +
      (saasCount ? " (" + saasCount + " dangling toward third-party services)" : "") +
      ". They are signals to verify manually, not confirmed takeovers.";
    if (candidates.length === 0) {
      graveyardResult.appendChild(el("p", "cert-note", "No graveyard candidates among the names checked. Clean DNS hygiene."));
      return { count: 0, saasCount: 0, checked: checked.length };
    }
    const list = el("ul", "graveyard-list");
    candidates
      .sort((a, b) => (b.saas - a.saas) || a.name.localeCompare(b.name))
      .forEach((candidate) => {
        const item = el("li", "graveyard-item");
        item.appendChild(el("strong", "", candidate.name));
        item.appendChild(el("span", "", " - " + candidate.reason + " Candidate, verify manually."));
        list.appendChild(item);
      });
    graveyardResult.appendChild(list);
    return { count: candidates.length, saasCount, checked: checked.length };
  }

  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      activeCategory = button.dataset.category;
      filterButtons.forEach((b) => b.classList.toggle("active", b === button));
      render();
    });
  });
  searchEl.addEventListener("input", render);
  csvButton.addEventListener("click", downloadCsv);
  windowGo.addEventListener("click", () => runWindowSearch(windowInput.value));
  windowInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") runWindowSearch(windowInput.value);
  });

  const initialQuery = new URLSearchParams(window.location.search).get("q");
  if (initialQuery) {
    windowInput.value = initialQuery;
    runWindowSearch(initialQuery);
  }

  const sitesReady = fetch("data.json", { headers: { Accept: "application/json" } })
    .then((response) => {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then((data) => {
      sites = Array.isArray(data.sites) ? data.sites : [];
      dataGeneratedAt = data.generated_at || null;
      sites.sort((a, b) => {
        const da = liveDaysLeft(a);
        const db = liveDaysLeft(b);
        if (da === null && db === null) return a.name.localeCompare(b.name);
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db ||
          String(a.expires_at || "9999").localeCompare(String(b.expires_at || "9999")) ||
          a.name.localeCompare(b.name);
      });
      const when = data.generated_at ? formatDate(data.generated_at) : "unknown date";
      updatedEl.textContent = "Last checked " + when + " (UTC). Countdowns update live in your browser.";
      updatedEl.classList.add("notice-ok");
      renderStats();
      render();
    })
    .catch(() => {
      updatedEl.textContent = "Certificate data could not be loaded. Please refresh in a bit.";
      updatedEl.classList.add("notice-bad");
    });
})();
