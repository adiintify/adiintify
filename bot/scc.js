(() => {
  "use strict";

  // ===== Matrix background effect (HiDPI + rAF + reduced-motion aware) =====
  const canvas = document.getElementById("canvas");
  const ctx = canvas ? canvas.getContext("2d") : null;
  const motionToggle = document.getElementById("motionToggle");
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%*+-";
  const FONT_SIZE = 14;
  let drops = [];
  let width = 0;
  let height = 0;
  let rafId = 0;
  let lastFrame = 0;
  let motionPaused = reducedMotionQuery.matches;

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const columns = Math.max(1, Math.floor(width / FONT_SIZE));
    drops = Array.from({ length: columns }, () => Math.floor(Math.random() * 20));
  }

  function renderFrame(timestamp) {
    if (!ctx || motionPaused || document.hidden) {
      rafId = 0;
      return;
    }

    if (timestamp - lastFrame >= 45) {
      lastFrame = timestamp;
      ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#19d46e";
      ctx.font = `${FONT_SIZE}px "JetBrains Mono", monospace`;

      for (let i = 0; i < drops.length; i++) {
        const ch = LETTERS[Math.floor(Math.random() * LETTERS.length)];
        ctx.fillText(ch, i * FONT_SIZE, drops[i] * FONT_SIZE);
        drops[i]++;
        if (drops[i] * FONT_SIZE > height && Math.random() > 0.96) {
          drops[i] = 0;
        }
      }
    }

    rafId = window.requestAnimationFrame(renderFrame);
  }

  function syncMotionButton() {
    if (!motionToggle) return;
    motionToggle.textContent = motionPaused ? "Play BG" : "Pause BG";
    motionToggle.setAttribute("aria-pressed", String(motionPaused));
  }

  function startMatrix() {
    if (!ctx || motionPaused || rafId || document.hidden) return;
    rafId = window.requestAnimationFrame(renderFrame);
  }

  function stopMatrix() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  if (canvas && ctx) {
    resizeCanvas();
    syncMotionButton();
    if (!motionPaused) {
      startMatrix();
    } else {
      ctx.fillStyle = "#040805";
      ctx.fillRect(0, 0, width, height);
    }

    window.addEventListener("resize", resizeCanvas);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopMatrix();
      } else {
        startMatrix();
      }
    });

    if (motionToggle) {
      motionToggle.addEventListener("click", () => {
        motionPaused = !motionPaused;
        syncMotionButton();
        if (motionPaused) {
          stopMatrix();
          ctx.fillStyle = "#040805";
          ctx.fillRect(0, 0, width, height);
        } else {
          startMatrix();
        }
      });
    }
  }

  // ===== Safe DOM helpers (zero innerHTML) =====
  const chatLog = document.getElementById("chatbotMessages");
  const chatForm = document.getElementById("chatForm");
  const chatInput = document.getElementById("chatInput");
  const selectionCount = Object.create(null);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeLink(href, label, external = true) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = label;
    if (external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    return a;
  }

  function makePara(parts, className) {
    const p = el("p", className);
    parts.forEach((part) => {
      if (typeof part === "string") {
        p.appendChild(document.createTextNode(part));
      } else {
        p.appendChild(part);
      }
    });
    return p;
  }

  function makeList(items) {
    const ul = document.createElement("ul");
    items.forEach((item) => {
      const li = document.createElement("li");
      if (typeof item === "string") {
        li.textContent = item;
      } else {
        item.forEach((part) => {
          li.appendChild(typeof part === "string" ? document.createTextNode(part) : part);
        });
      }
      ul.appendChild(li);
    });
    return ul;
  }

  function appendMessage(nodes) {
    if (!chatLog) return;
    const card = el("div", "chatbot-message");
    nodes.forEach((n) => card.appendChild(n));
    chatLog.appendChild(card);
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  const TOPIC_ALIASES = {
    password: "passwordGenerator",
    passwordgenerator: "passwordGenerator",
    pwd: "passwordGenerator",
    work: "work",
    experience: "work",
    jobs: "work",
    skills: "skills",
    stack: "skills",
    certifications: "certifications",
    certs: "certifications",
    projects: "projects",
    education: "education",
    edu: "education",
    community: "community",
    contact: "contact",
    email: "contact",
    github: "github",
    gh: "github",
    linkedin: "linkedin",
    medium: "medium",
    blog: "medium",
    writing: "medium",
    credly: "credly",
    holopin: "holopin",
    x: "x",
    twitter: "x",
    help: "help",
    clear: "clear",
    cls: "clear",
    whoami: "whoami",
    home: "home",
  };

  function handleTopic(rawTopic) {
    const normalized = String(rawTopic || "").trim();
    const key = TOPIC_ALIASES[normalized.toLowerCase()] || normalized;

    if (key === "clear") {
      if (chatLog) chatLog.textContent = "";
      appendMessage([
        el("p", "msg-title", "Transcript cleared"),
        el("p", "", "Type help or choose a button below to start again."),
      ]);
      return;
    }

    if (key === "home") {
      appendMessage([makePara(["Returning to ", makeLink("/", "adiintify.com", false), "..."])]);
      window.setTimeout(() => {
        window.location.href = "/";
      }, 600);
      return;
    }

    selectionCount[key] = (selectionCount[key] || 0) + 1;
    let nodes = [];

    switch (key) {
      case "help":
        nodes = [
          el("p", "msg-title", "Available commands"),
          makeList([
            "work, skills, certifications, projects, education, community",
            "contact, github, linkedin, medium, credly, holopin, x",
            "pwd (open Password Generator), home, whoami, clear",
          ]),
        ];
        break;

      case "whoami":
        nodes = [
          makePara([el("strong", "", "Aditya Nama (adiintify)"), " — Lead Security Engineer at Flipkart."]),
          el("p", "msg-note", "Layer 7 Security · Cloud & AppSec · AWS CDK"),
        ];
        break;

      case "passwordGenerator":
        nodes = [
          el("p", "", "Redirecting you to the CSPRNG Password & Passphrase Generator..."),
          el("p", "msg-note", "Remember: a password is like toothpaste — once it's out, you can't stuff it back in the tube."),
        ];
        window.setTimeout(() => {
          window.location.href = "../password_generator/";
        }, 900);
        break;

      case "contact":
        nodes = [
          makeList([
            ["Email: ", makeLink("mailto:complex@duck.com", "complex@duck.com", false), " (PGP key available on request)"],
            ["LinkedIn: ", makeLink("https://www.linkedin.com/in/adiintify/", "linkedin.com/in/adiintify")],
          ]),
          el("p", "msg-note", "Pro tip: if you get a weird email from \"me\" asking for your SSH keys... it's not me. Stay suspicious."),
        ];
        break;

      case "work":
        nodes = [
          makePara([el("strong", "", "Flipkart — Lead Security Engineer"), " ", el("em", "", "(Present)")]),
          el("p", "msg-note", "Leading Layer 7, cloud, and application security initiatives. (Update dates & highlights here.)"),
          makePara([el("strong", "", "Nykaa — Senior Security Engineer"), " ", el("em", "", "(Dec 2022 – Jul 2024)")]),
          makeList([
            "Built and deployed WAF rules to block malicious bots.",
            "Hardened DDoS protection across production web surfaces.",
            "Automated Cloud Custodian policies — cloud bouncers checking IDs before anything gets in.",
            "Integrated AWS Security Hub for centralized posture visibility.",
          ]),
          makePara([el("strong", "", "Great Learning — Senior Security Operations Engineer"), " ", el("em", "", "(Jan 2021 – Dec 2022)")]),
          makeList([
            "Built detection pipelines that flagged anomalous logins.",
            "Created automated phishing simulators to sharpen team awareness.",
            "Deployed AWS WAF rules blocking SQLi, XSS, and common input attacks.",
            "Designed incident response workflows running in under 5 minutes.",
          ]),
          makePara([el("strong", "", "eSec Forte Technologies — InfoSec Consultant"), " ", el("em", "", "(Jan 2019 – Dec 2020)")]),
          makeList([
            "Conducted grey-box web testing and uncovered critical business-logic bugs.",
            "Triaged and guided remediation for OWASP Top 10 findings.",
            "Built CI/CD security checks that blocked insecure commits.",
          ]),
        ];
        break;

      case "skills":
        nodes = [
          makeList([
            [el("strong", "", "Programming: "), "TypeScript, JavaScript, Python, SQL"],
            [el("strong", "", "Security Tools: "), "Burp Suite, SQLmap, Nessus, Wireshark, Metasploit, Nmap"],
            [el("strong", "", "Cloud Security: "), "AWS IAM, WAF, GuardDuty, Security Hub, Cloud Custodian, Cloudflare"],
            [el("strong", "", "Infra: "), "AWS CDK, Terraform, Docker, Linux"],
            [el("strong", "", "Scripting: "), "Bash, PowerShell, AWS CLI"],
          ]),
        ];
        break;

      case "certifications":
        nodes = [
          makeList([
            [el("strong", "", "AWS Certified Security – Specialty"), " (Issued Sep 2023 — verify renewal on Credly)"],
            [el("strong", "", "AWS Certified Cloud Practitioner"), " (Jan 2022 – Jan 2025 — verify current status)"],
            [el("strong", "", "OSCP"), " (on the radar)"],
          ]),
          makePara(["Verify live badges on ", makeLink("https://www.credly.com/users/adiintify/badges", "Credly"), "."], "msg-note"),
        ];
        break;

      case "projects":
        nodes = [
          makeList([
            [el("strong", "", "Session Monitor on Raspberry Pi: "), "Local traffic monitoring lab for defensive inspection."],
            [el("strong", "", "USB Intruder: "), "Raspberry Pi + Arduino hardware security prototype for authorized testing."],
            [el("strong", "", "Secure Text Transfer (Diffie-Hellman): "), "End-to-end encrypted chat prototype."],
            [el("strong", "", "AI Bot Scanner: "), "URL crawling and reconnaissance proof of concept."],
          ]),
        ];
        break;

      case "education":
        nodes = [
          makeList([
            "B.Tech. in Computer Science & Engineering — NITRA Technical Campus, AKTU",
            "SANS SEC560 — Network Penetration Testing & Ethical Hacking",
            "Coursera — Cryptography I & II (Stanford University)",
          ]),
        ];
        break;

      case "community":
        nodes = [
          makeList([
            [el("strong", "", "AWS Community Builder"), " (Mar 2023 – Present)"],
            [el("strong", "", "DEF CON Delhi Group DC9111"), " — Core Team, Video Editor (Jun 2020 – Present)"],
            [el("strong", "", "NULLCON & BSides Delhi"), " — Volunteer"],
            [el("strong", "", "Rotaract Club of Capital City New Delhi"), " — Treasurer (Jul 2018 – Jul 2019)"],
          ]),
        ];
        break;

      case "github":
        nodes = [
          makePara(["Check out my GitHub: ", makeLink("https://github.com/adiintify", "github.com/adiintify")]),
          el("p", "msg-note", "Pro tip: verify commits and dependencies before running strangers' repos."),
        ];
        break;

      case "linkedin":
        nodes = [
          makePara(["Connect on LinkedIn: ", makeLink("https://www.linkedin.com/in/adiintify/", "linkedin.com/in/adiintify")]),
        ];
        break;

      case "medium":
        nodes = [
          makePara(["Read my infosec articles on Medium: ", makeLink("https://spoofing.medium.com/", "spoofing.medium.com")]),
          makePara(["Or browse curated posts on ", makeLink("/#writing", "adiintify.com/#writing", false), "."], "msg-note"),
        ];
        break;

      case "credly":
        nodes = [
          makePara(["See my badges on Credly: ", makeLink("https://www.credly.com/users/adiintify/badges", "credly.com/users/adiintify/badges")]),
        ];
        break;

      case "holopin":
        nodes = [
          makePara(["Explore my Holopin badges: ", makeLink("https://www.holopin.io/@adiintify#badges", "holopin.io/@adiintify")]),
        ];
        break;

      case "x":
        nodes = [
          makePara(["Follow me on X: ", makeLink("https://x.com/adiintify", "x.com/adiintify")]),
        ];
        break;

      default:
        nodes = [
          makePara(["I have no idea what \"", normalized.slice(0, 40), "\" means. Try typing ", el("code", "", "help"), "."]),
        ];
        break;
    }

    if (selectionCount[key] > 1 && key !== "passwordGenerator" && TOPIC_ALIASES[key.toLowerCase()]) {
      nodes.push(
        el("p", "msg-note", `You've asked for ${key} ${selectionCount[key]} times. Running automated queries on me?`)
      );
    }

    appendMessage(nodes);
  }

  document.querySelectorAll("[data-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handleTopic(btn.getAttribute("data-topic"));
    });
  });

  if (chatForm && chatInput) {
    chatForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = chatInput.value.trim();
      if (!value) return;
      appendMessage([makePara([el("span", "user-echo", `> ${value}`)])]);
      chatInput.value = "";
      handleTopic(value);
    });
  }
})();
