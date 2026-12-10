"""Read-only check of the Telnyx setup for Run B. It changes nothing and spends nothing.

Reads TELNYX_API_KEY from .env (Owner puts it there himself; it is never printed) and reports:
balance, phone numbers, outbound voice profiles (with the countries they allow) and SIP connections.

    .\\.venv\\Scripts\\python.exe scripts\\check_telnyx.py
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

from dotenv import load_dotenv

API = "https://api.telnyx.com/v2"


def get(path: str, key: str) -> dict:
    req = urllib.request.Request(f"{API}{path}", headers={"Authorization": f"Bearer {key}",
                                                          "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)


def main() -> int:
    load_dotenv()
    key = os.environ.get("TELNYX_API_KEY", "").strip()
    if not key:
        sys.exit("TELNYX_API_KEY is not in .env. Add it there yourself (never paste it into chat).")
    checks = [
        ("Balance", "/balance", lambda d: [f"{k}: {d['data'].get(k)} {d['data'].get('currency')}"
                    for k in ("balance", "available_credit", "credit_limit", "pending")]),
        ("Numbers", "/phone_numbers?page[size]=20",
         lambda d: [f"{n.get('phone_number')}  status={n.get('status')}  connection={n.get('connection_name') or '-'}"
                    for n in d.get("data", [])] or ["none yet"]),
        ("Outbound voice profiles", "/outbound_voice_profiles",
         lambda d: [f"{p.get('name')}  enabled={p.get('enabled')}  countries={p.get('whitelisted_destinations')}"
                    for p in d.get("data", [])] or ["none yet"]),
        ("SIP connections (FQDN)", "/fqdn_connections",
         lambda d: [f"{c.get('connection_name')}  active={c.get('active')}  "
                    f"outbound_profile={(c.get('outbound') or {}).get('outbound_voice_profile_id') or '-'}"
                    for c in d.get("data", [])] or ["none yet"]),
    ]
    for title, path, fmt in checks:
        print(f"\n{title}:")
        try:
            for line in fmt(get(path, key)):
                print(f"  {line}")
        except urllib.error.HTTPError as e:
            try:   # Telnyx's own reason, e.g. "Authentication failed"; it never contains the key
                errs = json.load(e).get("errors", [])
                why = "; ".join(f"{x.get('title', '')}: {x.get('detail', '')}".strip(": ") for x in errs)
            except ValueError:
                why = ""
            print(f"  could not read ({e.code} {e.reason}{' - ' + why if why else ''})")
            if e.code == 401:
                print("  -> Telnyx did not accept the key: check it is the NEW key, copied whole, and not revoked.")
                break
        except (urllib.error.URLError, KeyError, ValueError) as e:
            print(f"  could not read ({type(e).__name__})")
    print("\nNeeded for Run B: one US number, a profile that allows US, an FQDN connection using that profile,"
          " the number attached to it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
