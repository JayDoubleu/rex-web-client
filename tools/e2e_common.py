"""Shared settings for the end-to-end tests. They talk to a running bridge, as a browser does.

  E2E_URL     the bridge (default http://127.0.0.1:8765)
  E2E_SERVER  the Rex server for the test session (default: the first server that is online)
  E2E_LOGIN   a Tailscale login to send as Tailscale-User-Login. Leave it empty for a bridge in --dev mode.

The easiest target is the demo bridge: tools/demo/setup.sh, then E2E_URL=http://127.0.0.1:8790.
The tests make a session, and delete it at the end.
"""
import json
import os

import websockets

URL = os.environ.get("E2E_URL", "http://127.0.0.1:8765").rstrip("/")
SERVER = os.environ.get("E2E_SERVER", "")
LOGIN = os.environ.get("E2E_LOGIN", "")


async def connect():
    headers = {"Tailscale-User-Login": LOGIN} if LOGIN else {}
    ws = await websockets.connect(URL.replace("http", "ws", 1) + "/ws", origin=URL, additional_headers=headers,
                                  max_size=8 << 20)
    await ws.send(json.dumps({"op": "hello"}))
    return ws


def pick_server(trees: dict) -> str:
    if SERVER:
        return SERVER
    online = [name for name, t in trees.items() if t.get("state") == "online"]
    if not online:
        raise SystemExit("no Rex server is online on the bridge")
    return online[0]
