# Changelog

## Unreleased
- Huawei EchoLife GPON terminals (HG8145V5, EG8145V5): experimental read-only driver (model, firmware, connected devices). The setup form now says what to do when a router is not in the list (skip, or ask for the model).
- Router address can be changed when the saved router does not answer: the error now has a "Change router address" button. Addresses are tidied up (`http://192.168.100.1/` and `192.168.100.1` both work).
- `pnpm mock`: builds and opens a filled-in demo (14 devices with names, icons and groups, a week of history, two outages). `--demo-router asus|keenetic|mikrotik|openwrt` shows another brand. The demo uses port 8788, so it can run next to the real panel (8787).
- Phone layout: navigation moves to a bottom bar, tap targets are at least 44 px, no zoom on focusing a field, nothing hides behind the bar. Checked from 320 px up.
- Chart cards work by touch: press and slide a finger along the chart to read values.
- Security: `GET /api/router/raw/:name` masks private data; Content-Security-Policy, `X-Frame-Options` and related headers on every response.
- README: compatibility table says what was confirmed on real hardware.

## 0.1.0
First public release.

- Devices list with manufacturer, connection type, signal, per-device traffic and speed (TP-Link statistics).
- Device history and charts, internet monitoring, device groups and icons.
- Wi-Fi radios and channel scan, router reboot.
- Drivers: TP-Link Archer (verified on C55), OpenWrt, MikroTik, Keenetic, ASUS (the last four are experimental, tested on emulators only).
- Compatibility report with masking of names, addresses and keys.
- Dark theme, Russian and English interface.
- Router sessions are released after errors and when idle, so the admin page stays free.
