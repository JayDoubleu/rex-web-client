"""End-to-end test of a running bridge: the server trees, a new session, typing and output, Take control,
and a refused method. It deletes its session (web-e2e) at the end. Settings: see e2e_common.py."""
import asyncio
import json

from e2e_common import connect, pick_server


async def main():
    ws = await connect()
    trees, results, out, init, servers = {}, {}, b"", None, None

    async def pump(until, t=10):
        nonlocal out, init, servers
        end = asyncio.get_running_loop().time() + t
        while not until():
            m = await asyncio.wait_for(ws.recv(), max(0.1, end - asyncio.get_running_loop().time()))
            if isinstance(m, bytes):
                out += m.split(b"\n", 1)[1]
                continue
            m = json.loads(m)
            if m["op"] == "welcome":
                servers = m["servers"]
            elif m["op"] == "tree":
                trees[m["server"]] = m
            elif m["op"] == "result":
                results[m["id"]] = m
            elif m["op"] == "term_init":
                init = m
            elif m["op"].startswith("term_"):
                print("  ", m)

    await pump(lambda: servers is not None and all(s in trees and trees[s]["state"] != "connecting" for s in servers))
    for name, t in trees.items():
        print("tree", name, t["state"], len(t.get("sessions") or []), "sessions")
    srv = pick_server(trees)
    print("test server:", srv)
    def call(i, method, payload):
        return ws.send(json.dumps({"op": "call", "id": i, "server": srv, "method": method, "payload": payload}))
    await call(1, "session.create", {"label": "web-e2e", "initial_windows": [{"layout": {"block": {"flavor": "com.superlogical.terminal.shell"}}}]})
    await pump(lambda: 1 in results)
    print("create", results[1]["ok"])
    sid = results[1]["result"]["session_id"]
    await call(2, "session.list_blocks", {"session_id": sid})
    await pump(lambda: 2 in results)
    bid = results[2]["result"]["blocks"][0]["block_id"]
    await ws.send(json.dumps({"op": "open", "term": "t1", "server": srv, "session_id": sid, "block_id": bid}))
    await pump(lambda: init is not None)
    print("init", init["cols"], init["rows"], "screen bytes", len(init["screen"]))
    await asyncio.sleep(2)  # give the shell time to show its prompt
    await ws.send(json.dumps({"op": "input", "term": "t1", "data": "echo rexweb-$((40+2))\r"}))
    await pump(lambda: b"rexweb-42" in out)
    print("output ok:", b"rexweb-42" in out)
    await ws.send(json.dumps({"op": "resize", "term": "t1", "cols": 100, "rows": 30, "take": True}))
    await asyncio.sleep(1.5)
    await pump(lambda: True, 0.5)
    await call(3, "session.destroy", {"session_id": sid})
    await pump(lambda: 3 in results)
    print("destroy", results[3]["ok"])
    await call(4, "server.stop", {})
    await pump(lambda: 4 in results)
    print("refused method:", not results[4]["ok"], results[4].get("error"))


asyncio.run(main())
