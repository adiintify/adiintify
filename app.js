(() => {
  "use strict";

  // Dynamic footer year
  const yearEl = document.getElementById("year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Identity Verification Gate ("adiintify yourself")
  const idGate = document.getElementById("idGate");
  const idGateForm = document.getElementById("idGateForm");
  const idGateSubmit = idGateForm ? idGateForm.querySelector('button[type="submit"]') : null;
  const gateModeLabel = document.getElementById("gateModeLabel");
  const visitorPill = document.getElementById("visitorPill");
  const visitorPillText = document.getElementById("visitorPillText");

  const metaIp = document.getElementById("metaIp");
  const metaAsn = document.getElementById("metaAsn");
  const metaLocation = document.getElementById("metaLocation");
  const metaProto = document.getElementById("metaProto");
  const metaClient = document.getElementById("metaClient");

  const SESSION_KEY = "adiintify_verified";
  let telemetryLoaded = false;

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

  async function loadEdgeTelemetry() {
    if (telemetryLoaded) return;
    telemetryLoaded = true;

    if (metaClient) metaClient.textContent = detectClientSummary();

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

      if (gateModeLabel) gateModeLabel.textContent = "Cloudflare Edge";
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
    } catch {
      window.clearTimeout(timer);
      const isLocal =
        window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";

      if (gateModeLabel) {
        gateModeLabel.textContent = isLocal ? "Local preview mode" : "Edge unavailable";
      }
      if (metaIp) metaIp.textContent = isLocal ? "127.0.0.1 (localhost)" : "Unavailable";
      if (metaAsn) metaAsn.textContent = isLocal ? "AS0 | Live on Cloudflare deploy" : "Unavailable";
      if (metaLocation) metaLocation.textContent = isLocal ? "Local machine" : "Unavailable";
      if (metaProto) {
        metaProto.textContent = isLocal
          ? "HTTP preview (live shows Colo, HTTP/3, TLS)"
          : window.location.protocol.replace(":", "").toUpperCase();
      }
    }
  }

  function showVisitorPill() {
    if (!visitorPill || !visitorPillText) return;
    visitorPillText.textContent = "Identity checked";
    visitorPill.classList.remove("is-hidden");
  }

  function openGate() {
    if (!idGate) return;
    idGate.classList.remove("is-hidden");
    document.body.classList.add("gate-open");
    loadEdgeTelemetry();
    if (idGateSubmit) {
      window.setTimeout(() => idGateSubmit.focus(), 60);
    }
  }

  function closeGate() {
    if (!idGate) return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      // sessionStorage may be blocked in strict privacy modes
    }
    idGate.classList.add("is-hidden");
    document.body.classList.remove("gate-open");
    showVisitorPill();
  }

  if (idGate) {
    let alreadyChecked = false;
    try {
      alreadyChecked = window.sessionStorage.getItem(SESSION_KEY) === "1";
    } catch {
      alreadyChecked = false;
    }

    if (alreadyChecked) {
      showVisitorPill();
    } else {
      openGate();
    }

    if (idGateForm) {
      idGateForm.addEventListener("submit", (event) => {
        event.preventDefault();
        closeGate();
      });
    }

    if (visitorPill) {
      visitorPill.addEventListener("click", openGate);
    }
  }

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

  if (menuToggle && stage && outerNav) {
    menuToggle.addEventListener("click", () => {
      const open = !stage.classList.contains("is-menu-open");
      setMenuOpen(open);
    });

    if (shellBackdrop) {
      shellBackdrop.addEventListener("click", () => setMenuOpen(false));
    }

    outerNav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => setMenuOpen(false));
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && stage.classList.contains("is-menu-open")) {
        setMenuOpen(false);
        menuToggle.focus();
      }
    });
  }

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

  // Global-inspired Work & Tools Spotlight Carousel
  const carousel = document.getElementById("workCarousel");
  const slides = Array.from(document.querySelectorAll(".slide"));
  const dots = Array.from(document.querySelectorAll(".carousel-dot"));
  const prevBtn = document.getElementById("sliderPrev");
  const nextBtn = document.getElementById("sliderNext");
  const counterEl = document.getElementById("sliderCounter");

  let activeIndex = 0;

  function renderCarousel() {
    const total = slides.length;
    if (total === 0) return;

    const leftIndex = (activeIndex - 1 + total) % total;
    const rightIndex = (activeIndex + 1) % total;

    slides.forEach((slide, i) => {
      slide.classList.remove("is-center", "is-left", "is-right");
      if (i === activeIndex) {
        slide.classList.add("is-center");
      } else if (i === leftIndex) {
        slide.classList.add("is-left");
      } else if (i === rightIndex) {
        slide.classList.add("is-right");
      }
    });

    dots.forEach((dot, i) => {
      const isActive = i === activeIndex;
      dot.classList.toggle("active", isActive);
      dot.setAttribute("aria-selected", String(isActive));
    });

    if (counterEl) {
      const current = String(activeIndex + 1).padStart(2, "0");
      const max = String(total).padStart(2, "0");
      counterEl.textContent = `${current} / ${max}`;
    }
  }

  function stepSlide(delta) {
    if (slides.length === 0) return;
    activeIndex = (activeIndex + delta + slides.length) % slides.length;
    renderCarousel();
  }

  if (slides.length > 0) {
    if (prevBtn) prevBtn.addEventListener("click", () => stepSlide(-1));
    if (nextBtn) nextBtn.addEventListener("click", () => stepSlide(1));

    dots.forEach((dot) => {
      dot.addEventListener("click", () => {
        const idx = parseInt(dot.getAttribute("data-goto") || "0", 10);
        if (!Number.isNaN(idx)) {
          activeIndex = idx;
          renderCarousel();
        }
      });
    });

    slides.forEach((slide, i) => {
      slide.addEventListener("click", (event) => {
        if (slide.classList.contains("is-left") || slide.classList.contains("is-right")) {
          event.preventDefault();
          activeIndex = i;
          renderCarousel();
        }
      });
    });

    if (carousel) {
      carousel.addEventListener("keydown", (event) => {
        if (event.key === "ArrowLeft") stepSlide(-1);
        if (event.key === "ArrowRight") stepSlide(1);
      });

      // Lightweight swipe support (no Hammer.js)
      let startX = null;
      carousel.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "touch") startX = event.clientX;
      });
      carousel.addEventListener("pointerup", (event) => {
        if (startX === null) return;
        const dx = event.clientX - startX;
        startX = null;
        if (Math.abs(dx) > 45) {
          stepSlide(dx < 0 ? 1 : -1);
        }
      });
    }

    renderCarousel();
  }

  // Copy email button
  const copyEmailBtn = document.getElementById("copyEmailBtn");
  const copyStatus = document.getElementById("copyStatus");

  if (copyEmailBtn) {
    copyEmailBtn.addEventListener("click", async () => {
      const email = copyEmailBtn.getAttribute("data-email");
      if (!email) return;

      const originalLabel = copyEmailBtn.textContent;
      try {
        await navigator.clipboard.writeText(email);
        copyEmailBtn.textContent = "Email copied";
        if (copyStatus) copyStatus.textContent = "Email address copied to clipboard.";
      } catch {
        copyEmailBtn.textContent = "Copy failed";
        if (copyStatus) copyStatus.textContent = "Could not copy email address.";
      }

      window.setTimeout(() => {
        copyEmailBtn.textContent = originalLabel;
      }, 1800);
    });
  }
})();
