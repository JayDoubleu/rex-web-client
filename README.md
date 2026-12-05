# rex-web-client

A web client for [Rex](https://www.superlogical.com/rex), the terminal multiplexer. It shows the sessions of several
Rex servers in one browser tab: windows, split panes, live terminals, program status, files and port forwards. It
works on Linux, Windows, iPads and phones, and on any machine that has a browser.

> **Unofficial.** rex-web is not made by Superlogical and is not a Rex product. It uses the documented Rex
> control API, and some stream formats that Rex does not document (see [How it works](#how-it-works)). A Rex
> update can change them without notice.

> [!WARNING]
> **Use it at your own risk.** rex-web gives a web page full control of the terminals on your machines: anyone
> who gets into it can run any command as you, on every Rex server in its list. It is a personal project and a
> prototype. It comes with **no warranty and no guarantee** of any kind (see the [MIT licence](LICENSE)), and nobody
> checked it in a security audit.
>
> **You are responsible** for how you install, publish and use it, and for the machines and data that you connect
> to it. Before you use it, read [Security](#security) and [docs/security.md](docs/security.md), and make sure that
> you understand how each layer works: Tailscale, the Rex identity check, the login check, and the passkeys. If you
> are not sure what a step does, do not publish rex-web outside your own computer.
>
> **Let a strong coding agent review your setup.** Before you rely on it, ask a capable AI coding agent to read this
> repository and your own configuration (your environment file, `tailscale serve` settings, Tailscale policy, Fly
> settings), and to look for mistakes. A small misconfiguration, such as a public port or a wrong login list, can
> open your shells to others.

![A tour of rex-web: windows with panes, the status overview, a blocked deploy, live graphics, and the light and dark themes](docs/demo/tour.gif)

| | |
| --- | --- |
| ![Panes as rounded cards, with a sidebar grouped by machine and session (dark, glass)](docs/demo/storefront-dark.webp) | ![The same window in the light theme](docs/demo/storefront-light.webp) |
| ![The status overview: blocked, error, working and done, on every server](docs/demo/status-dark.webp) | ![Live graphics: iTerm2 inline images and sixel in four panes](docs/demo/graphics-dark.webp) |

<p>
<img src="docs/demo/phone-dark.webp" width="200" alt="Phone layout: one pane at a time, with a key bar">
<img src="docs/demo/phone-sidebar-light.webp" width="200" alt="Phone layout: the sidebar over the terminal">
<img src="docs/demo/storefront-light-solid.webp" width="420" alt="The light theme with the glass setting off">
</p>

<details>
<summary>More screenshots</summary>

| | |
| --- | --- |
| ![The status overview in the light theme](docs/demo/status-light.webp) | ![Live graphics in the light theme](docs/demo/graphics-light.webp) |

<p>
<img src="docs/demo/phone-light.webp" width="200" alt="Phone layout in the light theme">
<img src="docs/demo/phone-sidebar-dark.webp" width="200" alt="The phone sidebar in the dark theme">
</p>
</details>

The images come from a masked demo: two local Rex servers with made-up projects and mock programs.
`tools/demo/` makes them again.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Security](#security)
- [How it works](#how-it-works)
- [Integrations](#integrations)
- [Development](#development)
- [Limits](#limits)
- [Licence](#licence)

## Features

**Look**

- The page looks like the Rex apps on macOS. A sidebar groups the windows by machine and session. Each window has a
  coloured tile for its program, its title, its folder, and its status in a label below.
- Each tiled pane is a separate rounded card. The title bar of a pane has the colours of its terminal.
- Light, dark and system themes, with a switch at the top right. With the Glass setting (on by default), a soft
  colour gradient is the background, and the panes are see-through with a blur. The selected pane is almost solid.
- The page loads no external files. The icons are inline SVG.

**Sessions, windows and panes**

- Create, rename and kill sessions. Create, rename, close and move windows. Place a detached block back in a window.
- A tab shows one Rex window as Rex lays it out: the tiled panes, a zoomed pane, and the floating panes above them.
  Each pane is a live terminal (xterm.js).
- Split, zoom, float, minimise and close a pane. Drag a border between panes to resize them. Drag a pane by its
  title bar onto another pane to swap or move it. Double-click a title to rename the pane.
- Undo a close for about a minute.
- A new pane starts in the folder of the selected pane.
- Fold and unfold servers and sessions in the sidebar. Drag a session or a window to change the order.
- **Size.** By default rex-web fits the panes to the browser window and becomes the owner of their size, so other
  clients (for example the Rex iPad app) get this size too. A setting turns this off.

**Program status and events**

- **Program status (OSC 7501).** The status that a program reports shows in the title bar of its pane and under its
  window in the sidebar, with the time since it changed. Claude Code reports its status this way. See the
  [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status).
- **Status overview.** The eye button lists the panes on every server in the groups Blocked, Error, Working and
  Done, as in the Rex apps. A click opens the pane.
- **Notifications.** When a pane becomes blocked, fails, or finishes after work, rex-web shows a desktop
  notification (or a short message, if the page is in view). The tab title counts the blocked panes.
- The bell, desktop notifications (OSC 9 and 777), clipboard copies (OSC 52), progress reports (OSC 9;4), and
  Program Resume records (OSC 7577).

**Files, images and ports**

- Drop files on a pane to upload them to the machine of the pane. Rex types their paths. A progress bar shows.
- Ctrl+V with an image on the clipboard uploads the image, and Rex types its path. So image paste also works for
  Claude Code on a remote server. A pasted screenshot is made smaller first (WebP, at most 2000 pixels; a setting).
- Download a file from the machine of a pane.
- Click a port that a program listens on: rex-web makes a Rex tunnel and opens the port in a new browser tab
  (HTTP and WebSocket, so dev servers with live reload work).
- Inline images in the terminal: sixel and iTerm2 (OSC 1337).

**Keyboard, touch and more**

- Shortcuts: Ctrl+Shift+C and V (copy, paste), F (search the scrollback), P (command palette), K (go to any window).
  Other commands use a leader key: Ctrl+Shift+Space, then one key (for example D to split, Z to zoom, O for the
  status overview, ? for the list). Browsers keep Ctrl+Shift+W, T, N and R for themselves.
- The command palette also lists the actions of the Rex server (for example Lua actions from your Rex config).
- Phones: one pane at a time, a swipe or ‹ › to change the pane, and a key bar with Esc, Tab, Ctrl, Alt and the
  arrows.
- Server tools: version, sessions, Tailscale state, config problems and reload, paired devices, and pairing of a
  new device with a QR code (for a local server).
- Several browsers can show the same pane at the same time.

## Quick start

You need [Rex](https://www.superlogical.com/rex) on the machines that you want to reach, Python 3.12 or later, and
[uv](https://docs.astral.sh/uv/).

### Try it on one machine

```sh
git clone https://github.com/JayDoubleu/rex-web-client.git
cd rex-web-client
REXWEB_AUTH=tailscale REXWEB_SERVERS=local=unix:/run/user/$(id -u)/rex/server.sock uv run rex-web serve --dev
```

Open <http://127.0.0.1:8765>. `--dev` accepts requests without a Tailscale login, on 127.0.0.1 only, and
`REXWEB_AUTH=tailscale` turns the passkey off (a passkey needs a real host name, not `127.0.0.1`). So any program
on this machine can use your terminals through it. Use it only on a machine where only you have an account, and
stop it when you are done.

To see the demo from the screenshots instead (it needs `numpy` and `Pillow` for the graphics), run
`tools/demo/setup.sh` and open <http://127.0.0.1:8790>. `tools/demo/setup.sh stop` stops it.

### Install on a machine in your tailnet

rex-web is a small bridge: the browser talks to the bridge, and the bridge talks to the Rex servers. Publish the
bridge only on your [Tailscale](https://tailscale.com) network.

```sh
# On the bridge machine. The service expects the repository at ~/rex-web.
git clone https://github.com/JayDoubleu/rex-web-client.git ~/rex-web
cd ~/rex-web
./deploy/install.sh
sudo tailscale serve --bg --https=443 http://127.0.0.1:8765
rex-web enroll        # prints a one-time code for the first passkey
```

`install.sh` makes the venv with uv, writes `~/.config/rex-web/env` on the first run (the local Rex server, and the
Tailscale login of the machine's owner), and starts the user service `rex-web.service`. The service starts at boot
if linger is on for your user (`loginctl enable-linger`).

Open `https://<bridge>.<tailnet>.ts.net`, choose "Add a passkey", and enter the code. If you save the passkey in
Google Password Manager (Chrome) or iCloud Keychain, it is then available on your other devices with the same
account. Then add your other Rex servers with the server icon at the foot of the sidebar ("Find servers" lists
the `rex-*` devices on the tailnet).

A remote Rex server accepts the bridge as the Tailscale identity of the bridge machine. Run the bridge on a machine
that your own Tailscale user owns, not a tagged device.

### Always-on hub on Fly.io

`deploy/fly/` runs rex-web as a hub on [Fly.io](https://fly.io) for a few dollars a month. It stays up when your
own machines sleep. See [deploy/fly/README.md](deploy/fly/README.md).

The hub is **reachable only from your own tailnet**. The Fly machine has no public IP address and no public
service: Tailscale runs inside it, and `tailscale serve` publishes the page only on your tailnet, at
`https://<device name>.<tailnet>.ts.net`. Nobody on the internet can open the page or see that it exists. The hub
then reaches your Rex servers over the same tailnet.

## Configuration

Environment variables (for the service: `~/.config/rex-web/env`):

| Variable | Meaning |
| --- | --- |
| `REXWEB_SERVERS` | The first list of servers: `name=url` pairs, comma separated. `url` is `unix:/run/user/<uid>/rex/server.sock` or `https://<rex device>.<tailnet>.ts.net`. Later changes from the page go to `servers.json`. |
| `REXWEB_SERVERS_FILE` | The server list that the page changes. The default is `~/.config/rex-web/servers.json`. |
| `REXWEB_ALLOWED_LOGINS` | Tailscale logins that may use rex-web, comma separated. |
| `REXWEB_HOST`, `REXWEB_PORT` | Listen address. The default is `127.0.0.1:8765`. |
| `REXWEB_AUTH` | `passkey` (default) or `tailscale` (no passkey). |
| `REXWEB_DATA` | Data folder for passkeys and sessions. The default is `~/.local/state/rex-web`. |
| `REXWEB_SESSION_HOURS` | How long a browser session lasts. The default is 12. |
| `REXWEB_FORWARD_SLOTS` | Port forward slots, such as `8401-8404` (the default). Publish each one with `tailscale serve --bg --https=<slot> http://127.0.0.1:<slot + 10000>`. |
| `REXWEB_PUBLIC_HOST` | The host name in the addresses of port forwards. The default is the host name of the request. |
| `REXWEB_ALLOWED_HOSTS` | More host names that the bridge accepts, comma separated. The bridge always accepts `localhost`, `127.0.0.1`, `[::1]` and `*.ts.net`, and refuses other names (against DNS rebinding). |

Commands: `rex-web serve [--dev] [--host H] [--port P]` (the default command) and `rex-web enroll` (a code for one
new passkey, valid for 10 minutes and 5 tries).

The settings in the page (theme, glass, font, cursor, notifications, key bar and more) are kept in the browser.

## Security

rex-web can type into every terminal on every Rex server in its list. **Treat access to rex-web like SSH access to
all those machines.** The safety of a setup depends on all the layers below. rex-web does not make an unsafe
network safe.

**The same path as the Rex apps, plus a passkey.** The official Rex apps (for example the iPad app) reach a Rex
server over Tailscale, and the Rex server checks that the device belongs to you. rex-web uses the same path: the
bridge connects to each Rex server over your tailnet as your own device, so the Rex server makes the same check.
In front of the bridge, rex-web adds its own layers: the login check, and a **passkey** for each browser session.
So a device of yours that someone else uses (stolen, or left unlocked) still cannot open your shells without your
fingerprint, face or PIN.

A request from a browser must pass these layers, in this order:

1. **Your tailnet.** Only devices in your Tailscale network can reach the bridge. Nothing is open on the
   internet or on a LAN.
2. **The login check.** `tailscale serve` adds the Tailscale login of the person to each request. rex-web accepts
   only the logins in `REXWEB_ALLOWED_LOGINS`.
3. **The passkey.** A browser session starts only after a passkey confirms it.
4. **The browser rules.** A host name check, same-origin checks, a Content-Security-Policy that permits no
   external files, and a fixed list of Rex methods.
5. **The Rex servers.** Each Rex server checks who the bridge is (its Tailscale owner, or the Unix user for a local
   socket) and refuses other users and tagged devices.

Details:

- The bridge listens only on 127.0.0.1. Publish it with `tailscale serve`. Never with `tailscale funnel`.
- The bridge accepts only the Tailscale logins in `REXWEB_ALLOWED_LOGINS`, from the `Tailscale-User-Login` header
  that `tailscale serve` sets.
- **Passkey sign-in** (WebAuthn) is on by default: a browser session starts only after a passkey (Touch ID, Windows
  Hello, a phone, a security key) confirms it. A passkey saved in Google Password Manager from Chrome syncs to Chrome
  on your other computers and to your Android devices, so one passkey works on all of them. iCloud Keychain does the
  same on Apple devices. A synced passkey is only as safe as that account (see
  [docs/security.md](docs/security.md)). The session cookie is HttpOnly and SameSite=Strict, and Secure over HTTPS.
  The bridge keeps only a SHA-256 hash of it.
- The bridge accepts only its own host names (against DNS rebinding), checks the origin of the WebSocket and of
  every POST, and lets the browser call only a fixed list of Rex methods. The Content-Security-Policy permits no
  external scripts, styles or frames (it permits inline styles and WebAssembly for the image addon).
- A local user on the bridge machine can send a forged login header to 127.0.0.1. Run the bridge on a machine
  where only you have an account.
- Whoever controls the bridge machine, your Tailscale account, or the account that holds your passkeys can reach
  every shell. Protect them with strong sign-in and two-factor authentication.
- Do not let AI agents or other automated programs run on a device that can reach the bridge as you. Give such
  machines a Tailscale tag, so that the Rex servers refuse them (see [docs/security.md](docs/security.md)).

See [docs/security.md](docs/security.md) for the layers and a Tailscale policy example, and
[SECURITY.md](SECURITY.md) to report a problem.

## How it works

```mermaid
flowchart LR
    subgraph devices["Your devices"]
        browser["Browser<br/>laptop, phone or tablet"]
        app["Rex app<br/>iPad or Mac"]
    end

    subgraph tailnet["Your tailnet: WireGuard, nothing on the internet"]
        subgraph bridge["Bridge machine: one of your machines, or the Fly.io hub"]
            serve["tailscale serve<br/>HTTPS, adds your Tailscale login"]
            rexweb["rex-web bridge on 127.0.0.1<br/>1. host name check<br/>2. login check<br/>3. passkey session<br/>4. origin check and method list"]
            localrex["Rex server<br/>on the same machine"]
        end
        rexa["Rex server<br/>workstation"]
        rexb["Rex server<br/>build machine"]
        agent["Agent machine<br/>tag:agent"]
    end

    browser -- "HTTPS" --> serve
    serve --> rexweb
    rexweb -- "Unix socket" --> localrex
    rexweb -- "control API and streams,<br/>as your Tailscale identity" --> rexa
    rexweb --> rexb
    app -. "the same Tailscale path<br/>and identity check" .-> rexa
    agent -. "refused: a tagged device<br/>is not your user" .-x rexa
```

- A **browser** reaches the bridge only through your tailnet. `tailscale serve` adds your Tailscale login, and the
  bridge checks the host name, the login, the passkey session, the origin and the Rex method of each request.
- The **bridge** connects to each Rex server: over a Unix socket on its own machine, and over the tailnet to your
  other machines. The Rex servers accept it because it is your device. This is the same check that the **Rex
  apps** pass.
- A machine with a **Tailscale tag** (for example a machine where AI agents run) is not your user, so the Rex
  servers refuse it.

The bridge (`rexweb/server.py`, Python and aiohttp) keeps one control connection to each Rex server. The browser
talks only to the bridge, over one WebSocket. The page is plain JavaScript, with no build step.

- **Control API (documented).** Every method comes from the server's own API description (`rex api list`,
  `rex api describe METHOD`, and the [Server API docs](https://www.superlogical.com/rex/docs/automate/server-api)).
  The control connection is a WebSocket at `/api/control` with the subprotocol `rex.control.v1`.
- **Events (documented).** Terminal events arrive as `block_event` (see the
  [events reference](https://www.superlogical.com/rex/docs/reference/events)).
- **Terminal stream (not documented).** `data.connect` gives a ticket for a WebSocket at `/api/data` with the
  subprotocol `rex.data.terminal.v1`. After a short binary handshake, the server sends a Ghostty snapshot and then
  the program output, with its own messages inline as `ESC _ rex1;<nonce>;<json> ESC \`. xterm.js cannot read a
  Ghostty snapshot, so the bridge reads the first screen with `com.superlogical.terminal.format` instead.
- **Files and port forwards (not documented).** Uploads, downloads and each TCP connection of a forward use a
  `rex.data.bytes.v1` stream: raw bytes in binary frames, and an empty frame at the end. A forward is a block with
  the flavour `com.superlogical.tunnel.dial`.

The undocumented parts were learned from the behaviour of Rex with our own clients and servers. rex-web contains no
code from Rex or from other unofficial clients.

## Integrations

- `integrations/graphics/rex-graphics-live`: live graphics with numpy and Pillow: a Mandelbrot zoom and a plasma
  (iTerm2 inline PNG frames), a colour wheel (sixel, with a small encoder in Python), and a CPU chart.
- `integrations/graphics/rex-graphics-demo`: graphics with gnuplot and chafa (sixel): a plot, a live CPU chart,
  and an image.

## Development

The page is in `rexweb/static` (no build step). The vendored xterm.js files are in `rexweb/static/vendor`, checked
against the npm registry checksums in `SHA256SUMS`.

| Tool | What it does |
| --- | --- |
| `tools/test_auth.py` | Tests the passkey sign-in with a software authenticator, without a browser or a Rex server. Run: `uv run --with soft-webauthn --with "cryptography>=46" python tools/test_auth.py`. |
| `tools/e2e.py` | Tests a running bridge with real Rex servers: the server trees, a new session, typing and output, Take control, and a refused method. It deletes its session. |
| `tools/e2e_shared.py` | Tests that two browser connections show the same block through one shared stream. It deletes its session. |
| `tools/demo/setup.sh` | Starts the masked demo: two Rex servers (`studio`, `build-box`) on Unix sockets with a fake home folder, made-up projects, and mock programs that report their status. It starts a bridge on 127.0.0.1:8790. `setup.sh stop` stops it. |
| `tools/demo/capture.py` | Takes the screenshots and `tour.gif` of the demo with Playwright and Chromium. Run: `uv run --with playwright --with pillow python tools/demo/capture.py`. |

CI runs `tools/test_auth.py`, a Python lint (ruff 0.15.7, with the rules in `pyproject.toml`), a syntax check of `app.js`, and a check of the vendored files against `SHA256SUMS`.

## Limits

- Only terminal blocks show as live panes. Other block types show as an empty pane with a note.
- Rex key bindings from the config file are not used. The shortcuts are a fixed set, and the Rex actions are in
  the palette.
- The first screen comes from `terminal.format`, not from the Ghostty snapshot, so a few bytes of output can be
  lost in the gap. **Resync** reads the screen again.
- A forward is reached at a slot address, not at the original host and port. An application that builds absolute
  links with its own host name can break.
- The terminal and file stream formats are not documented and can change in a Rex update.

## Licence

rex-web-client is under the [MIT licence](LICENSE). The vendored files in `rexweb/static/vendor` keep their own MIT
licences: xterm.js and its addons (`LICENSE-xterm`, `LICENSE-addon-image`, and `addon-image.js.LICENSE.txt` for the
code that the image addon bundles), and `qrcode.js` (`LICENSE-qrcode`). See
[rexweb/static/vendor/README.md](rexweb/static/vendor/README.md) for the versions.

Rex and Superlogical are names of their owners.
