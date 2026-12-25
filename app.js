(() => {
  "use strict";

  // Dynamic footer year
  const yearEl = document.getElementById("year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Live visitor local day, date, and time pill in hero
  const visitorClock = document.getElementById("visitorClock");
  if (visitorClock) {
    const fmt = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
    const updateClock = () => {
      visitorClock.textContent = fmt.format(new Date());
    };
    updateClock();
    window.setInterval(updateClock, 30000);
  }

  // Non-blocking toast for Résumé placeholder / ? tip / Konami 1-UP
  const COINS_STORAGE_KEY = "adiintify_coins";
  const SECURITY_TIPS = [
    "Always validate JWT exp, iss, and aud before trusting claims.",
    "Use crypto.getRandomValues() instead of Math.random() for secrets.",
    "Keep connect-src 'none' on offline browser security tools.",
    "Separate public webhook ingest URLs from private read tokens.",
    "Pin GitHub Actions to full commit SHAs for supply-chain safety.",
    "Remove Server and X-Powered-By version leaks at your edge.",
  ];

  const qBlockBtn = document.getElementById("qBlockBtn");
  const gameToast = document.getElementById("gameToast");
  const toastTag = document.getElementById("toastTag");
  const toastMsg = document.getElementById("toastMsg");

  let toastTimer = 0;

  function showToast(tag, message) {
    if (!gameToast || !toastTag || !toastMsg) return;
    toastTag.textContent = tag;
    toastMsg.textContent = message;
    gameToast.classList.add("is-visible");
    gameToast.setAttribute("aria-hidden", "false");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      gameToast.classList.remove("is-visible");
      gameToast.setAttribute("aria-hidden", "true");
    }, 3600);
  }

  let coins = 0;
  try {
    coins = parseInt(window.localStorage.getItem(COINS_STORAGE_KEY) || "0", 10) || 0;
  } catch {
    coins = 0;
  }

  function popCoin(customTag, customMsg) {
    coins += 1;
    try {
      window.localStorage.setItem(COINS_STORAGE_KEY, String(coins));
    } catch {
      // ignore
    }
    if (customTag && customMsg) {
      showToast(customTag, customMsg);
    } else if (coins === SECURITY_TIPS.length) {
      showToast("1-UP", `Tip #${coins}! All security tips unlocked.`);
    } else {
      const tip = SECURITY_TIPS[(coins - 1) % SECURITY_TIPS.length];
      showToast(`TIP #${coins}`, tip);
    }
  }

  if (qBlockBtn) {
    qBlockBtn.addEventListener("click", () => popCoin());
  }

  // Konami Code Easter Egg (Up Up Down Down Left Right Left Right B A)
  const KONAMI = [
    "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown",
    "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight",
    "b", "a",
  ];
  let konamiPos = 0;
  document.addEventListener("keydown", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === KONAMI[konamiPos]) {
      konamiPos += 1;
      if (konamiPos === KONAMI.length) {
        konamiPos = 0;
        coins += 4;
        popCoin("1-UP", `Konami code unlocked! Bonus tips collected (total: ${coins}).`);
      }
    } else {
      konamiPos = key === KONAMI[0] ? 1 : 0;
    }
  });

  // 3D Perspective Menu (pure CSS + vanilla JS)
  const stage = document.getElementById("stage");
  const outerNav = document.getElementById("outerNav");
  const menuToggle = document.getElementById("menuToggle");
  const shellBackdrop = document.getElementById("shellBackdrop");

  function setMenuOpen(open) {
    if (!stage || !outerNav || !menuToggle) return;
    stage.classList.toggle("is-menu-open", open);
    document.body.classList.toggle("menu-open", open);
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    outerNav.setAttribute("aria-hidden", String(!open));
  }

  function getDocumentTop(el) {
    let top = 0;
    let node = el;
    while (node) {
      top += node.offsetTop || 0;
      node = node.offsetParent;
    }
    return top;
  }

  function scrollToSection(id, fromMenu = false) {
    const target = document.getElementById(id);
    if (!target) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const performScroll = () => {
      const headerOffset = 72;
      const top = id === "home" ? 0 : Math.max(0, getDocumentTop(target) - headerOffset);
      window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
      try {
        window.history.replaceState(null, "", `#${id}`);
      } catch {
        // ignore history restrictions
      }
      setActiveSection(id);
    };

    if (fromMenu) {
      setMenuOpen(false);
      // Let overflow/height unlock first; getDocumentTop ignores the 3D transform animation
      window.requestAnimationFrame(performScroll);
    } else {
      performScroll();
    }
  }

  if (menuToggle && stage && outerNav) {
    menuToggle.addEventListener("click", () => {
      const open = !stage.classList.contains("is-menu-open");
      setMenuOpen(open);
    });

    if (shellBackdrop) {
      shellBackdrop.addEventListener("click", () => setMenuOpen(false));
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && stage.classList.contains("is-menu-open")) {
        setMenuOpen(false);
        menuToggle.focus();
      }
    });
  }

  // Floating Bottom-Right Visitor Identity Check (pill + drawer, blurred until clicked)
  const idDrawer = document.getElementById("idDrawer");
  const idFabBtn = document.getElementById("idFabBtn");
  const idFabChip = document.getElementById("idFabChip");
  const idDrawerClose = document.getElementById("idDrawerClose");
  const idCardList = document.getElementById("idCardList");
  const idRevealBtn = document.getElementById("idRevealBtn");
  const idCardOrigin = document.getElementById("idCardOrigin");
  const idCardNote = document.getElementById("idCardNote");
  const metaIp = document.getElementById("metaIp");
  const metaAsn = document.getElementById("metaAsn");
  const metaLocation = document.getElementById("metaLocation");
  const metaProto = document.getElementById("metaProto");
  const metaClient = document.getElementById("metaClient");

  let telemetryLoaded = false;
  let telemetryLoading = false;
  let idRevealed = false;

  function detectClientSummary() {
    const ua = navigator.userAgent || "";
    let browser = "Browser";
    if (ua.includes("Edg/")) browser = "Edge";
    else if (ua.includes("Chrome/")) browser = "Chrome";
    else if (ua.includes("Firefox/")) browser = "Firefox";
    else if (ua.includes("Safari/")) browser = "Safari";

    let os = "Unknown OS";
    if (ua.includes("Windows")) os = "Windows";
    else if (ua.includes("Mac OS X")) os = "macOS";
    else if (ua.includes("Android")) os = "Android";
    else if (ua.includes("iPhone") || ua.includes("iPad")) os = "iOS";
    else if (ua.includes("Linux")) os = "Linux";

    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return tz ? `${browser} on ${os} (${tz})` : `${browser} on ${os}`;
  }

  function applyLocalFallback() {
    if (idCardOrigin) idCardOrigin.textContent = "Local preview";
    if (metaIp) metaIp.textContent = "127.0.0.1 (localhost)";
    if (metaAsn) metaAsn.textContent = "Live on Cloudflare deploy";
    if (metaLocation) metaLocation.textContent = "Local machine";
    if (metaProto) metaProto.textContent = "HTTP preview (live shows Colo, HTTP/3, TLS)";
    if (idCardNote) {
      idCardNote.textContent =
        "Local static preview skips /api/whoami to avoid 404s. Live deploy shows real Cloudflare edge metadata.";
    }
  }

  async function loadEdgeTelemetry() {
    if (telemetryLoaded || telemetryLoading) return;
    telemetryLoading = true;
    if (metaClient) metaClient.textContent = detectClientSummary();

    const isLocal =
      window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
    if (isLocal) {
      applyLocalFallback();
      telemetryLoaded = true;
      telemetryLoading = false;
      return;
    }

    if (idRevealBtn) {
      idRevealBtn.disabled = true;
      idRevealBtn.textContent = "Checking...";
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);

    try {
      const res = await fetch("/api/whoami", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      if (idCardOrigin) idCardOrigin.textContent = "Cloudflare Edge";
      if (metaIp) metaIp.textContent = data.ip || "Unavailable";
      if (metaAsn) {
        const asnText = [data.asn, data.asOrganization].filter(Boolean).join(" | ");
        metaAsn.textContent = asnText || "Unavailable";
      }
      if (metaLocation) {
        const loc = [data.city, data.region, data.country].filter(Boolean).join(", ");
        metaLocation.textContent = loc || "Unavailable";
      }
      if (metaProto) {
        const proto = [data.colo ? `Edge ${data.colo}` : "", data.httpProtocol, data.tlsVersion]
          .filter(Boolean)
          .join(" | ");
        metaProto.textContent = proto || "HTTPS";
      }
      if (idCardNote) {
        idCardNote.textContent = "Live from Cloudflare edge metadata. Nothing is logged or stored.";
      }
    } catch {
      window.clearTimeout(timer);
      if (idCardOrigin) idCardOrigin.textContent = "Unavailable";
      if (metaIp) metaIp.textContent = "Unavailable";
      if (metaAsn) metaAsn.textContent = "Unavailable";
      if (metaLocation) metaLocation.textContent = "Unavailable";
      if (metaProto) metaProto.textContent = window.location.protocol.replace(":", "").toUpperCase();
      if (idCardNote) {
        idCardNote.textContent = "Edge metadata could not be loaded right now. Try the full inspector.";
      }
    } finally {
      telemetryLoaded = true;
      telemetryLoading = false;
      if (idRevealBtn) idRevealBtn.disabled = false;
    }
  }

  function applyIdBlurState(revealed) {
    idRevealed = revealed;
    if (idCardList) {
      idCardList.classList.toggle("is-blurred", !revealed);
      idCardList.setAttribute("aria-hidden", String(!revealed));
    }
    if (idRevealBtn) {
      idRevealBtn.setAttribute("aria-expanded", String(revealed));
      idRevealBtn.textContent = revealed ? "Hide details" : "Reveal details";
    }
  }

  function setDrawerOpen(open) {
    if (!idDrawer || !idFabBtn) return;
    idDrawer.classList.toggle("is-hidden", !open);
    idFabBtn.setAttribute("aria-expanded", String(open));
    if (idFabChip) {
      idFabChip.textContent = open ? "Close" : idRevealed ? "View" : "Reveal";
    }
  }

  if (idFabBtn && idDrawer) {
    idFabBtn.addEventListener("click", () => {
      setDrawerOpen(idDrawer.classList.contains("is-hidden"));
    });
  }

  if (idDrawerClose) {
    idDrawerClose.addEventListener("click", () => {
      setDrawerOpen(false);
      if (idFabBtn) idFabBtn.focus();
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && idDrawer && !idDrawer.classList.contains("is-hidden")) {
      setDrawerOpen(false);
      if (idFabBtn) idFabBtn.focus();
    }
  });

  if (idRevealBtn && idCardList) {
    idRevealBtn.addEventListener("click", async () => {
      if (!idRevealed) {
        if (!telemetryLoaded) {
          await loadEdgeTelemetry();
        }
        applyIdBlurState(true);
      } else {
        applyIdBlurState(false);
      }
    });
  }

  // "Request résumé" links smoothly jump to the contact form and pre-select Role opportunity
  document.querySelectorAll("[data-request-resume]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const fromMenu = Boolean(outerNav && outerNav.contains(link));
      const reasonEl = document.getElementById("contactReason");
      if (reasonEl) reasonEl.value = "Role opportunity";
      scrollToSection("contact", fromMenu);
      const nameEl = document.getElementById("contactName");
      if (nameEl) {
        window.setTimeout(() => nameEl.focus({ preventScroll: true }), 350);
      }
    });
  });

  // Contact Form with Turnstile + Honest Server Delivery Feedback
  const contactForm = document.getElementById("contactForm");
  const contactStatus = document.getElementById("contactStatus");
  const contactSubmitBtn = document.getElementById("contactSubmitBtn");
  const turnstileWrap = document.getElementById("turnstileWrap");
  const turnstileWidget = document.getElementById("turnstileWidget");

  let contactConfigured = false;
  let turnstileSiteKey = "";
  let turnstileWidgetId = null;

  function setContactStatus(msg, state = "") {
    if (!contactStatus) return;
    contactStatus.textContent = msg;
    contactStatus.className = state ? `form-status is-${state}` : "form-status";
  }

  function renderTurnstile() {
    if (!turnstileSiteKey || !turnstileWidget || !turnstileWrap) return;
    if (!window.turnstile || typeof window.turnstile.render !== "function") return;
    if (turnstileWidgetId !== null) return;
    turnstileWrap.classList.remove("is-hidden");
    turnstileWidgetId = window.turnstile.render(turnstileWidget, {
      sitekey: turnstileSiteKey,
      theme: "light",
    });
  }

  async function initContactConfig() {
    if (!contactForm) return;
    const isLocal =
      window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
    if (isLocal) {
      return;
    }
    try {
      const res = await fetch("/api/contact/config", { cache: "no-store" });
      if (!res.ok) return;
      const cfg = await res.json();
      contactConfigured = Boolean(cfg.configured);
      turnstileSiteKey = String(cfg.turnstileSiteKey || "").trim();
      if (turnstileSiteKey && turnstileWrap) {
        if (window.turnstile) {
          renderTurnstile();
        } else {
          const script = document.createElement("script");
          script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
          script.async = true;
          script.defer = true;
          script.addEventListener("load", renderTurnstile);
          document.head.appendChild(script);
        }
      }
    } catch {
      // leave form unconfigured; submit handler will report honestly
    }
  }

  if (contactForm) {
    initContactConfig();

    contactForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!contactForm.reportValidity()) return;

      const isLocal =
        window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
      if (isLocal) {
        setContactStatus("Local preview cannot send emails. Deploy to Cloudflare Workers to submit.", "err");
        return;
      }

      const payload = {
        name: String(contactForm.elements.name.value || "").trim(),
        company: String(contactForm.elements.company.value || "").trim(),
        email: String(contactForm.elements.email.value || "").trim(),
        reason: String(contactForm.elements.reason.value || "").trim(),
        message: String(contactForm.elements.message.value || "").trim(),
        website: String(contactForm.elements.website.value || "").trim(),
        turnstileToken:
          turnstileWidgetId !== null && window.turnstile
            ? window.turnstile.getResponse(turnstileWidgetId) || ""
            : "",
      };

      if (contactConfigured && turnstileSiteKey && !payload.turnstileToken) {
        setContactStatus("Please complete the verification check before sending.", "err");
        return;
      }

      if (contactSubmitBtn) {
        contactSubmitBtn.disabled = true;
        contactSubmitBtn.textContent = "Sending...";
      }
      setContactStatus("Sending message...");

      try {
        const res = await fetch("/api/contact", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setContactStatus(data.error || "Could not send message. Please reach out on LinkedIn.", "err");
          if (turnstileWidgetId !== null && window.turnstile) {
            window.turnstile.reset(turnstileWidgetId);
          }
          return;
        }
        contactForm.reset();
        if (turnstileWidgetId !== null && window.turnstile) {
          window.turnstile.reset(turnstileWidgetId);
        }
        setContactStatus(data.message || "Message sent. Thank you for reaching out.", "ok");
      } catch {
        setContactStatus("Network error sending message. Please try again or reach out on LinkedIn.", "err");
      } finally {
        if (contactSubmitBtn) {
          contactSubmitBtn.disabled = false;
          contactSubmitBtn.textContent = "Send message";
        }
      }
    });
  }

  // Deterministic anchor navigation across menu, side rail, header, and hero CTAs
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    if (link.hasAttribute("data-request-resume")) return;
    const href = link.getAttribute("href");
    if (!href || href === "#" || href === "#main") return;
    const id = href.slice(1);
    if (!document.getElementById(id)) return;

    link.addEventListener("click", (event) => {
      event.preventDefault();
      const fromMenu = Boolean(outerNav && outerNav.contains(link));
      scrollToSection(id, fromMenu);
    });
  });

  // Section Scroll Spy for Side Rail + Outer Nav
  const spySections = Array.from(document.querySelectorAll("[data-spy]"));
  const navSyncLinks = Array.from(document.querySelectorAll("[data-section]"));

  function setActiveSection(id) {
    navSyncLinks.forEach((link) => {
      link.classList.toggle("active", link.getAttribute("data-section") === id);
    });
  }

  if (spySections.length > 0 && "IntersectionObserver" in window) {
    const spyObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        });
      },
      { rootMargin: "-35% 0px -55% 0px", threshold: 0 }
    );
    spySections.forEach((sec) => spyObserver.observe(sec));
  }

  // Subtle Scroll Reveal
  const revealEls = Array.from(document.querySelectorAll(".reveal"));
  if (revealEls.length > 0) {
    if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const revealObserver = new IntersectionObserver(
        (entries, obs) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              obs.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12 }
      );
      revealEls.forEach((el) => revealObserver.observe(el));
    } else {
      revealEls.forEach((el) => el.classList.add("is-visible"));
    }
  }
})();
