"use strict";
// Rex Web: the browser side. One WebSocket to the bridge carries JSON messages and,
// in binary frames, terminal output as "<term id>\n<bytes>".
// A tab shows one Rex window. Each block in the window's tiled layout is a pane with its own terminal.

const $ = (id) => document.getElementById(id);
const SHELL = "com.superlogical.terminal.shell";
const DEFAULT_SETTINGS = {
  theme: "system", fontSize: 14, copyOnSelect: true, pasteImages: true, screenReader: false, autoTake: true, cursorStyle: "block", cursorBlink: true, bellSound: false, keybar: "auto", glass: true, notifyStatus: true, compactImages: true,
  fontFamily: 'ui-monospace, "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
};
let settings = { ...DEFAULT_SETTINGS };
try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem("rexweb.settings") || "{}") }; } catch (e) { /* defaults */ }
let BASE_FONT = settings.fontSize;
const DEFAULT_WINDOW_LABEL = /^Window [0-9a-f]{8}$/;
const DEFAULT_BLOCK_LABELS = new Set(["", "shell", "block", "terminal"]);

const state = {
  ws: null, servers: new Map(), order: [], tabs: new Map(), terms: new Map(), active: null,
  calls: new Map(), nextCall: 1, nextId: 1, retry: 1000, bells: new Set(), ports: new Map(), forwards: [],
};

// ---------- look: icons, app tiles, paths ----------
// Line icons on a 24 px grid, drawn with the current text colour.
const ICONS = {
  sidebar: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M9.5 4.5v15"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.4v.4M12 16.8h.01"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<path d="M6 12h.01M12 12h.01M18 12h.01"/>',
  "split-r": '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 4.5v15"/>',
  "split-d": '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 12h17"/>',
  zoom: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
  float: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  minimise: '<path d="M6 12h12"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14"/>',
  x: '<path d="m7 7 10 10M17 7 7 17"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v5h-5"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/>',
  terminal: '<path d="m6 8 4 4-4 4M12.5 16.5H18"/>',
  asterisk: '<path d="M12 3.5v17M4.6 7.75l14.8 8.5M4.6 16.25l14.8-8.5"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  branch: '<circle cx="7" cy="6" r="2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="8" r="2"/><path d="M7 8v8M17 10c0 4-6 3-9.2 6.4"/>',
  port: '<path d="M7 17 17 7M9 7h8v8"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  move: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  place: '<path d="M12 3.5v10M8 9.5l4 4 4-4"/><rect x="4" y="16.5" width="16" height="4" rx="1.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/>',
};
function icon(name, cls) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `ic${cls ? " " + cls : ""}`);
  svg.innerHTML = ICONS[name] || ICONS.terminal;
  return svg;
}
for (const el of document.querySelectorAll("[data-icon]")) el.prepend(icon(el.dataset.icon));

// A small coloured tile for the program in a block, as the Rex apps show it.
const APPS = [
  [/^claude/i, "#d97757", "asterisk"], [/^codex/i, "#1f1f1f", "terminal"], [/^gemini/i, "#4f7cff", "G"],
  [/^(n?vim?|vi|hx|helix|nano|micro|emacs)$/i, "#3f9a56", null], [/^(git|lazygit|tig|gitui)$/i, "#e5683f", "branch"],
  [/^(h?top|btop|glances|nvtop|bottom|btm)$/i, "#e0474c", "pulse"], [/^(docker|podman|lazydocker)$/i, "#2496ed", "D"],
  [/^(k9s|kubectl|helm)$/i, "#326ce5", "K"], [/^(ssh|mosh|et)$/i, "#7a5af8", "terminal"],
  [/^(python[0-9.]*|ipython|uv|pytest)$/i, "#3776ab", "Py"], [/^(node|npm|pnpm|yarn|bun|deno|vite|next)$/i, "#5a9e48", null],
  [/^(cargo|rustc)$/i, "#b7410e", "R"], [/^(go)$/i, "#00a7d0", "Go"], [/^(make|just|ninja)$/i, "#8e8e93", "M"],
  [/^(less|man|more|bat)$/i, "#8e8e93", null], [/^(tailscale)$/i, "#5c5c66", "T"],
];
const SHELLS = /^(bash|zsh|fish|sh|dash|ksh|nu|pwsh|tcsh|login)$/i;
const TILE_COLOURS = ["#e5683f", "#e0a62b", "#3f9a56", "#2aa3a0", "#2f7ef0", "#7a5af8", "#c2509f", "#8e8e93"];
// The program in a block. A program that reports its status (OSC 7501) names itself, also when it is idle,
// so that name comes first. Claude Code, for example, has its version number as the process name
// (2.1.337), and a renamed Claude Code session has its own title.
function statusApp(b) {
  for (const r of ((b && b.info) || {}).status || []) {
    const app = r.effective_app || r.app;
    if (app) return app;
  }
  return "";
}
function programOf(b) {
  const i = (b && b.info) || {};
  const app = statusApp(b).toLowerCase();
  if (app) return /^claude/.test(app) ? "claude" : app.replace(/-cli$/, "");
  let prog = (i.program || "").split("/").pop();
  const t = (i.title || "").replace(/^[^\p{L}\p{N}]+/u, "");
  if (/claude code/i.test(t) || /^claude$/i.test(prog)) return "claude";
  if ((!prog || VERSION.test(prog)) && t) prog = t.split(/\s/)[0];
  return prog;
}
const VERSION = /^v?\d+(\.\d+)+$/;
function appTile(b, size) {
  const prog = programOf(b);
  const el = document.createElement("span");
  el.className = `app${size ? " " + size : ""}`;
  let colour, glyph;
  const hit = APPS.find(([re]) => re.test(prog));
  if (hit) { colour = hit[1]; glyph = hit[2] || prog.slice(0, 1).toUpperCase(); }
  else if (!prog || SHELLS.test(prog) || !isTerminal(b)) { el.classList.add("shell"); glyph = "terminal"; }
  else {
    let h = 0; for (const c of prog) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    colour = TILE_COLOURS[h % TILE_COLOURS.length]; glyph = prog.slice(0, 1).toUpperCase();
  }
  if (colour) el.style.background = colour;
  if (ICONS[glyph]) el.append(icon(glyph)); else el.textContent = glyph;
  return el;
}
// A folder as the Rex apps show it: ~ for the home folder, and only the last parts of a long path.
function shortDir(dir) {
  if (!dir) return "";
  let d = dir.replace(/^\/home\/[^/]+(?=\/|$)/, "~").replace(/^\/root(?=\/|$)/, "~").replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
  const parts = d.split("/");
  if (parts.length > 4) d = `…/${parts.slice(-2).join("/")}`;
  return d;
}
function programLabel(app) { return /^claude/i.test(app) ? "Claude Code" : app; }
// [title, folder] for a block: "Claude Code", "~/code/storefront".
function blockParts(b) {
  const i = b.info || {};
  const dir = shortDir(i.cwd_full || i.cwd);
  const l = (b.label || "").trim();
  if (!DEFAULT_BLOCK_LABELS.has(l)) return [l, dir];
  const shell = /^[^@\s]+@[^:\s]+:\s*(.*)$/.exec(i.title || "");
  if (shell) return [i.program || "shell", shortDir(shell[1]) || dir];
  if (i.title) return [i.title.replace(/^[^\p{L}\p{N}]+/u, "") || i.title, dir];
  if (i.program) return [VERSION.test(i.program) && statusApp(b) ? programLabel(statusApp(b)) : i.program, dir];
  return [l || "block", dir];
}

// ---------- connection ----------
function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.binaryType = "arraybuffer";
  state.ws = ws;
  setConn("connecting", "warn");
  ws.onopen = () => {
    state.retry = 1000;
    setConn("connected", "ok");
    send({ op: "hello" });
    for (const p of state.terms.values()) openStream(p);
  };
  ws.onclose = async () => {
    setConn("disconnected", "bad");
    const st = await authStatus();
    if (st && st.mode === "passkey" && !st.authenticated) { showAuth(st); return; }
    for (const [id, c] of state.calls) { c.reject(new Error("disconnected")); state.calls.delete(id); }
    setTimeout(connect, state.retry);
    state.retry = Math.min(state.retry * 2, 15000);
  };
  ws.onmessage = (ev) => {
    if (typeof ev.data !== "string") return onOutput(new Uint8Array(ev.data));
    onMessage(JSON.parse(ev.data));
  };
}

function send(msg) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(msg));
}

function call(server, method, payload) {
  const id = state.nextCall++;
  return new Promise((resolve, reject) => {
    state.calls.set(id, { resolve, reject });
    send({ op: "call", id, server, method, payload });
  });
}

async function act(promise, done) {
  try { const r = await promise; if (done) toast(done); return r; }
  catch (e) { toast(String(e.message || e)); return null; }
}

function setConn(text, cls) { const c = $("conn"); c.textContent = text; c.title = `rex-web: ${text}`; c.className = `conn ${cls}`; }

function onMessage(m) {
  switch (m.op) {
    case "welcome":
      keymaps.clear();
      $("login").textContent = m.login;
      state.order = m.servers;
      break;
    case "tree":
      state.servers.set(m.server, m);
      watchStatus(m);
      if (!state.order.includes(m.server)) state.order.push(m.server);
      renderTree();
      for (const tab of [...state.tabs.values()]) if (tab.server === m.server) syncTab(tab);
      renderTabs(); updateBar();
      afterTree(m);
      break;
    case "result": {
      const c = state.calls.get(m.id);
      if (!c) return;
      state.calls.delete(m.id);
      m.ok ? c.resolve(m.result) : c.reject(new Error(m.error));
      break;
    }
    case "block_event": return blockEvent(m);
    case "forwards": state.forwards = m.list || []; return renderForwards();
    case "servers": {
      state.order = m.servers;
      for (const name of [...state.servers.keys()]) if (!m.servers.includes(name)) state.servers.delete(name);
      for (const tab of [...state.tabs.values()]) if (!m.servers.includes(tab.server)) closeTab(tab.key);
      renderTree();
      if ($("servers-dlg").open) renderServersDialog();
      return;
    }
    case "term_init": return termInit(m);
    case "term_meta": return termMeta(m);
    case "term_theme": return termTheme(m);
    case "term_exit": return paneNote(m.term, `ended (exit ${m.code})`);
    case "term_closed": {
      if (m.code === 4000) return paneNote(m.term, "closed");
      // The stream ended for another reason (a restart, a lost connection). Open it again.
      const p = state.terms.get(m.term);
      if (!p) return;
      p.retries = (p.retries || 0) + 1;
      if (p.retries > 5) return paneNote(m.term, "stream ended, use Resync");
      paneNote(m.term, "reconnecting…");
      setTimeout(() => { if (state.terms.get(m.term) === p) openStream(p); }, 1000 * p.retries);
      return;
    }
    case "term_error": return paneNote(m.term, m.error, true);
  }
}

const decoder = new TextDecoder();
function onOutput(bytes) {
  const nl = bytes.indexOf(10);
  if (nl < 0) return;
  const p = state.terms.get(decoder.decode(bytes.subarray(0, nl)));
  if (p && p.xterm) p.xterm.write(bytes.subarray(nl + 1));
}

// ---------- names ----------
function windowName(win, index) {
  const l = win.label || "";
  return l && !DEFAULT_WINDOW_LABEL.test(l) ? l : `Window ${index + 1}`;
}

function blockName(b) {
  const l = (b.label || "").trim();
  if (!DEFAULT_BLOCK_LABELS.has(l)) return l;
  const i = b.info || {};
  // A shell title such as "user@host:~/src" repeats the user and the host. Show the program and the folder.
  const shell = /^[^@\s]+@[^:\s]+:\s*(.*)$/.exec(i.title || "");
  if (shell) return `${i.program || "shell"} · ${shell[1] || i.cwd || "~"}`;
  if (i.title) return i.title;
  if (i.program && i.cwd) return `${i.program} · ${i.cwd}`;
  if (i.program) return i.program;
  return l || "block";
}

function sessionName(sess) { return sess.label || sess.session_id.slice(-8); }

// ---------- layout ----------
function tiledLayer(win) { return (win.layers || []).find((l) => l.kind === "tiled") || (win.layers || [])[0]; }

function leaves(node, out = []) {
  if (!node) return out;
  if (node.block_id) out.push({ block_id: node.block_id, rect: node.rect });
  if (node.split) { leaves(node.split.before, out); leaves(node.split.after, out); }
  return out;
}

function blocksOf(win) {
  const out = [];
  for (const layer of win.layers || []) for (const b of layer.blocks || []) out.push({ ...b, floating: layer.kind !== "tiled" });
  return out;
}

function findWindow(server, sessionId, windowId) {
  const s = state.servers.get(server);
  for (const sess of (s && s.sessions) || []) {
    if (sess.session_id !== sessionId) continue;
    const wins = sess.windows || [];
    const index = wins.findIndex((w) => w.window_id === windowId);
    if (index >= 0) return { sess, win: wins[index], index };
  }
  return null;
}

function isTerminal(b) { return (b.creator_name || "").startsWith("com.superlogical.terminal"); }

// ---------- tree ----------
function row(cls, parts, acts, onclick, title) {
  const el = document.createElement("div");
  el.className = `node ${cls}`;
  const name = document.createElement("span");
  name.className = "name";
  for (const p of parts) if (p !== "" && p != null) name.append(p);
  el.append(name);
  if (title) el.title = title;
  if (acts && acts.length) {
    const a = document.createElement("span");
    a.className = "acts";
    for (const [label, tip, fn] of acts) {
      const b = document.createElement("button");
      if (ICONS[label]) b.append(icon(label)); else b.textContent = label;
      b.title = tip; b.setAttribute("aria-label", tip);
      b.onclick = (e) => { e.stopPropagation(); fn(); };
      a.append(b);
    }
    el.append(a);
  }
  if (onclick) { el.tabIndex = 0; el.onclick = onclick; el.onkeydown = (e) => { if (e.key === "Enter") onclick(); }; }
  return el;
}

function span(cls, text) { const s = document.createElement("span"); s.className = cls; s.textContent = text; return s; }

// Title and folder of a block, as two spans.
function titleParts(b, label) {
  const [t, dir] = blockParts(b);
  const out = [span("t", label || t)];
  if (dir) out.push(span("dir", dir));
  return out;
}

// Folded servers and sessions. The browser keeps them.
let folded = new Set();
try { folded = new Set(JSON.parse(localStorage.getItem("rexweb.folded") || "[]")); } catch (e) { /* none */ }
function toggleFold(key) {
  if (!folded.delete(key)) folded.add(key);
  try { localStorage.setItem("rexweb.folded", JSON.stringify([...folded])); } catch (e) { /* optional */ }
  renderTree();
}
function chevron(open) { const c = icon("chevron", `chev${open ? " open" : ""}`); return c; }

// Each window is a row with the tile of its main program, its title and folder, and its status on a second line.
function renderTree() {
  const tree = $("tree");
  const scroll = tree.scrollTop;
  tree.replaceChildren();
  const current = state.tabs.get(state.active);
  for (const name of state.order) {
    const s = state.servers.get(name);
    const box = document.createElement("div");
    box.className = "srv";
    const sessions = (s && s.sessions) || [];
    const dot = span(`dot ${s ? s.state : "connecting"}`, "");
    dot.title = s ? s.state : "connecting";
    const srvKey = `s|${name}`, srvOpen = !folded.has(srvKey);
    const srvParts = [chevron(srvOpen), icon("monitor", "srv-ic"), span("t", name), dot];
    if (!srvOpen && sessions.length) srvParts.push(span("right", "")), srvParts[srvParts.length - 1].append(span("count", String(sessions.length)));
    const srvRow = row("server", srvParts,
      [["plus", `New session on ${name}`, () => newSession(name)], ["sliders", `Server tools for ${name}`, () => openServer(name)]],
      () => toggleFold(srvKey), srvOpen ? "Fold this server" : "Unfold this server");
    srvRow.setAttribute("aria-expanded", String(srvOpen));
    dropTarget(srvRow, { kind: "server", server: name });
    box.append(srvRow);
    if (s && s.state !== "online") box.append(span("node err", s.error || s.state));
    for (const sess of srvOpen ? sessions : []) {
      const sessKey = `x|${name}|${sess.session_id}`, sessOpen = !folded.has(sessKey);
      const group = document.createElement("div");
      group.className = `group${sessOpen ? "" : " folded"}`;
      const nWin = (sess.windows || []).length;
      const sessParts = [chevron(sessOpen), span("t", sessionName(sess))];
      const sessRight = span("right", "");
      if (!sessOpen) {
        const st = worstStatus(name, (sess.windows || []).flatMap(blocksOf));
        if (st) sessRight.append(statusMark(st));
      }
      sessRight.append(span("count", String(nWin)));
      sessParts.push(sessRight);
      const sessRow = row("session", sessParts, [
        ["plus", "New window", () => newWindow(name, sess)],
        ["rename", "Rename session", () => renameSession(name, sess)],
        ["x", "Kill session", () => killSession(name, sess)],
      ]);
      sessRow.tabIndex = 0;
      sessRow.onclick = () => toggleFold(sessKey);
      sessRow.onkeydown = (e) => { if (e.key === "Enter") toggleFold(sessKey); };
      sessRow.title = sessOpen ? "Fold this session" : "Unfold this session";
      sessRow.setAttribute("aria-expanded", String(sessOpen));
      draggable(sessRow, { kind: "session", server: name, session_id: sess.session_id });
      dropTarget(sessRow, { kind: "session", server: name, session_id: sess.session_id });
      group.append(sessRow);
      box.append(group);
      if (!sessOpen) continue;
      // Only terminals: tunnel blocks (forwards, rex cp) are detached too, and the sidebar shows forwards.
      for (const b of (sess.detached || []).filter(isTerminal)) {
        group.append(row("window detached", [appTile(b), ...titleParts(b), span("tag", "detached")], [
          ["place", "Place it beside the focused pane of the active window", () => placeDetached(name, sess, b)],
          ["x", "Close it", () => closeBlock(name, sess, b)],
        ], null, "A detached block keeps running, but it is in no window"));
      }
      (sess.windows || []).forEach((win, index) => {
        const blocks = blocksOf(win);
        const key = tabKey(name, sess.session_id, win.window_id);
        const open = state.tabs.has(key);
        const isCurrent = current && current.key === key;
        const main = (isCurrent && blocks.find((b) => b.block_id === current.focused)) || blocks[0] || {};
        const custom = win.label && !DEFAULT_WINDOW_LABEL.test(win.label) ? win.label : "";
        const parts = [appTile(main), ...titleParts(main, custom)];
        const right = span("right", "");
        if (blocks.some((b) => state.bells.has(`${name}|${b.block_id}`))) right.append(icon("bell", "bellmark"));
        const st = worstStatus(name, blocks);
        if (st && ago(st.updated_at)) right.append(span("ago", ago(st.updated_at)));
        if (blocks.length > 1) right.append(span("count", String(blocks.length)));
        parts.push(right);
        const winRow = row(`window${open ? " open" : ""}${isCurrent ? " current" : ""}`, parts, [
          ["rename", "Rename window", () => renameWindow(name, sess, win)],
          ["move", "Move window to another session", () => moveWindow(name, sess, win)],
          ["x", "Close window", () => closeWindow(name, sess, win)],
        ], () => openWindow(name, sess.session_id, win.window_id),
        `${windowName(win, index)}${blocks.length > 1 ? `, ${blocks.length} panes` : ""}`);
        if (st) winRow.append(statusPill(st));
        draggable(winRow, { kind: "window", server: name, session_id: sess.session_id, window_id: win.window_id });
        dropTarget(winRow, { kind: "window", server: name, session_id: sess.session_id, window_id: win.window_id });
        group.append(winRow);
        // The panes of the open windows, so that a click can select one.
        if (open && blocks.length > 1) {
          for (const b of blocks) {
            const parts2 = [appTile(b, "small"), ...titleParts(b)];
            if (b.floating) parts2.push(span("tag", "floating"));
            if (!isTerminal(b)) parts2.push(span("tag", (b.flavor || "").split(".").pop()));
            const bst = blockStatus(name, b);
            if (bst) parts2.push(statusMark(bst));
            const focused = isCurrent && current.focused === b.block_id;
            group.append(row(`block${focused ? " focused" : ""}`, parts2, [
              ["x", "Close pane", () => closeBlock(name, sess, b)],
            ], () => openWindow(name, sess.session_id, win.window_id, b.block_id)));
          }
        }
      });
    }
    tree.append(box);
  }
  tree.scrollTop = scroll;
}

// ---------- actions ----------
async function newSession(server) {
  const label = await ask("New session", `Label for the new session on ${server} (optional)`, "");
  if (label === null) return;
  const payload = { initial_windows: [{ layout: { block: { flavor: SHELL } } }] };
  if (label.trim()) payload.label = label.trim();
  const r = await act(call(server, "session.create", payload), "Session created");
  if (r && r.initial_windows && r.initial_windows[0]) state.pendingOpen = { server, session_id: r.session_id, window_id: r.initial_windows[0].window_id };
}
// A new shell starts in the folder of the selected pane, when that pane is in the same session.
function shellBlock(server, sessionId, fromBlockId, extra) {
  const options = { ...(extra || {}) };
  const tab = state.tabs.get(state.active);
  const id = fromBlockId || (tab && tab.server === server && tab.session_id === sessionId ? tab.focused : null);
  const b = id && findBlockAny(server, id);
  if (b && b.info && b.info.cwd_full) options.cwd = b.info.cwd_full;
  return { block: Object.keys(options).length ? { flavor: SHELL, options } : { flavor: SHELL } };
}
function findBlockAny(server, blockId) {
  const s = state.servers.get(server);
  for (const sess of (s && s.sessions) || []) {
    for (const win of sess.windows || []) for (const b of blocksOf(win)) if (b.block_id === blockId) return b;
    for (const b of sess.detached || []) if (b.block_id === blockId) return b;
  }
  return null;
}
async function newWindow(server, sess, extra) {
  const r = await act(call(server, "session.new_window", { session_id: sess.session_id, layout: shellBlock(server, sess.session_id, null, extra) }), "Window created");
  if (r && r.window_id) state.pendingOpen = { server, session_id: sess.session_id, window_id: r.window_id };
}
async function renameSession(server, sess) {
  const label = await ask("Rename session", "New label", sess.label || "");
  if (label === null || !label.trim()) return;
  await act(call(server, "session.set_label", { session_id: sess.session_id, label: label.trim() }));
}
async function killSession(server, sess) {
  if (!(await confirmBox("Kill session", `Kill "${sessionName(sess)}" on ${server}? Every program in it ends after about a minute, unless you undo it (Ctrl+Shift+Space, then U).`))) return;
  await act(call(server, "session.destroy", { session_id: sess.session_id, undoable: true }), "Session killed (Leader U to undo)");
}
async function renameWindow(server, sess, win) {
  const label = await ask("Rename window", "New label", DEFAULT_WINDOW_LABEL.test(win.label || "") ? "" : win.label || "");
  if (label === null || !label.trim()) return;
  await act(call(server, "session.set_window_label", { session_id: sess.session_id, window_id: win.window_id, label: label.trim() }));
}
async function closeWindow(server, sess, win) {
  if (!(await confirmBox("Close window", "Close this window? Its programs end after about a minute, unless you undo it (Ctrl+Shift+Space, then U)."))) return;
  await act(call(server, "session.close_window", { session_id: sess.session_id, window_id: win.window_id, undoable: true }), "Window closed (Leader U to undo)");
}
async function moveWindow(server, sess, win) {
  const s = state.servers.get(server);
  const others = ((s && s.sessions) || []).filter((x) => x.session_id !== sess.session_id);
  if (!others.length) return toast(`There is no other session on ${server}`);
  const label = await ask("Move window", `Session to move it to: ${others.map(sessionName).join(", ")}`, sessionName(others[0]));
  if (label === null) return;
  const to = others.find((x) => sessionName(x) === label.trim());
  if (!to) return toast(`No session "${label}" on ${server}`);
  await act(call(server, "session.transfer_window", { session_id: sess.session_id, window_id: win.window_id, to_session_id: to.session_id }), "Window moved");
}
async function placeDetached(server, sess, b) {
  const win = (sess.windows || []).find((w) => w.window_id === sess.active_window_id) || (sess.windows || [])[0];
  if (!win || !win.focused_block_id) return toast("The session has no window to place it in");
  await act(call(server, "session.move_block", { session_id: sess.session_id, block_id: b.block_id,
    anchor_block_id: win.focused_block_id, direction: "horizontal" }), "Block placed");
}
async function split(server, sessionId, blockId, direction, extra) {
  await act(call(server, "session.new_split", {
    session_id: sessionId, anchor_id: blockId, direction, side: "after",
    layout: shellBlock(server, sessionId, blockId, extra),
  }));
}
// The new pane runs a normal shell and types the command, so the pane stays open when the command ends.
async function runCommand(where) {
  const tab = state.tabs.get(state.active);
  const p = tab && tab.panes.get(tab.focused);
  if (!p) return;
  const cmd = await ask(where === "window" ? "Run a command in a new window" : "Run a command in a new pane",
    `Command (it starts in ${(p.block.info && p.block.info.cwd) || "the folder of the pane"})`, "");
  if (!cmd || !cmd.trim()) return;
  const extra = { initial_input: cmd.trim() + "\r" };
  if (where === "window") {
    const f = findWindow(tab.server, tab.session_id, tab.window_id);
    if (f) await newWindow(tab.server, f.sess, extra);
  } else await split(tab.server, tab.session_id, p.block.block_id, "horizontal", extra);
}
async function closeBlock(server, sess, b) {
  if (!(await confirmBox("Close pane", `Close "${blockName(b)}"? Its program ends after about a minute, unless you undo it (Ctrl+Shift+Space, then U).`))) return;
  await act(call(server, "block.close", { session_id: sess.session_id, block_id: b.block_id, undoable: true }), "Pane closed (Leader U to undo)");
}

// ---------- tabs (one per window) ----------
function tabKey(server, sessionId, windowId) { return `${server}|${sessionId}|${windowId}`; }

function openWindow(server, sessionId, windowId, focusBlock) {
  const key = tabKey(server, sessionId, windowId);
  let tab = state.tabs.get(key);
  if (!tab) {
    const el = document.createElement("div");
    el.className = "win";
    $("terms").append(el);
    tab = { key, server, session_id: sessionId, window_id: windowId, el, panes: new Map(), focused: null, title: "" };
    state.tabs.set(key, tab);
    syncTab(tab);
    saveTabs();
  }
  if (focusBlock) tab.focused = focusBlock;
  const f = findWindow(server, sessionId, windowId);
  if (f) for (const b of blocksOf(f.win)) state.bells.delete(`${server}|${b.block_id}`);
  updateTitle();
  activate(key);
  renderTree();
}

// Make the panes of a tab match the window's layout on the server: the tiled layer (or its zoomed
// block), the borders between tiled panes, and the floating layers above them.
function syncTab(tab) {
  const s = state.servers.get(tab.server);
  const f = findWindow(tab.server, tab.session_id, tab.window_id);
  if (!f) {
    if (s && s.ready) closeTab(tab.key);
    return;
  }
  tab.title = `${sessionName(f.sess)} · ${windowName(f.win, f.index)}`;
  tab.win = f.win;
  const byId = new Map(blocksOf(f.win).map((b) => [b.block_id, b]));
  const zoomed = f.win.tiled_zoomed_block_id || null;
  const want = [];
  (f.win.layers || []).forEach((layer, z) => {
    const floating = layer.kind !== "tiled";
    const hidden = floating && layer.state === "minimized";
    for (const l of leaves(layer.layout)) {
      let rect = l.rect, show = !hidden;
      if (!floating && zoomed) { show = l.block_id === zoomed; rect = [0, 0, 1, 1]; }
      want.push({ ...l, rect, show, floating, layer, z });
    }
  });
  const keep = new Set(want.map((l) => l.block_id));
  for (const id of [...tab.panes.keys()]) if (!keep.has(id)) removePane(tab, id);
  for (const l of want) {
    const b = byId.get(l.block_id) || { block_id: l.block_id };
    let p = tab.panes.get(l.block_id);
    if (!p) p = addPane(tab, b);
    p.block = b; p.rect = l.rect; p.floating = l.floating; p.layer = l.layer; p.zoomed = l.block_id === zoomed;
    paneTitle(p);
    showStatus(p);
    p.el.classList.toggle("floating", l.floating);
    p.el.classList.toggle("zoomed", p.zoomed);
    p.el.style.display = l.show ? "" : "none";
    p.el.style.zIndex = String(l.floating ? 10 + l.z : 1);
    p.zoomBtn.hidden = l.floating; p.floatBtn.hidden = l.floating; p.minBtn.hidden = !l.floating;
    p.zoomBtn.title = p.zoomed ? "Restore the layout" : "Zoom this pane";
    p.zoomBtn.setAttribute("aria-label", p.zoomBtn.title);
    p.grip.hidden = !l.floating;
    place(p);
  }
  renderDividers(tab, zoomed || isNarrow() ? null : tiledLayer(f.win));
  const focus = f.win.focused_block_id;
  if (focus && tab.panes.has(focus) && focus !== tab.focused) {
    const typing = document.activeElement && tab.el.contains(document.activeElement);
    tab.focused = focus;
    const fp = tab.panes.get(focus);
    if (typing && state.active === tab.key && fp.xterm) fp.xterm.focus();
  }
  if (!tab.focused || !tab.panes.has(tab.focused)) tab.focused = want.length ? want[0].block_id : null;
  tab.order = want.filter((l) => l.show).map((l) => l.block_id);
  narrowLayout(tab);
  markFocus(tab);
  if (state.active === tab.key) requestAnimationFrame(() => fitTab(tab));
}

function addPane(tab, b) {
  const el = document.createElement("div");
  el.className = "pane";
  const head = document.createElement("div");
  head.className = "pane-head";
  const tile = span("tile", "");
  const name = span("pane-name", "");
  const info = span("pane-info", "");
  const acts = document.createElement("span");
  acts.className = "pane-acts";
  const p = { term: `p${state.nextId++}`, tab, block: b, el, head, name, info, tile, body: null, xterm: null, fit: null,
    cols: 0, rows: 0, owner: null, mine: false, theme: null, rect: [0, 0, 1, 1], floating: false, layer: null, zoomed: false };
  const button = (label, tip, fn) => {
    const btn = document.createElement("button");
    btn.append(icon(label)); btn.title = tip; btn.setAttribute("aria-label", tip);
    btn.onmousedown = (e) => e.stopPropagation();
    btn.onclick = (e) => { e.stopPropagation(); fn(); };
    acts.append(btn);
    return btn;
  };
  button("split-r", "Split right", () => split(tab.server, tab.session_id, p.block.block_id, "horizontal"));
  button("split-d", "Split down", () => split(tab.server, tab.session_id, p.block.block_id, "vertical"));
  p.zoomBtn = button("zoom", "Zoom this pane", () => zoomPane(p));
  p.floatBtn = button("float", "Float this pane", () => floatPane(p));
  p.minBtn = button("minimise", "Minimise this floating pane", () => minimisePane(p));
  button("download", "Download a file from the machine of this pane", () => downloadFrom(p));
  button("x", "Close pane", () => closeBlock(tab.server, { session_id: tab.session_id }, p.block));
  const progress = document.createElement("span");
  progress.className = "progress"; progress.hidden = true;
  const ports = span("pane-ports", "");
  const statusEl = span("pane-status", "");
  head.append(tile, name, info, statusEl, ports, acts, progress);
  paneTitle(p);
  const body = document.createElement("div");
  body.className = "pane-body";
  const grip = document.createElement("div");
  grip.className = "grip"; grip.title = "Drag to resize";
  el.append(head, body, grip);
  el.addEventListener("mousedown", () => focusPane(p));
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    if (p.floating) dragLayer(p, e, "move"); else dragPane(p, e);
  });
  name.addEventListener("dblclick", (e) => { e.stopPropagation(); renamePane(p); });
  name.title = "Double-click to rename. Drag the title bar onto another pane to swap or move.";
  grip.addEventListener("pointerdown", (e) => dragLayer(p, e, "size"));
  body.addEventListener("paste", (e) => {
    if (!settings.pasteImages || !e.clipboardData) return;
    const imgs = [...e.clipboardData.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
    if (!imgs.length || e.clipboardData.getData("text/plain")) return;
    e.preventDefault(); e.stopPropagation();
    Promise.all(imgs.map(clipboardFile)).then((files) => uploadTo(p, files));
  }, true);
  p.body = body; p.grip = grip; p.progress = progress; p.portsEl = ports; p.statusEl = statusEl;
  paintPane(p);
  showPorts(p);
  el.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); el.classList.add("drop"); } });
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("drop"); });
  el.addEventListener("drop", (e) => {
    el.classList.remove("drop");
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    uploadTo(p, [...e.dataTransfer.files]);
  });
  tab.el.append(el);
  tab.panes.set(b.block_id, p);
  state.terms.set(p.term, p);
  if (isTerminal(b) || !b.creator_name) openStream(p);
  else paneNote(p.term, "this block type cannot be shown here");
  return p;
}

// The title bar of a pane: the program tile, the title in bold and the folder in a lighter colour.
function paneTitle(p) {
  p.tile.replaceChildren(appTile(p.block, "small"));
  p.name.replaceChildren(...titleParts(p.block));
}

function removePane(tab, blockId) {
  const p = tab.panes.get(blockId);
  if (!p) return;
  send({ op: "close", term: p.term });
  if (p.xterm) p.xterm.dispose();
  p.el.remove();
  tab.panes.delete(blockId);
  state.terms.delete(p.term);
}

function place(p) {
  const [x, y, w, h] = p.rect;
  const s = p.el.style;
  if (p.floating) { s.left = `${x * 100}%`; s.top = `${y * 100}%`; s.width = `${w * 100}%`; s.height = `${h * 100}%`; return; }
  // Tiled panes are separate cards, as in the Rex apps: each one gives up half the gap on each side.
  s.left = `calc(${x * 100}% + var(--gap) / 2)`; s.top = `calc(${y * 100}% + var(--gap) / 2)`;
  s.width = `calc(${w * 100}% - var(--gap))`; s.height = `calc(${h * 100}% - var(--gap))`;
}

function markFocus(tab) {
  for (const [id, p] of tab.panes) p.el.classList.toggle("focus", id === tab.focused);
}

// Focus follows Rex: a click focuses the block on the server too, as the Rex apps do.
function focusPane(p) {
  const tab = p.tab;
  if (isNarrow() && tab.focused !== p.block.block_id) { tab.focused = p.block.block_id; narrowLayout(tab); }
  if (state.bells.delete(`${tab.server}|${p.block.block_id}`)) { renderTree(); updateTitle(); }
  if (tab.focused === p.block.block_id) return;
  tab.focused = p.block.block_id;
  markFocus(tab); updateBar(); renderTree(); renderTabs();
  call(tab.server, "session.focus_block", { session_id: tab.session_id, block_id: p.block.block_id }).catch(() => {});
}

async function zoomPane(p) {
  await act(call(p.tab.server, "session.zoom_block", { session_id: p.tab.session_id, block_id: p.block.block_id, zoom: !p.zoomed }));
}
async function floatPane(p) {
  await act(call(p.tab.server, "session.float_block", { session_id: p.tab.session_id, block_id: p.block.block_id, bounds: [0.15, 0.15, 0.6, 0.6] }));
}
async function minimisePane(p) {
  if (!p.layer) return;
  await act(call(p.tab.server, "session.set_layer_state", { session_id: p.tab.session_id, layer_id: p.layer.layer_id, state: "minimized" }));
}
async function newFloating(tab) {
  await act(call(tab.server, "session.new_layer", { session_id: tab.session_id, window_id: tab.window_id,
    bounds: [0.2, 0.2, 0.55, 0.55], layout: shellBlock(tab.server, tab.session_id, tab.focused), focus: true }));
}

// ---------- pane rename, drag, undo ----------
async function renamePane(p) {
  const label = await ask("Rename pane", "New label (empty: show the program and folder)", DEFAULT_BLOCK_LABELS.has(p.block.label || "") ? "" : p.block.label);
  if (label === null) return;
  await act(call(p.tab.server, "session.set_block_label", { session_id: p.tab.session_id, block_id: p.block.block_id, label: label.trim() || "shell" }));
}

async function undoClose(server) {
  await act(call(server, "client.undo_close", {}), "Reopened");
}

// Drag a tiled pane by its title bar. Drop it in the middle of another pane to swap the two,
// or near an edge of another pane to move it to that side.
function dragPane(p, e) {
  if (e.button !== 0) return;
  const tab = p.tab, x0 = e.clientX, y0 = e.clientY;
  let started = false, target = null, zone = null;
  const hint = document.createElement("div");
  hint.className = "drop-hint";
  const where = (ev) => {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const paneEl = el && el.closest(".pane");
    const q = paneEl && [...tab.panes.values()].find((x) => x.el === paneEl);
    if (!q || q === p || q.floating) return [null, null];
    const r = q.el.getBoundingClientRect();
    const fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
    const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
    if (edge > 0.25) return [q, "swap"];
    if (edge === fx) return [q, "left"]; if (edge === 1 - fx) return [q, "right"];
    if (edge === fy) return [q, "top"]; return [q, "bottom"];
  };
  const move = (ev) => {
    if (!started) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      started = true; p.el.classList.add("dragging"); tab.el.append(hint);
    }
    [target, zone] = where(ev);
    hint.hidden = !target;
    if (!target) return;
    const tb = tab.el.getBoundingClientRect(), r = target.el.getBoundingClientRect();
    let [l, t, w, h] = [r.left - tb.left, r.top - tb.top, r.width, r.height];
    if (zone === "left") w /= 2; else if (zone === "right") { l += w / 2; w /= 2; }
    else if (zone === "top") h /= 2; else if (zone === "bottom") { t += h / 2; h /= 2; }
    Object.assign(hint.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px` });
    hint.textContent = zone === "swap" ? "Swap" : `Move ${zone}`;
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    p.el.classList.remove("dragging"); hint.remove();
    if (!started || !target) return;
    const base = { session_id: tab.session_id };
    if (zone === "swap") act(call(tab.server, "session.swap_blocks", { ...base, block_id: p.block.block_id, other_block_id: target.block.block_id }));
    else act(call(tab.server, "session.move_block", { ...base, block_id: p.block.block_id, anchor_block_id: target.block.block_id,
      direction: zone === "left" || zone === "right" ? "horizontal" : "vertical", side: zone === "left" || zone === "top" ? "before" : "after" }));
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

// ---------- command palette ----------
const keymaps = new Map();  // server -> actions from client.keymap

async function serverActions(server) {
  if (!keymaps.has(server)) {
    try {
      const r = await call(server, "client.keymap", {});
      keymaps.set(server, (r.actions || []).filter((a) => a.title && !(a.args && a.args.required && a.args.required.length)));
    } catch (e) { keymaps.set(server, []); }
  }
  return keymaps.get(server);
}

async function paletteItems() {
  const tab = state.tabs.get(state.active);
  const p = tab && tab.panes.get(tab.focused);
  const items = [];
  const add = (title, category, fn, keys) => items.push({ title, category, fn, keys: keys || "" });
  if (tab && p) {
    add("Split right", "Pane", () => split(tab.server, tab.session_id, p.block.block_id, "horizontal"), "Leader D");
    add("Split down", "Pane", () => split(tab.server, tab.session_id, p.block.block_id, "vertical"), "Leader E");
    add(p.zoomed ? "Restore the layout" : "Zoom pane", "Pane", () => zoomPane(p), "Leader Z");
    if (!p.floating) add("Float pane", "Pane", () => floatPane(p));
    add("Rename pane", "Pane", () => renamePane(p));
    add("Close pane", "Pane", () => closeBlock(tab.server, { session_id: tab.session_id }, p.block), "Leader W");
    add("Search the scrollback", "Pane", () => openSearch(p), "Ctrl+Shift+F");
    add("Download a file", "Pane", () => downloadFrom(p));
    add("Run a command in a new pane", "Pane", () => runCommand("pane"), "Leader R");
    add("Run a command in a new window", "Window", () => runCommand("window"));
    add("New floating pane", "Window", () => newFloating(tab), "Leader N");
    const f = findWindow(tab.server, tab.session_id, tab.window_id);
    if (f) {
      add("New window", "Session", () => newWindow(tab.server, f.sess), "Leader T");
      add("Rename window", "Window", () => renameWindow(tab.server, f.sess, f.win));
      add("Move window to another session", "Window", () => moveWindow(tab.server, f.sess, f.win));
      add("Rename session", "Session", () => renameSession(tab.server, f.sess));
    }
    add("Take control of the size", "Window", () => takeControl(tab));
    add("Resync the screens", "Window", () => { for (const x of tab.panes.values()) openStream(x); });
    add("Undo the last close", "Session", () => undoClose(tab.server), "Leader U");
    for (const a of await serverActions(tab.server)) {
      add(a.title, `${a.category || (a.kind === "lua" ? "Config" : "Rex")} · ${tab.server}`, () =>
        act(call(tab.server, "client.action", { action: a.name, session_id: tab.session_id, block_id: p.block.block_id, origin: "palette" }), a.title));
    }
  }
  for (const name of state.order) add(`New session on ${name}`, "Server", () => newSession(name));
  if (tab && p) add("Program Resume records of the pane", "Pane", () => openResume(p));
  if (tab) add(`Server tools for ${tab.server}`, "Server", () => openServer(tab.server));
  add("Servers: add, remove, find on the tailnet", "Server", () => openServers());
  add("Go to a window", "Window", () => openSwitcher(), "Ctrl+Shift+K");
  add("Settings", "Help", () => openSettings(), "Leader S");
  add("Keyboard shortcuts", "Help", () => $("help").showModal(), "Leader ?");
  add("Status of all panes", "View", () => toggleStatus(), "Leader O");
  return items;
}

async function openSwitcher() {
  const items = [];
  for (const name of state.order) {
    const s = state.servers.get(name);
    for (const sess of (s && s.sessions) || []) (sess.windows || []).forEach((win, i) => {
      const panes = blocksOf(win).map(blockName).join(", ");
      items.push({ title: `${sessionName(sess)} · ${windowName(win, i)}`, category: `${name} · ${panes}`,
        keys: "", fn: () => openWindow(name, sess.session_id, win.window_id) });
    });
  }
  return openPalette(items, "Go to a window");
}

async function openPalette(given, placeholder) {
  const d = $("palette"), input = $("palette-input"), list = $("palette-list");
  const items = given || await paletteItems();
  input.placeholder = placeholder || "Type a command";
  let shown = [], sel = 0;
  const render = () => {
    const q = input.value.trim().toLowerCase();
    shown = items.filter((i) => !q || `${i.title} ${i.category}`.toLowerCase().includes(q));
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((i, n) => {
      const li = document.createElement("li");
      li.className = n === sel ? "sel" : "";
      li.append(span("t", i.title), span("c", i.category), span("k", i.keys));
      li.onmousedown = (e) => { e.preventDefault(); run(i); };
      return li;
    }));
    const cur = list.children[sel]; if (cur) cur.scrollIntoView({ block: "nearest" });
  };
  const run = (i) => { d.close(); i.fn(); };
  input.value = "";
  input.oninput = () => { sel = 0; render(); };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); render(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
    else if (e.key === "Enter") { e.preventDefault(); if (shown[sel]) run(shown[sel]); }
  };
  d.onclose = () => { const t = state.tabs.get(state.active); const p = t && t.panes.get(t.focused); if (p && p.xterm) p.xterm.focus(); };
  render();
  d.showModal();
  input.focus();
}

// ---------- program status (OSC 7501) ----------
const STATUS_RANK = { error: 5, blocked: 4, working: 3, done: 2, idle: 0 };
function blockStatus(server, b) {
  const recs = (b.info && b.info.status) || [];
  let top = null;
  for (const r of recs) {
    const st = STATUS_RANK[r.state] !== undefined ? r.state : "idle";
    if (st === "idle") continue;
    if (!top || STATUS_RANK[st] > STATUS_RANK[top.state]) top = { ...r, state: st };
  }
  return top;
}
function worstStatus(server, blocks) {
  let top = null;
  for (const b of blocks) {
    const st = blockStatus(server, b);
    if (st && (!top || STATUS_RANK[st.state] > STATUS_RANK[top.state])) top = st;
  }
  return top;
}
function statusText(st) {
  const what = [st.effective_app || st.app, st.title, st.msg].filter(Boolean).join(": ");
  const pct = st.progress != null ? ` ${st.progress}%` : "";
  const kind = st.state === "blocked" && st.kind ? ` (${st.kind})` : "";
  return `${st.state}${kind}${pct}${what ? " · " + what : ""}`;
}
function statusMark(st) {
  if (!st) return "";
  const icons = { error: "✗", blocked: "⚠", working: "⟳", done: "✓" };
  const m = span(`status ${st.state}`, ` ${icons[st.state] || ""}`);
  m.title = statusText(st);
  return m;
}
// The status of a window under its title, as a small rounded label.
function statusPill(st) {
  const el = span(`statusline ${st.state}`, "");
  el.append(span("sdot", ""), span("stext", st.msg || st.title || st.state));
  el.title = statusText(st);
  return el;
}
function showStatus(p) {
  const st = blockStatus(p.tab.server, p.block);
  p.statusEl.replaceChildren();
  if (!st) return;
  const m = statusMark(st);
  m.append(` ${st.msg || st.title || st.state}`);
  p.statusEl.append(m);
}

// ---------- status overview, notifications and times ----------
// "7m": the time since a status changed, as the Rex apps show it.
function ago(iso) {
  const t = Date.parse(iso || "");
  if (!t) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
// The panes on every server that report a status, with their window and session.
function statusItems() {
  const out = [];
  for (const server of state.order) {
    const s = state.servers.get(server);
    for (const sess of (s && s.sessions) || []) {
      (sess.windows || []).forEach((win, index) => {
        for (const b of blocksOf(win)) {
          const st = blockStatus(server, b);
          if (st) out.push({ server, sess, win, index, b, st });
        }
      });
    }
  }
  return out;
}
const STATUS_GROUPS = [["blocked", "Blocked"], ["error", "Error"], ["working", "Working"], ["done", "Done"]];
function renderStatus() {
  const list = $("status-list");
  const q = $("status-filter").value.trim().toLowerCase();
  const items = statusItems().filter((x) => !q || [blockParts(x.b)[0], sessionName(x.sess), x.server, x.st.msg, x.st.title]
    .join(" ").toLowerCase().includes(q));
  list.replaceChildren();
  for (const [key, label] of STATUS_GROUPS) {
    const group = items.filter((x) => x.st.state === key)
      .sort((a, b) => Date.parse(b.st.updated_at || 0) - Date.parse(a.st.updated_at || 0));
    if (!group.length) continue;
    const h = span(`sgroup ${key}`, label);
    list.append(h);
    for (const x of group) {
      const el = document.createElement("button");
      el.className = "sitem";
      const head = span("shead", "");
      head.append(appTile(x.b), span("st", blockParts(x.b)[0]), span("sago", ago(x.st.updated_at)));
      const where = span("swhere", `${sessionName(x.sess)} · ${windowName(x.win, x.index)} · ${x.server}`);
      el.append(head, where);
      const text = x.st.msg || x.st.title;
      if (text || x.st.kind) {
        const box = span(`smsg ${key}`, "");
        if (key === "blocked") box.append(span("skind", x.st.kind ? `Waiting for ${x.st.kind}` : "Waiting for you"));
        if (text) box.append(span("stxt", text + (x.st.progress != null ? ` (${x.st.progress}%)` : "")));
        el.append(box);
      }
      el.onclick = () => { closeStatus(); openWindow(x.server, x.sess.session_id, x.win.window_id, x.b.block_id); };
      list.append(el);
    }
  }
  if (!list.children.length) list.append(span("sempty", q ? "Nothing matches the filter." : "No program reports a status now. Claude Code and other programs that use the Program Status Protocol show here."));
}
function updateStatusDot() {
  const items = statusItems();
  const dot = $("status-dot");
  const blocked = items.some((x) => x.st.state === "blocked" || x.st.state === "error");
  dot.hidden = !blocked && !items.some((x) => x.st.state === "working");
  dot.className = `status-dot ${blocked ? "blocked" : "working"}`;
  if (!$("status-pop").hidden) renderStatus();
}
function toggleStatus() { $("status-pop").hidden ? openStatus() : closeStatus(); }
function openStatus() {
  $("status-pop").hidden = false;
  $("btn-status").classList.add("on");
  $("status-filter").value = "";
  renderStatus();
  $("status-filter").focus();
}
function closeStatus() {
  $("status-pop").hidden = true;
  $("btn-status").classList.remove("on");
}
$("btn-status").onclick = (e) => { e.stopPropagation(); toggleStatus(); };
$("status-filter").oninput = renderStatus;
$("status-pop").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeStatus(); } });
document.addEventListener("pointerdown", (e) => {
  if (!$("status-pop").hidden && !$("status-pop").contains(e.target) && !$("btn-status").contains(e.target)) closeStatus();
});

// Notifications: when a program starts to wait for you (blocked), fails, or finishes after work.
// Only real changes count, so the first tree of a server, and a reconnect, notify nothing.
const lastStatus = new Map();
function watchStatus(m) {
  const first = !lastStatus.has(`${m.server}|`);
  lastStatus.set(`${m.server}|`, "seen");
  const seenNow = new Set();
  for (const sess of m.sessions || []) {
    (sess.windows || []).forEach((win, index) => {
      for (const b of blocksOf(win)) {
        const key = `${m.server}|${b.block_id}`;
        seenNow.add(key);
        const st = blockStatus(m.server, b);
        const now = st ? st.state : "idle";
        const before = lastStatus.get(key);
        lastStatus.set(key, now);
        if (first || before === undefined || before === now) continue;
        if (now === "blocked" || now === "error" || (now === "done" && before === "working")) {
          notifyStatus({ server: m.server, sess, win, index, b, st });
        }
      }
    });
  }
  for (const key of [...lastStatus.keys()]) if (key.startsWith(`${m.server}|block`) && !seenNow.has(key)) lastStatus.delete(key);
  setTimeout(() => { updateStatusDot(); updateTitle(); }, 0);
}
function notifyStatus(x) {
  if (!settings.notifyStatus) return;
  const pane = panesOf(x.server, x.b.block_id).find((p) => state.active === p.tab.key && p.tab.focused === x.b.block_id);
  if (pane && document.hasFocus()) return;  // you are looking at it
  const what = { blocked: "needs you", error: "failed", done: "is done" }[x.st.state];
  const title = `${blockParts(x.b)[0]} ${what}`;
  const body = [x.st.msg || x.st.title, `${sessionName(x.sess)} on ${x.server}`].filter(Boolean).join("\n");
  if ("Notification" in window && Notification.permission === "granted" && document.visibilityState !== "visible") {
    const n = new Notification(title, { body, tag: `${x.server}|${x.b.block_id}` });
    n.onclick = () => { window.focus(); openWindow(x.server, x.sess.session_id, x.win.window_id, x.b.block_id); n.close(); };
  } else toast(`${title}: ${body.split("\n")[0]}`);
}
// The times in the sidebar and in the overview move on by themselves.
setInterval(() => { if (statusItems().length) { renderTree(); if (!$("status-pop").hidden) renderStatus(); } }, 30000);

// ---------- settings ----------
function saveSettings() {
  try { localStorage.setItem("rexweb.settings", JSON.stringify(settings)); } catch (e) { /* optional */ }
}
function applySettings() {
  const root = document.documentElement;
  if (settings.theme === "system") delete root.dataset.theme; else root.dataset.theme = settings.theme;
  root.classList.toggle("glass", !!settings.glass);
  BASE_FONT = Number(settings.fontSize) || 14;
  for (const p of state.terms.values()) {
    if (!p.xterm) continue;
    p.xterm.options.fontFamily = settings.fontFamily;
    p.xterm.options.cursorStyle = settings.cursorStyle;
    p.xterm.options.cursorBlink = !!settings.cursorBlink;
    p.xterm.options.screenReaderMode = !!settings.screenReader;
  }
  for (const p of state.terms.values()) paintPane(p);
  renderThemeSeg();
  const coarse = matchMedia("(pointer: coarse)").matches;
  $("keybar").hidden = !(settings.keybar === "on" || (settings.keybar === "auto" && coarse));
  const tab = state.tabs.get(state.active);
  if (tab) requestAnimationFrame(() => { for (const p of tab.panes.values()) if (p.xterm) p.xterm.options.fontSize = BASE_FONT; fitTab(tab); });
}
// The theme switch at the top right: light, the same as the system, or dark.
function renderThemeSeg() {
  for (const b of document.querySelectorAll("#theme-seg button")) {
    const on = b.dataset.themeSet === settings.theme;
    b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on));
  }
}
for (const b of document.querySelectorAll("#theme-seg button")) {
  b.onclick = () => { settings.theme = b.dataset.themeSet; saveSettings(); applySettings(); };
}
function openSettings() {
  const f = $("settings-form");
  for (const [k, v] of Object.entries(settings)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === "checkbox") el.checked = !!v; else el.value = v;
  }
  f.onchange = () => {
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      const el = f.elements[k];
      if (!el) continue;
      settings[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
    }
    saveSettings(); // Coming back to the page (from the iPad, another window): take the size back, if the setting is on.
const retake = () => { if (settings.autoTake && document.visibilityState === "visible") fitTab(state.tabs.get(state.active)); };
window.addEventListener("focus", retake);
document.addEventListener("visibilitychange", retake);
applySettings();
  };
  $("settings-reset").onclick = () => { settings = { ...DEFAULT_SETTINGS }; saveSettings(); applySettings(); $("settings").close(); };
  if (!$("btn-lock").hidden) renderPasskeys();
  $("settings-passkeys").hidden = $("btn-lock").hidden;
  $("settings").showModal();
}
let audio;
function bellSound() {
  if (!settings.bellSound) return;
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; g.gain.value = 0.05;
    o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.12);
  } catch (e) { /* no sound */ }
}

// ---------- key bar for touch screens ----------
const mods = { ctrl: false, alt: false };
function applyMods(d) {
  if (!mods.ctrl && !mods.alt) return d;
  let out = d;
  if (mods.ctrl && d.length === 1) {
    const c = d.toUpperCase().charCodeAt(0);
    if (c >= 64 && c <= 95) out = String.fromCharCode(c - 64);
    else if (d === " ") out = "\x00";
  }
  if (mods.alt) out = "\x1b" + out;
  mods.ctrl = mods.alt = false;
  renderMods();
  return out;
}
function renderMods() {
  for (const b of document.querySelectorAll("#keybar [data-mod]")) b.classList.toggle("on", mods[b.dataset.mod]);
}
function keybarSend(seq) {
  const tab = state.tabs.get(state.active);
  const p = tab && tab.panes.get(tab.focused);
  if (!p) return;
  send({ op: "input", term: p.term, data: applyMods(seq) });
  if (p.xterm) p.xterm.focus();
}

// ---------- drag to reorder in the tree ----------
let dragging = null;
function draggable(el, info) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => { dragging = info; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", info.kind); });
  el.addEventListener("dragend", () => { dragging = null; for (const x of document.querySelectorAll(".drop-before")) x.classList.remove("drop-before"); });
}
function canDrop(target) {
  if (!dragging || dragging.server !== target.server) return false;
  if (dragging.kind === "session") return (target.kind === "session" && target.session_id !== dragging.session_id) || target.kind === "server";
  if (dragging.kind === "window") return target.kind === "window" && target.session_id === dragging.session_id && target.window_id !== dragging.window_id;
  return false;
}
function dropTarget(el, target) {
  el.addEventListener("dragover", (e) => { if (canDrop(target)) { e.preventDefault(); el.classList.add("drop-before"); } });
  el.addEventListener("dragleave", () => el.classList.remove("drop-before"));
  el.addEventListener("drop", (e) => {
    el.classList.remove("drop-before");
    if (!canDrop(target)) return;
    e.preventDefault();
    const d = dragging;
    if (d.kind === "session") {
      // Dropped on a session: it goes before that session. Dropped on the server: it goes last.
      act(call(d.server, "session.move", { session_id: d.session_id, before_session_id: target.kind === "session" ? target.session_id : null }));
    } else {
      act(call(d.server, "session.move_window", { session_id: d.session_id, window_id: d.window_id, before_window_id: target.window_id }));
    }
  });
}

// ---------- phone layout ----------
// On a narrow screen a tab shows one pane at a time, at full size. ‹ › and a swipe change the pane.
function isNarrow() { return matchMedia("(max-width: 760px)").matches; }
function narrowLayout(tab) {
  const bar = $("panebar");
  if (!isNarrow()) {
    if (state.active === tab.key) bar.hidden = true;
    return;
  }
  const order = tab.order || [];
  for (const [id, p] of tab.panes) {
    const show = id === tab.focused;
    p.el.style.display = show ? "" : "none";
    if (show) { p.el.style.left = "0"; p.el.style.top = "0"; p.el.style.width = "100%"; p.el.style.height = "100%"; }
  }
  if (state.active !== tab.key) return;
  bar.hidden = order.length < 2;
  const i = Math.max(0, order.indexOf(tab.focused));
  const p = tab.panes.get(tab.focused);
  const pn = $("panebar-name");
  pn.replaceChildren(...(p ? [appTile(p.block, "small"), ...titleParts(p.block)] : []), span("of", `${i + 1} of ${order.length}`));
  requestAnimationFrame(() => fitTab(tab));
}
function stepPane(step) {
  const tab = state.tabs.get(state.active);
  if (!tab || !tab.order || tab.order.length < 2) return;
  const i = tab.order.indexOf(tab.focused);
  const id = tab.order[(i + step + tab.order.length) % tab.order.length];
  const p = tab.panes.get(id);
  if (p) { focusPane(p); if (p.xterm) p.xterm.focus(); }
}

// ---------- Program Resume (OSC 7577) ----------
function shellQuote(a) { return /^[A-Za-z0-9_\/.,:=@%+-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`; }
async function openResume(p) {
  let r;
  try {
    r = await call(p.tab.server, "com.superlogical.terminal.program_resume_records", { session_id: p.tab.session_id, block_id: p.block.block_id, args: {} });
  } catch (e) { return toast(e.message); }
  const recs = r.records || [];
  if (!recs.length) return toast("No program in this pane reported how to start it again");
  const items = recs.map((rec) => ({
    title: `${rec.program || "program"}${rec.chosen ? " (the one a restart uses)" : ""}`,
    category: `${rec.cwd || ""}${rec.trusted ? " · trusted" : ""}`, keys: "",
    fn: async () => {
      const cmd = (rec.command || []).map(shellQuote).join(" ");
      if (!(await confirmBox("Start it again", `Run in a new pane: ${cmd}`))) return;
      const extra = { initial_input: cmd + "\r" };
      if (rec.cwd) extra.cwd = rec.cwd;
      await act(call(p.tab.server, "session.new_split", { session_id: p.tab.session_id, anchor_id: p.block.block_id,
        direction: "horizontal", side: "after", layout: { block: { flavor: SHELL, options: extra } } }));
    },
  }));
  openPalette(items, "Program Resume records");
}

// ---------- servers ----------
function openServers() { renderServersDialog(); $("servers-dlg").showModal(); }
function renderServersDialog() {
  const list = $("servers-list");
  list.replaceChildren();
  for (const name of state.order) {
    const s = state.servers.get(name);
    const li = document.createElement("li");
    li.append(span(`dot ${s ? s.state : "connecting"}`, ""), span("srv-name", name), span("muted srv-url", s ? s.url : ""));
    const b = document.createElement("button");
    b.textContent = "Remove"; b.className = "danger";
    b.onclick = async () => {
      if (!(await confirmBox("Remove server", `Remove ${name} from rex-web? Its sessions keep running.`))) return;
      act(request("server_remove", { name }), `${name} removed`);
    };
    li.append(b);
    list.append(li);
  }
}
async function discoverServers() {
  const out = $("servers-found");
  out.replaceChildren(span("muted", "Looking on the tailnet…"));
  let r;
  try { r = await request("server_discover", {}); } catch (e) { out.replaceChildren(span("muted", e.message)); return; }
  out.replaceChildren();
  const found = (r.servers || []).filter((x) => !x.known);
  if (!found.length) { out.append(span("muted", "No other rex-* servers on the tailnet.")); return; }
  for (const x of found) {
    const li = document.createElement("li");
    li.append(span(`dot ${x.online ? "online" : "offline"}`, ""), span("srv-name", x.name), span("muted srv-url", x.url));
    const b = document.createElement("button");
    b.textContent = "Add"; b.className = "primary";
    b.onclick = () => act(request("server_add", { name: x.name, url: x.url }), `${x.name} added`).then(() => discoverServers());
    li.append(b);
    out.append(li);
  }
}

// ---------- server tools ----------
let pairTimer = null;
async function openServer(name) {
  const d = $("server-dlg");
  $("server-title").textContent = `Server tools: ${name}`;
  d.dataset.server = name;
  $("pair-box").hidden = true;
  await renderServer(name);
  d.onclose = () => stopPairing(name);
  if (!d.open) d.showModal();
}
async function renderServer(name) {
  const body = $("server-body");
  const link = state.servers.get(name);
  const local = !!(link && (link.url || "").startsWith("unix:"));
  let st, ver, km;
  try {
    [st, ver, km] = await Promise.all([call(name, "server.status", {}), call(name, "server.version", {}), call(name, "client.keymap", {})]);
  } catch (e) { body.replaceChildren(span("muted", e.message)); return; }
  const rows = [
    ["Version", `${ver.rex_version || ver.version || "?"} (${ver.platform || ""})`],
    ["Running since", st.started_at ? new Date(st.started_at).toLocaleString() : "?"],
    ["Sessions", String(st.session_count ?? "?")],
    ["Tailscale", st.tailscale ? `${st.tailscale.state}${st.tailscale.dns_name ? " · " + st.tailscale.dns_name : ""}` : "off"],
    ["Pairing", `${(st.pairing && st.pairing.state) || "off"}${st.pairing && st.pairing.error ? " · " + st.pairing.error : ""}`],
    ["Config", (km.config && km.config.path) ? `${km.config.path}${km.config.exists === false ? " (no file)" : ""}` : `generation ${(st.config && st.config.generation) || "?"}`],
  ];
  const table = document.createElement("table");
  table.className = "keys";
  for (const [k, v] of rows) { const tr = document.createElement("tr"); tr.append(cell(k), cell(v)); table.append(tr); }
  const diags = km.diagnostics || [];
  const dl = document.createElement("div");
  dl.className = "diags";
  dl.append(span("muted", diags.length ? `Problems in the configuration (${diags.length}):` : "No problems in the configuration."));
  for (const x of diags) { const li = document.createElement("div"); li.className = `diag ${x.severity || ""}`; li.textContent = `${x.severity || "note"}: ${x.message}${x.source ? " (" + x.source + ")" : ""}`; dl.append(li); }
  const reload = document.createElement("button");
  reload.textContent = "Reload the configuration";
  reload.onclick = async () => { const r = await act(call(name, "server.config_reload", {}), "Configuration reloaded"); keymaps.delete(name); if (r) renderServer(name); };
  const devs = document.createElement("div");
  devs.className = "devices";
  const devices = (st.pairing && st.pairing.devices) || [];
  devs.append(span("muted", devices.length ? "Paired devices:" : "No paired devices."));
  for (const dv of devices) {
    const li = document.createElement("div");
    li.append(span("", `${dv.name || "device"}${dv.connected ? " (connected)" : ""} · paired ${dv.paired_at ? new Date(dv.paired_at).toLocaleDateString() : ""} `));
    if (local) {
      const rm = document.createElement("button");
      rm.textContent = "Unpair"; rm.className = "danger";
      rm.onclick = async () => {
        if (!(await confirmBox("Unpair device", `Unpair ${dv.name || "this device"}? It can no longer reach ${name}.`))) return;
        await act(call(name, "server.pairing.remove", { device_id: dv.id }), "Device unpaired"); renderServer(name);
      };
      li.append(rm);
    }
    devs.append(li);
  }
  const pair = document.createElement("button");
  pair.className = "primary"; pair.textContent = "Pair a new device";
  pair.disabled = !local;
  pair.title = local ? "Show a QR code to scan with Rex on the new device" : "Rex permits pairing only through the local socket of the server, so only the server on the bridge machine can pair here";
  pair.onclick = () => startPairing(name);
  body.replaceChildren(table, dl, reload, devs, pair);
}
function cell(t) { const td = document.createElement("td"); td.textContent = t; return td; }

async function startPairing(name) {
  const box = $("pair-box");
  box.hidden = false;
  $("pair-qr").replaceChildren(span("muted", "Starting pairing (up to 30 seconds)…"));
  $("pair-request").replaceChildren();
  let r;
  try { r = await call(name, "server.pairing.open", { name }); } catch (e) { $("pair-qr").replaceChildren(span("muted", e.message)); return; }
  // The link holds a one-time token. Show it only as a QR code; do not log or keep it.
  const qr = qrcode(0, "M");
  qr.addData(r.link);
  qr.make();
  $("pair-qr").innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
  const until = r.pairing && r.pairing.open_until;
  $("pair-note").textContent = `Scan it with "Pair via QR Code" in Rex. The code works once${until ? ", until " + new Date(until).toLocaleTimeString() : ""}.`;
  clearInterval(pairTimer);
  pairTimer = setInterval(async () => {
    let st;
    try { st = await call(name, "server.status", {}); } catch (e) { return; }
    const req = st.pairing && st.pairing.request;
    const out = $("pair-request");
    if (!req) { if (!(st.pairing && st.pairing.open_until)) { clearInterval(pairTimer); $("pair-note").textContent = "The pairing window is closed."; } return; }
    if (out.dataset.device === req.device_id) return;
    out.dataset.device = req.device_id;
    out.replaceChildren(span("", `"${req.name}" asks to pair. Its code: `), span("code", req.code), span("", ". Allow it only if the device shows the same code. "));
    const ok = document.createElement("button"); ok.className = "primary"; ok.textContent = "Same code: allow";
    const no = document.createElement("button"); no.className = "danger"; no.textContent = "Reject";
    ok.onclick = async () => { clearInterval(pairTimer); await act(call(name, "server.pairing.confirm", { device_id: req.device_id }), "Device paired"); $("pair-box").hidden = true; renderServer(name); };
    no.onclick = async () => { await act(call(name, "server.pairing.reject", { device_id: req.device_id }), "Request rejected"); out.dataset.device = ""; out.replaceChildren(); };
    out.append(ok, no);
  }, 1000);
}
function stopPairing(name) {
  if (!pairTimer) return;
  clearInterval(pairTimer); pairTimer = null;
  call(name, "server.pairing.close", {}).catch(() => {});
}

// ---------- terminal events ----------
function panesOf(server, blockId) {
  const out = [];
  for (const tab of state.tabs.values()) if (tab.server === server && tab.panes.has(blockId)) out.push(tab.panes.get(blockId));
  return out;
}

function blockEvent(m) {
  const panes = panesOf(m.server, m.block_id);
  const visible = panes.find((p) => state.active === p.tab.key && p.el.style.display !== "none");
  const pl = m.payload || {};
  switch (m.name) {
    case "bell": {
      bellSound();
      for (const p of panes) { p.el.classList.remove("bell"); void p.el.offsetWidth; p.el.classList.add("bell"); }
      const seen = visible && document.hasFocus() && visible.tab.focused === m.block_id;
      if (!seen) { state.bells.add(`${m.server}|${m.block_id}`); renderTree(); updateTitle(); }
      break;
    }
    case "desktop_notification": {
      const title = pl.title || `${m.server}: ${blockLabel(m.server, m.block_id)}`;
      if ("Notification" in window && Notification.permission === "granted" && !(visible && document.hasFocus())) {
        new Notification(title, { body: pl.body || "" });
      } else toast(`${title}${pl.body ? ": " + pl.body : ""}`);
      break;
    }
    case "clipboard_written":
      if (visible && document.hasFocus()) copyFromTerminal(m, pl);
      break;
    case "progress_report":
      for (const p of panes) showProgress(p, pl);
      break;
    case "ports_changed":
      state.ports.set(`${m.server}|${m.block_id}`, (pl.ports || []).filter((x) => !x.protocol || x.protocol === "tcp"));
      for (const p of panes) showPorts(p);
      break;
  }
}

function blockLabel(server, blockId) {
  const s = state.servers.get(server);
  for (const sess of (s && s.sessions) || []) for (const win of sess.windows || [])
    for (const b of blocksOf(win)) if (b.block_id === blockId) return blockName(b);
  return "terminal";
}

async function copyFromTerminal(m, pl) {
  let text = pl.text;
  try {
    if (text === undefined && pl.bytes && pl.id) {
      text = "";
      for (;;) {
        const r = await call(m.server, "com.superlogical.terminal.clipboard_read",
          { session_id: m.session_id, block_id: m.block_id, args: { id: pl.id, offset: new TextEncoder().encode(text).length } });
        if (!r.data) break;
        text += r.data;
        if (r.eof !== false) break;
      }
    }
    if (!text) return;
    await navigator.clipboard.writeText(text);
    toast("A program copied text to your clipboard");
  } catch (e) {
    toast("A program copied text, but the browser did not permit the clipboard write");
  }
}

function showProgress(p, pl) {
  const el = p.progress;
  if (!el) return;
  if (pl.state === "remove") { el.hidden = true; return; }
  el.hidden = false;
  el.className = `progress ${pl.state || "set"}`;
  el.style.setProperty("--pct", `${pl.progress == null ? 100 : Math.max(0, Math.min(100, pl.progress))}%`);
  el.title = pl.progress == null ? pl.state : `${pl.progress}%`;
}

function showPorts(p) {
  const ports = state.ports.get(`${p.tab.server}|${p.block.block_id}`) || [];
  const seen = new Map();
  for (const x of ports) if (!seen.has(x.port)) seen.set(x.port, x);
  p.portsEl.replaceChildren();
  for (const x of seen.values()) {
    const b = document.createElement("button");
    b.className = "port"; b.append(icon("port"), String(x.port));
    b.title = `${x.address}:${x.port}. Click to open it in the browser through Rex.`;
    b.onmousedown = (e) => e.stopPropagation();
    b.onclick = (e) => { e.stopPropagation(); openPort(p, x); };
    p.portsEl.append(b);
  }
}

// The tunnel connects from the Rex server, so a port on any local address is reached at 127.0.0.1.
function dialHost(address) {
  if (["0.0.0.0", "::", "127.0.0.1", "localhost", ""].includes(address || "")) return "127.0.0.1";
  return address;
}

function request(op, fields) {
  const id = state.nextCall++;
  return new Promise((resolve, reject) => {
    state.calls.set(id, { resolve, reject });
    send({ op, id, ...fields });
  });
}

async function openPort(p, x) {
  const win = window.open("about:blank", "_blank");
  if (win) win.opener = null;  // the forwarded page must not control this page
  try {
    const r = await request("forward_open", { server: p.tab.server, session_id: p.tab.session_id, host: dialHost(x.address), port: x.port });
    if (win) win.location = r.url; else toast(`Forward ready: ${r.url}`);
  } catch (e) {
    if (win) win.close();
    toast(`Forward failed: ${e.message}`);
  }
}

function renderForwards() {
  const el = $("fwds");
  el.replaceChildren();
  for (const f of state.forwards) {
    const chip = document.createElement("span");
    chip.className = "fwd";
    const a = document.createElement("a");
    a.href = f.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = `↗ ${f.server}:${f.port}`;
    a.title = `${f.host}:${f.port} on ${f.server}, open at ${f.url} (${f.connections} connections)`;
    const x = document.createElement("button");
    x.textContent = "×"; x.title = "Close this forward"; x.setAttribute("aria-label", `Close the forward to ${f.server} port ${f.port}`);
    x.onclick = () => send({ op: "forward_close", slot: f.slot });
    chip.append(a, x);
    el.append(chip);
  }
}

// The tab title counts the panes that need you (blocked) and the bells you have not seen.
function updateTitle() {
  const n = state.bells.size + (settings.notifyStatus ? statusItems().filter((x) => x.st.state === "blocked").length : 0);
  document.title = n ? `(${n}) rex-web` : "rex-web";
}

// ---------- files ----------
function query(o) { return new URLSearchParams(o).toString(); }

// Send dropped files to the machine of the pane. Rex types their paths into the terminal, as the Rex apps do.
function mb(n) { return n < 1e6 ? `${n > 0 ? Math.max(1, Math.round(n / 1e3)) : 0} KB` : `${(n / 1e6).toFixed(1)} MB`; }

// One file to /api/upload. XMLHttpRequest, not fetch, because only it reports the upload progress.
function postFile(q, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/upload?${query(q)}`);
    x.setRequestHeader("X-Rex-Web", "1");
    x.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size);
    x.onload = () => {
      let j;
      try { j = JSON.parse(x.responseText); } catch (e) { j = { ok: false, error: x.statusText || `HTTP ${x.status}` }; }
      j.ok ? resolve(j) : reject(new Error(j.error || x.statusText));
    };
    x.onerror = () => reject(new Error("the connection failed"));
    x.send(file);
  });
}

// Upload files to the machine of a pane. The title bar of the pane shows a progress bar, and a note shows
// the bytes sent. When all bytes are sent, the bridge still gives them to Rex ("finishing").
async function uploadTo(p, files) {
  const batch = crypto.randomUUID();
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0, before = 0;
  const show = (sent, name, index) => {
    const pct = total ? Math.min(100, Math.round(100 * (before + sent) / total)) : 100;
    showProgress(p, { state: "set", progress: pct });
    const of = files.length > 1 ? ` (${index + 1} of ${files.length})` : "";
    paneNote(p.term, sent >= files[index].size
      ? `finishing ${name}${of}…`
      : `uploading ${name}${of}: ${mb(before + sent)} of ${mb(total)}, ${pct}%`);
  };
  for (const [index, file] of files.entries()) {
    const q = { server: p.tab.server, session: p.tab.session_id, block: p.block.block_id, name: file.name,
      size: String(file.size), batch, index: String(index), count: String(files.length) };
    show(0, file.name, index);
    try {
      await postFile(q, file, (sent) => show(sent, file.name, index));
      done++;
    } catch (e) {
      toast(`Upload of ${file.name} failed: ${e.message}`);
    }
    before += file.size;
  }
  showProgress(p, { state: "remove" });
  paneNote(p.term, "");
  if (done) toast(`Uploaded ${done} file${done > 1 ? "s" : ""}, ${mb(total)}`);
  if (p.xterm) p.xterm.focus();
}

// A program such as Claude Code reads an image from the clipboard of the machine where it runs. On a
// remote server that clipboard is empty. As the Rex apps do, rex-web uploads the image to the machine of
// the pane, and Rex types its path, which Claude Code takes as an image. Without an image, Ctrl+V goes
// to the program as before (it sends the control character ^V).
async function pasteImage(p) {
  let files = [];
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) files.push(await clipboardFile(await item.getType(type)));
    }
  } catch (e) {
    // No permission to read the clipboard, or the clipboard holds no readable item.
    if (e && e.name === "NotAllowedError") toast("Permit clipboard access to paste images, or use Ctrl+Shift+V");
  }
  if (files.length) return uploadTo(p, files);
  send({ op: "input", term: p.term, data: "\x16" });
}

// A screenshot on the clipboard is often a large PNG (several MB for a big screen). With the setting
// "Make pasted images smaller", the browser makes it at most 2000 pixels on its long side and encodes it as
// WebP. Claude Code makes large images smaller anyway, so it sees the same detail, and the upload is much
// smaller. The original stays if the new file is not smaller, or if the browser cannot encode WebP.
const MAX_SIDE = 2000;
async function compactImage(blob) {
  if (!settings.compactImages || !/^image\/(png|bmp|tiff)$/.test(blob.type) || blob.size < 200e3) return blob;
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const out = await c.convertToBlob({ type: "image/webp", quality: 0.9 });
    return out.type === "image/webp" && out.size < blob.size ? out : blob;
  } catch (e) {
    return blob;
  }
}

async function clipboardFile(blob) {
  blob = await compactImage(blob);
  const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  return new File([blob], `clipboard-${stamp}.${ext}`, { type: blob.type });
}

async function downloadFrom(p) {
  const cwd = (p.block.info && p.block.info.cwd) || "the folder of the pane";
  const path = await ask("Download a file", `Path of the file. A relative path starts in ${cwd}.`, "");
  if (!path || !path.trim()) return;
  const a = document.createElement("a");
  a.href = `/api/download?${query({ server: p.tab.server, session: p.tab.session_id, block: p.block.block_id, path: path.trim() })}`;
  a.download = "";
  document.body.append(a); a.click(); a.remove();
}

// Drag a floating layer by its title bar, or resize it by its corner. Send the new bounds on release.
function dragLayer(p, e, mode) {
  if (!p.floating || !p.layer || e.button !== 0) return;
  e.preventDefault();
  const box = p.tab.el.getBoundingClientRect();
  const start = [...p.rect], x0 = e.clientX, y0 = e.clientY;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const move = (ev) => {
    const dx = (ev.clientX - x0) / box.width, dy = (ev.clientY - y0) / box.height;
    let [x, y, w, h] = start;
    if (mode === "move") { x = clamp(x + dx, 0, 1 - w); y = clamp(y + dy, 0, 1 - h); }
    else { w = clamp(w + dx, 0.1, 1 - x); h = clamp(h + dy, 0.1, 1 - y); }
    p.rect = [x, y, w, h];
    place(p);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    const r = p.rect.map((v) => Math.round(v * 1000) / 1000);
    if (r.some((v, i) => Math.abs(v - start[i]) > 0.002)) {
      act(call(p.tab.server, "session.resize_layer", { session_id: p.tab.session_id, layer_id: p.layer.layer_id, bounds: r }));
    }
    requestAnimationFrame(() => fitTab(p.tab));
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

// One drag handle on each border between tiled panes.
function renderDividers(tab, layer) {
  for (const d of tab.el.querySelectorAll(".divider")) d.remove();
  if (!layer || !layer.layout) return;
  const walk = (node) => {
    if (!node || !node.split) return;
    const sp = node.split, [x, y, w, h] = node.rect, b = sp.before.rect;
    const d = document.createElement("div");
    const horizontal = sp.direction === "horizontal";
    d.className = `divider ${horizontal ? "col" : "row"}`;
    d.title = "Drag to resize the panes";
    if (horizontal) Object.assign(d.style, { left: `${(b[0] + b[2]) * 100}%`, top: `${y * 100}%`, height: `${h * 100}%` });
    else Object.assign(d.style, { top: `${(b[1] + b[3]) * 100}%`, left: `${x * 100}%`, width: `${w * 100}%` });
    d.addEventListener("pointerdown", (e) => dragDivider(tab, node, d, e));
    tab.el.append(d);
    walk(sp.before); walk(sp.after);
  };
  walk(layer.layout);
}

function firstLeaf(node) { return node.block_id ? node.block_id : firstLeaf(node.split.before); }

function dragDivider(tab, node, d, e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const box = tab.el.getBoundingClientRect();
  const sp = node.split, [x, y, w, h] = node.rect, horizontal = sp.direction === "horizontal";
  let ratio = sp.ratio;
  d.classList.add("drag");
  const move = (ev) => {
    const t = horizontal ? ((ev.clientX - box.left) / box.width - x) / w : ((ev.clientY - box.top) / box.height - y) / h;
    ratio = Math.min(0.95, Math.max(0.05, t));
    if (horizontal) d.style.left = `${(x + w * ratio) * 100}%`; else d.style.top = `${(y + h * ratio) * 100}%`;
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    d.classList.remove("drag");
    if (Math.abs(ratio - sp.ratio) > 0.005) {
      act(call(tab.server, "session.resize_pane", { session_id: tab.session_id, direction: sp.direction,
        before_block_id: firstLeaf(sp.before), after_block_id: firstLeaf(sp.after), ratio: Math.round(ratio * 1000) / 1000 }));
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function openStream(p) {
  paneNote(p.term, "connecting…");
  send({ op: "open", term: p.term, server: p.tab.server, session_id: p.tab.session_id, block_id: p.block.block_id });
}

function makeXterm(p) {
  const x = new Terminal({
    cols: p.cols, rows: p.rows, fontSize: BASE_FONT, scrollback: 10000, allowProposedApi: true,
    cursorBlink: settings.cursorBlink, cursorStyle: settings.cursorStyle, fontFamily: settings.fontFamily,
    theme: paneTheme(p), allowTransparency: true,
    // OSC 8 hyperlinks: open only http and https addresses, in a new tab without a reference to this page.
    linkHandler: { allowNonHttpProtocols: false, activate: (ev, uri) => {
      if (/^https?:\/\//i.test(uri)) window.open(uri, "_blank", "noopener,noreferrer");
    } },
  });
  const fit = new FitAddon.FitAddon();
  x.loadAddon(fit);
  x.open(p.body);
  try { x.loadAddon(new WebglAddon.WebglAddon()); } catch (e) { /* the DOM renderer is fine */ }
  try { x.loadAddon(new Unicode11Addon.Unicode11Addon()); x.unicode.activeVersion = "11"; } catch (e) { /* optional */ }
  try { x.loadAddon(new ImageAddon.ImageAddon()); } catch (e) { /* optional */ }
  x.options.screenReaderMode = !!settings.screenReader;
  p.search = new SearchAddon.SearchAddon();
  x.loadAddon(p.search);
  x.loadAddon(new WebLinksAddon.WebLinksAddon((ev, uri) => {
    if (/^https?:\/\//i.test(uri)) window.open(uri, "_blank", "noopener,noreferrer");
  }));
  x.attachCustomKeyEventHandler((ev) => !shortcut(ev, p));
  x.onSelectionChange(() => {
    if (!settings.copyOnSelect || !x.hasSelection()) return;
    clearTimeout(p.copyTimer);
    p.copyTimer = setTimeout(() => { const t = x.getSelection(); if (t) navigator.clipboard.writeText(t).catch(() => {}); }, 150);
  });
  x.onData((d) => send({ op: "input", term: p.term, data: applyMods(d) }));
  x.onBinary((d) => send({ op: "input", term: p.term, data: d }));
  x.textarea && x.textarea.addEventListener("focus", () => focusPane(p));
  p.xterm = x; p.fit = fit;
  paintPane(p);
}

function termInit(m) {
  const p = state.terms.get(m.term);
  if (!p) return;
  call(p.tab.server, "com.superlogical.terminal.ports", { session_id: p.tab.session_id, block_id: p.block.block_id, args: {} })
    .then((r) => { state.ports.set(`${p.tab.server}|${p.block.block_id}`, (r.ports || []).filter((x) => !x.protocol || x.protocol === "tcp")); showPorts(p); })
    .catch(() => {});
  p.cols = m.cols; p.rows = m.rows; p.owner = m.owner; p.mine = m.mine;
  if (!p.xterm) makeXterm(p);
  p.xterm.reset();
  p.xterm.resize(p.cols, p.rows);
  p.xterm.write(m.screen.replace(/\r?\n/g, "\r\n"));
  paneNote(p.term, "");
  p.retries = 0;
  scale(p);
  if (settings.autoTake && state.active === p.tab.key) requestAnimationFrame(() => fitTab(p.tab));
  paneInfo(p);
  updateBar();
}

function termMeta(m) {
  const p = state.terms.get(m.term);
  if (!p || !p.xterm) return;
  p.cols = m.cols; p.rows = m.rows; p.owner = m.owner; p.mine = m.mine;
  p.xterm.resize(p.cols, p.rows);
  scale(p);
  paneInfo(p);
  updateBar();
}

// Terminal colours when the Rex server sends none: a light and a dark set that match the page theme.
const TERM_THEMES = {
  light: { background: "#ffffff", foreground: "#1d1d1f", cursor: "#1d1d1f", cursorAccent: "#ffffff",
    selectionBackground: "#b3d7ff", black: "#1d1d1f", red: "#c9302c", green: "#1f8a3b", yellow: "#a1650b", blue: "#1a5fd0",
    magenta: "#a03fc8", cyan: "#16808f", white: "#8e8e93", brightBlack: "#6e6e73", brightRed: "#e0443e", brightGreen: "#2a9d4b",
    brightYellow: "#b97a12", brightBlue: "#2e74ea", brightMagenta: "#b452df", brightCyan: "#1d93a3", brightWhite: "#c7c7cc" },
  dark: { background: "#111113", foreground: "#e8e8ea", cursor: "#e8e8ea", cursorAccent: "#111113",
    selectionBackground: "#3a4a66", black: "#2c2c2e", red: "#ff6b62", green: "#5fd07a", yellow: "#f0c05a", blue: "#62a5ff",
    magenta: "#d48cf2", cyan: "#5fd3e0", white: "#d1d1d6", brightBlack: "#6e6e73", brightRed: "#ff8a83", brightGreen: "#7fe096",
    brightYellow: "#ffd47e", brightBlue: "#85b9ff", brightMagenta: "#e2a8f7", brightCyan: "#84e1ea", brightWhite: "#ffffff" },
};
function darkPage() {
  return settings.theme === "dark" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
}
function paneTheme(p) { return p.theme || TERM_THEMES[darkPage() ? "dark" : "light"]; }
// The title bar of a pane takes the colours of its terminal, as in the Rex apps.
// With the glass setting, the terminal draws no background of its own: the pane shows its colour,
// see-through when the pane is not selected, as in the Rex apps.
function paintPane(p) {
  const th = paneTheme(p);
  p.el.style.setProperty("--tbg", th.background || "#141416");
  p.el.style.setProperty("--tfg", th.foreground || "#e8e8ea");
  // Nearly transparent, not fully: xterm takes the opaque form of the background as the text colour of
  // inverse cells (the header row of top, for example), so it must keep the real colour.
  const bg = /^#[0-9a-f]{6}$/i.test(th.background || "") ? `${th.background}01` : "#00000001";
  if (p.xterm) p.xterm.options.theme = settings.glass ? { ...th, background: bg } : th;
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { for (const p of state.terms.values()) paintPane(p); });

function termTheme(m) {
  const p = state.terms.get(m.term);
  if (!p) return;
  const th = m.theme, pal = th.palette || [];
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
    "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];
  const theme = {};
  if (th.foreground) theme.foreground = th.foreground;
  if (th.background) theme.background = th.background;
  if (th.cursor) theme.cursor = th.cursor;
  names.forEach((n, i) => { if (pal[i]) theme[n] = pal[i]; });
  p.theme = theme;
  paintPane(p);
}

function paneInfo(p) { p.info.textContent = p.cols ? ` ${p.cols}×${p.rows}${p.mine ? "" : p.owner ? " · other owner" : ""}` : ""; }

function paneNote(term, text, isError) {
  const p = state.terms.get(term);
  if (!p) return;
  let n = p.el.querySelector(".note");
  if (!text) { if (n) n.remove(); return; }
  if (!n) { n = document.createElement("span"); p.el.append(n); }
  n.className = `note pill ${isError ? "bad" : "warn"}`;
  n.textContent = text;
}

// Keep the block's size on the server. Change only the font so that it fits the pane.
function scale(p) {
  if (!p.xterm || !p.fit || !p.cols || state.active !== p.tab.key || p.el.style.display === "none") return;
  for (let i = 0; i < 3; i++) {
    const d = p.fit.proposeDimensions();
    if (!d || !d.cols || !d.rows) return;
    const f = p.xterm.options.fontSize;
    const k = Math.min(d.cols / p.cols, d.rows / p.rows);
    const next = Math.max(6, Math.min(BASE_FONT, Math.floor(f * k * 10) / 10));
    if (Math.abs(next - f) < 0.1) break;
    p.xterm.options.fontSize = next;
  }
  if (p.xterm.cols !== p.cols || p.xterm.rows !== p.rows) p.xterm.resize(p.cols, p.rows);
}

function fitTab(tab) {
  if (!tab) return;
  // With "Take control automatically", the visible tab always owns the size of its panes.
  if ((settings.autoTake && state.active === tab.key && document.visibilityState === "visible")
      || [...tab.panes.values()].some((p) => p.mine)) takeControl(tab);
  else for (const p of tab.panes.values()) scale(p);
}

// Make rex-web the owner of every pane in the window and size each block to its pane.
function takeControl(tab) {
  if (!tab) return;
  for (const p of tab.panes.values()) {
    if (!p.xterm || p.el.style.display === "none") continue;
    p.xterm.options.fontSize = BASE_FONT;
    const d = p.fit.proposeDimensions();
    if (!d || !d.cols) continue;
    const cols = Math.max(10, d.cols), rows = Math.max(3, d.rows);
    if (p.mine && cols === p.cols && rows === p.rows) { scale(p); continue; }
    send({ op: "resize", term: p.term, cols, rows, take: true });
  }
}

function activate(key) {
  state.active = key;
  for (const t of state.tabs.values()) t.el.classList.toggle("active", t.key === key);
  $("empty").hidden = state.tabs.size > 0;
  renderTabs();
  renderTree();
  updateBar();
  const tab = state.tabs.get(key);
  if (tab) {
    requestAnimationFrame(() => {
      fitTab(tab);
      const p = tab.panes.get(tab.focused);
      if (p && p.xterm) p.xterm.focus();
    });
  }
  if (matchMedia("(max-width: 760px)").matches) $("side").classList.add("hidden");
}

function closeTab(key) {
  const tab = state.tabs.get(key);
  if (!tab) return;
  for (const id of [...tab.panes.keys()]) removePane(tab, id);
  tab.el.remove();
  state.tabs.delete(key);
  if (state.active === key) state.active = state.tabs.size ? [...state.tabs.keys()].pop() : null;
  if (state.active) activate(state.active); else { renderTabs(); updateBar(); $("empty").hidden = false; }
  saveTabs();
  renderTree();
}

function renderTabs() {
  const tabs = $("tabs");
  tabs.replaceChildren();
  for (const t of state.tabs.values()) {
    const el = document.createElement("div");
    el.className = `tab${t.key === state.active ? " active" : ""}`;
    el.setAttribute("role", "tab");
    el.tabIndex = 0;
    el.title = `${t.server}: ${t.title}`;
    const fp = t.panes.get(t.focused);
    const tile = fp ? appTile(fp.block, "small") : span("app small shell", "");
    const srv = span("tab-srv", t.server);
    const l = span("label", t.title || "window");
    const x = document.createElement("button"); x.className = "x"; x.append(icon("x")); x.title = "Close tab (the window keeps running)";
    x.setAttribute("aria-label", "Close tab");
    x.onclick = (e) => { e.stopPropagation(); closeTab(t.key); };
    el.append(tile, l, srv, x);
    el.onclick = () => activate(t.key);
    tabs.append(el);
  }
}

function updateBar() {
  const tab = state.tabs.get(state.active);
  $("termbar").hidden = !tab;
  if (!tab) return;
  $("term-title").textContent = `${tab.server} · ${tab.title}`;
  const p = tab.panes.get(tab.focused);
  $("term-size").textContent = p && p.cols ? `${p.cols} × ${p.rows}` : "";
  const panes = [...tab.panes.values()];
  const mine = panes.length && panes.every((x) => x.mine);
  const mins = $("minimised");
  mins.replaceChildren();
  for (const layer of (tab.win && tab.win.layers) || []) {
    if (layer.kind === "tiled" || layer.state !== "minimized") continue;
    const b = (layer.blocks || [])[0];
    const btn = document.createElement("button");
    btn.className = "chip";
    btn.textContent = `▢ ${b ? blockName(b) : "floating"}`;
    btn.title = "Restore this minimised pane";
    btn.onclick = () => act(call(tab.server, "session.set_layer_state", { session_id: tab.session_id, layer_id: layer.layer_id, state: "normal", focus: true }));
    mins.append(btn);
  }
  const f = findWindow(tab.server, tab.session_id, tab.window_id);
  const others = ((f && f.sess.clients) || []).filter((c) => c.connected !== false && c.name !== "rex-web");
  const cl = $("term-clients");
  cl.textContent = others.length ? `also open on: ${others.map((c) => c.label || c.name || c.kind).join(", ")}` : "";
  cl.title = others.map((c) => `${c.name || c.kind} ${c.version || ""} on ${c.platform || "?"} (${c.principal})`).join("\n");
  const o = $("term-owner");
  // Only an unusual state is shown: another client, or no client, sets the size of the panes.
  o.textContent = mine ? "" : panes.some((x) => x.owner && !x.mine) ? "another client sets the size" : "size not set";
  o.hidden = !!mine;
  o.className = "owner";
}

// ---------- keyboard ----------
// Returns true if the key was a rex-web shortcut.
// Direct shortcuts use Ctrl+Shift with keys that a browser lets a page take (C, V, F, P, K).
// Everything else uses a leader: Ctrl+Shift+Space, then one key. Chrome keeps Ctrl+Shift+W, T, N and R
// for itself (close the browser window, reopen a tab, new window, reload), so they are not used.
const LEADER_MS = 2500;
function setLeader(on) {
  clearTimeout(state.leaderTimer);
  state.leader = on;
  $("leader").hidden = !on;
  if (on) state.leaderTimer = setTimeout(() => setLeader(false), LEADER_MS);
}

function shortcut(ev, pane) {
  if (ev.type !== "keydown") return false;
  const tab = state.tabs.get(state.active);
  const p = pane || (tab && tab.panes.get(tab.focused));
  const run = (fn) => { ev.preventDefault(); fn(); return true; };
  if (state.leader) {
    if (["Shift", "Control", "Alt", "Meta"].includes(ev.key)) return true;
    setLeader(false);
    return run(() => leaderKey(ev.key, tab, p));
  }
  // Ctrl+V with an image on the clipboard: send the image to the machine of the pane (see pasteImage).
  if (settings.pasteImages && p && ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey && ev.key.toLowerCase() === "v") {
    return run(() => pasteImage(p));
  }
  if (!ev.ctrlKey || !ev.shiftKey || ev.altKey || ev.metaKey) return false;
  const k = ev.key.length === 1 ? ev.key.toUpperCase() : ev.key;
  if (k === " " || ev.code === "Space") return run(() => setLeader(true));
  switch (k) {
    case "C":
      if (!p || !p.xterm || !p.xterm.hasSelection()) return run(() => {});
      return run(() => copyText(p.xterm.getSelection()));
    case "V": return !!p;  // xterm ignores the key, and the browser sends a paste event that xterm handles
    case "P": return run(() => openPalette());
    case "K": return run(() => openSwitcher());
    case "F": return p ? run(() => openSearch(p)) : false;
  }
  return false;
}

function leaderKey(key, tab, p) {
  const k = key.length === 1 ? key.toLowerCase() : key;
  switch (k) {
    case "?": case "h": return $("help").showModal();
    case "s": case ",": return openSettings();
    case "p": return openPalette();
    case "k": return openSwitcher();
    case "o": return toggleStatus();
    case "[": case "PageUp": return nextTab(-1);
    case "]": case "PageDown": return nextTab(1);
  }
  if (!tab || !p) return toast("Open a window first");
  switch (k) {
    case "d": return split(tab.server, tab.session_id, p.block.block_id, "horizontal");
    case "e": return split(tab.server, tab.session_id, p.block.block_id, "vertical");
    case "z": return zoomPane(p);
    case "w": return closeBlock(tab.server, { session_id: tab.session_id }, p.block);
    case "t": { const f = findWindow(tab.server, tab.session_id, tab.window_id); return f && newWindow(tab.server, f.sess); }
    case "n": return newFloating(tab);
    case "r": return runCommand("pane");
    case "u": return undoClose(tab.server);
    case "f": return openSearch(p);
    case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown":
      return call(tab.server, "session.focus_direction",
        { session_id: tab.session_id, direction: k.slice(5).toLowerCase(), wrap: true }).catch((e) => toast(e.message));
    case "Escape": return;
  }
  toast(`No command on ${key} (Ctrl+Shift+Space, then ? for the list)`);
}

function copyText(text) {
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("The browser did not permit the copy"));
}

function nextTab(step) {
  const keys = [...state.tabs.keys()];
  if (!keys.length) return;
  const i = keys.indexOf(state.active);
  activate(keys[(i + step + keys.length) % keys.length]);
}

function openSearch(p) {
  let bar = p.el.querySelector(".search");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "search";
    const input = document.createElement("input");
    input.placeholder = "Search"; input.setAttribute("aria-label", "Search the scrollback");
    const opts = { decorations: { matchOverviewRuler: "#0a84ff", activeMatchColorOverviewRuler: "#ff9f0a",
      matchBackground: "#0a84ff55", activeMatchBackground: "#ff9f0aaa" } };
    input.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); p.search.clearDecorations(); bar.remove(); p.xterm.focus(); }
      else if (e.key === "Enter") { e.preventDefault(); e.shiftKey ? p.search.findPrevious(input.value, opts) : p.search.findNext(input.value, opts); }
    };
    input.oninput = () => p.search.findNext(input.value, { ...opts, incremental: true });
    bar.append(input);
    p.el.append(bar);
  }
  bar.querySelector("input").select();
  bar.querySelector("input").focus();
}

// ---------- passkey sign-in ----------
const b64u = {
  enc(buf) { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
  dec(str) { const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)).buffer; },
};
function creationOptions(o) {
  if (PublicKeyCredential.parseCreationOptionsFromJSON) return PublicKeyCredential.parseCreationOptionsFromJSON(o);
  return { ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) },
    excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64u.dec(c.id) })) };
}
function requestOptions(o) {
  if (PublicKeyCredential.parseRequestOptionsFromJSON) return PublicKeyCredential.parseRequestOptionsFromJSON(o);
  return { ...o, challenge: b64u.dec(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64u.dec(c.id) })) };
}
function credentialJSON(c) {
  if (c.toJSON) return c.toJSON();
  const r = c.response, out = { id: c.id, rawId: b64u.enc(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), response: { clientDataJSON: b64u.enc(r.clientDataJSON) } };
  if (r.attestationObject) { out.response.attestationObject = b64u.enc(r.attestationObject); out.response.transports = r.getTransports ? r.getTransports() : []; }
  if (r.authenticatorData) { out.response.authenticatorData = b64u.enc(r.authenticatorData); out.response.signature = b64u.enc(r.signature); if (r.userHandle) out.response.userHandle = b64u.enc(r.userHandle); }
  return out;
}
async function authPost(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Rex-Web": "1" }, body: JSON.stringify(body || {}) });
  const text = await r.text();
  if (!r.ok) throw new Error(text.replace(/^rex-web: /, "").trim() || r.statusText);
  return text ? JSON.parse(text) : {};
}
async function authStatus() {
  try { const r = await fetch("/auth/status", { cache: "no-store" }); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
async function passkeySignIn() {
  const o = await authPost("/auth/login/options");
  const cred = await navigator.credentials.get({ publicKey: requestOptions(o.options) });
  await authPost("/auth/login/verify", { token: o.token, credential: credentialJSON(cred) });
}
async function passkeyAdd(code, name) {
  const o = await authPost("/auth/register/options", { code, name });
  const cred = await navigator.credentials.create({ publicKey: creationOptions(o.options) });
  await authPost("/auth/register/verify", { token: o.token, credential: credentialJSON(cred) });
}
function showAuth(st) {
  $("auth").hidden = false;
  $("auth-signin").disabled = !(st && st.passkeys);
  $("auth-msg").textContent = st && st.passkeys ? "" : "No passkey is set up yet. Run `rex-web enroll` on the server and add a passkey with the code.";
  if (st && st.passkeys) $("auth-signin").focus(); else $("auth-code").focus();
}
async function authDone() {
  $("auth").hidden = true;
  if (!state.booted) { state.booted = true; restoreTabs(); }
  if (!state.ws || state.ws.readyState > 1) connect();
}
async function boot() {
  const st = await authStatus();
  if (st && st.mode === "passkey" && !st.authenticated) return showAuth(st);
  $("btn-lock").hidden = !(st && st.mode === "passkey");
  authDone();
}
async function lock() {
  try { await authPost("/auth/logout"); } catch (e) { /* reload anyway */ }
  location.reload();
}
async function renderPasskeys() {
  const box = $("passkeys");
  box.replaceChildren();
  let r;
  try { r = await (await fetch("/auth/passkeys")).json(); } catch (e) { box.textContent = "Passkeys: not available"; return; }
  for (const k of r.passkeys || []) {
    const row = document.createElement("div");
    row.className = "passkey";
    const when = (t) => (t ? new Date(t * 1000).toLocaleDateString() : "never");
    row.append(span("", `${k.name} · added ${when(k.created)} · last used ${when(k.last_used)} `));
    const rm = document.createElement("button");
    rm.textContent = "Remove"; rm.className = "danger";
    rm.onclick = async () => {
      if (!(await confirmBox("Remove passkey", `Remove the passkey "${k.name}"? It can no longer sign in.`))) return;
      try { await authPost("/auth/passkeys/remove", { id: k.id }); renderPasskeys(); } catch (e) { toast(e.message); }
    };
    row.append(rm);
    box.append(row);
  }
}

// ---------- small UI parts ----------
function ask(title, label, value) { return dialogBox(title, label, value, "", true); }
function confirmBox(title, text) { return dialogBox(title, "", "", text, false).then((v) => v !== null); }
function dialogBox(title, label, value, text, withInput) {
  const d = $("dlg"), input = $("dlg-input");
  $("dlg-title").textContent = title;
  $("dlg-label").textContent = label;
  $("dlg-text").textContent = text;
  $("dlg-label").hidden = !withInput; input.hidden = !withInput;
  input.value = value;
  // Enter in the field confirms. (The form's implicit submit would use its first button, Cancel.)
  input.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); d.close("ok"); } };
  return new Promise((resolve) => {
    d.onclose = () => resolve(d.returnValue === "ok" ? input.value : null);
    d.returnValue = "";
    d.showModal();
    if (withInput) input.select(); else $("dlg-ok").focus();
  });
}

let toastTimer;
function toast(text) {
  const el = $("toast");
  el.textContent = text; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
}

function saveTabs() {
  try {
    localStorage.setItem("rexweb.windows", JSON.stringify([...state.tabs.values()].map((t) =>
      ({ server: t.server, session_id: t.session_id, window_id: t.window_id }))));
  } catch (e) { /* storage is optional */ }
}
function restoreTabs() {
  let tabs = [];
  try { tabs = JSON.parse(localStorage.getItem("rexweb.windows") || "[]"); localStorage.removeItem("rexweb.tabs"); } catch (e) { tabs = []; }
  state.restore = tabs;
}
// Open the saved tabs once their server has sent its tree.
function openRestored() {
  if (!state.restore) return;
  const left = [];
  for (const x of state.restore) {
    const s = state.servers.get(x.server);
    if (!s || !s.ready) { left.push(x); continue; }
    if (findWindow(x.server, x.session_id, x.window_id)) openWindow(x.server, x.session_id, x.window_id);
  }
  state.restore = left.length ? left : null;
}

// ---------- wiring ----------
document.addEventListener("keydown", (ev) => {
  if (ev.target && ev.target.closest && ev.target.closest(".xterm")) return;  // xterm runs shortcut() itself
  if (ev.target && /^(INPUT|TEXTAREA)$/.test(ev.target.tagName)) return;
  shortcut(ev, null);
});
$("btn-help").onclick = () => $("help").showModal();
$("btn-settings").onclick = () => openSettings();
$("btn-servers").onclick = () => openServers();
$("btn-lock").onclick = () => lock();
$("auth-signin").onclick = async () => {
  $("auth-msg").textContent = "";
  try { await passkeySignIn(); authDone(); $("btn-lock").hidden = false; }
  catch (e) { $("auth-msg").textContent = e.name === "NotAllowedError" ? "The sign-in was cancelled or timed out." : e.message; }
};
$("auth-add").onclick = async () => {
  $("auth-msg").textContent = "";
  try { await passkeyAdd($("auth-code").value.trim(), $("auth-name").value.trim() || "passkey"); authDone(); $("btn-lock").hidden = false; }
  catch (e) { $("auth-msg").textContent = e.name === "NotAllowedError" ? "The passkey was not created (cancelled or timed out)." : e.message; }
};
$("auth-code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("auth-add").click(); });
$("passkey-add").onclick = async () => {
  const name = await ask("Add a passkey", "A name for the new passkey, such as the device", "");
  if (name === null) return;
  try { await passkeyAdd("", name.trim() || "passkey"); toast("Passkey added"); renderPasskeys(); } catch (e) { toast(e.name === "NotAllowedError" ? "Cancelled" : e.message); }
};
$("servers-discover").onclick = () => discoverServers();
$("servers-add").onclick = () => {
  const name = $("servers-name").value.trim(), url = $("servers-url").value.trim();
  act(request("server_add", { name, url }), `${name} added`).then((r) => { if (r) { $("servers-name").value = ""; $("servers-url").value = ""; } });
};
$("panebar-prev").onclick = () => stepPane(-1);
$("panebar-next").onclick = () => stepPane(1);
{
  let x0 = null, y0 = null;
  $("terms").addEventListener("touchstart", (e) => { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } }, { passive: true });
  $("terms").addEventListener("touchend", (e) => {
    if (x0 === null || !isNarrow()) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) stepPane(dx < 0 ? 1 : -1);
  }, { passive: true });
  matchMedia("(max-width: 760px)").addEventListener("change", () => { for (const t of state.tabs.values()) syncTab(t); });
}
for (const b of document.querySelectorAll("#keybar button")) {
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => {
    if (b.dataset.mod) { mods[b.dataset.mod] = !mods[b.dataset.mod]; renderMods(); return; }
    keybarSend(JSON.parse(`"${b.dataset.seq}"`));
  };
}
applySettings();
$("btn-notify").onclick = async () => {
  if (!("Notification" in window)) return toast("This browser has no notifications");
  const r = await Notification.requestPermission();
  toast(r === "granted" ? "Notifications are on" : "Notifications are off");
};
$("settings-form").addEventListener("submit", (e) => e.preventDefault());
$("toggle-side").onclick = () => $("side").classList.toggle("hidden");
$("side-close").onclick = () => $("side").classList.add("hidden");
$("btn-switch").onclick = () => openSwitcher();
$("btn-float").onclick = () => { const t = state.tabs.get(state.active); if (t) newFloating(t); };
$("btn-take").onclick = () => takeControl(state.tabs.get(state.active));
$("btn-resync").onclick = () => { const t = state.tabs.get(state.active); if (t) for (const p of t.panes.values()) openStream(p); };
$("btn-split-r").onclick = () => barSplit("horizontal");
$("btn-split-d").onclick = () => barSplit("vertical");
$("btn-close-block").onclick = () => {
  const t = state.tabs.get(state.active);
  const p = t && t.panes.get(t.focused);
  if (p) closeBlock(t.server, { session_id: t.session_id }, p.block);
};
function barSplit(direction) {
  const t = state.tabs.get(state.active);
  if (t && t.focused) split(t.server, t.session_id, t.focused, direction);
}
// Re-fit when the terminal area changes size (window resize, sidebar toggle).
let fitTimer;
new ResizeObserver(() => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => fitTab(state.tabs.get(state.active)), 120);
}).observe($("terms"));

// After a tree update, open saved tabs and a window that the user just created.
function afterTree(m) {
  openRestored();
  const po = state.pendingOpen;
  if (po && po.server === m.server && findWindow(po.server, po.session_id, po.window_id)) {
    state.pendingOpen = null;
    openWindow(po.server, po.session_id, po.window_id);
  }
}

boot();
