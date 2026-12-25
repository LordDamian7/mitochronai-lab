"""Link to the MitochronAi Lab web app: read the lab's public facts, and send each finished call's transcript.

Settings (both optional; without them Gaya Voice works as before, from data/synthetic):
    MCL_BASE_URL       the web app, e.g. http://127.0.0.1:3007 or https://www.mitochronai.tech
    MCL_VOICE_SECRET   the same secret as on the web app's server (32+ characters); needed only to send calls

Only the standard library is used. The only place data is sent is MCL_BASE_URL + /api/frontdesk/calls.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from .lab_info import LabInfo

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
# fetch(method, url, headers, body) -> (status, body text). Replaced by a fake in tests.
Fetch = Callable[[str, str, dict, bytes | None], tuple[int, str]]


def _urllib_fetch(method: str, url: str, headers: dict, body: bytes | None) -> tuple[int, str]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:  # noqa: S310 (URL checked by check_base_url)
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


def check_base_url(url: str) -> str:
    """https anywhere, plain http only on this computer. No paths, users or query strings."""
    u = urlparse(url.strip().rstrip("/"))
    if u.scheme not in {"http", "https"} or not u.hostname:
        raise ValueError("MCL_BASE_URL must look like https://www.example.org or http://127.0.0.1:3007")
    if u.scheme == "http" and u.hostname not in LOCAL_HOSTS:
        raise ValueError("MCL_BASE_URL must use https unless it is this computer (localhost)")
    if u.username or u.password or u.query or u.fragment or u.path not in {"", "/"}:
        raise ValueError("MCL_BASE_URL must be just the site address, with no path, login or query")
    return f"{u.scheme}://{u.netloc}"


@dataclass(frozen=True)
class TestFact:
    code: str
    name: str
    price_ngn: int
    fasting: bool
    turnaround_hours: int


@dataclass(frozen=True)
class WebFacts:
    lab: LabInfo
    tests: tuple[TestFact, ...] = field(default_factory=tuple)


def sign(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


class WebApp:
    def __init__(self, base_url: str, secret: str = "", fetch: Fetch = _urllib_fetch) -> None:
        self.base = check_base_url(base_url)
        self.secret = secret
        self._fetch = fetch

    @classmethod
    def from_env(cls, fetch: Fetch = _urllib_fetch) -> "WebApp | None":
        base = os.environ.get("MCL_BASE_URL", "").strip()
        return cls(base, os.environ.get("MCL_VOICE_SECRET", ""), fetch) if base else None

    @property
    def origin(self) -> str:
        return self.base

    def facts(self) -> WebFacts:
        status, text = self._fetch("GET", self.base + "/api/frontdesk/facts", {"Accept": "application/json"}, None)
        if status != 200:
            raise RuntimeError(f"the web app answered {status} for its lab facts")
        d = json.loads(text)
        lab = LabInfo(name=d["name"], address=d["address"], phone=d.get("phone", ""), working_days=d["working_days"],
                      opening_time=d["opening_time"], closing_time=d["closing_time"],
                      assistant_name=d.get("assistant_name") or "Gaya")
        tests = tuple(TestFact(t["code"], t["name"], int(t["price_ngn"]), bool(t["fasting"]), int(t["turnaround_hours"]))
                      for t in d.get("tests", []))
        return WebFacts(lab, tests)

    def send_call(self, payload: dict) -> dict:
        if len(self.secret) < 32:
            raise RuntimeError("MCL_VOICE_SECRET is missing or shorter than 32 characters, so calls can't be sent")
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        status, text = self._fetch("POST", self.base + "/api/frontdesk/calls",
                                   {"Content-Type": "application/json", "X-Gaya-Signature": sign(body, self.secret)}, body)
        try:
            reply = json.loads(text)
        except json.JSONDecodeError:
            reply = {"ok": False, "reason": text[:200]}
        if status not in (200, 201) or not reply.get("ok"):
            raise RuntimeError(f"the web app refused the call ({status}): {reply.get('reason', '')}")
        return reply

    # The public chat, used by VoiceQA's web-chat run. Same-site Origin, as a browser would send.
    def chat(self, key: str | None, action: str, text: str = "") -> tuple[int, dict]:
        body = json.dumps({"key": key, "action": action, "text": text}).encode("utf-8")
        status, out = self._fetch("POST", self.base + "/api/public-chat",
                                  {"Content-Type": "application/json", "Origin": self.origin}, body)
        try:
            return status, json.loads(out)
        except json.JSONDecodeError:
            return status, {"ok": False, "reason": out[:200]}


def call_payload(ref: str, started_at: datetime, turns: list[dict], topic: str | None = None) -> dict:
    """Turns from TranscriptLog ({t: seconds from start, speaker: GAYA|CALLER, text}) to the web app's call format."""
    if started_at.tzinfo is None:
        started_at = started_at.replace(tzinfo=timezone.utc)
    kept = [t for t in turns if (t.get("text") or "").strip() and t.get("speaker") in {"GAYA", "CALLER"}]
    last = max((float(t.get("t", 0)) for t in kept), default=0.0)
    iso = lambda s: (started_at + timedelta(seconds=s)).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    out = {
        "ref": re.sub(r"[^\w.:-]", "-", ref)[-80:], "started_at": iso(0), "ended_at": iso(last + 1),
        "turns": [{"at": iso(float(t.get("t", 0))), "speaker": "gaya" if t["speaker"] == "GAYA" else "caller",
                   "text": t["text"].strip()[:2000]} for t in kept[:400]],
    }
    if topic:
        out["topic"] = topic[:80]
    return out


def lab_from_web_or_file(app: "WebApp | None", load_file: Callable[[], LabInfo]) -> tuple[LabInfo, str]:
    """The web app's lab facts when MCL_BASE_URL is set and answers; otherwise the local file. Says which it used."""
    if app is not None:
        try:
            return app.facts().lab, f"web app {app.base}"
        except Exception as e:  # noqa: BLE001 (any failure falls back to the file, and says so)
            return load_file(), f"local file (web app unreachable: {e})"
    return load_file(), "local file"
