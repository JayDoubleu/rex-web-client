"""Open a TCP port of a Rex server in the browser.

A forward is a Rex tunnel block (com.superlogical.tunnel.dial) that connects to host:port on the
server, the same as `rex forward new -L`. Each TCP connection is one rex.data.bytes.v1 data stream
(data.connect with data_ref_id "conn:<random>"): raw bytes both ways, and an empty frame ends one
direction.

The bridge gives each forward a slot. A slot is an HTTP reverse proxy on 127.0.0.1:<slot + 10000>,
which `tailscale serve --https=<slot>` publishes on the tailnet. The proxy checks the Tailscale login
like the main page, and passes HTTP and WebSocket requests to a local listener that opens one
tunnel stream for each connection.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import secrets
from typing import TYPE_CHECKING

import aiohttp
from aiohttp import web

from .rex import BytesStream

if TYPE_CHECKING:
    from .server import Hub, ServerLink

log = logging.getLogger("rexweb.forward")

HOP_HEADERS = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer",
               "transfer-encoding", "upgrade", "content-length", "host"}


class Forward:
    def __init__(self, hub: "Hub", slot: int, link: "ServerLink", session_id: str, host: str, port: int):
        self.hub, self.slot, self.link = hub, slot, link
        self.session_id, self.host, self.port = session_id, host, port
        self.block_id: str | None = None
        self.raw: asyncio.AbstractServer | None = None
        self.raw_port = 0
        self.runner: web.AppRunner | None = None
        self.client: aiohttp.ClientSession | None = None
        self.connections = 0

    def info(self) -> dict:
        return {"slot": self.slot, "server": self.link.name, "session_id": self.session_id, "host": self.host,
                "port": self.port, "block_id": self.block_id, "connections": self.connections}

    async def start(self) -> None:
        await self.link.ensure_attached(self.session_id)
        res = await self.link.call("session.new_block", {
            "session_id": self.session_id, "flavor": "com.superlogical.tunnel.dial",
            "options": {"host": self.host, "port": self.port}, "label": f"rex-web :{self.port}"})
        self.block_id = res["block_id"]
        self.raw = await asyncio.start_server(self._tunnel, "127.0.0.1", 0)
        self.raw_port = self.raw.sockets[0].getsockname()[1]
        self.client = aiohttp.ClientSession(auto_decompress=False, timeout=aiohttp.ClientTimeout(total=None, sock_connect=15))
        app = web.Application(client_max_size=0)
        app.router.add_route("*", "/{tail:.*}", self._proxy)
        self.runner = web.AppRunner(app, access_log=None)
        await self.runner.setup()
        await web.TCPSite(self.runner, "127.0.0.1", self.slot + 10000).start()

    async def stop(self) -> None:
        if self.runner:
            await self.runner.cleanup()
        if self.client:
            await self.client.close()
        if self.raw:
            self.raw.close()
        if self.block_id:
            try:
                await self.link.call("block.close", {"session_id": self.session_id, "block_id": self.block_id})
            except Exception as e:
                log.info("closing tunnel block: %s", e)

    # one local TCP connection -> one tunnel data stream
    async def _tunnel(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.connections += 1
        stream = None
        try:
            ref = "conn:" + base64.b32encode(secrets.token_bytes(16)).decode().rstrip("=")
            ticket = await self.link.call("data.connect", {"session_id": self.session_id, "block_id": self.block_id,
                                                           "data_ref_id": ref, "subprotocol": BytesStream.PROTOCOL})
            stream = BytesStream(self.link.url)
            await stream.open(ticket["ticket"])
            ws = stream.ws

            async def up():
                while True:
                    data = await reader.read(BytesStream.CHUNK)
                    if not data:
                        await ws.send(b"")
                        return
                    await ws.send(data)

            async def down():
                async for msg in ws:
                    if isinstance(msg, bytes):
                        if not msg:
                            if writer.can_write_eof():
                                writer.write_eof()
                            continue
                        writer.write(msg)
                        await writer.drain()

            t_up = asyncio.create_task(up())
            try:
                await down()
            finally:
                t_up.cancel()
        except Exception as e:
            log.info("tunnel connection to %s:%s: %s", self.host, self.port, e)
        finally:
            self.connections -= 1
            if stream:
                await stream.close()
            writer.close()

    # HTTP and WebSocket reverse proxy in front of the tunnel listener
    async def _proxy(self, request: web.Request) -> web.StreamResponse:
        if not self.hub.host_ok(request.host):
            raise web.HTTPMisdirectedRequest(text="rex-web: unknown host name\n")
        self.hub.login_of(request)  # raises 403 for a login that is not allowed
        self.hub.auth.require(request)  # raises 401 without a passkey session (cookies do not depend on the port)
        url = f"http://127.0.0.1:{self.raw_port}{request.rel_url}"
        headers = {k: v for k, v in request.headers.items()
                   if k.lower() not in HOP_HEADERS and not k.lower().startswith(("tailscale-", "sec-websocket-"))}
        # The application behind the forward must not get the rex-web session: remove that cookie, keep the others.
        cookies = [c for c in request.headers.get("Cookie", "").split(";") if c.strip() and not c.strip().startswith("rexweb_session=")]
        headers.pop("Cookie", None)
        if cookies:
            headers["Cookie"] = ";".join(cookies).strip()
        headers["Host"] = f"{self.host}:{self.port}" if self.host not in ("127.0.0.1", "localhost", "::1") else f"localhost:{self.port}"
        if request.headers.get("Upgrade", "").lower() == "websocket":
            return await self._proxy_ws(request, url.replace("http://", "ws://", 1), headers)
        async with self.client.request(request.method, url, headers=headers, allow_redirects=False,
                                       data=request.content if request.body_exists else None) as up:
            resp = web.StreamResponse(status=up.status, reason=up.reason)
            for k, v in up.headers.items():
                # The application cannot set or clear the rex-web session cookie.
                if k.lower() == "set-cookie" and v.strip().startswith("rexweb_session="):
                    continue
                if k.lower() not in HOP_HEADERS:
                    resp.headers.add(k, v)
            await resp.prepare(request)
            async for chunk in up.content.iter_any():
                await resp.write(chunk)
            await resp.write_eof()
            return resp

    async def _proxy_ws(self, request: web.Request, url: str, headers: dict) -> web.StreamResponse:
        protocols = [p.strip() for p in request.headers.get("Sec-WebSocket-Protocol", "").split(",") if p.strip()]
        async with self.client.ws_connect(url, headers=headers, protocols=protocols, autoping=False) as up:
            down = web.WebSocketResponse(protocols=[up.protocol] if up.protocol else (), autoping=False)
            await down.prepare(request)

            async def pump(src, dst):
                async for m in src:
                    if m.type == aiohttp.WSMsgType.TEXT:
                        await dst.send_str(m.data)
                    elif m.type == aiohttp.WSMsgType.BINARY:
                        await dst.send_bytes(m.data)
                    elif m.type == aiohttp.WSMsgType.PING:
                        await dst.ping(m.data)
                    elif m.type == aiohttp.WSMsgType.PONG:
                        await dst.pong(m.data)
                    else:
                        break
                await dst.close()

            await asyncio.gather(pump(up, down), pump(down, up), return_exceptions=True)
            return down


class Forwards:
    """The slots and the forwards in them."""

    def __init__(self, hub: "Hub", slots: list[int], public_host: str):
        self.hub, self.slots, self.public_host = hub, slots, public_host
        self.active: dict[int, Forward] = {}
        self.lock = asyncio.Lock()

    def url(self, request_host: str, slot: int) -> str:
        host = self.public_host or request_host.split(":")[0]
        return f"https://{host}:{slot}/"

    def list(self, request_host: str) -> list[dict]:
        return [{**f.info(), "url": self.url(request_host, s)} for s, f in sorted(self.active.items())]

    async def open(self, link: "ServerLink", session_id: str, host: str, port: int) -> Forward:
        async with self.lock:
            for f in self.active.values():
                if f.link is link and f.host == host and f.port == port:
                    return f
            free = [s for s in self.slots if s not in self.active]
            if not free:
                raise RuntimeError(f"all {len(self.slots)} forward slots are in use; close one first")
            f = Forward(self.hub, free[0], link, session_id, host, port)
            try:
                await f.start()
            except Exception:
                await f.stop()
                raise
            self.active[f.slot] = f
            return f

    async def close(self, slot: int) -> None:
        async with self.lock:
            f = self.active.pop(slot, None)
        if f:
            await f.stop()

    async def close_all(self) -> None:
        for slot in list(self.active):
            await self.close(slot)


def parse_slots(text: str) -> list[int]:
    out: list[int] = []
    for part in text.split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            out.extend(range(int(a), int(b) + 1))
        elif part:
            out.append(int(part))
    return out
