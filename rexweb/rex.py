"""A small client for the Rex server API.

The control API (methods and their schemas) is official: see `rex api list` and
https://www.superlogical.com/rex/docs/automate/server-api. The data stream format
(`rex.data.terminal.v1`) is not documented. This module reads it as observed on our own
servers: a binary HELLO and WELCOME, a Ghostty snapshot, then program output with Rex's
own messages inline as `ESC _ rex1;<nonce>;<json> ESC \\`.
"""

from __future__ import annotations

import asyncio
import base64
import itertools
import json
import logging
import struct
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

import websockets

log = logging.getLogger(__name__)

API_REVISION = 31
CONTROL = "rex.control.v1"
TERMINAL = "rex.data.terminal.v1"
CLIENT_INFO = {"kind": "web", "platform": "linux", "name": "rex-web", "version": "0.1.0"}


class RexError(Exception):
    def __init__(self, error: dict):
        self.code = error.get("code", "error")
        super().__init__(f"{error.get('message', 'error')} ({self.code})")


async def _open(url: str, path: str, protocol: str):
    """url is unix:/path/to/server.sock or https://host."""
    kwargs = dict(subprotocols=[protocol], max_size=4 << 20, ping_interval=20, ping_timeout=20)
    if url.startswith("unix:"):
        return await websockets.unix_connect(url[5:], f"ws://rex{path}", **kwargs)
    return await websockets.connect(url.replace("https://", "wss://", 1).rstrip("/") + path, **kwargs)


class Control:
    """One control connection: calls and events."""

    def __init__(self, url: str, on_event: Callable[[dict], Awaitable[None]] | None = None):
        self.url = url
        self.on_event = on_event
        self.ws = None
        self.client_id: str | None = None
        self._ids = itertools.count(1)
        self._waiting: dict[str, asyncio.Future] = {}
        self._reader: asyncio.Task | None = None
        self.closed = asyncio.Event()

    async def connect(self) -> None:
        self.ws = await _open(self.url, "/api/control", CONTROL)
        await self.ws.send(json.dumps({"type": "hello", "client": CLIENT_INFO, "api_revision": API_REVISION}))
        welcome = json.loads(await self.ws.recv())
        if welcome.get("type") != "welcome":
            raise RexError({"message": f"no welcome: {welcome}", "code": "protocol"})
        self.client_id = welcome["client"]["id"]
        self._reader = asyncio.create_task(self._read())

    async def _read(self) -> None:
        try:
            async for raw in self.ws:
                msg = json.loads(raw)
                kind = msg.get("type")
                if kind == "response":
                    fut = self._waiting.pop(msg.get("id"), None)
                    if fut and not fut.done():
                        fut.set_result(msg)
                elif kind == "event" and self.on_event:
                    try:
                        await self.on_event(msg.get("payload", {}))
                    except Exception:
                        log.exception("event handler failed")
                else:
                    log.debug("control message %s", kind)
        except websockets.ConnectionClosed:
            pass
        finally:
            for fut in self._waiting.values():
                if not fut.done():
                    fut.set_exception(ConnectionError("control connection closed"))
            self._waiting.clear()
            self.closed.set()

    async def call(self, method: str, payload: dict | None = None, timeout: float = 15) -> Any:
        if self.closed.is_set() or self.ws is None:
            raise ConnectionError("control connection closed")
        rid = f"w-{next(self._ids)}"
        fut = asyncio.get_running_loop().create_future()
        self._waiting[rid] = fut
        msg = {"type": "request", "id": rid, "method": method}
        if payload:
            msg["payload"] = payload
        await self.ws.send(json.dumps(msg))
        res = await asyncio.wait_for(fut, timeout)
        if "error" in res:
            raise RexError(res["error"])
        return res.get("payload", {})

    async def close(self) -> None:
        if self.ws is not None:
            await self.ws.close()


@dataclass
class Welcome:
    token: bytes
    keep_ms: int
    nonce: int


class TerminalDecoder:
    """Splits a terminal stream into the snapshot, output bytes and Rex messages."""

    MAGIC = b"GHOSTSNP"
    FINISH = 6
    MAX_HELD = 64 << 10

    def __init__(self, nonce: int):
        self.prefix = f"\x1b_rex1;{nonce};".encode()
        self.snapshot_done = False
        self.buf = b""

    def feed(self, data: bytes) -> list[tuple[str, Any]]:
        self.buf += data
        out: list[tuple[str, Any]] = []
        if not self.snapshot_done:
            n = self._snapshot_length()
            if n is None:
                return out
            if n > 0:
                out.append(("snapshot", self.buf[:n]))
                self.buf = self.buf[n:]
            self.snapshot_done = True
        self._split(out)
        return out

    def _snapshot_length(self) -> int | None:
        """None: not complete yet. 0: the stream has no snapshot. n: the snapshot length."""
        b = self.buf
        k = min(len(b), len(self.MAGIC))
        if b[:k] != self.MAGIC[:k]:
            return 0
        at = len(self.MAGIC) + 2
        while True:
            if at + 10 > len(b):
                return None
            tag, length = struct.unpack_from("<HI", b, at)
            end = at + 10 + length
            if end > len(b):
                return None
            if tag == self.FINISH:
                return end
            at = end

    def _split(self, out: list) -> None:
        b, self.buf = self.buf, b""
        start = 0
        while True:
            i = b.find(b"\x1b", start)
            if i < 0:
                break
            rest = b[i:]
            k = min(len(rest), len(self.prefix))
            if rest[:k] != self.prefix[:k]:
                start = i + 1
                continue
            end = rest.find(b"\x1b\\", len(self.prefix)) if len(rest) > len(self.prefix) else -1
            if end < 0:
                if len(rest) <= self.MAX_HELD:
                    if i:
                        out.append(("output", b[:i]))
                    self.buf = rest
                    return
                start = i + 1
                continue
            if i:
                out.append(("output", b[:i]))
            try:
                out.append(("message", json.loads(rest[len(self.prefix):end])))
            except ValueError:
                out.append(("message", {"type": "unknown"}))
            b = rest[end + 2:]
            start = 0
        if b:
            out.append(("output", b))


class TerminalStream:
    """A data connection to one terminal block."""

    def __init__(self, url: str):
        self.url = url
        self.ws = None
        self.decoder: TerminalDecoder | None = None

    async def open(self, ticket: str) -> Welcome:
        raw = base64.urlsafe_b64decode(ticket + "=" * (-len(ticket) % 4))
        self.ws = await _open(self.url, "/api/data", TERMINAL)
        await self.ws.send(b"\x01" + raw)
        answer = await self.ws.recv()
        if isinstance(answer, str) or not answer:
            raise RexError({"message": "bad data answer", "code": "protocol"})
        if answer[0] == 0x82:
            raise RexError({"message": f"data connection refused, reason 0x{answer[1]:02x}", "code": "rejected"})
        if answer[0] != 0x81 or len(answer) != 32:
            raise RexError({"message": "bad welcome", "code": "protocol"})
        w = Welcome(answer[1:17], struct.unpack_from("<I", answer, 20)[0], struct.unpack_from("<Q", answer, 24)[0])
        self.decoder = TerminalDecoder(w.nonce)
        return w

    async def chunks(self):
        """Yields (kind, value) until the stream ends. kind is snapshot, output, message or closed."""
        try:
            async for data in self.ws:
                if isinstance(data, str):
                    continue
                for chunk in self.decoder.feed(data):
                    yield chunk
        except websockets.ConnectionClosed:
            pass
        code = self.ws.close_code if self.ws is not None else None
        yield ("closed", code)

    async def close(self) -> None:
        if self.ws is not None:
            await self.ws.close()


class BytesStream:
    """A rex.data.bytes.v1 data connection: file bytes for an upload or a download.

    As observed: HELLO and WELCOME as for a terminal. The sender sends the bytes in binary frames and an
    empty frame at the end. The server closes with 1000 when the transfer is complete. Older servers also
    sent an empty frame after the WELCOME; newer ones do not, so the sender does not wait for it.
    """

    PROTOCOL = "rex.data.bytes.v1"
    CHUNK = 32 * 1024  # Rex refuses bytes-stream messages over 64 KiB

    def __init__(self, url: str):
        self.url = url
        self.ws = None

    async def open(self, ticket: str) -> None:
        raw = base64.urlsafe_b64decode(ticket + "=" * (-len(ticket) % 4))
        self.ws = await _open(self.url, "/api/data", self.PROTOCOL)
        await self.ws.send(b"\x01" + raw)
        answer = await self.ws.recv()
        if isinstance(answer, str) or not answer or answer[0] != 0x81:
            code = answer[1] if isinstance(answer, bytes) and len(answer) > 1 else 0
            raise RexError({"message": f"data connection refused, reason 0x{code:02x}", "code": "rejected"})

    async def send_all(self, chunks) -> None:
        """chunks: an async iterator of bytes. Waits for the server's close."""
        # Do not wait for a first frame from the server: that wait cost 10 seconds on each upload.
        async for chunk in chunks:
            for i in range(0, len(chunk), self.CHUNK):
                await self.ws.send(chunk[i:i + self.CHUNK])
        await self.ws.send(b"")
        try:
            async for _ in self.ws:
                pass
        except websockets.ConnectionClosed:
            pass
        if self.ws.close_code not in (1000, None):
            raise RexError({"message": f"upload ended with code {self.ws.close_code}: {self.ws.close_reason}", "code": "failed"})

    async def receive(self):
        """Yields the bytes of a download. Raises if the stream does not end with 1000."""
        try:
            async for data in self.ws:
                if isinstance(data, bytes) and data:
                    yield data
        except websockets.ConnectionClosed:
            pass
        if self.ws.close_code not in (1000, None):
            raise RexError({"message": f"download ended with code {self.ws.close_code}: {self.ws.close_reason}", "code": "failed"})

    async def close(self) -> None:
        if self.ws is not None:
            await self.ws.close()
