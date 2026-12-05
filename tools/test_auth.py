"""Test the passkey sign-in with a software authenticator (soft-webauthn), without a browser.

Run: uv run --with soft-webauthn --with "cryptography>=46" python tools/test_auth.py
It uses a temporary data folder and a small app with the real middleware, so no server is touched.
"""
import asyncio
import base64
import json
import sys
import tempfile
from pathlib import Path

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
import importlib.util
import types

# soft-webauthn does not set the "user verified" flag, which real passkeys (Touch ID, Windows Hello, a phone)
# set and rex-web requires. Load a copy of it with that flag (0x04) added; the installed package is unchanged.
_spec = importlib.util.find_spec("soft_webauthn")
_src = Path(_spec.origin).read_text().replace("flags = b'\\x41'", "flags = b'\\x45'").replace("flags = b'\\x01'", "flags = b'\\x05'")
_mod = types.ModuleType("soft_webauthn_uv")
exec(compile(_src, _spec.origin, "exec"), _mod.__dict__)
SoftWebauthnDevice = _mod.SoftWebauthnDevice

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from rexweb.auth import Auth  # noqa: E402
from rexweb.server import Hub, security  # noqa: E402

ORIGIN = ""  # set after the test server starts: http://localhost:PORT
H: dict = {}


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def to_soft(options: dict) -> dict:
    """WebAuthn JSON options -> the bytes form that soft-webauthn takes."""
    o = json.loads(json.dumps(options))
    o["challenge"] = unb64u(o["challenge"])
    if "user" in o:
        o["user"]["id"] = unb64u(o["user"]["id"])
    for key in ("excludeCredentials", "allowCredentials"):
        for c in o.get(key, []):
            c["id"] = unb64u(c["id"])
    return {"publicKey": o}


def to_json(cred: dict) -> dict:
    r = cred["response"]
    out = {"id": b64u(cred["rawId"]), "rawId": b64u(cred["rawId"]), "type": "public-key", "response": {}}
    for k, v in r.items():
        out["response"][k] = b64u(v) if isinstance(v, bytes) else v
    return out


class FakeHub:
    def __init__(self, auth):
        self.auth = auth
        self.hosts = set()

    def login_of(self, request):
        return "test@example.com"

    host_ok = Hub.host_ok  # the real host name check of the bridge


async def main():
    with tempfile.TemporaryDirectory() as d:
        auth = Auth(Path(d), "passkey", 1)
        app = web.Application(middlewares=[security])
        app["hub"] = FakeHub(auth)
        auth.routes(app)
        app.router.add_get("/ws", lambda r: web.Response(text="inside"))
        client = TestClient(TestServer(app, host="localhost"))
        await client.start_server()
        global ORIGIN
        ORIGIN = f"http://localhost:{client.port}"
        H.update({"Origin": ORIGIN, "X-Rex-Web": "1"})
        dev = SoftWebauthnDevice()
        def ok(cond, msg):
            print(("PASS " if cond else "FAIL ") + msg)
            return cond
        results = []

        r = await client.get("/ws")
        results.append(ok(r.status == 401, f"no session: /ws gives 401 ({r.status})"))

        r = await client.get("/ws", headers={"Host": "rebind.attacker.example"})
        results.append(ok(r.status == 421, f"an unknown host name is refused, against DNS rebinding ({r.status})"))

        code = auth.make_enroll_code()
        r = await client.post("/auth/register/options", json={"code": "WRNG-CODE"}, headers=H)
        results.append(ok(r.status == 403, f"wrong enrolment code refused ({r.status})"))

        r = await client.post("/auth/register/options", json={"code": code, "name": "test key"}, headers=H)
        opts = await r.json()
        cred = dev.create(to_soft(opts["options"]), ORIGIN)
        r = await client.post("/auth/register/verify", json={"token": opts["token"], "credential": to_json(cred)}, headers=H)
        results.append(ok(r.status == 200, f"passkey registered with the code ({r.status} {await r.text()})"))

        r = await client.get("/ws")
        results.append(ok(r.status == 200, f"with the new session: /ws works ({r.status})"))

        r = await client.post("/auth/logout", json={}, headers=H)
        r = await client.get("/ws")
        results.append(ok(r.status == 401, f"after sign-out: /ws gives 401 ({r.status})"))

        r = await client.post("/auth/register/options", json={"code": code}, headers=H)
        results.append(ok(r.status == 403, f"the code works only once ({r.status})"))

        r = await client.post("/auth/login/options", json={}, headers=H)
        opts = await r.json()
        assertion = dev.get(to_soft(opts["options"]), ORIGIN)
        r = await client.post("/auth/login/verify", json={"token": opts["token"], "credential": to_json(assertion)}, headers=H)
        results.append(ok(r.status == 200, f"sign-in with the passkey ({r.status} {await r.text()})"))
        r = await client.get("/ws")
        results.append(ok(r.status == 200, f"after sign-in: /ws works ({r.status})"))

        r = await client.post("/auth/login/verify", json={"token": opts["token"], "credential": to_json(assertion)}, headers=H)
        results.append(ok(r.status in (400, 403), f"a replayed sign-in is refused ({r.status})"))

        r = await client.post("/auth/login/options", json={}, headers={"Origin": "https://evil.example", "X-Rex-Web": "1"})
        results.append(ok(r.status == 403, f"another origin is refused ({r.status})"))

        stored = json.loads((Path(d) / "auth.json").read_text())
        token_cookie = client.session.cookie_jar.filter_cookies(client.make_url("/")).get("rexweb_session")
        results.append(ok(token_cookie is not None and token_cookie.value not in json.dumps(stored),
                          "the session token is not stored in plain text"))
        await client.close()
        print("ALL PASS" if all(results) else "SOME FAILED")
        sys.exit(0 if all(results) else 1)


asyncio.run(main())
