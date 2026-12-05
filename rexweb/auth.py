"""Passkey sign-in (WebAuthn) for rex-web.

The Tailscale login check stays in front of this. A passkey adds a second factor: a browser session
starts only after the person confirms with a passkey (Touch ID, Windows Hello, a phone, a security key).

- The first passkey needs a one-time enrolment code from the server: `rex-web enroll` (10 minutes, 5 tries).
- A signed-in person can add more passkeys without a code, and list or remove them.
- A session is a random token in a cookie (HttpOnly, Secure, SameSite=Strict). The server keeps only its
  SHA-256 hash, with the expiry, in the data folder, so a restart does not end the sessions.
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import time
from pathlib import Path
from typing import Any

from aiohttp import web
from webauthn import (
    base64url_to_bytes,
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

COOKIE = "rexweb_session"
ENROLL_SECONDS = 600
ENROLL_TRIES = 5
CHALLENGE_SECONDS = 300
RP_NAME = "rex-web"


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_code() -> str:
    alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I/L
    raw = "".join(secrets.choice(alphabet) for _ in range(8))
    return f"{raw[:4]}-{raw[4:]}"


class Auth:
    def __init__(self, data_dir: Path, mode: str = "passkey", session_hours: float = 12):
        if mode not in ("passkey", "tailscale"):
            raise ValueError("REXWEB_AUTH must be passkey or tailscale")
        self.mode = mode
        self.dir = data_dir
        self.file = data_dir / "auth.json"
        self.enroll_file = data_dir / "enroll.json"
        self.ttl = int(session_hours * 3600)
        self.pending: dict[str, dict] = {}  # token -> {challenge, kind, expires, name}
        self.state = self._load()

    @property
    def enabled(self) -> bool:
        return self.mode == "passkey"

    # ---------- storage ----------
    def _load(self) -> dict:
        try:
            state = json.loads(self.file.read_text())
        except (OSError, ValueError):
            state = {}
        state.setdefault("user_id", bytes_to_base64url(secrets.token_bytes(16)))
        state.setdefault("credentials", [])
        state.setdefault("sessions", {})
        return state

    def _save(self) -> None:
        self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        now = time.time()
        self.state["sessions"] = {h: e for h, e in self.state["sessions"].items() if e > now}
        tmp = self.file.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.state, f, indent=2)
        tmp.replace(self.file)

    # ---------- enrolment codes ----------
    def make_enroll_code(self) -> str:
        code = new_code()
        self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd = os.open(self.enroll_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({"hash": _hash(code.replace("-", "").upper()), "expires": time.time() + ENROLL_SECONDS,
                       "tries": 0}, f)
        return code

    def _check_code(self, code: str) -> bool:
        try:
            e = json.loads(self.enroll_file.read_text())
        except (OSError, ValueError):
            return False
        if time.time() > e.get("expires", 0) or e.get("tries", 0) >= ENROLL_TRIES:
            self.enroll_file.unlink(missing_ok=True)
            return False
        ok = secrets.compare_digest(e["hash"], _hash(code.replace("-", "").replace(" ", "").upper()))
        if not ok:
            e["tries"] = e.get("tries", 0) + 1
            self.enroll_file.write_text(json.dumps(e))
        return ok

    # ---------- sessions ----------
    def session_ok(self, request: web.Request) -> bool:
        if not self.enabled:
            return True
        token = request.cookies.get(COOKIE, "")
        exp = self.state["sessions"].get(_hash(token)) if token else None
        return bool(exp and exp > time.time())

    def require(self, request: web.Request) -> None:
        if not self.session_ok(request):
            raise web.HTTPUnauthorized(text="rex-web: sign in with your passkey\n")

    def _start_session(self, request: web.Request, resp: web.StreamResponse) -> None:
        token = secrets.token_urlsafe(32)
        self.state["sessions"][_hash(token)] = time.time() + self.ttl
        self._save()
        secure = request.headers.get("Origin", "").startswith("https://") or request.secure
        resp.set_cookie(COOKIE, token, max_age=self.ttl, httponly=True, secure=secure, samesite="Strict", path="/")

    # ---------- helpers ----------
    @staticmethod
    def _origin(request: web.Request) -> str:
        origin = request.headers.get("Origin", "")
        if origin not in (f"https://{request.host}", f"http://{request.host}"):
            raise web.HTTPForbidden(text="rex-web: bad origin\n")
        if request.headers.get("X-Rex-Web") != "1":
            raise web.HTTPForbidden(text="rex-web: missing header\n")
        return origin

    @staticmethod
    def _rp_id(request: web.Request) -> str:
        return request.host.rsplit(":", 1)[0] if not request.host.startswith("[") else request.host

    def _pend(self, kind: str, challenge: bytes, **extra: Any) -> str:
        now = time.time()
        for t in [t for t, p in self.pending.items() if p["expires"] < now]:
            del self.pending[t]
        token = secrets.token_urlsafe(16)
        self.pending[token] = {"kind": kind, "challenge": challenge, "expires": now + CHALLENGE_SECONDS, **extra}
        return token

    def _take(self, token: str, kind: str) -> dict:
        p = self.pending.pop(token, None)
        if not p or p["kind"] != kind or p["expires"] < time.time():
            raise web.HTTPBadRequest(text="rex-web: the request expired, try again\n")
        return p

    # ---------- HTTP handlers ----------
    async def status(self, request: web.Request) -> web.Response:
        return web.json_response({"mode": self.mode, "authenticated": self.session_ok(request),
                                  "passkeys": len(self.state["credentials"])})

    async def register_options(self, request: web.Request) -> web.Response:
        self._origin(request)
        body = await request.json()
        if not self.session_ok(request) or not self.state["credentials"]:
            # Without a session (or before the first passkey), an enrolment code is needed.
            if not self._check_code(str(body.get("code", ""))):
                raise web.HTTPForbidden(text="rex-web: the enrolment code is wrong or expired; run `rex-web enroll` on the server\n")
        name = str(body.get("name") or "passkey")[:64]
        opts = generate_registration_options(
            rp_id=self._rp_id(request), rp_name=RP_NAME,
            user_id=base64url_to_bytes(self.state["user_id"]), user_name=request.get("login", "owner"),
            exclude_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(c["id"])) for c in self.state["credentials"]],
            authenticator_selection=AuthenticatorSelectionCriteria(
                resident_key=ResidentKeyRequirement.PREFERRED, user_verification=UserVerificationRequirement.REQUIRED),
        )
        token = self._pend("register", opts.challenge, name=name)
        return web.json_response({"token": token, "options": json.loads(options_to_json(opts))})

    async def register_verify(self, request: web.Request) -> web.Response:
        origin = self._origin(request)
        body = await request.json()
        p = self._take(str(body.get("token", "")), "register")
        try:
            v = verify_registration_response(credential=body["credential"], expected_challenge=p["challenge"],
                                             expected_origin=origin, expected_rp_id=self._rp_id(request),
                                             require_user_verification=True)
        except Exception as e:
            raise web.HTTPBadRequest(text=f"rex-web: the passkey was not accepted: {e}\n")
        self.state["credentials"].append({
            "id": bytes_to_base64url(v.credential_id), "public_key": bytes_to_base64url(v.credential_public_key),
            "sign_count": v.sign_count, "name": p["name"], "created": int(time.time()),
            "transports": (body["credential"].get("response") or {}).get("transports") or []})
        self.enroll_file.unlink(missing_ok=True)
        resp = web.json_response({"ok": True})
        self._start_session(request, resp)
        return resp

    async def login_options(self, request: web.Request) -> web.Response:
        self._origin(request)
        if not self.state["credentials"]:
            raise web.HTTPConflict(text="rex-web: no passkey yet; add one with an enrolment code\n")
        opts = generate_authentication_options(
            rp_id=self._rp_id(request), user_verification=UserVerificationRequirement.REQUIRED,
            allow_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(c["id"])) for c in self.state["credentials"]])
        token = self._pend("login", opts.challenge)
        return web.json_response({"token": token, "options": json.loads(options_to_json(opts))})

    async def login_verify(self, request: web.Request) -> web.Response:
        origin = self._origin(request)
        body = await request.json()
        p = self._take(str(body.get("token", "")), "login")
        cred_id = str((body.get("credential") or {}).get("id", ""))
        stored = next((c for c in self.state["credentials"] if c["id"] == cred_id), None)
        if not stored:
            raise web.HTTPForbidden(text="rex-web: unknown passkey\n")
        try:
            v = verify_authentication_response(
                credential=body["credential"], expected_challenge=p["challenge"], expected_origin=origin,
                expected_rp_id=self._rp_id(request), credential_public_key=base64url_to_bytes(stored["public_key"]),
                credential_current_sign_count=stored["sign_count"], require_user_verification=True)
        except Exception as e:
            raise web.HTTPForbidden(text=f"rex-web: the passkey was not accepted: {e}\n")
        stored["sign_count"] = v.new_sign_count
        stored["last_used"] = int(time.time())
        resp = web.json_response({"ok": True})
        self._start_session(request, resp)
        return resp

    async def logout(self, request: web.Request) -> web.Response:
        self._origin(request)
        token = request.cookies.get(COOKIE, "")
        if token:
            self.state["sessions"].pop(_hash(token), None)
            self._save()
        resp = web.json_response({"ok": True})
        resp.del_cookie(COOKIE, path="/")
        return resp

    async def list_passkeys(self, request: web.Request) -> web.Response:
        self.require(request)
        return web.json_response({"passkeys": [{"id": c["id"], "name": c.get("name", "passkey"), "created": c.get("created"),
                                                "last_used": c.get("last_used")} for c in self.state["credentials"]]})

    async def remove_passkey(self, request: web.Request) -> web.Response:
        self._origin(request)
        self.require(request)
        body = await request.json()
        before = len(self.state["credentials"])
        if before <= 1:
            raise web.HTTPConflict(text="rex-web: this is the last passkey; add another one first\n")
        self.state["credentials"] = [c for c in self.state["credentials"] if c["id"] != body.get("id")]
        if len(self.state["credentials"]) == before:
            raise web.HTTPNotFound(text="rex-web: no such passkey\n")
        self._save()
        return web.json_response({"ok": True})

    def routes(self, app: web.Application) -> None:
        app.router.add_get("/auth/status", self.status)
        app.router.add_post("/auth/register/options", self.register_options)
        app.router.add_post("/auth/register/verify", self.register_verify)
        app.router.add_post("/auth/login/options", self.login_options)
        app.router.add_post("/auth/login/verify", self.login_verify)
        app.router.add_post("/auth/logout", self.logout)
        app.router.add_get("/auth/passkeys", self.list_passkeys)
        app.router.add_post("/auth/passkeys/remove", self.remove_passkey)
