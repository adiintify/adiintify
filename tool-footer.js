(() => {
  "use strict";

  const TOOLS = [
    { href: "/", label: "Home" },
    { href: "/webhook/", label: "Webhook Bin" },
    { href: "/certwatch/", label: "CertWatch" },
    { href: "/inspect/", label: "HTTP Inspector" },
    { href: "/jwt/", label: "JWT Auditor" },
    { href: "/csp/", label: "CSP Builder" },
    { href: "/cidr/", label: "CIDR Calculator" },
    { href: "/encode/", label: "Hash & Encode" },
    { href: "/password_generator/", label: "Password Generator" },
  ];

  function normalizePath(p) {
    if (!p || p === "/") return "/";
    return p.endsWith("/") ? p : `${p}/`;
  }

  const current = normalizePath(window.location.pathname);
  const footers = document.querySelectorAll("[data-tool-footer]");

  footers.forEach((footer) => {
    footer.setAttribute("aria-label", "Site and tool navigation");
    footer.textContent = "";
    TOOLS.forEach((item) => {
      if (item.href !== "/" && item.href === current) return;
      const link = document.createElement("a");
      link.href = item.href;
      link.textContent = item.label;
      footer.appendChild(link);
    });
  });
})();
