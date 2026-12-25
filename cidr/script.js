(() => {
  "use strict";

  const cidrInput = document.getElementById("cidrInput");
  const cidrNotice = document.getElementById("cidrNotice");

  const outNetwork = document.getElementById("outNetwork");
  const outBroadcast = document.getElementById("outBroadcast");
  const outMask = document.getElementById("outMask");
  const outWildcard = document.getElementById("outWildcard");
  const outTotal = document.getElementById("outTotal");
  const outScope = document.getElementById("outScope");
  const outFirst = document.getElementById("outFirst");
  const outLast = document.getElementById("outLast");
  const outUsable = document.getElementById("outUsable");

  const aws0 = document.getElementById("aws0");
  const aws1 = document.getElementById("aws1");
  const aws2 = document.getElementById("aws2");
  const aws3 = document.getElementById("aws3");
  const awsB = document.getElementById("awsB");
  const awsUsable = document.getElementById("awsUsable");
  const outBinary = document.getElementById("outBinary");

  function intToIp(num) {
    const n = num >>> 0;
    return [
      (n >>> 24) & 255,
      (n >>> 16) & 255,
      (n >>> 8) & 255,
      n & 255,
    ].join(".");
  }

  function toBin(num) {
    return (num >>> 0)
      .toString(2)
      .padStart(32, "0")
      .match(/.{8}/g)
      .join(".");
  }

  function detectScope(net) {
    const o1 = (net >>> 24) & 255;
    const o2 = (net >>> 16) & 255;
    if (o1 === 10) return "Private (RFC1918)";
    if (o1 === 172 && o2 >= 16 && o2 <= 31) return "Private (RFC1918)";
    if (o1 === 192 && o2 === 168) return "Private (RFC1918)";
    if (o1 === 127) return "Loopback";
    if (o1 === 100 && o2 >= 64 && o2 <= 127) return "CGNAT (RFC6598)";
    if (o1 === 169 && o2 === 254) return "Link-local";
    return "Public";
  }

  function calculate() {
    const raw = cidrInput.value.trim();
    const match = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);

    if (!match) {
      cidrNotice.className = "notice notice-bad";
      cidrNotice.textContent = "Enter a valid IPv4 CIDR like 10.0.1.0/24.";
      return;
    }

    const octets = [match[1], match[2], match[3], match[4]].map((x) => parseInt(x, 10));
    const prefix = parseInt(match[5], 10);

    if (octets.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) {
      cidrNotice.className = "notice notice-bad";
      cidrNotice.textContent = "Octets must be 0 to 255 and prefix must be /0 to /32.";
      return;
    }

    cidrNotice.className = "notice";
    cidrNotice.textContent = "";

    const ipInt = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
    const maskInt = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const wildcardInt = (~maskInt) >>> 0;
    const netInt = (ipInt & maskInt) >>> 0;
    const bcastInt = (netInt | wildcardInt) >>> 0;
    const total = Math.pow(2, 32 - prefix);

    outNetwork.textContent = `${intToIp(netInt)}/${prefix}`;
    outBroadcast.textContent = intToIp(bcastInt);
    outMask.textContent = intToIp(maskInt);
    outWildcard.textContent = intToIp(wildcardInt);
    outTotal.textContent = total.toLocaleString("en-US");
    outScope.textContent = detectScope(netInt);

    if (prefix === 32) {
      outFirst.textContent = intToIp(netInt);
      outLast.textContent = intToIp(netInt);
      outUsable.textContent = "1";
    } else if (prefix === 31) {
      outFirst.textContent = intToIp(netInt);
      outLast.textContent = intToIp(bcastInt);
      outUsable.textContent = "2 (point-to-point RFC3021)";
    } else {
      outFirst.textContent = intToIp((netInt + 1) >>> 0);
      outLast.textContent = intToIp((bcastInt - 1) >>> 0);
      outUsable.textContent = (total - 2).toLocaleString("en-US");
    }

    if (prefix <= 28) {
      aws0.textContent = intToIp(netInt);
      aws1.textContent = intToIp((netInt + 1) >>> 0);
      aws2.textContent = intToIp((netInt + 2) >>> 0);
      aws3.textContent = intToIp((netInt + 3) >>> 0);
      awsB.textContent = intToIp(bcastInt);
      awsUsable.textContent = (total - 5).toLocaleString("en-US");
    } else {
      aws0.textContent = "-";
      aws1.textContent = "-";
      aws2.textContent = "-";
      aws3.textContent = "-";
      awsB.textContent = "-";
      awsUsable.textContent = "N/A (AWS VPC min is /28)";
    }

    outBinary.textContent = [
      `Address:   ${toBin(ipInt)}`,
      `Netmask:   ${toBin(maskInt)} (/${prefix})`,
      `Network:   ${toBin(netInt)}`,
      `Broadcast: ${toBin(bcastInt)}`,
    ].join("\n");
  }

  cidrInput.addEventListener("input", calculate);
  document.querySelectorAll("[data-cidr]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cidrInput.value = btn.getAttribute("data-cidr") || "10.0.1.0/24";
      calculate();
    });
  });

  calculate();
})();
