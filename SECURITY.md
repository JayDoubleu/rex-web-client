# Security policy

rex-web gives a web page full control of the terminals on your machines. Read [docs/security.md](docs/security.md)
to see how each layer works, and what it does not protect against.

rex-web is a personal project and a prototype. It comes with **no warranty and no guarantee** (see the
[MIT licence](LICENSE)), and it had no security audit. You are responsible for how you install and use it.

## Report a vulnerability

Do not open a public issue for a security problem. Use GitHub's private reporting instead:
**Security** tab, then **Report a vulnerability**.

Give:

- what an attacker can do, and what access they need first (for example: a device in the tailnet, a browser
  page on another site, a local user on the bridge machine)
- the steps to show the problem
- the version or commit

There is no promise of a reply time or a fix. Reports are read and handled when time permits.

## Not in scope

- Problems in Rex itself. Report them to Superlogical.
- Problems that need control of the bridge machine, your Tailscale account, or the account that holds your
  passkeys. Whoever has these can reach your shells by design (see "What you trust" in docs/security.md).
- A forged `Tailscale-User-Login` header from a local process on the bridge machine. This is a known limit.
