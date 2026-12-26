#!/usr/bin/env python3
"""CertWatch data collector.

Connects to a fixed allowlist of well-known sites on port 443, reads the
TLS certificate each site actually serves, looks up each registrable
domain's registration expiry over RDAP, and writes certwatch/data.json.

Security notes:
- The host list is hardcoded. This script never connects to user input,
  so it cannot be used as an SSRF or scanning tool.
- Standard library only. No third-party dependencies, no API keys.
- Runs daily from GitHub Actions (free) and can also be run locally:
      python scripts/update_certwatch.py
"""

import concurrent.futures
import datetime
import json
import socket
import ssl
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "certwatch" / "data.json"
TIMEOUT_SECONDS = 8
MAX_WORKERS = 16

# (display name, hostname, category)
SITES = [
    # Global
    ("Google", "www.google.com", "Global"),
    ("YouTube", "www.youtube.com", "Global"),
    ("Facebook", "www.facebook.com", "Global"),
    ("Instagram", "www.instagram.com", "Global"),
    ("X (Twitter)", "x.com", "Global"),
    ("Amazon", "www.amazon.com", "Global"),
    ("Wikipedia", "en.wikipedia.org", "Global"),
    ("Reddit", "www.reddit.com", "Global"),
    ("LinkedIn", "www.linkedin.com", "Global"),
    ("Netflix", "www.netflix.com", "Global"),
    ("Microsoft", "www.microsoft.com", "Global"),
    ("Apple", "www.apple.com", "Global"),
    ("GitHub", "github.com", "Global"),
    ("OpenAI", "openai.com", "Global"),
    ("ChatGPT", "chatgpt.com", "Global"),
    ("WhatsApp", "www.whatsapp.com", "Global"),
    ("Telegram", "telegram.org", "Global"),
    ("TikTok", "www.tiktok.com", "Global"),
    ("Spotify", "open.spotify.com", "Global"),
    ("Twitch", "www.twitch.tv", "Global"),
    ("Uber", "www.uber.com", "Global"),
    ("Claude", "claude.ai", "Global"),
    ("Gemini", "gemini.google.com", "Global"),
    ("Cloudflare", "www.cloudflare.com", "Global"),
    ("AWS", "aws.amazon.com", "Global"),
    ("Microsoft Azure", "azure.microsoft.com", "Global"),
    ("Google Cloud", "cloud.google.com", "Global"),
    ("Discord", "discord.com", "Global"),
    ("Zoom", "zoom.us", "Global"),
    ("Outlook", "outlook.live.com", "Global"),
    ("Gmail", "mail.google.com", "Global"),
    ("Google Drive", "drive.google.com", "Global"),
    ("Google Play", "play.google.com", "Global"),
    ("Steam", "store.steampowered.com", "Global"),
    ("Roblox", "www.roblox.com", "Global"),
    ("Booking.com", "www.booking.com", "Global"),
    ("Airbnb", "www.airbnb.com", "Global"),
    ("Visa", "www.visa.com", "Global"),
    ("Mastercard", "www.mastercard.com", "Global"),
    ("PayPal", "www.paypal.com", "Global"),
    ("Binance", "www.binance.com", "Global"),
    ("Prime Video", "www.primevideo.com", "Global"),
    # India: commerce, food, fintech, travel
    ("Flipkart", "www.flipkart.com", "India"),
    ("Amazon India", "www.amazon.in", "India"),
    ("Myntra", "www.myntra.com", "India"),
    ("Nykaa", "www.nykaa.com", "India"),
    ("Zomato", "www.zomato.com", "India"),
    ("Swiggy", "www.swiggy.com", "India"),
    ("Paytm", "paytm.com", "India"),
    ("PhonePe", "www.phonepe.com", "India"),
    ("Razorpay", "razorpay.com", "India"),
    ("Zerodha", "zerodha.com", "India"),
    ("Groww", "groww.in", "India"),
    ("CRED", "cred.club", "India"),
    ("MakeMyTrip", "www.makemytrip.com", "India"),
    ("IndiGo", "www.goindigo.in", "India"),
    ("Air India", "www.airindia.com", "India"),
    ("Jio", "www.jio.com", "India"),
    ("Airtel", "www.airtel.in", "India"),
    ("Vi", "www.myvi.in", "India"),
    ("BSNL", "www.bsnl.co.in", "India"),
    ("Google Pay", "pay.google.com", "India"),
    ("Blinkit", "blinkit.com", "India"),
    ("Zepto", "www.zeptonow.com", "India"),
    ("Ola", "www.olacabs.com", "India"),
    ("Rapido", "www.rapido.bike", "India"),
    ("Upstox", "upstox.com", "India"),
    ("Angel One", "www.angelone.in", "India"),
    ("CoinDCX", "coindcx.com", "India"),
    ("Hotstar", "www.hotstar.com", "India"),
    ("JioCinema", "www.jiocinema.com", "India"),
    ("BookMyShow", "in.bookmyshow.com", "India"),
    ("Meesho", "www.meesho.com", "India"),
    ("BigBasket", "www.bigbasket.com", "India"),
    ("JioMart", "www.jiomart.com", "India"),
    ("Cleartrip", "www.cleartrip.com", "India"),
    ("BharatPe", "bharatpe.com", "India"),
    # Banking: restricted .bank.in namespace (RBI mandate, IDRBT registrar)
    ("SBI (bank.in)", "onlinesbi.sbi.bank.in", "Banking"),
    ("HDFC Bank (bank.in)", "www.hdfc.bank.in", "Banking"),
    ("ICICI Bank (bank.in)", "www.icici.bank.in", "Banking"),
    ("Axis Bank (bank.in)", "www.axis.bank.in", "Banking"),
    ("Kotak Bank (bank.in)", "www.kotak.bank.in", "Banking"),
    ("Punjab National Bank (bank.in)", "www.pnb.bank.in", "Banking"),
    ("Bank of Baroda (bank.in)", "www.bankofbaroda.bank.in", "Banking"),
    ("Yes Bank (bank.in)", "www.yes.bank.in", "Banking"),
    ("IDFC First (bank.in)", "www.idfcfirst.bank.in", "Banking"),
    ("IndusInd (bank.in)", "www.indusind.bank.in", "Banking"),
    ("Federal Bank (bank.in)", "www.federal.bank.in", "Banking"),
    ("Union Bank (bank.in)", "www.unionbankofindia.bank.in", "Banking"),
    ("Canara Bank (bank.in)", "www.canarabank.bank.in", "Banking"),
    ("Indian Bank (bank.in)", "www.indianbank.bank.in", "Banking"),
    ("Bank of India (bank.in)", "www.bankofindia.bank.in", "Banking"),
    # Banking: legacy public domains, still redirecting, re-registerable
    ("SBI (legacy)", "sbi.co.in", "Banking"),
    ("SBI Online (legacy)", "onlinesbi.sbi", "Banking"),
    ("HDFC Bank (legacy)", "www.hdfcbank.com", "Banking"),
    ("ICICI Bank (legacy)", "www.icicibank.com", "Banking"),
    ("Axis Bank (legacy)", "www.axisbank.com", "Banking"),
    ("Kotak Bank (legacy)", "www.kotak.com", "Banking"),
    ("Punjab National Bank (legacy)", "www.pnbindia.in", "Banking"),
    ("Bank of Baroda (legacy)", "www.bankofbaroda.in", "Banking"),
    ("Yes Bank (legacy)", "www.yesbank.in", "Banking"),
    ("IDFC First (legacy)", "www.idfcfirstbank.com", "Banking"),
    ("IndusInd (legacy)", "indusind.com", "Banking"),
    ("Federal Bank (legacy)", "www.federalbank.co.in", "Banking"),
    ("Union Bank (legacy)", "www.unionbankofindia.co.in", "Banking"),
    ("Canara Bank (legacy)", "www.canarabank.com", "Banking"),
    ("Indian Bank (legacy)", "www.indianbank.in", "Banking"),
    ("Bank of India (legacy)", "www.bankofindia.co.in", "Banking"),
    ("NPCI", "www.npci.org.in", "Banking"),
    ("RBI", "www.rbi.org.in", "Banking"),
    # Government and essential services
    ("IRCTC", "www.irctc.co.in", "Government"),
    ("UIDAI (Aadhaar)", "uidai.gov.in", "Government"),
    ("India.gov.in", "www.india.gov.in", "Government"),
    ("Income Tax India", "www.incometax.gov.in", "Government"),
    ("GST Portal", "www.gst.gov.in", "Government"),
    ("SEBI", "www.sebi.gov.in", "Government"),
    ("DigiLocker", "www.digilocker.gov.in", "Government"),
    ("EPFO", "www.epfindia.gov.in", "Government"),
    ("Passport Seva", "www.passportindia.gov.in", "Government"),
    ("MyGov", "www.mygov.in", "Government"),
    ("UMANG", "web.umang.gov.in", "Government"),
    ("eCourts", "ecourts.gov.in", "Government"),
    ("MCA", "www.mca.gov.in", "Government"),
    ("Parivahan", "parivahan.gov.in", "Government"),
    ("CoWIN", "www.cowin.gov.in", "Government"),
    ("GeM", "gem.gov.in", "Government"),
    ("CERT-In", "www.cert-in.org.in", "Government"),
    ("Election Commission", "eci.gov.in", "Government"),
]


# Suffixes where the registrable domain is three labels, e.g. hdfc.bank.in.
MULTI_LABEL_SUFFIXES = {
    "bank.in", "gov.in", "nic.in", "ac.in", "co.in", "org.in", "net.in",
    "firm.in", "gen.in", "ind.in", "res.in", "edu.in", "mil.in",
    "co.uk", "org.uk", "com.au", "net.au", "co.nz", "com.sg", "co.jp",
}
# Namespaces the public cannot register into, even after expiry.
# Plain .in is public: yesbank.in / indianbank.in / mygov.in must not match
# the .bank.in / .gov.in restricted suffixes (dot boundary required below).
RESTRICTED_SUFFIXES = ("bank.in", "gov.in", "nic.in", "ac.in", "mil.in", "edu.in", "res.in")
USER_AGENT = "adiintify-certwatch/2.3 (+https://adiintify.com/certwatch/)"
# Typical public-domain lifecycle after expiry: about 30 days grace,
# 30 days redemption, 5 days pending delete. Registrar and registry
# dependent, so the drop date is always labelled an estimate.
ESTIMATED_DROP_DAYS = 75


def registrable_domain(host):
    labels = host.lower().rstrip(".").split(".")
    if len(labels) >= 3 and ".".join(labels[-2:]) in MULTI_LABEL_SUFFIXES:
        return ".".join(labels[-3:])
    if len(labels) >= 2:
        return ".".join(labels[-2:])
    return host.lower()


def namespace_for(domain):
    if any(domain == suffix or domain.endswith("." + suffix) for suffix in RESTRICTED_SUFFIXES):
        return "restricted"
    if domain.endswith(".sbi"):
        return "restricted"
    return "public"


def fetch_json(url):
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/rdap+json, application/json"}
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.loads(response.read().decode("utf-8", "replace"))


_rdap_bootstrap = None


def rdap_url(domain):
    """Resolve the registry RDAP endpoint via the IANA bootstrap file."""
    global _rdap_bootstrap
    if _rdap_bootstrap is None:
        try:
            data = fetch_json("https://data.iana.org/rdap/dns.json")
            _rdap_bootstrap = {}
            for tlds, urls in data.get("services", []):
                for tld in tlds:
                    if urls:
                        _rdap_bootstrap[tld.lower()] = urls[0].rstrip("/")
        except Exception:
            _rdap_bootstrap = {}
    labels = domain.split(".")
    for i in range(len(labels)):
        suffix = ".".join(labels[i:])
        if suffix in _rdap_bootstrap:
            return _rdap_bootstrap[suffix] + "/domain/" + domain
    return "https://rdap.org/domain/" + domain


def registrar_name(rdap):
    for entity in rdap.get("entities", []):
        if "registrar" in entity.get("roles", []):
            for item in entity.get("vcardArray", [None, []])[1]:
                if item and item[0] == "fn" and len(item) >= 4:
                    return str(item[3])[:80]
    return None


def check_domain(domain):
    """Registration expiry for one registrable domain, via RDAP."""
    result = {
        "domain": domain,
        "namespace": namespace_for(domain),
        "domain_expires_at": None,
        "domain_days_left": None,
        "registrar": None,
        "estimated_drop_at": None,
        "domain_error": None,
    }
    try:
        rdap = fetch_json(rdap_url(domain))
        expiry = None
        for event in rdap.get("events", []):
            if event.get("eventAction") == "expiration":
                expiry = event.get("eventDate")
        if not expiry:
            raise ValueError("RDAP response has no expiration event")
        expires = datetime.datetime.fromisoformat(expiry.replace("Z", "+00:00"))
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=datetime.timezone.utc)
        now = datetime.datetime.now(datetime.timezone.utc)
        result["domain_expires_at"] = expires.strftime("%Y-%m-%dT%H:%M:%SZ")
        result["domain_days_left"] = (expires - now).days
        result["registrar"] = registrar_name(rdap)
        if result["namespace"] == "public":
            drop = expires + datetime.timedelta(days=ESTIMATED_DROP_DAYS)
            result["estimated_drop_at"] = drop.strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception as exc:
        result["domain_error"] = f"{type(exc).__name__}: {exc}"[:200]
    return result


def parse_cert_date(value):
    """Parse an OpenSSL date like 'Jan  5 12:00:00 2027 GMT' as UTC."""
    return datetime.datetime.strptime(value, "%b %d %H:%M:%S %Y %Z").replace(
        tzinfo=datetime.timezone.utc
    )


def issuer_name(cert):
    fields = {}
    for rdn in cert.get("issuer", ()):
        for key, value in rdn:
            fields[key] = value
    return fields.get("organizationName") or fields.get("commonName") or "Unknown CA"


def check_site(site):
    name, host, category = site
    result = {
        "name": name,
        "host": host,
        "category": category,
        "status": "error",
        "expires_at": None,
        "issued_at": None,
        "days_left": None,
        "issuer": None,
        "tls_version": None,
        "error": None,
        "domain": registrable_domain(host),
        "namespace": namespace_for(registrable_domain(host)),
        "domain_expires_at": None,
        "domain_days_left": None,
        "registrar": None,
        "estimated_drop_at": None,
        "domain_error": None,
        "last_ok_at": None,
        "stale_since": None,
    }
    context = ssl.create_default_context()
    try:
        with socket.create_connection((host, 443), timeout=TIMEOUT_SECONDS) as sock:
            with context.wrap_socket(sock, server_hostname=host) as tls:
                cert = tls.getpeercert()
                result["tls_version"] = tls.version()
        expires = parse_cert_date(cert["notAfter"])
        issued = parse_cert_date(cert["notBefore"])
        now = datetime.datetime.now(datetime.timezone.utc)
        result.update(
            status="ok",
            expires_at=expires.strftime("%Y-%m-%dT%H:%M:%SZ"),
            issued_at=issued.strftime("%Y-%m-%dT%H:%M:%SZ"),
            days_left=(expires - now).days,
            issuer=issuer_name(cert),
            last_ok_at=now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
    except Exception as exc:  # keep collecting the rest of the board
        result["error"] = f"{type(exc).__name__}: {exc}"[:200]
    return result


def load_previous():
    try:
        data = json.loads(OUTPUT.read_text(encoding="utf-8"))
        return {entry["host"]: entry for entry in data.get("sites", [])}, data.get("generated_at")
    except Exception:
        return {}, None


def main():
    previous, previous_generated_at = load_previous()
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        results = list(pool.map(check_site, SITES))

    # If a check fails transiently, keep the last good reading and mark it
    # stale instead of blanking the row.
    for entry in results:
        if entry["status"] == "error":
            old = previous.get(entry["host"])
            if old and old.get("status") in ("ok", "stale"):
                entry.update(
                    status="stale",
                    expires_at=old.get("expires_at"),
                    issued_at=old.get("issued_at"),
                    days_left=old.get("days_left"),
                    issuer=old.get("issuer"),
                    tls_version=old.get("tls_version"),
                    last_ok_at=old.get("last_ok_at"),
                    # Always carry a stale-since date, even for rows that
                    # predate these fields: fall back to the previous
                    # board generation time.
                    stale_since=old.get("stale_since") or old.get("last_ok_at") or previous_generated_at,
                )

    # Domain registration expiry, one RDAP lookup per registrable domain.
    domains = sorted({entry["domain"] for entry in results})
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        domain_info = dict(zip(domains, pool.map(check_domain, domains)))
    for entry in results:
        info = domain_info.get(entry["domain"], {})
        if info.get("domain_expires_at"):
            entry.update(info)
        else:
            entry["domain_error"] = info.get("domain_error")
            old = previous.get(entry["host"])
            if old and old.get("domain_expires_at"):
                for field in ("domain_expires_at", "domain_days_left", "registrar", "estimated_drop_at"):
                    entry[field] = old.get(field)

    def sort_key(entry):
        days = entry["days_left"]
        return (days is None, days if days is not None else 0, entry["expires_at"] or "9999", entry["name"].lower())

    results.sort(key=sort_key)
    payload = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "source": "Live TLS handshake on port 443 plus RDAP domain expiry, collected daily by GitHub Actions. Estimated drop dates assume about 75 days of grace, redemption and pending delete and are registrar dependent.",
        "sites": results,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    ok = sum(1 for e in results if e["status"] == "ok")
    stale = sum(1 for e in results if e["status"] == "stale")
    failed = sum(1 for e in results if e["status"] == "error")
    print(f"CertWatch: {ok} ok, {stale} stale, {failed} failed, {len(results)} total")
    for entry in results:
        if entry["status"] != "ok":
            print(f"  {entry['status']}: {entry['host']} ({entry['error']})")
    # Fail the job only if the board is mostly empty, so a few blocked
    # handshakes never stop the daily update.
    return 0 if ok >= len(results) // 2 else 1


if __name__ == "__main__":
    sys.exit(main())
