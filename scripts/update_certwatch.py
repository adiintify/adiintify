#!/usr/bin/env python3
"""CertWatch data collector.

Connects to a fixed allowlist of well-known sites on port 443, reads the
TLS certificate each site actually serves, and writes certwatch/data.json.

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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "certwatch" / "data.json"
TIMEOUT_SECONDS = 8
MAX_WORKERS = 12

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
    # Banking and payments infrastructure
    ("SBI", "sbi.co.in", "Banking"),
    ("SBI Online", "onlinesbi.sbi", "Banking"),
    ("HDFC Bank", "www.hdfcbank.com", "Banking"),
    ("ICICI Bank", "www.icicibank.com", "Banking"),
    ("Axis Bank", "www.axisbank.com", "Banking"),
    ("Kotak Mahindra Bank", "www.kotak.com", "Banking"),
    ("Punjab National Bank", "www.pnbindia.in", "Banking"),
    ("Bank of Baroda", "www.bankofbaroda.in", "Banking"),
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
]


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
        )
    except Exception as exc:  # keep collecting the rest of the board
        result["error"] = f"{type(exc).__name__}: {exc}"[:200]
    return result


def load_previous():
    try:
        data = json.loads(OUTPUT.read_text(encoding="utf-8"))
        return {entry["host"]: entry for entry in data.get("sites", [])}
    except Exception:
        return {}


def main():
    previous = load_previous()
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
                )

    def sort_key(entry):
        days = entry["days_left"]
        return (days is None, days if days is not None else 0, entry["name"].lower())

    results.sort(key=sort_key)
    payload = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "source": "Live TLS handshake on port 443, collected daily by GitHub Actions",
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
