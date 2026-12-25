(() => {
  "use strict";

  const tabEncode = document.getElementById("tabEncode");
  const tabHash = document.getElementById("tabHash");
  const panelEncode = document.getElementById("panelEncode");
  const panelHash = document.getElementById("panelHash");

  const codecSelect = document.getElementById("codecSelect");
  const encodeIn = document.getElementById("encodeIn");
  const encodeOut = document.getElementById("encodeOut");
  const encodeBtn = document.getElementById("encodeBtn");
  const decodeBtn = document.getElementById("decodeBtn");
  const copyEncodeBtn = document.getElementById("copyEncodeBtn");
  const swapBtn = document.getElementById("swapBtn");
  const encodeNotice = document.getElementById("encodeNotice");

  const hashIn = document.getElementById("hashIn");
  const hmacKey = document.getElementById("hmacKey");
  const outSha1 = document.getElementById("outSha1");
  const outSha256 = document.getElementById("outSha256");
  const outSha384 = document.getElementById("outSha384");
  const outSha512 = document.getElementById("outSha512");
  const lbl1 = document.getElementById("lbl1");
  const lbl2 = document.getElementById("lbl2");
  const lbl3 = document.getElementById("lbl3");
  const lbl4 = document.getElementById("lbl4");
  const hashNotice = document.getElementById("hashNotice");

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function setTab(mode) {
    const isEncode = mode === "encode";
    tabEncode.classList.toggle("active", isEncode);
    tabEncode.setAttribute("aria-selected", String(isEncode));
    tabHash.classList.toggle("active", !isEncode);
    tabHash.setAttribute("aria-selected", String(!isEncode));
    panelEncode.classList.toggle("hidden", !isEncode);
    panelHash.classList.toggle("hidden", isEncode);
    if (!isEncode) updateHashes();
  }

  function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function bytesToHex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function hexToBytes(hex) {
    const clean = hex.replace(/\s+/g, "");
    if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
      throw new Error("Invalid hex string");
    }
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < clean.length; i += 2) {
      bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
    }
    return bytes;
  }

  function escapeHtmlEntities(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function unescapeHtmlEntities(str) {
    const entityMap = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&#39;": "'",
      "&#x27;": "'",
    };
    return str.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m) => entityMap[m] || m);
  }

  function runCodec(dir) {
    const codec = codecSelect.value;
    const text = encodeIn.value;
    encodeNotice.className = "notice";
    encodeNotice.textContent = "";

    try {
      let out = "";
      if (dir === "encode") {
        if (codec === "base64") out = bytesToBase64(encoder.encode(text));
        else if (codec === "base64url")
          out = bytesToBase64(encoder.encode(text)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        else if (codec === "url") out = encodeURIComponent(text);
        else if (codec === "hex") out = bytesToHex(encoder.encode(text));
        else if (codec === "html") out = escapeHtmlEntities(text);
      } else {
        if (codec === "base64") out = decoder.decode(base64ToBytes(text.trim()));
        else if (codec === "base64url") {
          let b = text.trim().replace(/-/g, "+").replace(/_/g, "/");
          while (b.length % 4 !== 0) b += "=";
          out = decoder.decode(base64ToBytes(b));
        } else if (codec === "url") out = decodeURIComponent(text);
        else if (codec === "hex") out = decoder.decode(hexToBytes(text));
        else if (codec === "html") out = unescapeHtmlEntities(text);
      }
      encodeOut.value = out;
    } catch (err) {
      encodeNotice.className = "notice notice-bad";
      encodeNotice.textContent = err instanceof Error ? err.message : "Conversion failed.";
    }
  }

  async function digest(alg, dataBytes, keyText) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("Web Crypto Subtle API unavailable (requires HTTPS or localhost).");
    }
    if (keyText) {
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(keyText),
        { name: "HMAC", hash: alg },
        false,
        ["sign"]
      );
      const sig = await crypto.subtle.sign("HMAC", key, dataBytes);
      return bytesToHex(new Uint8Array(sig));
    }
    const buf = await crypto.subtle.digest(alg, dataBytes);
    return bytesToHex(new Uint8Array(buf));
  }

  async function updateHashes() {
    const msg = hashIn.value;
    const key = hmacKey.value;
    const prefix = key ? "HMAC-" : "";
    lbl1.textContent = `${prefix}SHA-1`;
    lbl2.textContent = `${prefix}SHA-256`;
    lbl3.textContent = `${prefix}SHA-384`;
    lbl4.textContent = `${prefix}SHA-512`;

    if (!msg) {
      outSha1.textContent = "-";
      outSha256.textContent = "-";
      outSha384.textContent = "-";
      outSha512.textContent = "-";
      hashNotice.textContent = "";
      return;
    }

    try {
      const dataBytes = encoder.encode(msg);
      const [h1, h256, h384, h512] = await Promise.all([
        digest("SHA-1", dataBytes, key),
        digest("SHA-256", dataBytes, key),
        digest("SHA-384", dataBytes, key),
        digest("SHA-512", dataBytes, key),
      ]);
      outSha1.textContent = h1;
      outSha256.textContent = h256;
      outSha384.textContent = h384;
      outSha512.textContent = h512;
      hashNotice.className = "notice";
      hashNotice.textContent = key
        ? "Computing keyed HMAC digests locally."
        : "Note: SHA-1 is legacy; prefer SHA-256 or SHA-512 for security.";
    } catch (err) {
      hashNotice.className = "notice notice-bad";
      hashNotice.textContent = err instanceof Error ? err.message : "Hash computation failed.";
    }
  }

  tabEncode.addEventListener("click", () => setTab("encode"));
  tabHash.addEventListener("click", () => setTab("hash"));
  encodeBtn.addEventListener("click", () => runCodec("encode"));
  decodeBtn.addEventListener("click", () => runCodec("decode"));
  swapBtn.addEventListener("click", () => {
    const tmp = encodeIn.value;
    encodeIn.value = encodeOut.value;
    encodeOut.value = tmp;
  });
  copyEncodeBtn.addEventListener("click", async () => {
    const prev = copyEncodeBtn.textContent;
    try {
      await navigator.clipboard.writeText(encodeOut.value);
      copyEncodeBtn.textContent = "Copied!";
    } catch {
      copyEncodeBtn.textContent = "Failed";
    }
    window.setTimeout(() => {
      copyEncodeBtn.textContent = prev;
    }, 1300);
  });

  hashIn.addEventListener("input", updateHashes);
  hmacKey.addEventListener("input", updateHashes);
})();
