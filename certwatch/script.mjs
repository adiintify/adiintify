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
  const filterButtons = document.querySelectorAll(".cert-filter");
  const csvButton = document.getElementById("csvDownload");
  const windowInput = document.getElementById("windowSearch");
  const windowGo = document.getElementById("windowGo");
  const windowStatus = document.getElementById("windowStatus");
  const windowResult = document.getElementById("windowResult");
  const graveyardResult = document.getElementById("graveyardResult");

  let sites = [];
  let activeCategory = "All";

  const MULTI_SUFFIXES = new Set([
    "bank.in", "gov.in", "nic.in", "ac.in", "co.in", "org.in", "net.in",
    "firm.in", "gen.in", "ind.in", "res.in", "edu.in", "mil.in",
    "co.uk", "org.uk", "com.au", "net.au", "co.nz", "com.sg", "co.jp",
  ]);
  const RESTRICTED_SUFFIXES = ["bank.in", "gov.in", "nic.in", "ac.in", "mil.in", "edu.in"];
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
        (site.expires_at ? " · cert expires " + formatDate(site.expires_at) : "");
      siteCell.appendChild(name);
      siteCell.appendChild(host);
      row.appendChild(siteCell);

      row.appendChild(cell(daysText(days), daysClass(days)));
      const domainCell = cell(daysText(domainDays), daysClass(domainDays));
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
      statusCell.appendChild(pill);
      row.appendChild(statusCell);
      rowsEl.appendChild(row);
    });
    emptyEl.textContent = visible.length === 0 ? "No sites match that filter." : "";
  }

  function renderStats() {
    const ok = sites.filter((site) => liveDaysLeft(site) !== null);
    statTotal.textContent = String(sites.length);
    statSoon.textContent = String(ok.filter((site) => liveDaysLeft(site) <= 30).length);
    const closest = ok.slice().sort((a, b) => liveDaysLeft(a) - liveDaysLeft(b))[0];
    statClosest.textContent = closest ? closest.name + " (" + liveDaysLeft(closest) + "d)" : "-";
    const restricted = sites.filter((site) => site.namespace === "restricted").length;
    const domainSoon = sites.filter((site) => {
      const d = liveDomainDays(site);
      return d !== null && d <= 90;
    }).length;
    aggregateEl.textContent =
      restricted + " of " + sites.length + " tracked names sit in restricted namespaces " +
      "(.bank.in, .gov.in and similar) that the public can never register. " +
      domainSoon + " domain registrations expire within 90 days.";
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
    const response = await fetch(url, options || {});
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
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

  function timelineRow(label, dateIso, note) {
    const row = el("div", "window-row");
    row.appendChild(el("strong", "window-label", label));
    row.appendChild(el("span", "window-date", dateIso ? formatDate(dateIso) + " (" + daysText(daysUntil(dateIso)) + ")" : "unknown"));
    row.appendChild(el("span", "window-note", note || ""));
    return row;
  }

  function addDays(iso, days) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return new Date(date.getTime() + days * DAY_MS).toISOString();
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
    windowStatus.textContent = "Checking public records for " + host + " ...";
    windowStatus.className = "notice";

    const [rdap, certs, cnameDns, aDns] = await Promise.all([
      fetchJson("https://rdap.org/domain/" + encodeURIComponent(domain)).catch(() => null),
      fetchJson(
        "https://api.certspotter.com/v1/issuances?domain=" + encodeURIComponent(domain) +
        "&include_subdomains=true&expand=dns_names"
      ).catch(() => null),
      doh(host, "CNAME"),
      doh(host, "A"),
    ]);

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

    let certExpiry = null;
    const subdomains = new Set();
    if (Array.isArray(certs)) {
      certs.forEach((cert) => {
        (cert.dns_names || []).forEach((name) => {
          const clean = String(name).toLowerCase().replace(/^\*\./, "");
          if (clean === domain || clean.endsWith("." + domain)) subdomains.add(clean);
          if (clean === host && (!certExpiry || cert.not_after > certExpiry)) {
            certExpiry = cert.not_after;
          }
        });
      });
    }

    const cnames = answers(cnameDns, 5);
    const addresses = answers(aDns, 1);
    const danglingTarget = cnames.find((target) =>
      SAAS_FINGERPRINTS.some((fp) => target === fp || target.endsWith("." + fp))
    );

    const dropEstimate = !restricted && domainExpiry ? addDays(domainExpiry, 75) : null;
    const domainDays = daysUntil(domainExpiry);
    const dropDays = daysUntil(dropEstimate);
    let verdict;
    let verdictClass;
    if (restricted) {
      verdict = "Restricted namespace: this name can never be registered by the public, even if it expires.";
      verdictClass = "notice notice-ok";
    } else if (domainDays !== null && domainDays < 0 && dropDays !== null && dropDays <= 0) {
      verdict = "Claimable risk now: registration has lapsed past the estimated drop date. Verify manually.";
      verdictClass = "notice notice-bad";
    } else if (domainDays !== null && domainDays <= 90) {
      verdict = "Watch: domain expires in " + domainDays + " days. Estimated takeover window opens " +
        formatDate(dropEstimate) + " if nobody renews.";
      verdictClass = "notice notice-bad";
    } else if (danglingTarget && addresses.length === 0) {
      verdict = "Watch: this host points at a third-party service (" + danglingTarget +
        ") with no address behind it. Possible dangling DNS, verify manually.";
      verdictClass = "notice notice-bad";
    } else if (!domainExpiry && !certExpiry) {
      verdict = "Public records returned little for this name. It may not exist, or a data source is rate limited. Try again shortly.";
      verdictClass = "notice";
    } else {
      verdict = "Safe for now: no near-term expiry or dangling DNS signal in public records.";
      verdictClass = "notice notice-ok";
    }

    windowStatus.textContent = verdict;
    windowStatus.className = verdictClass;

    const box = el("div", "window-box");
    box.appendChild(el("h3", "window-title", host + "  ·  registrable domain " + domain +
      (restricted ? "  ·  Restricted namespace" : "  ·  Public namespace")));
    box.appendChild(timelineRow("Certificate expires", certExpiry,
      certExpiry ? "Latest certificate in public transparency logs covering this host" : "No certificate found in transparency logs for this host"));
    box.appendChild(timelineRow("Domain registration expires", domainExpiry,
      registrar ? "Registrar: " + registrar : "From RDAP registry record"));
    if (!restricted && domainExpiry) {
      box.appendChild(timelineRow("Grace period ends (estimate)", addDays(domainExpiry, 30), "Owner can usually still renew at normal price"));
      box.appendChild(timelineRow("Redemption ends (estimate)", addDays(domainExpiry, 60), "Owner can usually still recover at a premium"));
      box.appendChild(timelineRow("Estimated drop / claimable", dropEstimate, "After pending delete, anyone could register it. Registrar dependent estimate"));
    }
    if (restricted) {
      box.appendChild(timelineRow("Takeover window", null, "None. Only eligible institutions can hold names in this namespace"));
    }
    box.appendChild(timelineRow("DNS today",
      null,
      (cnames.length ? "CNAME to " + cnames.join(", ") : "No CNAME") +
      (addresses.length ? " · resolves to " + addresses.slice(0, 3).join(", ") : " · no A record")));
    windowResult.appendChild(box);

    await renderGraveyard(domain, subdomains);
  }

  async function renderGraveyard(domain, subdomains) {
    const names = Array.from(subdomains).filter((name) => name !== domain).slice(0, 40);
    const heading = el("h3", "window-title", "Forgotten Subdomain Graveyard: " + domain);
    graveyardResult.appendChild(heading);
    if (names.length === 0) {
      graveyardResult.appendChild(el("p", "cert-note",
        "No subdomains found in certificate transparency logs, or the log source is rate limited. Try again shortly."));
      return;
    }
    graveyardResult.appendChild(el("p", "cert-note",
      "Checked " + names.length + " names from certificate logs against live DNS. " +
      "Candidates below dangle toward third-party services or resolve nowhere. " +
      "They are signals to verify manually, not confirmed takeovers."));
    const candidates = [];
    const queue = names.slice();
    async function worker() {
      while (queue.length) {
        const name = queue.shift();
        const [cnameDns, aDns] = await Promise.all([doh(name, "CNAME"), doh(name, "A")]);
        const cnames = answers(cnameDns, 5);
        const addresses = answers(aDns, 1);
        const saas = cnames.find((target) =>
          SAAS_FINGERPRINTS.some((fp) => target === fp || target.endsWith("." + fp)));
        if (saas && addresses.length === 0) {
          candidates.push({ name, reason: "CNAME to " + saas + " with no address behind it" });
        } else if (cnames.length === 0 && addresses.length === 0) {
          candidates.push({ name, reason: "Had a certificate once, resolves nowhere today" });
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    if (candidates.length === 0) {
      graveyardResult.appendChild(el("p", "cert-note", "No graveyard candidates among the names checked. Clean DNS hygiene."));
      return;
    }
    const list = el("ul", "graveyard-list");
    candidates.sort((a, b) => a.name.localeCompare(b.name)).forEach((candidate) => {
      const item = el("li", "graveyard-item");
      item.appendChild(el("strong", "", candidate.name));
      item.appendChild(el("span", "", " - " + candidate.reason + ". Candidate, verify manually."));
      list.appendChild(item);
    });
    graveyardResult.appendChild(list);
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

  fetch("data.json", { headers: { Accept: "application/json" } })
    .then((response) => {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then((data) => {
      sites = Array.isArray(data.sites) ? data.sites : [];
      sites.sort((a, b) => {
        const da = liveDaysLeft(a);
        const db = liveDaysLeft(b);
        if (da === null && db === null) return a.name.localeCompare(b.name);
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db || a.name.localeCompare(b.name);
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
