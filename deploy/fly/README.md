# rex-web hub on Fly.io

One small Fly Machine runs Tailscale and the rex-web bridge, with no public port. You reach it only on the
tailnet, at `https://<device name>.<tailnet>.ts.net`, and you sign in with a passkey. It stays up when your own
machines sleep or the power at home is off.

Cost: about $2 to $3 a month (shared-cpu-1x with 256 MB, always on, and a 1 GB volume). No public IPv4.

## First deploy

Run these from the repository root, with `flyctl` logged in (`fly auth login`).

1. Choose a name, a region and a device name in `deploy/fly/fly.toml` (`app`, `primary_region`, `TS_HOSTNAME`).
2. Create the app and the volume:

   ```sh
   fly apps create <app name>
   fly volumes create rex_data --size 1 --region <region> --config deploy/fly/fly.toml
   fly secrets set REXWEB_ALLOWED_LOGINS=<your Tailscale login> --config deploy/fly/fly.toml
   ```

3. Deploy, then remove any public address that Fly gave the app:

   ```sh
   fly deploy --config deploy/fly/fly.toml
   fly ips list --config deploy/fly/fly.toml          # release each one: fly ips release <address>
   ```

4. Log in to Tailscale once, as yourself (not with a tag: the Rex servers accept only your user).
   Open the link that it prints:

   ```sh
   fly ssh console --config deploy/fly/fly.toml -C "tailscale up --hostname=<device name>"
   ```

   In the Tailscale admin console, turn off key expiry for this device. The login stays on the volume.

5. Add the first passkey. Get a code (it is valid for one passkey, for 10 minutes):

   ```sh
   fly ssh console --config deploy/fly/fly.toml -C rex-web-enroll
   ```

   Open `https://<device name>.<tailnet>.ts.net`, choose "Add a passkey", enter the code, and confirm with
   Touch ID, Windows Hello or your phone. More passkeys: Settings, "Add a passkey on this device".

6. Add the Rex servers: the server icon at the foot of the sidebar, then "Find servers".

## Updates

```sh
fly deploy --config deploy/fly/fly.toml
```

## What is where

- `/data/tailscale`: the Tailscale state (the login). Losing it means one more `tailscale up`.
- `/data/rex-web`: `auth.json` (passkeys and session hashes), `servers.json`, the enrolment code.
- A Fly volume is on one host. If that host fails, the volume can be lost: log in to Tailscale and add a
  passkey again. `fly volumes snapshots list` shows the daily snapshots.

## Security notes

- The machine has no public port and no public IP. Tailscale needs none.
- Anyone who controls the machine or your Fly account can reach your shells. Use 2FA on Fly.
- Keep machines where agents or other automated programs run away from your shells with a Tailscale tag (see
  `docs/security.md`).
- rex-web comes with no warranty. You are responsible for your hub and its accounts.
