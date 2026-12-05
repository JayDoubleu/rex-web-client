"""Test that two browser connections can show the same block at the same time (one shared Rex stream).
It makes a session (web-shared) and deletes it at the end. Settings: see e2e_common.py."""
import asyncio
import json

from e2e_common import connect, pick_server


async def browser():
    return await connect()


async def until(ws, pred, t=10):
    out = b""
    end = asyncio.get_running_loop().time() + t
    while True:
        m = await asyncio.wait_for(ws.recv(), max(0.1, end - asyncio.get_running_loop().time()))
        if isinstance(m, bytes):
            out += m.split(b"\n", 1)[1]
            m = {"op": "output", "data": out}
        else:
            m = json.loads(m)
        if m.get("op") == "term_error":
            print("  error:", m)
        if pred(m):
            return m


async def main():
    a, b = await browser(), await browser()
    trees = {}
    welcome = await until(a, lambda m: m.get("op") == "welcome")
    await until(a, lambda m: (m.get("op") == "tree" and trees.setdefault(m["server"], m) is not None
                              and all(s in trees for s in welcome["servers"])))
    srv = pick_server(trees)
    await a.send(json.dumps({"op": "call", "id": 1, "server": srv, "method": "session.create",
                             "payload": {"label": "web-shared", "initial_windows": [{"layout": {"block": {"flavor": "com.superlogical.terminal.shell"}}}]}}))
    r = await until(a, lambda m: m.get("op") == "result" and m["id"] == 1)
    sid, bid = r["result"]["session_id"], r["result"]["initial_windows"][0]["block_ids"][0] if "block_ids" in r["result"]["initial_windows"][0] else None
    if bid is None:
        await a.send(json.dumps({"op": "call", "id": 2, "server": srv, "method": "session.list_blocks", "payload": {"session_id": sid}}))
        bid = (await until(a, lambda m: m.get("op") == "result" and m["id"] == 2))["result"]["blocks"][0]["block_id"]
    for ws in (a, b):
        await ws.send(json.dumps({"op": "open", "term": "x", "server": srv, "session_id": sid, "block_id": bid}))
    ia = await until(a, lambda m: m.get("op") == "term_init")
    ib = await until(b, lambda m: m.get("op") == "term_init")
    print("both got term_init:", ia["cols"], ib["cols"])
    await asyncio.sleep(2)  # give the shell time to show its prompt
    await a.send(json.dumps({"op": "input", "term": "x", "data": "echo shared-$((6*7))\r"}))
    oa = await until(a, lambda m: m.get("op") == "output" and b"shared-42" in m["data"])
    ob = await until(b, lambda m: m.get("op") == "output" and b"shared-42" in m["data"])
    print("both got the output:", bool(oa) and bool(ob))
    await a.send(json.dumps({"op": "close", "term": "x"}))
    await asyncio.sleep(0.5)
    await a.send(json.dumps({"op": "input", "term": "x", "data": ""}))
    await b.send(json.dumps({"op": "input", "term": "x", "data": "echo still-$((1+1))\r"}))
    await until(b, lambda m: m.get("op") == "output" and b"still-2" in m["data"])
    print("b still live after a closed its pane: True")
    await a.send(json.dumps({"op": "call", "id": 3, "server": srv, "method": "session.destroy", "payload": {"session_id": sid}}))
    print("destroy:", (await until(a, lambda m: m.get("op") == "result" and m["id"] == 3))["ok"])


asyncio.run(main())
