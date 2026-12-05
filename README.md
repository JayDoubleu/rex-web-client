<div align="center">

# rex-web-client

**Your Rex sessions in a browser tab.**

An unofficial web client for [Rex](https://www.superlogical.com/rex), the terminal multiplexer.
Windows, split panes, live terminals and program status from all your Rex servers, on any device with a browser.

[![CI](https://github.com/JayDoubleu/rex-web-client/actions/workflows/ci.yml/badge.svg)](https://github.com/JayDoubleu/rex-web-client/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-blue.svg)
![Unofficial](https://img.shields.io/badge/Rex-unofficial%20client-orange.svg)

[Getting started](#getting-started) ·
[How it works](#how-it-works) ·
[Security](#security) ·
[Features](#features) ·
[Configuration](#configuration)

![A tour of rex-web: windows with panes, the status overview, a blocked deploy, live graphics, and the light and dark themes](docs/demo/tour.gif)

</div>

> [!WARNING]
> **Use it at your own risk.** rex-web gives a web page full control of the terminals on your machines. Anyone who
> gets into it can run any command as you. It is a personal project and a prototype, with **no warranty and no
> guarantee** of any kind, and it had no security audit.
>
> **You are responsible** for how you install, publish and use it. Read [Security](#security) first, and make sure
> that you understand each layer. A good extra check: ask a strong AI coding agent to read this repository and your
> own configuration, and to look for mistakes. A small error, such as a public port, can open your shells to others.

> [!NOTE]
> rex-web is **not made by Superlogical** and is not a Rex product. It uses the documented Rex control API, and some
> stream formats that Rex does not document. A Rex update can change them.

## Why

Rex has apps for macOS and iPad. rex-web adds a client for everything else: Linux, Windows, Android, or a borrowed
computer. One page shows all your Rex servers, and it is the same page on every device.

## Highlights

- **Looks like the Rex apps.** A sidebar grouped by machine and session, panes as rounded cards, light and dark
  themes, and an optional glass look.
- **Real Rex windows.** Splits, zoom, floating panes, drag and drop, and undo. Rex keeps the layout, so the iPad app
  shows the same windows.
- **Program status.** See which panes are working, blocked or done, on every server. Get a notification when
  Claude Code or another program needs you.
- **Files and images.** Drop files on a pane, or paste a screenshot, and Rex types the path. This also works for
  Claude Code on a remote machine.
- **Open ports.** Click a port that a dev server uses, and rex-web opens it in a new tab through Rex.
- **Graphics.** Inline images with sixel and the iTerm2 protocol.
- **Phones.** One pane at a time, swipe between panes, and a key bar with Esc, Tab, Ctrl and the arrows.
- **Private by design.** Only your tailnet can reach it, and each browser signs in with a passkey.

## Screenshots

| | |
| --- | --- |
| ![Panes as rounded cards, with a sidebar grouped by machine and session (dark, glass)](docs/demo/storefront-dark.webp) | ![The same window in the light theme](docs/demo/storefront-light.webp) |
| ![The status overview: blocked, error, working and done, on every server](docs/demo/status-dark.webp) | ![Live graphics: iTerm2 inline images and sixel in four panes](docs/demo/graphics-dark.webp) |

<p align="center">
<img src="docs/demo/phone-dark.webp" width="200" alt="Phone layout: one pane at a time, with a key bar">
<img src="docs/demo/phone-sidebar-light.webp" width="200" alt="Phone layout: the sidebar over the terminal">
<img src="docs/demo/storefront-light-solid.webp" width="420" alt="The light theme with the glass setting off">
</p>

<details>
<summary>More screenshots</summary>

| | |
| --- | --- |
| ![The status overview in the light theme](docs/demo/status-light.webp) | ![Live graphics in the light theme](docs/demo/graphics-light.webp) |

<p align="center">
<img src="docs/demo/phone-light.webp" width="200" alt="Phone layout in the light theme">
<img src="docs/demo/phone-sidebar-dark.webp" width="200" alt="The phone sidebar in the dark theme">
</p>
</details>

All images come from a masked demo with made-up projects. `tools/demo/` makes them again.

## How it works

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.webp">
  <img src="docs/architecture-light.webp" width="860" alt="How rex-web works: a browser reaches the rex-web bridge only through your tailnet, through tailscale serve. The bridge checks the host name, the login, the passkey and the origin, and then connects to each Rex server as your own device. The Rex apps use the same path. A tagged agent machine is refused.">
</picture>
</p>

1. A **browser** reaches the bridge only through your tailnet. `tailscale serve` adds your Tailscale login.
2. The **bridge** checks the host name, the login, the passkey session and the origin of each request.
3. The bridge connects to each **Rex server** as your own device: over the tailnet, or over a Unix socket on the
   same machine. The Rex server checks that the device is yours. The **Rex apps** pass the same check.
4. A machine with a **Tailscale tag**, for example a machine where AI agents run, is not your user. The Rex servers
   refuse it.

The bridge is a small Python program (aiohttp). The page is plain JavaScript with xterm.js, and it has no build
step and loads no external files.

## Getting started

### Requirements

- [Rex](https://www.superlogical.com/rex) on each machine that you want to reach
- Python 3.12 or later, and [uv](https://docs.astral.sh/uv/)
- [Tailscale](https://tailscale.com) on the bridge machine and on your devices (not needed for a local try)

### Try it on one machine

```sh
git clone https://github.com/JayDoubleu/rex-web-client.git
cd rex-web-client
REXWEB_AUTH=tailscale REXWEB_SERVERS=local=unix:/run/user/$(id -u)/rex/server.sock \
  uv run rex-web serve --dev
```

Then open <http://127.0.0.1:8765>.

> [!CAUTION]
> This mode has **no login and no passkey**. Any program on the machine can use your terminals through it. Use it
> only on a machine where only you have an account, and stop it when you are done. **Never publish a `--dev`
> bridge** (for example with `tailscale serve`). It accepts requests without a login only from `localhost`.

To see the demo from the screenshots instead, run `tools/demo/setup.sh` and open <http://127.0.0.1:8790>. It needs
`numpy` and `Pillow` for the graphics. `tools/demo/setup.sh stop` stops it.

### Run it on your tailnet

On the machine that runs the bridge:

```sh
git clone https://github.com/JayDoubleu/rex-web-client.git ~/rex-web   # the service expects ~/rex-web
cd ~/rex-web
./deploy/install.sh                                         # venv, config file, user service
sudo tailscale serve --bg --https=443 http://127.0.0.1:8765 # publish it on your tailnet only
loginctl enable-linger "$USER"                              # start the service at boot
.venv/bin/rex-web enroll                                    # a code for the first passkey
```

Then:

1. Open `https://<bridge>.<tailnet>.ts.net`.
2. Choose **Add a passkey**, and enter the code.
3. Add your other Rex servers: the server icon at the foot of the sidebar, then **Find servers**.

Run the bridge on a machine that your own Tailscale user owns, not a tagged device. The Rex servers accept the
bridge as that user.

### Always-on hub on Fly.io

`deploy/fly/` runs rex-web on a small [Fly.io](https://fly.io) machine for a few dollars a month. It stays up when
your own machines sleep. See [deploy/fly/README.md](deploy/fly/README.md).

The hub is **reachable only from your own tailnet**. The Fly machine has no public IP address and no public
service. Tailscale runs inside it, and `tailscale serve` publishes the page only on your tailnet. Nobody on the
internet can open the page.

> [!NOTE]
> The **host name is public**, not the page. `tailscale serve` gets an HTTPS certificate for
> `<device>.<tailnet>.ts.net`, and every certificate goes into public Certificate Transparency logs. So anyone can
> find the device name and the tailnet name. Choose a device name that tells nothing about you or your machines.

## Security

rex-web can type into every terminal on every Rex server in its list. **Treat access to it like SSH access to all
those machines.**

### The same path as the Rex apps, plus a passkey

The Rex apps, for example the iPad app, reach a Rex server over Tailscale, and the Rex server checks that the device
belongs to you. rex-web uses the same path and the same check. In front of the bridge, it adds its own layers, and
the most important one is a **passkey** for each browser session. So a device of yours that someone else uses
(stolen, or left unlocked) cannot start a new session without your fingerprint, face or PIN. A session that is
already open lasts 12 hours by default (`REXWEB_SESSION_HOURS`), so use the lock icon when you leave a device.

### The layers

| # | Layer | What it does |
| --- | --- | --- |
| 1 | Your tailnet | Only devices in your Tailscale network can reach the bridge. Nothing is open on the internet or a LAN. |
| 2 | Login check | `tailscale serve` adds your Tailscale login. rex-web accepts only the logins in `REXWEB_ALLOWED_LOGINS`. |
| 3 | Passkey | Each browser session starts with a passkey (Touch ID, Windows Hello, a phone or a security key). |
| 4 | Browser rules | Host name check (against DNS rebinding), origin checks, a Content-Security-Policy, and a fixed list of Rex methods. |
| 5 | Rex servers | Each Rex server accepts only your own devices, and refuses other users and tagged devices. |

### Passkeys on all your devices

A passkey that you save in **Google Password Manager** from Chrome syncs to Chrome on your other computers and to
your Android devices, so one passkey works on all of them. **iCloud Keychain** does the same on Apple devices. A
synced passkey is as safe as that account, so protect the account with two-factor authentication. A security key
that does not sync is a good second passkey.

### Do and do not

- **Do** publish the bridge only with `tailscale serve`.
- **Do not** use `tailscale funnel`, a reverse proxy, a router port forward or a public IP.
- **Do not** let AI agents or other automated programs run on a device that is in your tailnet as you. Give such
  machines a Tailscale tag.
- **Do** run the bridge on a machine where only you have an account. A local user can forge the login header.
- **Do** use two-factor authentication on your Tailscale account, your passkey account and your hosting account.
  Whoever controls them can reach your shells.

Read [docs/security.md](docs/security.md) for the details of each layer and an example Tailscale policy. See
[SECURITY.md](SECURITY.md) to report a problem.

## Features

<details>
<summary><b>Sessions, windows and panes</b></summary>

- Create, rename and kill sessions. Create, rename, close and move windows. Place a detached block back in a window.
- A tab shows one Rex window as Rex lays it out: the tiled panes, a zoomed pane, and the floating panes.
- Split, zoom, float, minimise and close a pane. Undo a close for about a minute.
- Drag a border to resize panes. Drag a title bar onto another pane to swap or move it. Double-click a title to
  rename the pane.
- A new pane starts in the folder of the selected pane.
- Fold servers and sessions in the sidebar, and drag sessions and windows to change their order.
- rex-web fits the panes to the browser window, and other clients (for example the Rex iPad app) get this size too.
  A setting turns this off.
- Several browsers can show the same pane at the same time.

</details>

<details>
<summary><b>Program status and notifications</b></summary>

- The [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status) (OSC 7501): the status
  of a program shows in its title bar and in the sidebar, with the time since it changed.
- The status overview (the eye button) lists the panes on every server: Blocked, Error, Working and Done.
- A desktop notification when a pane becomes blocked, fails or finishes. The tab title counts the blocked panes.
- The bell, notifications from programs (OSC 9 and 777), clipboard copies (OSC 52), progress (OSC 9;4), and
  Program Resume records (OSC 7577).

</details>

<details>
<summary><b>Files, images and ports</b></summary>

- Drop files on a pane to upload them to the machine of the pane. Rex types their paths. A progress bar shows.
- Paste an image with Ctrl+V: rex-web uploads it, and Rex types its path, so Claude Code on a remote machine can
  read it. A large screenshot is made smaller first (WebP, at most 2000 pixels).
- Download a file from the machine of a pane.
- Open a port that a program listens on in a new browser tab, through a Rex tunnel (HTTP and WebSocket).
- Inline images in the terminal: sixel and iTerm2 (OSC 1337).

</details>

<details>
<summary><b>Look, phones and settings</b></summary>

- Light, dark and system themes, with a switch at the top right. An optional glass look.
- Coloured tiles for programs, and pane title bars in the colours of their terminal.
- Phones: one pane at a time, swipe between panes, and a key bar (Esc, Tab, sticky Ctrl and Alt, arrows, PgUp, PgDn).
- Settings: theme, glass, font, cursor, copy on select, bell sound, notifications, smaller pasted images, the key
  bar, and screen reader mode. The browser keeps them.
- Server tools: version, sessions, Tailscale state, config problems and reload, paired devices, and pairing with a
  QR code (for a local server).

</details>

### Keyboard shortcuts

Browsers keep Ctrl+Shift+W, T, N and R for themselves, so most commands use a **leader key**: press
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd>, then one key.

| Keys | Action | Keys | Action |
| --- | --- | --- | --- |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> / <kbd>V</kbd> | Copy / paste | Leader <kbd>D</kbd> / <kbd>E</kbd> | Split right / down |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | Search the scrollback | Leader <kbd>Z</kbd> | Zoom the pane |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Command palette | Leader <kbd>W</kbd> / <kbd>U</kbd> | Close the pane / undo |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> | Go to any window | Leader <kbd>T</kbd> / <kbd>N</kbd> | New window / floating pane |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> with an image | Upload and paste the image | Leader <kbd>O</kbd> | Status overview |
| Leader arrow | Select the next pane | Leader <kbd>[</kbd> / <kbd>]</kbd> | Previous / next tab |
| Leader <kbd>R</kbd> | Run a command in a new pane | Leader <kbd>S</kbd> / <kbd>?</kbd> | Settings / all shortcuts |

The command palette also lists the actions of your Rex servers, for example Lua actions from your Rex config.

## Configuration

Environment variables. The service reads them from `~/.config/rex-web/env`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `REXWEB_SERVERS` | the local Rex socket | The first server list: `name=url` pairs, comma separated. `url` is `unix:/run/user/<uid>/rex/server.sock` or `https://<rex device>.<tailnet>.ts.net`. |
| `REXWEB_SERVERS_FILE` | `~/.config/rex-web/servers.json` | The server list that the page changes. |
| `REXWEB_ALLOWED_LOGINS` | | Tailscale logins that may use rex-web, comma separated. |
| `REXWEB_AUTH` | `passkey` | `passkey`, or `tailscale` for no passkey. |
| `REXWEB_HOST`, `REXWEB_PORT` | `127.0.0.1`, `8765` | The listen address. |
| `REXWEB_DATA` | `~/.local/state/rex-web` | Passkeys and session hashes. |
| `REXWEB_SESSION_HOURS` | `12` | How long a browser session lasts. |
| `REXWEB_ALLOWED_HOSTS` | | More host names to accept. `localhost`, `127.0.0.1`, `[::1]` and `*.ts.net` are always accepted. |
| `REXWEB_FORWARD_SLOTS` | `8401-8404` | Ports for port forwards. Publish each one with `tailscale serve --bg --https=<slot> http://127.0.0.1:<slot+10000>`. |
| `REXWEB_PUBLIC_HOST` | the request host | The host name in the addresses of port forwards. |

Commands:

```sh
rex-web serve [--dev] [--host H] [--port P]   # the default command
rex-web enroll                                # a code for one new passkey (10 minutes, 5 tries)
```

After `install.sh`, the command is `~/rex-web/.venv/bin/rex-web`. With uv, `uv run rex-web` also works.

## Protocol notes

rex-web uses the documented [Rex control API](https://www.superlogical.com/rex/docs/automate/server-api) (a
WebSocket at `/api/control`, subprotocol `rex.control.v1`) and the documented
[events](https://www.superlogical.com/rex/docs/reference/events). It also uses these parts, which Rex does **not**
document, as observed with our own clients and servers:

- **Terminal stream.** `data.connect` gives a ticket for a WebSocket at `/api/data` (subprotocol
  `rex.data.terminal.v1`). After a short binary handshake, the server sends a Ghostty snapshot, then the program
  output, with its own messages inline as `ESC _ rex1;<nonce>;<json> ESC \`. xterm.js cannot read the snapshot, so
  the bridge reads the first screen with `com.superlogical.terminal.format`.
- **Files and port forwards.** Uploads, downloads and each TCP connection of a forward use a `rex.data.bytes.v1`
  stream: raw bytes in binary frames, and an empty frame at the end. A forward is a block with the flavour
  `com.superlogical.tunnel.dial`.

rex-web contains no code from Rex or from other unofficial clients.

## Development

There is no build step: edit the files in `rexweb/` and reload the page.

| Tool | What it does |
| --- | --- |
| `tools/test_auth.py` | Tests the passkey sign-in with a software authenticator. No browser or Rex server needed. |
| `tools/e2e.py` | Tests a running bridge: server trees, a new session, typing, Take control, and a refused method. |
| `tools/e2e_shared.py` | Tests that two browsers show the same pane through one shared stream. |
| `tools/demo/setup.sh` | Starts the masked demo: two Rex servers with made-up projects and mock programs, and a bridge on port 8790. |
| `tools/demo/capture.py` | Takes the screenshots and the GIF of the demo with Playwright and Chromium. |

```sh
uv run --with soft-webauthn --with "cryptography>=46" python tools/test_auth.py
tools/demo/setup.sh && E2E_URL=http://127.0.0.1:8790 uv run --with websockets python tools/e2e.py
uv run --with playwright --with pillow python tools/demo/capture.py
```

CI runs ruff (0.15.7, with the rules in `pyproject.toml`), a syntax check of `app.js`, the checksums of the vendored
files, a syntax check of the shell scripts, and the passkey test.

The `integrations/graphics` folder has two demo programs for inline graphics: `rex-graphics-live` (numpy and Pillow)
and `rex-graphics-demo` (gnuplot and chafa).

## Limits

- Only terminal blocks show as live panes. Other block types show a note.
- Rex key bindings from your Rex config are not used. The Rex actions are in the palette.
- The first screen comes from `terminal.format`, so a few bytes of output can be lost while a pane opens.
  **Resync** reads the screen again.
- A port forward has its own address, so an application that builds absolute links with its own host name can
  break.
- The undocumented stream formats can change in a Rex update.

## Licence

[MIT](LICENSE). The vendored files in `rexweb/static/vendor` keep their own MIT licences (xterm.js and its addons,
and qrcode-generator). See [rexweb/static/vendor/README.md](rexweb/static/vendor/README.md).

Rex and Superlogical are names of their owners. rex-web is not connected to them.
