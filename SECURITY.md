# Security

## Reporting a vulnerability
Please do not open a public issue. Use GitHub's "Report a vulnerability" (private security advisory) on this repository.

## What RouterPilot protects, and what it does not
- The panel runs on your computer and listens on `127.0.0.1` only. It is not meant to be exposed to the internet or shared without a password in front of it.
- The server rejects requests whose `Host` header is not the local address (protection against DNS rebinding), and every request that changes something must carry the `X-RouterPilot` header, so another web page cannot make your browser reboot the router.
- The router password is kept in memory. It is written to `~/.routerpilot/config.json` (file mode `0600`) only if you tick "Remember password".
- The compatibility report is built on your computer and sent nowhere. Masking works by field names; read the text before you paste it anywhere.
- Drivers for routers other than the TP-Link Archer C55 are experimental and read-only where possible.

## Hardening in the code
- Every answer carries `Content-Security-Policy` (no third-party scripts, styles or frames, no `frame-ancestors`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
- `GET /api/router/raw/:name` masks names, addresses, keys and your router's address the same way the compatibility report does. The unmasked answer is only available from the command line (`routerpilot raw <OBJECT>`), on your own computer.
- CI runs `pnpm audit` for production dependencies and CodeQL; Dependabot proposes updates weekly.

## Known gaps (tracked in the project plan)
- The saved router password in `~/.routerpilot/config.json` is not encrypted (file mode `0600`). Do not tick "Remember password" on a shared computer.
- With `--host 0.0.0.0` the panel has no password of its own. Keep the default `127.0.0.1`.
- Connecting to a router over plain HTTP sends its password unencrypted across your network, as the router's own admin page does.

## Out of scope
Anyone who can run code as your user, or who already has access to your router's admin page.
