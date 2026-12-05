# How rex-web security works

rex-web can type into every terminal on every Rex server in its list. Treat access to it like SSH access to all
those machines. This document explains each layer, what it protects against, and what it does not. Read all of it
before you publish rex-web anywhere.

rex-web comes with no warranty and no guarantee (see the [MIT licence](../LICENSE)). Nobody checked it in a
security audit. You are responsible for your setup.

A good check before you rely on it: ask a strong AI coding agent to read this repository and your own
configuration (the rex-web environment file, `tailscale serve status`, your Tailscale policy, and your hosting
settings), and to report anything that exposes the bridge or the Rex servers. Then fix what it finds, and check
the result yourself.

## The path of a request

```
browser --HTTPS (WireGuard)--> tailscale serve --> rex-web bridge (127.0.0.1) --> Rex servers
          1. tailnet only       2. login header     3. passkey, 4. browser rules     5. Rex identity check
```

### 1. Network: Tailscale

- The bridge listens only on 127.0.0.1. `tailscale serve` publishes it on your tailnet, with a certificate for
  `<device>.<tailnet>.ts.net`. Remote Rex servers also listen only on the tailnet.
- Nothing is open on the internet or on a LAN. **Never publish rex-web with `tailscale funnel`, a reverse proxy, a
  port forward on your router, or a public IP.** The login check in step 2 depends on Tailscale: without it, the
  header can be forged.
- Protects against: anyone outside your tailnet.
- Does not hide the name: the HTTPS certificate of `<device>.<tailnet>.ts.net` is in public Certificate
  Transparency logs, so anyone can find the device name and the tailnet name. Choose names that tell nothing
  about you or your machines.
- Does not protect against: other devices and users in your tailnet. Steps 2 and 5 handle them.

### 2. Login check

- `tailscale serve` adds the header `Tailscale-User-Login` to each request, with the login of the person behind the
  device. rex-web accepts only the logins in `REXWEB_ALLOWED_LOGINS` and refuses every other request.
- Protects against: other users in your tailnet (for example a shared or company tailnet).
- Does not protect against: a local process on the bridge machine. Such a process can send a forged header to
  127.0.0.1 directly. This is why the passkey (step 3) matters, and why `REXWEB_AUTH=tailscale` and `--dev` are only
  for a machine where nothing runs that you do not trust. Run the bridge on a machine where only you have an account, and where nothing else runs that
  you do not trust.

### 3. Passkey (WebAuthn)

- With `REXWEB_AUTH=passkey` (the default), a browser session starts only after a passkey confirms it: Touch ID,
  Windows Hello, a phone, or a security key. User verification (a fingerprint, a face or a PIN) is required.
- The first passkey needs a code from `rex-web enroll` on the bridge machine. It is valid for 10 minutes and 5
  tries, and it ends when a passkey is added with it. A
  signed-in person can add and remove passkeys in Settings. rex-web does not let you remove the last passkey.
- The session is a random token in a cookie (HttpOnly, SameSite=Strict, and Secure over HTTPS). The bridge keeps only its SHA-256
  hash, with its expiry (`REXWEB_SESSION_HOURS`, 12 by default). The lock icon ends the session.
- A passkey belongs to the exact host name of the page. If you change the host name, add the passkeys again.
- Where the passkey is kept is your choice:
  - **Google Password Manager** (Chrome on Windows, Linux and macOS, and Android): the passkey syncs to Chrome on
    every computer where you use the same Google account, and to your Android devices. One passkey then works on
    all of them, and you confirm it with the screen lock of each device.
  - **iCloud Keychain** does the same on Apple devices. Other password managers can also keep passkeys.
  - **A security key** (for example a YubiKey) keeps the passkey on the key only. It does not sync.
  - A synced passkey is as safe as the account that syncs it. Use strong sign-in and two-factor authentication on
    that account, and consider a second, unsynced passkey (a security key) as a backup.
- Protects against: a stolen or unlocked device of yours in the tailnet, and a stolen session cookie (after it
  expires).
- Does not protect against: a takeover of the account that syncs your passkeys (for example a password manager or
  a cloud account). A security key that is not synced adds an independent factor.

### 4. Browser rules

- The `Host` header must be a name of the bridge: `localhost`, `127.0.0.1`, `[::1]`, a `*.ts.net` name, or a name
  in `REXWEB_ALLOWED_HOSTS`. This stops DNS rebinding, where a web page that you visit makes its own name point to
  127.0.0.1 and then talks to the bridge as a same-origin page.
- The WebSocket and every POST must come from the same origin. Sign-in and upload requests also need a custom
  header (`X-Rex-Web`), which a page on another site cannot send without a CORS check.
- A Content-Security-Policy: the page loads only its own scripts and styles, and no external files. It permits
  inline styles (`style-src 'unsafe-inline'`, which the terminal needs) and `'wasm-unsafe-eval'`, because the image
  addon of xterm.js compiles its sixel and PNG decoders from WebAssembly. Frames are not permitted
  (`frame-ancestors 'none'`).
- The browser can call only a fixed list of Rex methods (`ALLOWED_METHODS` in `rexweb/server.py`). For example, it
  cannot stop a Rex server.
- Links in a terminal (plain addresses and OSC 8 hyperlinks) open only `http` and `https` addresses, in a new tab
  without a reference to the rex-web page. A page that a port forward opens also gets no such reference.
- A port forward does not pass the rex-web session cookie on to the program behind the forward.
- A download must come from the rex-web page itself (`Sec-Fetch-Site`).
- A clipboard copy from a program (OSC 52) goes to your clipboard only when its pane is in the active tab.
- Each port forward slot checks the same login and session as the page.

### 5. Rex identity check

- For each connection, a Rex server asks Tailscale who owns the connecting device. By default it accepts only its
  own user. On the machine itself, Rex checks the Unix user of a local socket.
- So the bridge must run on a device that your own Tailscale user owns. A tagged device does not act as a user,
  and the Rex servers refuse it.

## Keep automated programs away from your shells

AI coding agents and other automated programs can run commands. If such a program runs on a device that is in your
tailnet as you, it can reach rex-web and your Rex servers as you can. Put these machines under a Tailscale tag:

- A tagged device does not act as your user, so your Rex servers refuse it (step 5).
- Your tailnet policy can then give the tag no access to your own devices.

An example policy (adapt it to your tailnet, and test it in the Tailscale admin console):

```jsonc
"tagOwners": {
  // Machines where agents or other automated programs run.
  "tag:agent": ["autogroup:admin"],
},
"acls": [
  // Your own devices reach each other.
  {"action": "accept", "src": ["autogroup:member"], "dst": ["*:*"]},
  // Every device, also a tagged one, reaches the internet.
  {"action": "accept", "src": ["*"], "dst": ["autogroup:internet:*"]},
],
"tests": [
  // A tagged agent machine cannot reach the bridge or a Rex server on your workstation.
  {"src": "tag:agent", "deny": ["<bridge tailnet IP>:443", "<workstation Rex tailnet IP>:443"]},
],
```

## What you trust

- **Your Tailscale account** and its identity provider. Whoever controls it can add devices to your tailnet.
- **The account that holds your passkeys** (a password manager or a cloud account), if the passkeys are synced.
- **The bridge machine**, and for a hosted bridge (for example on Fly.io), the hosting account. Whoever controls
  them can reach every shell. Use two-factor authentication on each of these accounts.
- **Your browser and its extensions.** An extension that can read the page can read your terminals.

## Known limits

- A local process on the bridge machine can forge the login header (step 2).
- rex-web keeps passkeys and session hashes in `REXWEB_DATA` (mode 0600). A backup of that folder holds them too.
- The terminal and file stream formats are not documented by Rex. A Rex update can change them, and rex-web can
  then fail or act in an unexpected way.
- rex-web is a prototype. It had no security audit.

## Report a problem

See [SECURITY.md](../SECURITY.md).
