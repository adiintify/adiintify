(() => {
  "use strict";

  const rowsEl = document.getElementById("certRows");
  const emptyEl = document.getElementById("certEmpty");
  const updatedEl = document.getElementById("certUpdated");
  const searchEl = document.getElementById("certSearch");
  const statTotal = document.getElementById("statTotal");
  const statSoon = document.getElementById("statSoon");
  const statClosest = document.getElementById("statClosest");
  const filterButtons = document.querySelectorAll(".cert-filter");

  let sites = [];
  let activeCategory = "All";

  function statusFor(site) {
    if (site.status === "error" || site.days_left === null) {
      return { label: "Check failed", className: "pill pill-fail" };
    }
    if (site.days_left < 0) return { label: "Expired", className: "pill pill-fail" };
    if (site.days_left <= 7) return { label: "Critical", className: "pill pill-fail" };
    if (site.days_left <= 30) return { label: "Renewal window", className: "pill pill-warn" };
    return { label: "Healthy", className: "pill pill-pass" };
  }

  function formatDate(iso) {
    if (!iso) return "-";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  }

  function liveDaysLeft(site) {
    if (!site.expires_at) return site.days_left;
    const ms = new Date(site.expires_at).getTime() - Date.now();
    if (Number.isNaN(ms)) return site.days_left;
    return Math.floor(ms / 86400000);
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
        (site.issuer || "").toLowerCase().includes(query)
      );
    });

    rowsEl.textContent = "";
    visible.forEach((site, index) => {
      const days = liveDaysLeft(site);
      const status = statusFor({ ...site, days_left: days });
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
      host.textContent = site.host + " · " + site.category;
      siteCell.appendChild(name);
      siteCell.appendChild(host);
      row.appendChild(siteCell);

      const daysText = days === null ? "-" : days < 0 ? Math.abs(days) + "d ago" : days + "d";
      const daysClass =
        days === null ? "cert-days" : days <= 7 ? "cert-days cert-days-bad" : days <= 30 ? "cert-days cert-days-warn" : "cert-days cert-days-ok";
      row.appendChild(cell(daysText, daysClass));
      row.appendChild(cell(formatDate(site.expires_at), "cert-expires"));
      row.appendChild(cell(site.issuer || "-", "cert-issuer"));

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
    const ok = sites.filter((site) => site.days_left !== null);
    statTotal.textContent = String(sites.length);
    statSoon.textContent = String(ok.filter((site) => liveDaysLeft(site) <= 30).length);
    const closest = ok
      .slice()
      .sort((a, b) => liveDaysLeft(a) - liveDaysLeft(b))[0];
    statClosest.textContent = closest
      ? closest.name + " (" + liveDaysLeft(closest) + "d)"
      : "-";
  }

  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      activeCategory = button.dataset.category;
      filterButtons.forEach((b) => b.classList.toggle("active", b === button));
      render();
    });
  });
  searchEl.addEventListener("input", render);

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
