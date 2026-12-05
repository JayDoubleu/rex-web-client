"""rex-web: a web UI that manages Rex sessions on several Rex servers.

The bridge keeps one control connection to each Rex server, sends each browser a tree of
sessions, windows and blocks, and streams terminals to the browser (xterm.js).

Listen only on 127.0.0.1 and publish with `tailscale serve`. The bridge then accepts only the
Tailscale logins in REXWEB_ALLOWED_LOGINS (from the Tailscale-User-Login header that
`tailscale serve` sets).
"""

from __future__ import annotations

import argparse
import re
import asyncio
import shutil
import json
import logging
import os
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

import urllib.parse
import uuid

from .auth import Auth
from .forward import Forwards, parse_slots
from .rex import BytesStream, Control, RexError, TerminalStream

log = logging.getLogger("rexweb")
STATIC = Path(__file__).parent / "static"

# The control API methods that the browser may call through {"op": "call"}.
ALLOWED_METHODS = {
    "server.status", "server.version", "block_creator.list", "client.list",
    "session.list", "session.view", "session.list_blocks", "session.list_clients",
    "session.create", "session.destroy", "session.set_label", "session.move",
    "session.new_window", "session.close_window", "session.set_window_label", "session.focus_window",
    "session.move_window", "session.new_split", "session.set_block_label", "session.focus_block",
    "session.zoom_block", "session.swap_blocks", "session.resize_pane", "block.close",
    "session.focus_direction", "session.new_layer", "session.float_block", "session.close_layer",
    "session.resize_layer", "session.set_layer_state", "session.raise_layer", "session.transfer_window",
    "session.move_block", "com.superlogical.terminal.clipboard_read", "com.superlogical.terminal.ports",
    "client.keymap", "client.action", "client.undo_close", "session.move_window",
    "server.config_reload", "server.pairing.open", "server.pairing.confirm", "server.pairing.reject",
    "server.pairing.close", "server.pairing.remove", "hosts.list",
    "com.superlogical.terminal.program_resume_records",
}


def check_call(method: str, payload: dict) -> None:
    """Extra rules for methods that can run many things."""
    if method == "client.action":
        action = str(payload.get("action", ""))
        # Lua actions have no dot. Block actions (com.superlogical....) have fixed arguments, and a call with
        # args would run a block method by name, which the browser must not do through this method.
        if "." in action and payload.get("args") is not None:
            raise PermissionError("block methods cannot be called through client.action")
        if payload.get("server") or payload.get("servers"):
            raise PermissionError("client.action with other servers is not allowed")

# Terminal events that the browser shows (see `session.describe_block` and the Rex events reference).
FORWARDED_EVENTS = {"bell", "desktop_notification", "clipboard_written", "progress_report", "ports_changed",
                    "program_status_changed", "program_status_removed"}
# Events that change nothing in the tree, so they do not start a refresh.
QUIET_EVENTS = {"bell", "desktop_notification", "clipboard_written", "progress_report", "selection_copied",
                "url_clicked", "program_status_changed", "program_status_removed", "size_changed"}

SERVER_NAME = re.compile(r"[A-Za-z0-9._-]{1,32}")
URL_HTTPS = re.compile(r"https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?")

VT_ARGS = {
    "format": "vt", "extra_cursor": True, "extra_modes": True, "extra_style": True,
    "extra_scrolling_region": True, "extra_charsets": True, "extra_keyboard": True,
}


class ServerLink:
    """One Rex server: a control connection that reconnects, and its session tree."""

    def __init__(self, hub: "Hub", name: str, url: str):
        self.hub, self.name, self.url = hub, name, url
        self.ctl: Control | None = None
        self.state, self.error = "connecting", ""
        self.sessions: list[dict] = []
        self.ready = False
        self.attached: set[str] = set()
        self.streams: dict[str, "BlockStream"] = {}
        self._refresh: asyncio.Task | None = None
        self._dirty = asyncio.Event()

    def summary(self) -> dict:
        # ready: the sessions are loaded since the last connect. Until then the browser must not
        # take a missing window as closed.
        return {"op": "tree", "server": self.name, "url": self.url, "state": self.state,
                "ready": self.state == "online" and self.ready, "error": self.error, "sessions": self.sessions}

    def start(self) -> None:
        self.task = asyncio.create_task(self.run())

    async def stop(self) -> None:
        if getattr(self, "task", None):
            self.task.cancel()
        for st in list(self.streams.values()):
            await st.close()
        if self.ctl:
            await self.ctl.close()

    async def run(self) -> None:
        delay = 1
        while True:
            try:
                self.ready = False
                self.ctl = Control(self.url, self._on_event)
                await self.ctl.connect()
                self.attached.clear()
                await self.ctl.call("session.attach_all", {"event_scope": "all"})
                self.state, self.error, delay = "online", "", 1
                self._dirty.set()
                self._refresh = asyncio.create_task(self._refresher())
                await self.ctl.closed.wait()
                raise ConnectionError("connection lost")
            except Exception as e:  # reconnect on any failure
                self.state, self.error = "offline", str(e) or type(e).__name__
                log.warning("%s: %s", self.name, self.error)
            finally:
                if self._refresh:
                    self._refresh.cancel()
                    self._refresh = None
            await self.hub.broadcast(self.summary())
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    async def _on_event(self, payload: dict) -> None:
        """Refresh the tree on session changes. Send some terminal events to the browsers as they are."""
        inner = payload.get("payload") or {}
        ev = inner.get("event") or {}
        if ev.get("type") == "block_event":
            be = ev.get("payload") or {}
            name = be.get("name")
            if name in FORWARDED_EVENTS:
                await self.hub.broadcast({"op": "block_event", "server": self.name, "session_id": inner.get("session_id"),
                                          "block_id": be.get("block_id"), "name": name, "payload": be.get("payload") or {}})
            if name in QUIET_EVENTS:
                return
        self._dirty.set()

    async def _refresher(self) -> None:
        while True:
            await self._dirty.wait()
            await asyncio.sleep(0.25)  # collect a burst of events into one refresh
            self._dirty.clear()
            try:
                listed = await self.ctl.call("session.list")
                views = []
                for s in listed.get("sessions", []):
                    try:
                        view = await self.ctl.call("session.view", {"session_id": s["session_id"]})
                        listed_blocks = await self.ctl.call("session.list_blocks", {"session_id": s["session_id"]})
                        view["detached"] = [b for b in listed_blocks.get("blocks", []) if b.get("placement") != "placed"]
                        try:
                            cl = await self.ctl.call("session.list_clients", {"session_id": s["session_id"]})
                            view["clients"] = [{"id": c.get("client_id"), "connected": c.get("connection_state") == "connected",
                                                "principal": (c.get("principal") or {}).get("display", ""), **(c.get("info") or {})}
                                               for c in cl.get("clients", []) if c.get("client_id") != self.ctl.client_id]
                        except RexError:
                            view["clients"] = []
                        views.append(view)
                    except RexError as e:
                        views.append({"session_id": s["session_id"], "label": s.get("label"), "windows": [], "error": str(e)})
                await asyncio.gather(*(self._describe(v["session_id"], b)
                                       for v in views for w in v.get("windows", [])
                                       for layer in w.get("layers", []) for b in layer.get("blocks", [])),
                                     *(self._describe(v["session_id"], b) for v in views for b in v.get("detached", [])))
                self.sessions = views
                self.ready = True
                await self.hub.broadcast(self.summary())
            except Exception as e:
                log.warning("%s: refresh failed: %s", self.name, e)

    async def _describe(self, session_id: str, block: dict) -> None:
        """Add the terminal title, the foreground program and its folder to a terminal block."""
        if not str(block.get("creator_name", "")).startswith("com.superlogical.terminal"):
            return
        base = {"session_id": session_id, "block_id": block["block_id"], "args": {}}
        title, proc, status = await asyncio.gather(self.ctl.call("com.superlogical.terminal.title", base),
                                                   self.ctl.call("com.superlogical.terminal.process", base),
                                                   self.ctl.call("com.superlogical.terminal.program_status", base),
                                                   return_exceptions=True)
        info: dict[str, Any] = {}
        if isinstance(title, dict) and title.get("title"):
            info["title"] = title["title"]
        if isinstance(proc, dict):
            fg = proc.get("foreground") or proc.get("child") or {}
            home = proc.get("home") or ""
            cwd = fg.get("cwd") or ""
            info["cwd_full"] = cwd
            if home and (cwd == home or cwd.startswith(home + "/")):
                cwd = "~" + cwd[len(home):]
            info["program"] = fg.get("name") or ""
            info["cwd"] = cwd
            if proc.get("last_exit") is not None and not proc.get("foreground"):
                info["exited"] = True
        if isinstance(status, dict) and status.get("records"):
            info["status"] = status["records"]
        block["info"] = info

    async def ensure_attached(self, session_id: str) -> None:
        if session_id not in self.attached:
            await self.ctl.call("session.attach", {"session_id": session_id})
            self.attached.add(session_id)

    async def call(self, method: str, payload: dict | None = None) -> Any:
        if self.ctl is None or self.state != "online":
            raise ConnectionError(f"{self.name} is {self.state}")
        return await self.ctl.call(method, payload)


class BlockStream:
    """One data stream for one block, shared by every browser pane that shows the block.

    Rex permits one data stream per block for each client, and the bridge is one client.
    A pane that joins reads the screen with terminal.format and then gets the live output.
    """

    def __init__(self, link: ServerLink, session_id: str, block_id: str):
        self.link, self.session_id, self.block_id = link, session_id, block_id
        self.subs: dict["Terminal", bool] = {}  # terminal -> live
        self.meta: dict | None = None
        self.theme: dict | None = None
        self.stream: TerminalStream | None = None
        self.task: asyncio.Task | None = None
        self.first_screen: str | None = None

    async def block_call(self, method: str, args: dict) -> Any:
        return await self.link.call(f"com.superlogical.terminal.{method}",
                                    {"session_id": self.session_id, "block_id": self.block_id, "args": args})

    async def screen(self) -> str:
        res = await self.block_call("format", VT_ARGS)
        content = res.get("content", "")
        blob = res.get("id")
        while blob:
            more = await self.block_call("blob_read", {"id": blob, "offset": len(content.encode()), "max_bytes": 960000})
            data = more.get("data", "")
            if not data:
                break
            content += data
            if more.get("eof", True):
                break
        return content

    def _meta_for(self, t: "Terminal", op: str) -> dict:
        m = self.meta or {}
        return {"op": op, "term": t.term, "cols": m.get("cols"), "rows": m.get("rows"), "owner": m.get("owner"),
                "mine": m.get("owner") is not None and m.get("owner") == self.link.ctl.client_id}

    async def join(self, t: "Terminal") -> None:
        self.subs[t] = False
        if self.task is None:
            self.task = asyncio.create_task(self._run())
        elif self.meta is not None:
            await self._init(t, await self.screen())

    async def _init(self, t: "Terminal", screen: str) -> None:
        if t not in self.subs:
            return
        await t.browser.send({**self._meta_for(t, "term_init"), "screen": screen})
        if self.theme:
            await t.browser.send({"op": "term_theme", "term": t.term, "theme": self.theme})
        self.subs[t] = True

    async def leave(self, t: "Terminal") -> None:
        self.subs.pop(t, None)
        if not self.subs:
            await self.close()

    async def close(self) -> None:
        if self.link.streams.get(self.block_id) is self:
            del self.link.streams[self.block_id]
        if self.task:
            self.task.cancel()
        if self.stream:
            await self.stream.close()

    async def _each(self, fn) -> None:
        for t, live in list(self.subs.items()):
            if live:
                try:
                    await fn(t)
                except Exception:
                    pass

    async def _run(self) -> None:
        try:
            await self.link.ensure_attached(self.session_id)
            # Read the screen first, then open the stream and skip its Ghostty snapshot.
            # Output in the short gap between the two can be lost; "resync" reads it again.
            screen = await self.screen()
            ticket = await self.link.call("data.connect", {
                "session_id": self.session_id, "block_id": self.block_id,
                "data_ref_id": "terminal", "subprotocol": "rex.data.terminal.v1"})
            self.stream = TerminalStream(self.link.url)
            await self.stream.open(ticket["ticket"])
            async for kind, value in self.stream.chunks():
                if kind == "output":
                    await self._each(lambda t: t.browser.send_output(t.term, value))
                elif kind == "message":
                    typ = value.get("type")
                    if typ == "resize":
                        first = self.meta is None
                        self.meta = value
                        await self._each(lambda t: t.browser.send(self._meta_for(t, "term_meta")))
                        if first:
                            for t, live in list(self.subs.items()):
                                if not live:
                                    await self._init(t, screen)
                    elif typ == "theme":
                        self.theme = value
                        await self._each(lambda t: t.browser.send({"op": "term_theme", "term": t.term, "theme": value}))
                    elif typ == "child_exited":
                        await self._each(lambda t: t.browser.send({"op": "term_exit", "term": t.term, "code": value.get("exit_code")}))
                elif kind == "closed":
                    for t in list(self.subs):
                        await t.browser.send({"op": "term_closed", "term": t.term, "code": value})
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.warning("terminal %s: %s", self.block_id, e)
            for t in list(self.subs):
                await t.browser.send({"op": "term_error", "term": t.term, "error": str(e)})
        finally:
            if self.link.streams.get(self.block_id) is self:
                del self.link.streams[self.block_id]


class Terminal:
    """One block shown in one browser pane."""

    def __init__(self, browser: "Browser", term: str, link: ServerLink, session_id: str, block_id: str):
        self.browser, self.term, self.link = browser, term, link
        self.session_id, self.block_id = session_id, block_id
        self.shared: BlockStream | None = None
        self.input: asyncio.Queue[str] = asyncio.Queue()
        self.writer: asyncio.Task | None = None

    def start(self) -> None:
        self.shared = self.link.streams.get(self.block_id)
        if self.shared is None:
            self.shared = self.link.streams[self.block_id] = BlockStream(self.link, self.session_id, self.block_id)
        asyncio.create_task(self._join())
        self.writer = asyncio.create_task(self._write_loop())

    async def _join(self) -> None:
        try:
            await self.shared.join(self)
        except Exception as e:
            await self.browser.send({"op": "term_error", "term": self.term, "error": str(e)})

    async def _write_loop(self) -> None:
        # Rex runs block methods concurrently, so keep one write in flight to keep the order.
        while True:
            data = await self.input.get()
            while not self.input.empty() and len(data) < 32768:
                data += self.input.get_nowait()
            try:
                await self.shared.block_call("write", {"data": data})
            except Exception as e:
                await self.browser.send({"op": "term_error", "term": self.term, "error": f"input: {e}"})

    async def resize(self, cols: int, rows: int, take: bool) -> None:
        if take:
            await self.link.call("session.own_block", {"session_id": self.session_id,
                                                       "block_ids": [self.block_id], "mode": "take"})
        await self.shared.block_call("resize", {"columns": int(cols), "rows": int(rows)})

    async def stop(self) -> None:
        if self.writer:
            self.writer.cancel()
        if self.shared:
            await self.shared.leave(self)


class Browser:
    """One browser WebSocket."""

    def __init__(self, hub: "Hub", ws: web.WebSocketResponse, login: str, host: str = ""):
        self.hub, self.ws, self.login, self.host = hub, ws, login, host
        self.terms: dict[str, Terminal] = {}
        self.lock = asyncio.Lock()

    async def send(self, msg: dict) -> None:
        if self.ws.closed:
            return
        async with self.lock:
            await self.ws.send_str(json.dumps(msg))

    async def send_output(self, term: str, data: bytes) -> None:
        if self.ws.closed:
            return
        async with self.lock:
            await self.ws.send_bytes(term.encode() + b"\n" + data)

    async def handle(self, msg: dict) -> None:
        op = msg.get("op")
        if op == "hello":
            await self.send({"op": "welcome", "login": self.login, "servers": [s.name for s in self.hub.links.values()]})
            for link in self.hub.links.values():
                await self.send(link.summary())
            await self.send({"op": "forwards", "list": self.hub.forwards.list(self.host)})
        elif op == "forward_open":
            rid = msg.get("id")
            try:
                f = await self.hub.forwards.open(self.hub.link(msg.get("server")), msg["session_id"],
                                                 str(msg.get("host") or "127.0.0.1"), int(msg["port"]))
                await self.send({"op": "result", "id": rid, "ok": True, "result": {**f.info(), "url": self.hub.forwards.url(self.host, f.slot)}})
                await self.hub.broadcast_forwards()
            except Exception as e:
                await self.send({"op": "result", "id": rid, "ok": False, "error": str(e)})
        elif op in ("server_add", "server_remove", "server_discover"):
            rid = msg.get("id")
            try:
                if op == "server_add":
                    await self.hub.add_server(str(msg.get("name", "")).strip(), str(msg.get("url", "")).strip())
                    result = {}
                elif op == "server_remove":
                    await self.hub.remove_server(str(msg.get("name", "")))
                    result = {}
                else:
                    result = {"servers": await self.hub.discover()}
                await self.send({"op": "result", "id": rid, "ok": True, "result": result})
            except Exception as e:
                await self.send({"op": "result", "id": rid, "ok": False, "error": str(e)})
        elif op == "forward_close":
            await self.hub.forwards.close(int(msg.get("slot", 0)))
            await self.hub.broadcast_forwards()
        elif op == "call":
            rid = msg.get("id")
            try:
                method = msg.get("method")
                if method not in ALLOWED_METHODS:
                    raise PermissionError(f"method {method} is not allowed")
                check_call(method, msg.get("payload") or {})
                link = self.hub.link(msg.get("server"))
                result = await link.call(method, msg.get("payload") or {})
                link._dirty.set()
                await self.send({"op": "result", "id": rid, "ok": True, "result": result})
            except Exception as e:
                await self.send({"op": "result", "id": rid, "ok": False, "error": str(e)})
        elif op == "open":
            term = str(msg["term"])
            await self.close_term(term)
            t = Terminal(self, term, self.hub.link(msg.get("server")), msg["session_id"], msg["block_id"])
            self.terms[term] = t
            t.start()
        elif op == "input":
            t = self.terms.get(str(msg.get("term")))
            if t:
                t.input.put_nowait(str(msg.get("data", "")))
        elif op == "resize":
            t = self.terms.get(str(msg.get("term")))
            if t:
                try:
                    await t.resize(msg["cols"], msg["rows"], bool(msg.get("take")))
                except Exception as e:
                    await self.send({"op": "term_error", "term": t.term, "error": f"resize: {e}"})
        elif op == "close":
            await self.close_term(str(msg.get("term")))

    async def close_term(self, term: str) -> None:
        t = self.terms.pop(term, None)
        if t:
            await t.stop()

    async def close(self) -> None:
        for term in list(self.terms):
            await self.close_term(term)


LOOPBACK = ("127.0.0.1", "localhost", "[::1]")


def host_name(host: str) -> str:
    """The name part of a Host header, or "" if the header is not a plain name or address with an optional port."""
    m = re.fullmatch(r"(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::[0-9]{1,5})?", host.lower())
    return m.group(1) if m else ""


class Hub:
    def __init__(self, servers: dict[str, str], allowed: set[str], dev: bool, slots: list[int] | None = None,
                 public_host: str = "", servers_file: Path | None = None, auth: Auth | None = None):
        self.links = {name: ServerLink(self, name, url) for name, url in servers.items()}
        self.servers_file = servers_file
        self.auth = auth or Auth(Path(os.path.expanduser("~/.local/state/rex-web")), "tailscale")
        self.forwards = Forwards(self, slots or [], public_host)
        self.browsers: set[Browser] = set()
        self.allowed, self.dev = allowed, dev
        extra = {h.strip().lower() for h in os.environ.get("REXWEB_ALLOWED_HOSTS", "").split(",") if h.strip()}
        self.hosts = extra | ({public_host.lower()} if public_host else set())

    def host_ok(self, host: str) -> bool:
        """The Host header must name this bridge: a loopback name, a tailnet name, or a configured name.
        This stops DNS rebinding: a web page whose name resolves to 127.0.0.1 cannot reach the bridge."""
        name = host_name(host)
        return bool(name) and (name in LOOPBACK or name.endswith(".ts.net") or name in self.hosts)

    def link(self, name: str) -> ServerLink:
        if name not in self.links:
            raise KeyError(f"unknown server {name}")
        return self.links[name]

    def save_servers(self) -> None:
        if not self.servers_file:
            return
        self.servers_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.servers_file.with_suffix(".tmp")
        tmp.write_text(json.dumps([{"name": n, "url": link.url} for n, link in self.links.items()], indent=2) + "\n")
        tmp.replace(self.servers_file)

    async def add_server(self, name: str, url: str) -> None:
        if not SERVER_NAME.fullmatch(name):
            raise ValueError("a server name has 1 to 32 letters, digits, dots, underscores or hyphens")
        if not (url.startswith("unix:/") or URL_HTTPS.fullmatch(url)):
            raise ValueError("the address must be unix:/path/to/server.sock or https://host")
        if name in self.links:
            raise ValueError(f"there is already a server called {name}")
        if any(link.url.rstrip("/") == url.rstrip("/") for link in self.links.values()):
            raise ValueError("that address is already in the list")
        link = self.links[name] = ServerLink(self, name, url.rstrip("/"))
        link.start()
        self.save_servers()
        await self.broadcast_servers()

    async def remove_server(self, name: str) -> None:
        link = self.links.pop(name, None)
        if link is None:
            raise KeyError(f"unknown server {name}")
        for slot, f in list(self.forwards.active.items()):
            if f.link is link:
                await self.forwards.close(slot)
        for b in list(self.browsers):
            for term, t in list(b.terms.items()):
                if t.link is link:
                    await b.close_term(term)
        await link.stop()
        self.save_servers()
        await self.broadcast_servers()

    async def broadcast_servers(self) -> None:
        await self.broadcast({"op": "servers", "servers": list(self.links)})
        await self.broadcast_forwards()

    async def discover(self) -> list[dict]:
        """Rex servers on the tailnet: online peers whose host name starts with rex-, not yet in the list."""
        if not shutil.which("tailscale"):
            raise RuntimeError("this machine has no tailscale command, so rex-web cannot list the tailnet here. "
                               "Find servers works where the bridge runs with the tailscale command (for example the Fly hub). "
                               "Add a server by its address instead.")
        proc = await asyncio.create_subprocess_exec("tailscale", "status", "--json",
                                                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        out, err = await asyncio.wait_for(proc.communicate(), 15)
        if proc.returncode != 0:
            raise RuntimeError(f"tailscale status failed: {err.decode(errors='replace').strip()[:200] or proc.returncode}")
        status = json.loads(out or b"{}")
        known = {link.url.rstrip("/") for link in self.links.values()}
        found = []
        for peer in (status.get("Peer") or {}).values():
            host = peer.get("HostName") or ""
            dns = (peer.get("DNSName") or "").rstrip(".")
            if not host.startswith("rex-") or not dns:
                continue
            url = f"https://{dns}"
            name = host[4:] or host
            found.append({"name": name, "url": url, "online": bool(peer.get("Online")),
                          "known": url in known or name in self.links})
        return sorted(found, key=lambda x: (x["known"], not x["online"], x["name"]))

    async def broadcast_forwards(self) -> None:
        for b in list(self.browsers):
            try:
                await b.send({"op": "forwards", "list": self.forwards.list(b.host)})
            except Exception:
                pass

    async def broadcast(self, msg: dict) -> None:
        for b in list(self.browsers):
            try:
                await b.send(msg)
            except Exception:
                pass

    def login_of(self, request: web.Request) -> str:
        login = request.headers.get("Tailscale-User-Login", "")
        if login and login in self.allowed:
            return login
        # --dev accepts no login only from a loopback name, so a dev bridge that is published by mistake
        # (for example with tailscale serve) does not let other tailnet devices in.
        if self.dev and not login and host_name(request.host) in LOOPBACK:
            return "dev"
        raise web.HTTPForbidden(text="rex-web: this Tailscale login is not allowed\n")


PUBLIC_PATHS = ("/", "/favicon.ico")


@web.middleware
async def security(request: web.Request, handler):
    hub: Hub = request.app["hub"]
    if not hub.host_ok(request.host):
        raise web.HTTPMisdirectedRequest(text="rex-web: unknown host name; add it to REXWEB_ALLOWED_HOSTS\n")
    request["login"] = hub.login_of(request)
    # Passkey sessions: everything except the page shell, its static files and /auth/ needs a session.
    path = request.path
    if not (path in PUBLIC_PATHS or path.startswith("/static/") or path.startswith("/auth/")):
        hub.auth.require(request)
    resp = await handler(request)
    if not isinstance(resp, web.WebSocketResponse):
        resp.headers.setdefault("Content-Security-Policy",
                                "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
                                "connect-src 'self'; frame-ancestors 'none'")
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
    return resp


async def index(request: web.Request) -> web.StreamResponse:
    resp = web.FileResponse(STATIC / "index.html")
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    hub: Hub = request.app["hub"]
    origin = request.headers.get("Origin", "")
    if origin not in (f"https://{request.host}", f"http://{request.host}"):
        raise web.HTTPForbidden(text="rex-web: bad origin\n")
    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=4 << 20)
    await ws.prepare(request)
    browser = Browser(hub, ws, request["login"], request.host)
    hub.browsers.add(browser)
    try:
        async for m in ws:
            if m.type == WSMsgType.TEXT:
                try:
                    msg = json.loads(m.data)
                except ValueError:
                    continue
                asyncio.create_task(browser.handle(msg))
    finally:
        hub.browsers.discard(browser)
        await browser.close()
    return ws


def same_origin(request: web.Request) -> bool:
    origin = request.headers.get("Origin", "")
    return origin in (f"https://{request.host}", f"http://{request.host}")


async def upload(request: web.Request) -> web.Response:
    """POST /api/upload?server=&session=&block=&name=&size=[&batch=&index=&count=]. The body is the file.
    The file goes to the terminal's machine, and the terminal types its path (with the batch, all paths)."""
    if not same_origin(request) or request.headers.get("X-Rex-Web") != "1":
        raise web.HTTPForbidden(text="rex-web: bad origin\n")
    hub: Hub = request.app["hub"]
    q = request.query
    link = hub.link(q.get("server", ""))
    args = {"ref": f"upload:{uuid.uuid4()}", "name": q["name"], "size": int(q["size"])}
    if q.get("batch"):
        args.update(batch=q["batch"], index=int(q.get("index", 0)), count=int(q.get("count", 1)))
    try:
        res = await link.call("com.superlogical.terminal.upload_begin",
                              {"session_id": q["session"], "block_id": q["block"], "args": args})
        stream = BytesStream(link.url)
        await stream.open(res["ticket"])

        async def body():
            async for chunk in request.content.iter_chunked(BytesStream.CHUNK):
                yield chunk

        await stream.send_all(body())
    except Exception as e:
        log.warning("upload %s: %s", q.get("name"), e)
        return web.json_response({"ok": False, "error": str(e)}, status=502)
    return web.json_response({"ok": True})


async def download(request: web.Request) -> web.StreamResponse:
    """GET /api/download?server=&session=&block=&path=. A relative path is relative to the pane's folder."""
    # A browser sends Sec-Fetch-Site with every request; a request without it is refused too.
    if request.headers.get("Sec-Fetch-Site", "") not in ("same-origin", "none"):
        raise web.HTTPForbidden(text="rex-web: bad origin\n")
    hub: Hub = request.app["hub"]
    q = request.query
    link = hub.link(q.get("server", ""))
    try:
        res = await link.call("com.superlogical.terminal.download_begin", {
            "session_id": q["session"], "block_id": q["block"],
            "args": {"ref": f"download:{uuid.uuid4()}", "path": q["path"]}})
        stream = BytesStream(link.url)
        await stream.open(res["ticket"])
    except Exception as e:
        raise web.HTTPBadGateway(text=f"rex-web: {e}\n")
    name = res.get("name") or "download"
    resp = web.StreamResponse(headers={
        "Content-Type": "application/octet-stream",
        "Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}",
        "Cache-Control": "no-store"})
    if res.get("size") is not None:
        resp.content_length = int(res["size"])
    await resp.prepare(request)
    try:
        async for chunk in stream.receive():
            await resp.write(chunk)
    finally:
        await stream.close()
    await resp.write_eof()
    return resp


def parse_servers(text: str) -> dict[str, str]:
    out = {}
    for part in text.split(","):
        part = part.strip()
        if part:
            name, _, url = part.partition("=")
            out[name.strip()] = url.strip()
    return out


async def start_links(app: web.Application) -> None:
    hub: Hub = app["hub"]
    for link in hub.links.values():
        link.start()


async def stop_links(app: web.Application) -> None:
    await app["hub"].forwards.close_all()
    for link in list(app["hub"].links.values()):
        await link.stop()


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--host", default=os.environ.get("REXWEB_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("REXWEB_PORT", "8765")))
    p.add_argument("--dev", action="store_true", help="accept requests without a Tailscale login (127.0.0.1 only)")
    p.add_argument("command", nargs="?", default="serve", choices=["serve", "enroll"],
                   help="serve (the default), or enroll: print a one-time code to add a passkey")
    a = p.parse_args()
    data_dir = Path(os.environ.get("REXWEB_DATA", os.path.expanduser("~/.local/state/rex-web")))
    auth = Auth(data_dir, os.environ.get("REXWEB_AUTH", "passkey"), float(os.environ.get("REXWEB_SESSION_HOURS", "12")))
    if a.command == "enroll":
        code = auth.make_enroll_code()
        print(f"Enrolment code: {code}\nIt works once, for 10 minutes. Enter it in rex-web under 'Add a passkey'.")
        return
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    # The list that the page edits is in servers.json. Without it, REXWEB_SERVERS gives the first list.
    servers_file = Path(os.environ.get("REXWEB_SERVERS_FILE", os.path.expanduser("~/.config/rex-web/servers.json")))
    log.info("sign-in: %s (data in %s)", auth.mode, data_dir)
    if servers_file.exists():
        servers = {x["name"]: x["url"] for x in json.loads(servers_file.read_text())}
    else:
        servers = parse_servers(os.environ.get("REXWEB_SERVERS", f"local=unix:/run/user/{os.getuid()}/rex/server.sock"))
    allowed = {x.strip() for x in os.environ.get("REXWEB_ALLOWED_LOGINS", "").split(",") if x.strip()}
    if a.dev and a.host != "127.0.0.1":
        raise SystemExit("--dev is only for 127.0.0.1")
    if not allowed and not a.dev:
        raise SystemExit("set REXWEB_ALLOWED_LOGINS (the Tailscale logins that may use rex-web), or use --dev")
    app = web.Application(middlewares=[security], client_max_size=1 << 20)
    slots = parse_slots(os.environ.get("REXWEB_FORWARD_SLOTS", "8401-8404"))
    app["hub"] = Hub(servers, allowed, a.dev, slots, os.environ.get("REXWEB_PUBLIC_HOST", ""), servers_file, auth)
    auth.routes(app)
    app.router.add_get("/", index)
    app.router.add_get("/ws", ws_handler)
    app.router.add_post("/api/upload", upload)
    app.router.add_get("/api/download", download)
    app.router.add_static("/static/", STATIC, show_index=False)
    app.on_startup.append(start_links)
    app.on_cleanup.append(stop_links)
    web.run_app(app, host=a.host, port=a.port, print=lambda *_: log.info("listening on %s:%s", a.host, a.port))


if __name__ == "__main__":
    main()
