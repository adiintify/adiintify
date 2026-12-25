(() => {
  "use strict";

  const yearEl = document.getElementById("year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  const navToggle = document.getElementById("navToggle");
  const primaryNav = document.getElementById("primaryNav");

  if (navToggle && primaryNav) {
    navToggle.addEventListener("click", () => {
      const isOpen = primaryNav.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", String(isOpen));
    });

    primaryNav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => {
        primaryNav.classList.remove("open");
        navToggle.setAttribute("aria-expanded", "false");
      });
    });
  }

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
